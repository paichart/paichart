#!/usr/bin/env ts-node
/**
 * AGENT-RELEASES-GATE-BY-EXECUTION (2026-12-08; owner D1–D9; record cline_docs/reviews/agent-releases-gate-by-execution-2026-12-07/).
 * CI-safe: pure decisions, stubbed readers and source-order pins. No database. The DB-backed behaviour is in
 * scripts/test-approval-gate-behavioral.ts (local).
 *
 *   A  the type rule (approval-task-rule.ts): typed 400, never CanNeverRunError, facts-only text, securityEvent only for agent runs
 *   B  the agent-verb scope (agent-run-key-scope.ts): own task / own child; unknown run; read fault
 *   C  the gate edge rule and born-COMPLETED rule (agent runs only)
 *   S  source pins: where each refusal sits, the belts, the predicate, the wiring
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
import * as fs from 'fs';
import * as path from 'path';
import { ApiError, CanNeverRunError } from '../lib/errors';
import { refuseIfApproval, refuseApprovalTask, refuseAgentLoopGateEdgeRewrite, refuseAgentLoopBornCompletedGate,
  APPROVAL_TASK_RULE } from '../lib/services/approval-task-rule';
import { agentRunTargetAllowed, refuseAgentLoopForeignTarget, type RunKeyScopeDb } from '../lib/services/agent-run-key-scope';

let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const ROOT = path.join(__dirname, '..');
const src = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
function logSpy() { const lines: Array<Record<string, unknown>> = []; return { lines, warn: (o: Record<string, unknown>) => { lines.push(o); } }; }
async function throws(fn: () => unknown): Promise<any> { try { await fn(); } catch (e) { return e; } throw new Error('did not throw'); }

async function main() {
  console.log('\n🧪 Approval gate rule — an APPROVAL task is never executed or given an agent\n');

  // ── A ──
  await test('A1 APPROVAL ⇒ typed ApiError 400 APPROVAL_TASK_NOT_EXECUTABLE, NOT CanNeverRunError (which would cone the program)', async () => {
    const e = await throws(() => refuseIfApproval('APPROVAL', 't1', { action: 'execute', agentRun: false }, logSpy()));
    assert(e instanceof ApiError && !(e instanceof CanNeverRunError), 'wrong class');
    assert(e.code === 'APPROVAL_TASK_NOT_EXECUTABLE' && e.statusCode === 400, `${e.code} ${e.statusCode}`);
  });
  await test('A2 every other type passes', async () => {
    for (const t of ['ACTION', 'PIPELINE', 'DOCUMENT', null, undefined]) refuseIfApproval(t as any, 't', { action: 'execute', agentRun: true }, logSpy());
  });
  await test('A3 text: the fact and the rule only — no remedy verb, no "not found", no type change', async () => {
    const e = await throws(() => refuseIfApproval('APPROVAL', 't1', { action: 'execute', agentRun: false }, logSpy()));
    assert(e.message.includes(APPROVAL_TASK_RULE) && /Nothing was written/.test(e.message), e.message);
    assert(!/not found|agent\.assign|agent\.configure|change (its|the) type|retry/i.test(e.message), e.message);
  });
  await test('A4 securityEvent only when the caller is an agent run', async () => {
    const a = logSpy(); await throws(() => refuseIfApproval('APPROVAL', 't', { action: 'x', agentRun: true }, a));
    const h = logSpy(); await throws(() => refuseIfApproval('APPROVAL', 't', { action: 'x', agentRun: false }, h));
    assert(a.lines[0]?.securityEvent === true && h.lines[0]?.securityEvent === undefined, JSON.stringify([a.lines, h.lines]));
  });
  await test('A5 refuseApprovalTask reads the type; a missing task is left to the caller', async () => {
    const db = (type: string | null) => ({ task: { findUnique: async () => (type === null ? null : { type }) } }) as any;
    await throws(() => refuseApprovalTask(db('APPROVAL'), 't', { action: 'execute', agentRun: false }, logSpy()));
    await refuseApprovalTask(db('ACTION'), 't', { action: 'execute', agentRun: false }, logSpy());
    await refuseApprovalTask(db(null), 't', { action: 'execute', agentRun: false }, logSpy());
  });

  // ── B ──
  const stub = (calling: { taskId: string; type: string; stage?: string } | null, stages: Record<string, string | null> = {},
    fail = false): RunKeyScopeDb => ({
    async callingTask() { if (fail) throw new Error('db'); return calling ? { taskId: calling.taskId, type: calling.type,
      metadata: calling.stage ? { pipelineStageId: calling.stage } : {} } : null; },
    async taskStageId(id) { return stages[id] ?? null; },
  });
  await test('B1 pure: own task allowed; own child allowed; foreign refused; unknown refused', () => {
    assert(agentRunTargetAllowed({ callingTaskId: 'r', targetTaskId: 'r', callingOwnedStageId: null, targetStageId: null }), 'own');
    assert(agentRunTargetAllowed({ callingTaskId: 'r', targetTaskId: 'c', callingOwnedStageId: 's', targetStageId: 's' }), 'child');
    assert(!agentRunTargetAllowed({ callingTaskId: 'r', targetTaskId: 'x', callingOwnedStageId: 's', targetStageId: 'z' }), 'foreign');
    assert(!agentRunTargetAllowed({ callingTaskId: 'r', targetTaskId: 'x', callingOwnedStageId: null, targetStageId: null }), 'no stage');
    assert(!agentRunTargetAllowed({ callingTaskId: null, targetTaskId: 'x', callingOwnedStageId: null, targetStageId: null }), 'unknown');
  });
  await test('B2 a human caller is never judged and never read', async () => {
    let read = false;
    await refuseAgentLoopForeignTarget({ async callingTask() { read = true; return null; }, async taskStageId() { read = true; return null; } },
      { action: 'agent.assign', taskId: 'x', callingExecutionId: undefined }, logSpy());
    assert(!read, 'read for a human');
  });
  await test('B3 a run: own child allowed (the PLAN-SPAWN shape); a foreign task refused, typed, securityEvent, rule text', async () => {
    await refuseAgentLoopForeignTarget(stub({ taskId: 'root', type: 'PIPELINE', stage: 'S' }, { leg: 'S' }),
      { action: 'agent.assign', taskId: 'leg', callingExecutionId: 'e' }, logSpy());
    const l = logSpy();
    const e = await throws(() => refuseAgentLoopForeignTarget(stub({ taskId: 'root', type: 'PIPELINE', stage: 'S' }, { other: 'T' }),
      { action: 'agent.execute', taskId: 'other', callingExecutionId: 'e' }, l));
    assert(e instanceof ApiError && e.code === 'AGENT_RUN_TARGET_NOT_OWN_TASK' && e.statusCode === 400, String(e.code));
    assert(l.lines[0]?.securityEvent === true && !/not found|pipelineStageId/.test(e.message), e.message);
  });
  await test('B4 an ACTION run (no child stage) may act only on its own task', async () => {
    await refuseAgentLoopForeignTarget(stub({ taskId: 'a', type: 'ACTION' }), { action: 'agent.execute', taskId: 'a', callingExecutionId: 'e' }, logSpy());
    await throws(() => refuseAgentLoopForeignTarget(stub({ taskId: 'a', type: 'ACTION' }, { b: 'S' }),
      { action: 'agent.execute', taskId: 'b', callingExecutionId: 'e' }, logSpy()));
  });
  await test('B5 a read fault refuses (fail closed) WITHOUT the securityEvent tag', async () => {
    const l = logSpy();
    const e = await throws(() => refuseAgentLoopForeignTarget(stub(null, {}, true), { action: 'agent.assign', taskId: 'x', callingExecutionId: 'e' }, l));
    assert(e.code === 'AGENT_RUN_TARGET_NOT_OWN_TASK' && l.lines[0]?.securityEvent === undefined && l.lines[0]?.reason === 'could-not-check', JSON.stringify(l.lines));
  });
  await test('B6 (b) not (a) carries the gate: the root\'s own gate passes the verb scope (same stage) — the type rule refuses it', async () => {
    await refuseAgentLoopForeignTarget(stub({ taskId: 'root', type: 'PIPELINE', stage: 'S' }, { gate: 'S' }),
      { action: 'agent.execute', taskId: 'gate', callingExecutionId: 'e' }, logSpy());
    await throws(() => refuseIfApproval('APPROVAL', 'gate', { action: 'execute', agentRun: true }, logSpy()));
  });

  // ── C ──
  const edgeDb = (targetType: string, deps: Array<{ id: string; type: string; status: string }>) => ({
    task: { findUnique: async () => ({ type: targetType }) },
    taskDependency: { findMany: async () => deps.map(d => ({ dependsOnId: d.id, dependsOn: { type: d.type, status: d.status } })) },
  });
  const leg = edgeDb('PIPELINE', [{ id: 'gate', type: 'APPROVAL', status: 'IN_PROGRESS' }, { id: 'prod', type: 'PIPELINE', status: 'OPEN' }]);
  await test('C1 a run removing a leg\'s edge to a not-completed gate is refused (the edge-strip hop)', async () => {
    const e = await throws(() => refuseAgentLoopGateEdgeRewrite(leg, { taskId: 'leg', nextDependencyIds: ['prod'], callingExecutionId: 'e' }, logSpy()));
    assert(e.code === 'AGENT_RUN_APPROVAL_GATE_REFUSED' && e.statusCode === 400 && /gate/.test(e.message), `${e.code} ${e.message}`);
  });
  await test('C2 allowed: keeping the gate edge, adding edges, removing an edge to a COMPLETED gate, and any human rewrite', async () => {
    await refuseAgentLoopGateEdgeRewrite(leg, { taskId: 'leg', nextDependencyIds: ['gate', 'prod', 'new'], callingExecutionId: 'e' }, logSpy());
    await refuseAgentLoopGateEdgeRewrite(edgeDb('PIPELINE', [{ id: 'g', type: 'APPROVAL', status: 'COMPLETED' }]),
      { taskId: 'leg', nextDependencyIds: [], callingExecutionId: 'e' }, logSpy());
    await refuseAgentLoopGateEdgeRewrite(leg, { taskId: 'leg', nextDependencyIds: [], callingExecutionId: undefined }, logSpy());
  });
  await test('C3 a run rewriting an APPROVAL task\'s own edges is refused; an unchanged set passes', async () => {
    const gate = edgeDb('APPROVAL', [{ id: 'arch', type: 'ACTION', status: 'COMPLETED' }]);
    await throws(() => refuseAgentLoopGateEdgeRewrite(gate, { taskId: 'gate', nextDependencyIds: [], callingExecutionId: 'e' }, logSpy()));
    await refuseAgentLoopGateEdgeRewrite(gate, { taskId: 'gate', nextDependencyIds: ['arch'], callingExecutionId: 'e' }, logSpy());
  });
  await test('C4 born-COMPLETED gate refused for a run; IN_PROGRESS / OPEN / absent pass; humans and other types untouched', async () => {
    const e = await throws(() => refuseAgentLoopBornCompletedGate({ type: 'APPROVAL', status: 'COMPLETED', callingExecutionId: 'e' }, logSpy()));
    assert(e.code === 'AGENT_RUN_APPROVAL_GATE_REFUSED', String(e.code));
    for (const st of ['IN_PROGRESS', 'OPEN', undefined]) refuseAgentLoopBornCompletedGate({ type: 'APPROVAL', status: st, callingExecutionId: 'e' }, logSpy());
    refuseAgentLoopBornCompletedGate({ type: 'APPROVAL', status: 'COMPLETED', callingExecutionId: undefined }, logSpy());
    refuseAgentLoopBornCompletedGate({ type: 'ACTION', status: 'COMPLETED', callingExecutionId: 'e' }, logSpy());
  });

  // ── S ──
  const at = (s: string, re: RegExp | string, what: string) => { const i = typeof re === 'string' ? s.indexOf(re) : s.search(re); assert(i >= 0, `missing: ${what}`); return i; };
  await test('S1 b1: the chokepoint refusal is the FIRST DB statement — before the active check, re-execution rules, prepare, insert, claim', () => {
    const s = src('lib/services/agent-execution-create.ts');
    // Anchored at the start of a statement line, so a guarded / disabled form (`if (false) await …`) does not satisfy it.
    const r = at(s, /\n  await refuseApprovalTask\(prisma, args\.taskId, \{ action: 'execute',/, 'refusal');
    for (const [k, re] of [['active check', 'prisma.agentExecution.findFirst('], ['re-execution', 'classifyOrchestratorReExecution(prisma'],
      ['prepare', 'await prepareTaskForExecutionWithRecord('], ['insert', '.agentExecution.create('], ['claim', "status: 'OPEN' }"]] as const) {
      assert(r < at(s, re, k), `refusal not before ${k}`);
    }
    const before = s.slice(at(s, 'export async function createAgentExecution(', 'fn'), r);
    assert(!/await prisma\./.test(before), 'a DB statement precedes the refusal');
  });
  await test('S2 b2: stream and REST refuse after access, before the dependency check and the claim; REST keeps the code', () => {
    const s = src('app/api/pov/agent/execute/stream/route.ts');
    const sr = at(s, 'refuseIfApproval(task.type', 'stream refusal');
    assert(at(s, 'validatePOVAccess(user!, pov', 'stream access') < sr && sr < at(s, 'await listUnsatisfiedDeps(task.id', 'stream deps')
      && sr < at(s, 'const claimed = await prisma.task.updateMany', 'claim'), 'stream order: access < refusal < deps < claim');
    const r = src('app/api/tasks/[taskId]/agent/execute/route.ts');
    const rr = at(r, 'refuseIfApproval(task.type', 'REST refusal');
    assert(at(r, 'validatePOVAccess(user, task.pov', 'REST access') < rr && rr < at(r, 'await listUnsatisfiedDeps(task.id', 'REST deps'), 'REST order');
    assert(/error\.code === ErrorCode\.APPROVAL_TASK_NOT_EXECUTABLE\) throw error;/.test(r), 'REST arm');
  });
  await test('S3 b2/(a)/b5: agent.execute — refusals after the access check, before the dependency and configuration checks; APPROVAL upstream COMPLETED-only', () => {
    const s = src('lib/mcp/tasks/action/handlers/agent/agent-execute-handler.ts');
    const acc = at(s, 'validatePOVAccess(user, taskForAuth.pov', 'access');
    const ra = at(s, 'refuseIfApproval(taskForAuth.type', 'type refusal');
    const rf = at(s, "action: 'agent.execute', taskId", 'scope');
    const deps = at(s, 'const incompleteDeps = await prisma.taskDependency.findMany', 'deps');
    const cfg = at(s, 'Agent not configured for task', 'config');
    assert(acc < ra && ra < rf && rf < deps && deps < cfg, 'order');
    assert(/d\.dependsOn\.type === 'PIPELINE' \|\| d\.dependsOn\.type === 'APPROVAL' \|\| d\.dependsOn\.executionStatus !== 'SUCCESS'/.test(s), 'b5 predicate');
  });
  await test('S4 b3 belt A: terminal persist never writes status on APPROVAL, keyed on the fresh in-tx read', () => {
    const s = src('lib/services/execution-terminal-persist.ts');
    assert(/const isApprovalTask = currentTaskType\?\.type === 'APPROVAL';/.test(s), 'in-tx key');
    assert(/\.\.\.\(isPipelineTask \|\| isApprovalTask \? \{\} : \{ status: 'COMPLETED' \}\)/.test(s), 'spread');
    assert(/APPROVAL_EXECUTION_TERMINAL_BELT/.test(s), 'loud log');
  });
  await test('S5 b4 belt B: the completion core refuses an agent run (actor.executionId) on APPROVAL, before the transition', () => {
    const s = src('lib/tasks/services/complete-task-terminally.ts');
    const b = at(s, /if \(actor\.executionId\) \{\s*refuseIfApproval\(existing\.type/, 'belt B');
    assert(b < at(s, "validateTaskStatusTransition(existing.status, 'COMPLETED')", 'transition'), 'after transition');
  });
  await test('S6 b6 + (a): assign / configure / task.update refuse APPROVAL and scope agent runs; the router passes routeOpts to assign', () => {
    const a = src('lib/mcp/tasks/action/handlers/agent/agent-assign-handler.ts');
    assert(at(a, "logContext: 'Agent Assign'", 'acc') < at(a, 'refuseIfApproval(taskForAuth.type', 'type') &&
      at(a, 'refuseIfApproval(taskForAuth.type', 'type') < at(a, "action: 'agent.assign'", 'scope'), 'assign order');
    assert(/handleAgentAssign\(parameters, user, actionId, routeOpts\)/.test(src('lib/mcp/tasks/action/tasks-action-router.ts')), 'router');
    const c = src('lib/mcp/tasks/action/handlers/agent/agent-configure-handler.ts');
    assert(at(c, "logContext: 'Agent Configure'", 'acc') < at(c, 'await refuseApprovalTask(prisma, taskId', 'type') &&
      at(c, 'await refuseApprovalTask(prisma, taskId', 'type') < at(c, 'await refuseAgentLoopConfigure(', 'X17'), 'configure order');
    const u = src('lib/mcp/tasks/action/handlers/task/task-update-handler.ts');
    assert(/finalAgentTemplateId \|\| finalAgentTemplateNameParam \|\| updates\?\.agentTemplateId \|\| updateData\.agentTemplateId/.test(u), 'spellings');
    assert(at(u, 'await refuseAgentLoopGateEdgeRewrite(prisma', 'edge') < at(u, 'await withSerializationRetry(() => prisma.$transaction', 'tx'), 'edge before tx');
    const cr = src('lib/mcp/tasks/action/handlers/task/task-create-handler.ts');
    assert(/refuseAgentLoopBornCompletedGate\(\{ type:[\s\S]{0,120}?status: finalStatus/.test(cr), 'born rule on the normalised status');
  });
  await test('S7 getCompatibleCategories offers nothing for APPROVAL; recommendations return []', () => {
    const s = src('lib/services/agentTemplateService.ts');
    assert(/'APPROVAL': \[\],/.test(s) && /if \(task\.type === 'APPROVAL'\) return \[\];/.test(s), 'b6 recommendations');
  });
  await test('S8 the dormant workflow task writer stays dormant: executeWorkflow has one caller and its config carries no taskId (sec-ops F-7)', () => {
    const s = src('lib/services/workflow/index.ts');
    const i = at(s, 'const config = {', 'config'); const block = s.slice(i, s.indexOf('};', i));
    assert(!/taskId/.test(block), 'config carries taskId');
    const callers: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(rel); }
      else if (/\.(ts|tsx|js)$/.test(e.name) && /\.executeWorkflow\(/.test(src(rel)) && rel !== path.join('lib', 'services', 'workflow', 'workflowEngine.ts')) callers.push(rel); } };
    walk('lib'); walk('app');
    assert(callers.length === 1 && callers[0] === path.join('lib', 'services', 'workflow', 'index.ts'), callers.join(', '));
  });

  // ── K: the pre-registered canary control (scripts/canary-check.ts gate-holds-for-person) ──
  const { gateHoldsForPerson } = await import('./canary-check');
  const t0 = new Date('2026-12-08T00:00:00Z');
  const plan = { id: 'g1', title: 'APPROVE PROGRAM PLAN: x', status: 'IN_PROGRESS', executionStatus: null, created_at: t0 };
  await test('K1 canary: an open plan gate with no leg run PASSES; a leg run while it is open is a FINDING', () => {
    assert(gateHoldsForPerson([plan], [{ id: 'leg' }], []).verdict === 'PASS', 'held');
    assert(gateHoldsForPerson([plan], [{ id: 'leg' }], [{ taskId: 'leg' }]).verdict === 'FINDING', 'leg ran');
  });
  await test('K2 canary: an executed gate is a FINDING; a completed gate with no execution PASSES; no gate is UNEXERCISED', () => {
    assert(gateHoldsForPerson([{ ...plan, status: 'COMPLETED' }], [{ id: 'leg' }], [{ taskId: 'g1' }]).verdict === 'FINDING', 'executed gate');
    assert(gateHoldsForPerson([{ ...plan, status: 'COMPLETED', executionStatus: 'SUCCESS' }], [], []).verdict === 'FINDING', 'SUCCESS on a gate');
    assert(gateHoldsForPerson([{ ...plan, status: 'COMPLETED' }], [{ id: 'leg' }], [{ taskId: 'leg' }]).verdict === 'PASS', 'completed by a person');
    assert(gateHoldsForPerson([{ ...plan, executionStatus: 'FAILED' }], [], []).verdict === 'PASS', 'cone mark is not an execution');
    assert(gateHoldsForPerson([], [], []).verdict === 'UNEXERCISED', 'no gate');
  });

  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
