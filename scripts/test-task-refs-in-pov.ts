#!/usr/bin/env ts-node
/**
 * TASK-BODY-IDS-POV-UNBOUND (2026-12-07): every task write ties the ids it takes from the body (phase, stage, parent, dependencies)
 * to the task's own PoV. No database: the guard is driven with a stub; the write sites are checked by source.
 *
 *   G1–G6  assertTaskRefsInPov: each field refused when outside the PoV, passes inside; no refs ⇒ no query; null PoV refused.
 *   S1     every write site calls the guard BEFORE its write (TaskService create/update, POST /api/tasks, bulk, MCP create/update).
 *   S2     TaskService.updateTask refuses moving a task to another PoV.
 *   S3     bulk/move has no opt-out of the PoV check.
 */
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://stub:stub@localhost:5432/stub?sslmode=disable';
}
import * as fs from 'fs';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const g = require('@/lib/tasks/helpers/task-refs-in-pov') as typeof import('@/lib/tasks/helpers/task-refs-in-pov');

let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// Stub world: PoV A owns phase PA (stage SA) and tasks TA1, TA2; PoV B owns phase PB (stage SB) and task TB.
const PHASES: Record<string, string> = { PA: 'A', PA2: 'A', PB: 'B' };
const STAGES: Record<string, { phaseId: string; pov: string }> = { SA: { phaseId: 'PA', pov: 'A' }, SA2: { phaseId: 'PA2', pov: 'A' }, SB: { phaseId: 'PB', pov: 'B' } };
const TASKS: Record<string, string> = { TA1: 'A', TA2: 'A', TB: 'B' };
function stub() {
  const calls = { n: 0 };
  const client: any = {
    phase: { findFirst: async ({ where }: any) => { calls.n++; return PHASES[where.id] === where.povId ? { id: where.id } : null; } },
    stage: { findFirst: async ({ where }: any) => { calls.n++; const s = STAGES[where.id]; return s && s.pov === where.phase.povId ? { phaseId: s.phaseId } : null; } },
    task: {
      findFirst: async ({ where }: any) => { calls.n++; return TASKS[where.id] === where.povId ? { id: where.id } : null; },
      count: async ({ where }: any) => { calls.n++; return (where.id.in as string[]).filter((id) => TASKS[id] === where.povId).length; },
    },
  };
  return { client, calls };
}
async function outcome(p: Promise<unknown>) { try { await p; return null; } catch (e) { return e as any; } }
async function refused(refs: any, pov: any = 'A') { const { client } = stub(); return outcome(g.assertTaskRefsInPov(client, pov, refs)); }

(async () => {
  console.log('\n🧪 TASK-BODY-IDS-POV-UNBOUND — task writes tie body ids to the task\'s PoV\n');

  await test('G1 in-PoV refs pass (phase, stage in that phase, parent, dependencies with duplicates)', async () => {
    assert(!(await refused({ phaseId: 'PA', stageId: 'SA', parentTaskId: 'TA1', dependencyIds: ['TA1', 'TA2', 'TA1'] })), 'refused in-PoV refs');
  });
  await test('G2 each foreign ref is refused with a typed 404 naming only the FIELD', async () => {
    for (const [field, refs] of [['phaseId', { phaseId: 'PB' }], ['stageId', { stageId: 'SB' }], ['parentTaskId', { parentTaskId: 'TB' }], ['dependencyIds', { dependencyIds: ['TA1', 'TB'] }]] as const) {
      const e = await refused(refs);
      assert(e?.statusCode === 404 && e.details?.field === field && e.details?.code === 'TASK_REF_NOT_IN_POV', `${field}: ${e?.statusCode} ${e?.message}`);
      assert(!/TB|PB|SB/.test(e.message), `${field}: foreign id echoed: ${e.message}`);
    }
  });
  await test('G3 same-PoV stage vs an explicit phase: mismatch is a distinct 400; a stage alone resolves its own phase (owner Q2)', async () => {
    const e1 = await refused({ phaseId: 'PA', stageId: 'SA2' });
    assert(e1?.statusCode === 400 && e1.details?.code === 'STAGE_NOT_IN_PHASE', `explicit mismatch: ${e1?.statusCode} ${e1?.details?.code}`);
    const e2 = await refused({ stageId: 'SA2', effectivePhaseId: 'PA' });
    assert(e2?.statusCode === 400 && e2.details?.code === 'STAGE_NOT_IN_PHASE', 'effective-phase mismatch');
    const { client } = stub();
    const r = await g.assertTaskRefsInPov(client, 'A', { stageId: 'SA2' });
    assert(r.stagePhaseId === 'PA2', `stage alone should resolve its phase: ${JSON.stringify(r)}`);
    const e3 = await refused({ stageId: 'SB' });
    assert(e3?.statusCode === 404 && e3.details?.code === 'TASK_REF_NOT_IN_POV', 'a foreign stage is still a 404');
  });
  await test('G4 no refs ⇒ no query; null/empty values are not checked (clearing is allowed)', async () => {
    const { client, calls } = stub();
    await g.assertTaskRefsInPov(client, 'A', { phaseId: null, stageId: '', parentTaskId: undefined, dependencyIds: [] });
    assert(calls.n === 0, `queries: ${calls.n}`);
  });
  await test('G5 a ref with no PoV to tie it to is refused', async () => {
    assert((await refused({ phaseId: 'PA' }, null))?.details?.field === 'povId', 'null PoV');
  });
  await test('G6 malformed dependencyIds (non-string, empty string) are refused', async () => {
    assert((await refused({ dependencyIds: ['TA1', 5] }))?.details?.field === 'dependencyIds', 'number');
    assert((await refused({ dependencyIds: [''] }))?.details?.field === 'dependencyIds', 'empty');
  });

  await test('S1 every task write site calls the guard before its write', () => {
    const sites: Array<[string, RegExp, RegExp]> = [
      ['lib/tasks/services/task.ts (create)', /await assertTaskRefsInPov\(prisma, data\.povId, \{/, /tx\.task\.create\(\{/],
      ['lib/tasks/services/task.ts (update)', /await assertTaskRefsInPov\(prisma, cur\.povId, \{\s*\.\.\.refsOrPov/, /if \(data\.status === 'COMPLETED'\) \{/],
      ['lib/tasks/handlers/post.ts', /await assertTaskRefsInPov\(prisma, validated\.povId, \{/, /prisma\.task\.create\(\{/],
      ['lib/services/taskBulkService.ts', /await assertTaskRefsInPov\(prisma, povId, refs\);/, /const batches = this\.createBatches\(validTaskIds, batchSize\);/],
      ['lib/mcp/tasks/action/handlers/task/task-create-handler.ts', /await assertTaskRefsInPov\(prisma, povId, \{ phaseId: finalPhaseId, dependencyIds \}\);/, /checkDependencyCycle\(PLACEHOLDER/],
      ['lib/mcp/tasks/action/handlers/task/task-update-handler.ts', /await assertTaskRefsInPov\(prisma, taskForAuth\.pov\.id, \{ dependencyIds \}\);/, /await withSerializationRetry\(\(\) => prisma\.\$transaction\(/],
    ];
    for (const [label, call, write] of sites) {
      const file = label.split(' ')[0];
      const src = code(file);
      const iCall = src.search(call), iWrite = src.search(write);
      assert(iCall >= 0 && iWrite >= 0 && iCall < iWrite, `${label}: call ${iCall}, write ${iWrite}`);
    }
  });
  await test('S4 updateTask (owner Q2): changed stage + no phase ⇒ moves to the stage\'s phase; unchanged stage ⇒ PoV check only; phaseId written by assembleUpdateData', () => {
    const src = code('lib/tasks/services/task.ts');
    assert(/const stageChanged = !!data\.stageId && data\.stageId !== cur\.stageId;/.test(src), 'stageChanged');
    assert(/effectivePhaseId: stageChanged && data\.phaseId \? data\.phaseId : undefined,/.test(src), 'phase match only for a changed stage with an explicit phase');
    assert(/if \(stageChanged && !data\.phaseId && stagePhaseId && stagePhaseId !== cur\.phaseId\) \{\s*data = \{ \.\.\.data, phaseId: stagePhaseId \};/.test(src), 'move to the stage phase');
    assert(/\.\.\.\(taskData\.phaseId && \{ phaseId: taskData\.phaseId \}\),/.test(src), 'phaseId written');
  });
  await test('S2 TaskService.updateTask refuses moving a task to another PoV', () => {
    const src = code('lib/tasks/services/task.ts');
    assert(/if \(data\.povId !== undefined && data\.povId !== null && data\.povId !== cur\.povId\) \{\s*throw new ApiError\(ErrorCode\.NOT_FOUND, 'povId not found in this PoV'/.test(src), 'povId change not refused');
  });
  await test('S3 bulk/move has no opt-out of the PoV check', () => {
    const src = code('app/api/tasks/bulk/move/route.ts');
    assert(!/validatePovConsistency !== false/.test(src), 'opt-out still honoured');
  });

  await test('S5 a harness child-stage pointer is tied to the task\'s own project before the platform writes to that stage', () => {
    const src = code('lib/mcp/tasks/action/handlers/task/task-update-handler.ts');
    const guard = src.indexOf('await assertTaskRefsInPov(tx, taskPovId, { stageId: newPipelineStageId });');
    const read1 = src.indexOf('stageBeforeBackPointer = await tx.stage.findUnique('); const write = src.indexOf('await tx.stage.update(');
    assert(guard > 0 && guard < read1 && read1 < write, `guard ${guard}, read ${read1}, write ${write}`);
  });

  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
