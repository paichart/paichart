#!/usr/bin/env ts-node
/**
 * AGENT-RELEASES-GATE-BY-EXECUTION (2026-12-08) — behavioural, real database (local dev DB; skipped without DATABASE_URL).
 * Writes throwaway fixtures and deletes them. Never run against production.
 *
 *   D1  createAgentExecution on an APPROVAL task: typed 400, NO execution row, the task untouched (status, executionStatus,
 *       metadata, updatedAt) — no FAILED mark, no cone. Control: the same call on an ACTION task creates a row.
 *   D2  reactor mixed fixture: an upstream completes; its OPEN templated APPROVAL dependent is NOT queued (and not FAILED), its
 *       OPEN templated ACTION dependent IS queued.
 *   D2b the dep-free reactor path (maybeQueueIfDepFree): a templated dep-free APPROVAL task is not queued, not FAILED; ACTION control queued.
 *   D3  agent.execute on a task whose APPROVAL upstream is IN_PROGRESS + executionStatus SUCCESS is blocked, and the text says a
 *       person completes it (b5).
 *   D4  agent.assign and task.update agentTemplateId on an APPROVAL task are refused for a person too (b6).
 *   D5  from an agent run (root PIPELINE task owning the stage): task.update removing the leg's gate edge is refused, nothing written;
 *       the same rewrite by a person goes through and leaves an audit activity.
 *   D6  completion core: an agent run cannot complete an APPROVAL task (belt B); a person can.
 * Run: set -a; source .env; set +a; npx ts-node -r tsconfig-paths/register scripts/test-approval-gate-behavioral.ts
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
const HAVE_DB = !!process.env.DATABASE_URL;
import { prisma } from '../lib/prisma';
import { createAgentExecution } from '../lib/services/agent-execution-create';
import { maybeQueueReadyDependents, maybeQueueIfDepFree } from '../lib/services/taskReadyReactorService';
import { handleAgentExecute } from '../lib/mcp/tasks/action/handlers/agent/agent-execute-handler';
import { handleAgentAssign } from '../lib/mcp/tasks/action/handlers/agent/agent-assign-handler';
import { handleTaskUpdate } from '../lib/mcp/tasks/action/handlers/task/task-update-handler';
import { runTaskCompletionTx } from '../lib/tasks/services/complete-task-terminally';

let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
async function throws(fn: () => Promise<unknown>): Promise<any> { try { await fn(); } catch (e) { return e; } throw new Error('did not throw'); }

async function main() {
  console.log('\n🧪 Approval gate rule — behavioural (DB)\n');
  if (!HAVE_DB) { console.log('  ⏭  no DATABASE_URL — skipped'); return; }
  const owner = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true, email: true, role: true } });
  const country = await prisma.country.findFirst({ select: { id: true } });
  const tpl = await prisma.agentTemplate.findFirst({ where: { status: 'ACTIVE', NOT: { name: 'Pipeline Harness' } }, select: { id: true, defaultRole: true } });
  if (!owner || !country || !tpl) { console.log('  ⏭  fixture needs an ADMIN, a Country and an ACTIVE template — skipped'); return; }
  const user = { userId: owner.id, email: owner.email, role: owner.role } as any;
  const now = new Date(); const future = new Date(now.getTime() + 30 * 86400000);
  const pov = await prisma.pOV.create({ data: { title: `__test_gate_rule_${Date.now()}`, description: 'gate rule fixture', ownerId: owner.id,
    status: 'PROJECTED', startDate: now, endDate: future, salesTheatre: 'NORTH_AMERICA', countryId: country.id } });
  const phase = await prisma.phase.create({ data: { name: 'P', description: 'p', startDate: now, endDate: future, order: 0, povId: pov.id } });
  const stage = await prisma.stage.create({ data: { phaseId: phase.id, name: 'Program: fixture', order: 0 } });
  const mk = (title: string, data: Record<string, unknown>) => prisma.task.create({ data: { title, povId: pov.id, phaseId: phase.id,
    stageId: stage.id, priority: 'MEDIUM', ...data } as any });
  const execRows = async (taskId: string) => prisma.agentExecution.count({ where: { taskId } });
  const execIds: string[] = [];
  try {
    const gate = await mk('APPROVE PROGRAM PLAN (fixture)', { type: 'APPROVAL', status: 'IN_PROGRESS' });

    await test('D1 createAgentExecution on an APPROVAL task: typed 400, no row, the task untouched; an ACTION control creates a row', async () => {
      const before = await prisma.task.findUnique({ where: { id: gate.id } });
      const e = await throws(() => createAgentExecution({ taskId: gate.id, status: 'PENDING', config: {},
        triggeredBy: { id: owner.id, source: 'api-task-execute' } }));
      assert(e?.code === 'APPROVAL_TASK_NOT_EXECUTABLE' && e?.statusCode === 400, `${e?.code} ${e?.message}`);
      assert(await execRows(gate.id) === 0, 'an execution row was written');
      const after = await prisma.task.findUnique({ where: { id: gate.id } });
      for (const k of ['status', 'executionStatus', 'updatedAt'] as const) assert(String(before![k]) === String(after![k]), `${k} changed`);
      assert(JSON.stringify(before!.metadata) === JSON.stringify(after!.metadata), 'metadata changed');
      const act = await mk('control action', { type: 'ACTION', status: 'OPEN', agentTemplateId: tpl.id, agentRole: tpl.defaultRole });
      const row = await createAgentExecution({ taskId: act.id, agentTemplateId: tpl.id, status: 'PENDING', config: {},
        triggeredBy: { id: owner.id, source: 'api-task-execute' } });
      execIds.push(row.execution.id);
      assert(await execRows(act.id) === 1, 'control row missing');
    });

    // assigneeId: no parent PIPELINE exists in the stage yet, so the reactor resolves triggeredBy from the assignee.
    await test('D2 reactor: the templated APPROVAL dependent is not queued (and not FAILED); the ACTION dependent is', async () => {
      const up = await mk('upstream', { type: 'ACTION', status: 'COMPLETED', executionStatus: 'SUCCESS' });
      const g = await mk('templated gate (pre-rule shape)', { assigneeId: owner.id, type: 'APPROVAL', status: 'OPEN', agentTemplateId: tpl.id, agentRole: tpl.defaultRole });
      const a = await mk('templated action', { assigneeId: owner.id, type: 'ACTION', status: 'OPEN', agentTemplateId: tpl.id, agentRole: tpl.defaultRole });
      await prisma.taskDependency.createMany({ data: [{ taskId: g.id, dependsOnId: up.id }, { taskId: a.id, dependsOnId: up.id }] });
      await maybeQueueReadyDependents(up.id);
      await new Promise(r => setTimeout(r, 1500));
      assert(await execRows(g.id) === 0, 'the APPROVAL dependent was queued');
      const gNow = await prisma.task.findUnique({ where: { id: g.id }, select: { executionStatus: true, status: true } });
      assert(gNow?.executionStatus !== 'FAILED' && gNow?.status === 'OPEN', `gate changed: ${JSON.stringify(gNow)}`);
      assert(await execRows(a.id) === 1, 'the ACTION dependent was not queued');
    });

    await test('D2b dep-free reactor (maybeQueueIfDepFree): a templated dep-free APPROVAL task is refused, logged and left as it was; an ACTION control is queued', async () => {
      // agent-exec build F2 / SYNTHESIS §4.1: BOTH task-ready catch paths. This is the initial-wave path (outer catch); D2 is the dependents path.
      const g = await mk('dep-free templated gate (pre-rule shape)', { assigneeId: owner.id, type: 'APPROVAL', status: 'OPEN', agentTemplateId: tpl.id, agentRole: tpl.defaultRole });
      const a = await mk('dep-free templated action', { assigneeId: owner.id, type: 'ACTION', status: 'OPEN', agentTemplateId: tpl.id, agentRole: tpl.defaultRole });
      await maybeQueueIfDepFree(g.id);
      await maybeQueueIfDepFree(a.id);
      await new Promise(r => setTimeout(r, 1500));
      assert(await execRows(g.id) === 0, 'the dep-free APPROVAL task was queued');
      const gNow = await prisma.task.findUnique({ where: { id: g.id }, select: { executionStatus: true, status: true } });
      assert(gNow?.executionStatus !== 'FAILED' && gNow?.status === 'OPEN', `gate changed: ${JSON.stringify(gNow)}`);
      assert(await execRows(a.id) === 1, 'the ACTION control was not queued (the path did not run)');
    });

    await test('D3 agent.execute: an APPROVAL upstream IN_PROGRESS + SUCCESS blocks, and the text says a person completes it', async () => {
      const g = await mk('gate with SUCCESS', { type: 'APPROVAL', status: 'IN_PROGRESS', executionStatus: 'SUCCESS' });
      const c = await mk('child', { type: 'ACTION', status: 'OPEN', agentTemplateId: tpl.id, agentRole: tpl.defaultRole });
      await prisma.taskDependency.create({ data: { taskId: c.id, dependsOnId: g.id } });
      const e = await throws(() => handleAgentExecute({ taskId: c.id }, user, 'test-d3'));
      assert(/completed by a person/.test(e.message) && !/Execute the dependency tasks first/.test(e.message), e.message);
      assert(await execRows(c.id) === 0, 'child executed');
    });

    await test('D4 a person cannot attach an agent to an APPROVAL task (agent.assign, task.update agentTemplateId)', async () => {
      const e1 = await throws(() => handleAgentAssign({ taskId: gate.id, agentTemplateId: tpl.id }, user, 'test-d4a'));
      assert(e1?.code === 'APPROVAL_TASK_NOT_EXECUTABLE', String(e1?.message));
      const e2 = await throws(() => handleTaskUpdate({ taskId: gate.id, agentTemplateId: tpl.id }, user, 'test-d4b'));
      assert(e2?.code === 'APPROVAL_TASK_NOT_EXECUTABLE', String(e2?.message));
      const g = await prisma.task.findUnique({ where: { id: gate.id }, select: { agentTemplateId: true } });
      assert(g?.agentTemplateId === null, 'template written');
    });

    await test('D5 edge strip: refused from the root\'s agent run (nothing written); a person may, and it is audited', async () => {
      const root = await mk('program root', { type: 'PIPELINE', status: 'IN_PROGRESS', metadata: { pipelineStageId: stage.id } });
      const rootExec = await prisma.agentExecution.create({ data: { taskId: root.id, status: 'RUNNING', config: {}, context: {} } });
      execIds.push(rootExec.id);
      const prod = await mk('producer leg', { type: 'PIPELINE', status: 'OPEN' });
      const leg = await mk('consumer leg', { type: 'PIPELINE', status: 'OPEN' });
      await prisma.taskDependency.createMany({ data: [{ taskId: leg.id, dependsOnId: gate.id }, { taskId: leg.id, dependsOnId: prod.id }] });
      const e = await throws(() => handleTaskUpdate({ taskId: leg.id, dependencyIds: [prod.id] }, user, 'test-d5a',
        { callingExecutionId: rootExec.id } as any));
      assert(e?.code === 'AGENT_RUN_APPROVAL_GATE_REFUSED', `${e?.code} ${e?.message}`);
      const edges = await prisma.taskDependency.count({ where: { taskId: leg.id } });
      assert(edges === 2, `edges written: ${edges}`);
      await handleTaskUpdate({ taskId: leg.id, dependencyIds: [prod.id] }, user, 'test-d5b');
      assert(await prisma.taskDependency.count({ where: { taskId: leg.id } }) === 1, 'person rewrite not applied');
      await new Promise(r => setTimeout(r, 800));
      const audit = await prisma.taskActivity.count({ where: { taskId: leg.id, action: { contains: 'Dependency on APPROVAL task removed' } } });
      assert(audit === 1, `audit rows: ${audit}`);
      // and the root's own gate: the verb scope allows it (own stage) — the type rule refuses it
      const e2 = await throws(() => handleAgentExecute({ taskId: gate.id }, user, 'test-d5c', { callingExecutionId: rootExec.id } as any));
      assert(e2?.code === 'APPROVAL_TASK_NOT_EXECUTABLE', `${e2?.code} ${e2?.message}`);
    });

    await test('D6 completion core: an agent run cannot complete an APPROVAL task (belt B); a person can', async () => {
      const exec = await prisma.agentExecution.findFirst({ where: { id: { in: execIds } }, select: { id: true } });
      const e = await throws(() => prisma.$transaction((tx) => runTaskCompletionTx(tx, { taskId: gate.id,
        actor: { userId: owner.id, source: 'MCP', executionId: exec!.id } })));
      assert(e?.code === 'APPROVAL_TASK_NOT_EXECUTABLE', `${e?.code} ${e?.message}`);
      assert((await prisma.task.findUnique({ where: { id: gate.id }, select: { status: true } }))?.status === 'IN_PROGRESS', 'gate completed by a run');
      await prisma.$transaction((tx) => runTaskCompletionTx(tx, { taskId: gate.id, actor: { userId: owner.id, source: 'MCP' } }));
      assert((await prisma.task.findUnique({ where: { id: gate.id }, select: { status: true } }))?.status === 'COMPLETED', 'person could not complete');
    });
  } finally {
    const ids = (await prisma.task.findMany({ where: { povId: pov.id }, select: { id: true } })).map(t => t.id);
    await prisma.agentExecution.deleteMany({ where: { taskId: { in: ids } } }).catch(() => {});
    await prisma.pOV.delete({ where: { id: pov.id } }).catch((e) => console.warn('cleanup failed', e));
  }
  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
