#!/usr/bin/env ts-node
/**
 * PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): every route under /api/pov/[povId]/phase/[phaseId]/** checks access on the URL's
 * POV, so each must also tie the URL's phase (and any task / dependency target it touches) to that POV before reading or writing.
 * No database: the helper is driven with a stub; the routes are checked by source.
 *
 *   H1  assertPhaseInPov: 404 PHASE_NOT_IN_POV on a mismatch, passes on a match, and queries by BOTH ids.
 *   H2  the four handlers in lib/tasks/handlers/task.ts call it after their POV access check and before any phase-keyed read/write.
 *   H3  the two task routes map a typed < 500 ApiError to its status (the mismatch is a 404, not a 500).
 *   H4  every route file in the tree is CLASSIFIED and its classification is proven by source. A new route fails until classified.
 */
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://stub:stub@localhost:5432/stub?sslmode=disable';
}
import * as fs from 'fs';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertPhaseInPov, PHASE_NOT_IN_POV_MESSAGE } = require('@/lib/tasks/helpers/phase-in-pov') as typeof import('@/lib/tasks/helpers/phase-in-pov');

let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

(async () => {
  console.log('\n🧪 PHASE-TASK-ROUTE-POV-UNBOUND — phase routes tie the phase to the URL PoV\n');

  await test('H1 assertPhaseInPov: mismatch → typed 404 PHASE_NOT_IN_POV; match → passes; queries by id AND povId', async () => {
    const seen: any[] = [];
    const client = (row: unknown) => ({ phase: { findFirst: async (a: any) => { seen.push(a); return row; } } }) as any;
    let err: any = null;
    try { await assertPhaseInPov(client(null), 'povA', 'phaseX'); } catch (e) { err = e; }
    assert(err?.statusCode === 404 && err.message === PHASE_NOT_IN_POV_MESSAGE && err.details?.code === 'PHASE_NOT_IN_POV', `mismatch: ${err?.statusCode} ${err?.message}`);
    await assertPhaseInPov(client({ id: 'phaseX' }), 'povA', 'phaseX');
    assert(seen.every(a => a.where?.id === 'phaseX' && a.where?.povId === 'povA'), `where: ${JSON.stringify(seen.map(a => a.where))}`);
  });

  await test('H2 each task handler calls assertPhaseInPov after its access check and before any phase/task read or write', () => {
    const src = stripComments(read('lib/tasks/handlers/task.ts'));
    const fns = ['createTaskHandler', 'updateTaskHandler', 'getTaskHandler', 'getPhaseTasksHandler'];
    for (let k = 0; k < fns.length; k++) {
      const start = src.indexOf(`export async function ${fns[k]}(`);
      const end = k + 1 < fns.length ? src.indexOf(`export async function ${fns[k + 1]}(`) : src.length;
      assert(start >= 0 && end > start, `${fns[k]} not found`);
      const body = src.slice(start, end);
      const iAccess = body.indexOf('validatePOVAccess(');
      const iAssert = body.indexOf('await assertPhaseInPov(prisma, povId, phaseId);');
      const iFirstUse = Math.min(...['TaskService.', 'prisma.task', 'prisma.$transaction'].map(t => body.indexOf(t)).filter(i => i >= 0));
      assert(iAccess > 0 && iAssert > iAccess && iAssert < iFirstUse, `${fns[k]}: access ${iAccess}, assert ${iAssert}, first use ${iFirstUse}`);
    }
  });

  await test('H3 both task routes map a typed < 500 ApiError to its own status before the generic 500', () => {
    for (const f of ['app/api/pov/[povId]/phase/[phaseId]/task/route.ts', 'app/api/pov/[povId]/phase/[phaseId]/task/[taskId]/route.ts']) {
      const src = read(f);
      const n = (src.match(/if \(error instanceof ApiError && error\.statusCode < 500\) \{\s*return NextResponse\.json\(\{ error: error\.message, code: error\.code \}, \{ status: error\.statusCode \}\);/g) || []).length;
      assert(n === 2, `${f}: ${n} mapped catches (expect 2)`);
    }
  });

  // H4 — the classification. Each entry's proof is a source pattern that must hold.
  const BASE = 'app/api/pov/[povId]/phase/[phaseId]';
  const PHASE_WHERE = /phase\.findUnique\(\{\s*where: \{\s*id: phaseId,\s*povId: (povId|params\.povId),?\s*\}/;
  const CLASS: Record<string, { how: string; proof: (s: string) => boolean }> = {
    'route.ts': { how: 'inline phase.povId check (×3)', proof: s => (s.match(/phase\.povId !== params\.povId/g) || []).length === 3 },
    'pipeline-context/route.ts': { how: 'task looked up by {id, povId, phaseId}', proof: s => /where: \{ id: taskId!, povId, phaseId \}/.test(s) },
    // Per METHOD, not per file (review C-1: the file passed on POST's tie while PUT and DELETE had none).
    'stage/route.ts': { how: 'POST phase where {id, povId}; PUT + DELETE phase findFirst {id, povId}', proof: s => PHASE_WHERE.test(s)
      && (s.match(/prisma\.phase\.findFirst\(\{ where: \{ id: phaseId, povId \}/g) || []).length === 2
      && s.indexOf('phase.findFirst', s.indexOf('export async function PUT(')) < s.indexOf('stage.update(')
      && s.indexOf('phase.findFirst', s.indexOf('export async function DELETE(')) < s.indexOf('stage.delete(') },
    'stages/route.ts': { how: 'phase where {id, povId}', proof: s => PHASE_WHERE.test(s) },
    'stages/reorder/route.ts': { how: 'phase where {id, povId}', proof: s => PHASE_WHERE.test(s) },
    'stage/[stageId]/task/route.ts': { how: 'phase where {id, povId}', proof: s => PHASE_WHERE.test(s) },
    'stage/[stageId]/tasks/route.ts': { how: 'phase where {id, povId}', proof: s => PHASE_WHERE.test(s) },
    'task/[taskId]/move/route.ts': { how: 'phase where {id, povId}', proof: s => PHASE_WHERE.test(s) },
    'task/route.ts': { how: 'delegates to the task handlers (H2)', proof: s => /createTaskHandler\(req, params\.povId, params\.phaseId/.test(s) && /getPhaseTasksHandler\(req, params\.povId, params\.phaseId\)/.test(s) },
    'task/[taskId]/route.ts': { how: 'delegates to the task handlers (H2)', proof: s => /getTaskHandler\(req, params\.povId, params\.phaseId, params\.taskId\)/.test(s) && /updateTaskHandler\(req, params\.povId, params\.phaseId, params\.taskId, data\)/.test(s) },
    'task/reorder/route.ts': { how: 'phase.povId compared; task writes scoped to the phase', proof: s => /if \(!phase \|\| phase\.povId !== params\.povId\)/.test(s) && /where: \{\s*id: taskId,\s*phaseId,\s*\}/.test(s) },
    'task/[taskId]/dependencies/route.ts': {
      how: 'GET task by {id, phaseId, povId}; PUT/POST/DELETE phase where {id, povId} + task-in-phase; targets in this PoV; DELETE scoped to this task',
      proof: s => /where: \{ id: params\.taskId, phaseId: params\.phaseId, povId: params\.povId \}/.test(s)
        && (s.match(/prisma\.phase\.findFirst\(\{ where: \{ id: params\.phaseId, povId: params\.povId \}/g) || []).length === 3
        && (s.match(/task\.phaseId !== params\.phaseId/g) || []).length === 3
        && /taskDependency\.deleteMany\(\{\s*where: \{ id: dependencyId, taskId: params\.taskId \}/.test(s)
        && !/taskDependency\.delete\(\{/.test(s)
        && /prisma\.task\.count\(\{ where: \{ id: \{ in: dependencyIds \}, povId: params\.povId \} \}\)/.test(s)
        && /if \(!dependencyTask \|\| dependencyTask\.povId !== params\.povId\)/.test(s),
    },
    'task/available-assignees/route.ts': { how: 'phase id unused by the handler (assignees are PoV-scoped)', proof: () => {
      const h = stripComments(read('lib/tasks/handlers/assignee.ts'));
      return (h.match(/\bphaseId\b/g) || []).length === 1; // the parameter declaration only
    } },
  };
  await test('H4 every route under phase/[phaseId] is classified, and each classification holds in source', () => {
    const found: string[] = [];
    const walk = (dir: string) => { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name); if (e.isDirectory()) walk(rel); else if (e.name === 'route.ts') found.push(path.relative(BASE, rel)); } };
    walk(BASE);
    const unclassified = found.filter(f => !CLASS[f]);
    const gone = Object.keys(CLASS).filter(f => !found.includes(f));
    assert(unclassified.length === 0, `unclassified route(s) — classify how each ties the phase to the PoV: ${unclassified.join(', ')}`);
    assert(gone.length === 0, `classified route(s) no longer exist: ${gone.join(', ')}`);
    const broken = found.filter(f => !CLASS[f].proof(read(path.join(BASE, f)))).map(f => `${f} (${CLASS[f].how})`);
    assert(broken.length === 0, `classification proof failed: ${broken.join(' | ')}`);
  });

  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
