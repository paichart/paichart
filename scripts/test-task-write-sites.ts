#!/usr/bin/env ts-node
/**
 * POV-EDITOR-SAVE-UNBOUND (2026-12-07): EVERY file that writes a task, a stage or a dependency edge (ORM, raw SQL or nested relation
 * write) is classified by how it keeps the
 * ids it writes inside the caller's PoV. A new write site fails here until it is classified — that is the pin the earlier fixes lacked
 * (each pinned only the sites it fixed, so the POV editor's save was missed twice). No database; source only.
 *
 * Categories:
 *   refs-guard     calls assertTaskRefsInPov (lib/tasks/helpers/task-refs-in-pov.ts) on the ids it takes from the client — PROVEN by source.
 *   phase-in-pov   a /api/pov/[povId]/phase/[phaseId]/… route that ties phase/task/stage to the URL PoV (classified per method in
 *                  test:phase-in-pov H4) — PROVEN by source.
 *   same-task      writes fields of ONE task the caller was access-checked on (write), keyed by that task's id; takes no foreign
 *                  phase/stage/parent/dependency id from the client. Reviewed 2026-12-07 (REVIEW-sec-ops.md "every other write site").
 *   platform       a platform writer: ids come from server state (execution, completion, reactors, migrations, template expansion into
 *                  the PoV being created), not from a client body. Reviewed 2026-12-07.
 */
import * as fs from 'fs';
import * as path from 'path';

let passed = 0; const failed: string[] = [];
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const WRITE = /\.(task|stage|taskDependency)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/;
// Sec-ops F-B (2026-12-07): writes the ORM regex cannot see — raw SQL (incl. $queryRaw … UPDATE … RETURNING) and nested relation writes.
const RAW = /\$(executeRaw|executeRawUnsafe|queryRaw|queryRawUnsafe)\b[\s\S]{0,600}?\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+"?(tasks|stages|task_dependencies)"?\b/i;
const NESTED = /\b(tasks|stages|dependencies|dependents)\s*:\s*\{\s*(create|createMany|connect|update|updateMany|upsert|set|delete|deleteMany)\b/;
const isWriter = (src: string) => WRITE.test(src) || RAW.test(src) || NESTED.test(src);
const REFS_GUARD = /await assertTaskRefsInPov\(/;
const PHASE_TIE = /assertPhaseInPov\(|phase\.findFirst\(\{ where: \{ id: (params\.)?phaseId, povId|where: \{\s*id: phaseId,\s*povId|phase\.povId !== params\.povId|povId: params\.povId|where: \{ id: taskId!, povId, phaseId \}/;

type Cls = 'refs-guard' | 'phase-in-pov' | 'same-task' | 'platform';
const CLASS: Record<string, [Cls, string]> = {
  // refs-guard (proven)
  'lib/tasks/services/task.ts': ['refs-guard', 'createTask / updateTask'],
  'lib/tasks/handlers/post.ts': ['refs-guard', 'POST /api/tasks'],
  'lib/services/taskBulkService.ts': ['refs-guard', 'bulk update / move, per task PoV'],
  'lib/mcp/tasks/action/handlers/task/task-create-handler.ts': ['refs-guard', 'MCP task.create: phase + dependencies; stage via stage-resolver'],
  'lib/mcp/tasks/action/handlers/task/task-update-handler.ts': ['refs-guard', 'MCP task.update: dependencies'],
  'lib/pov/handlers/put.ts': ['refs-guard', 'POV editor save: task ids by request ids inside the PoV; new task/stage phase+stage'],
  // phase-in-pov (proven)
  'app/api/pov/[povId]/phase/[phaseId]/stage/route.ts': ['phase-in-pov', 'POST/PUT/DELETE'],
  'app/api/pov/[povId]/phase/[phaseId]/stage/[stageId]/task/route.ts': ['phase-in-pov', 'phase where {id, povId}'],
  'app/api/pov/[povId]/phase/[phaseId]/task/reorder/route.ts': ['phase-in-pov', 'phase.povId compared'],
  'app/api/pov/[povId]/phase/[phaseId]/task/[taskId]/dependencies/route.ts': ['phase-in-pov', 'task + phase + targets tied'],
  'app/api/pov/[povId]/phase/[phaseId]/task/[taskId]/move/route.ts': ['phase-in-pov', 'phase where {id, povId}'],
  // same-task (reviewed)
  'app/api/mcp/automations/[id]/configure/route.ts': ['same-task', "the automation's own task after the IDOR-fixed access check"],
  'app/api/pov/[povId]/team/members/[memberId]/route.ts': ['same-task', 'unassigns tasks scoped to the URL PoV after requireWrite'],
  'app/api/tasks/[taskId]/agent/execute/route.ts': ['same-task', 'the URL task after requireWrite'],
  'app/api/tasks/[taskId]/dependencies/route.ts': ['same-task', 'URL task; dependency target compared to the task PoV'],
  'app/api/pov/agent/execute/stream/route.ts': ['same-task', 'the executed task after access check'],
  'lib/mcp/tasks/action/handlers/agent/agent-assign-handler.ts': ['same-task', 'template on the accessed task'],
  'lib/mcp/tasks/action/handlers/agent/agent-configure-handler.ts': ['same-task', 'agent config on the accessed task'],
  'lib/mcp/tasks/action/handlers/agent/agent-execute-handler.ts': ['same-task', 'template auto-assign on the accessed task'],
  'lib/mcp/tasks/action/handlers/task/task-assign-handler.ts': ['same-task', 'assignee on the accessed task'],
  'lib/mcp/tasks/action/handlers/stage/stage-create-handler.ts': ['same-task', 'MCP stage.create: phase resolved inside the accessed PoV'],
  'lib/mcp/tasks/action/utilities/stage-resolver.ts': ['same-task', 'creates/resolves a stage inside the accessed PoV only'],
  // platform (reviewed)
  'lib/pov/phase-templates/storage.ts': ['platform', 'template expansion into the PoV being created'],
  'lib/pov/services/phaseTemplate.ts': ['platform', 'template expansion into the PoV being created'],
  'lib/pov/services/phase.ts': ['platform', 'phase service writes inside its own phase'],
  'lib/services/agent-execution-create.ts': ['platform', 'execution claim on the executed task'],
  'lib/services/agentTaskService.ts': ['platform', 'execution bookkeeping on the executed task'],
  'lib/services/execution-terminal-persist.ts': ['platform', 'terminal persist on the executed task'],
  'lib/services/mark-forward-cone.ts': ['platform', 'cone marks over the dependency graph'],
  'lib/services/mcpStorageMigration.ts': ['platform', 'storage migration'],
  'lib/services/reactor-budget-exhausted-persist.ts': ['platform', 'reactor budget record on the harness task'],
  'lib/services/reaped-task-persist.ts': ['platform', 'reaper terminal record'],
  'lib/services/task-can-never-run-persist.ts': ['platform', 'cannotRun effector on the accessed task'],
  'lib/tasks/services/complete-task-terminally.ts': ['platform', 'completion core on the accessed task'],
  // raw-SQL writers (sec-ops F-B): one task by its own id, from server state
  'lib/agents/harness/plan-spawn-carry.ts': ['platform', 'raw SQL: the program plan carry onto the leg being prepared'],
  'lib/agents/harness/prepare-task-for-execution.ts': ['platform', 'raw SQL: the protocol stamp at the execution chokepoint'],
  'lib/tasks/services/inputContext.ts': ['platform', 'raw SQL: inputContext merge service, called by classified sites on their own task'],
};

function walk(dir: string, out: string[]) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(rel, out); }
    else if (/\.(ts|js)$/.test(e.name) && !/\.test\.(ts|js)$/.test(e.name) && isWriter(read(rel))) out.push(rel);
  }
  return out;
}

console.log('\n🧪 Task / stage / dependency write sites — every one classified\n');
const found = [...walk('lib', []), ...walk('app', [])].sort();

test('W1 every write site is classified (a new one fails until classified), and no classified file is gone', () => {
  const unclassified = found.filter(f => !CLASS[f]);
  const gone = Object.keys(CLASS).filter(f => !found.includes(f));
  assert(unclassified.length === 0, `unclassified write site(s): ${unclassified.join(', ')} — classify how each keeps client ids inside the caller's PoV`);
  assert(gone.length === 0, `classified file(s) no longer write (or were removed): ${gone.join(', ')}`);
});
test('W2 refs-guard files call assertTaskRefsInPov', () => {
  const bad = found.filter(f => CLASS[f]?.[0] === 'refs-guard' && !REFS_GUARD.test(read(f)));
  assert(bad.length === 0, `no guard call in: ${bad.join(', ')}`);
});
test('W3 phase-in-pov files tie the phase to the URL PoV', () => {
  const bad = found.filter(f => CLASS[f]?.[0] === 'phase-in-pov' && !PHASE_TIE.test(read(f)));
  assert(bad.length === 0, `no phase tie in: ${bad.join(', ')}`);
});
test('W5 lib/pov/services/phase.ts updateStage (writes a stage by id, no PoV tie) has no production caller', () => {
  // Sec-ops F-C: the inventory classifies by FILE, so a new route calling this method would not trip W1. Its only callers are tests;
  // a production caller must first tie the stage to the caller's PoV, then be listed here.
  const all: string[] = [];
  const scan = (dir: string) => { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) scan(rel); }
    else if (/\.(ts|tsx|js)$/.test(e.name) && /phaseService\.updateStage\(/.test(read(rel))) all.push(rel); } };
  scan('lib'); scan('app'); scan('components');
  assert(all.length === 0, `production caller(s) of phaseService.updateStage: ${all.join(', ')}`);
});
test(`W4 the inventory is the reviewed size (${Object.keys(CLASS).length} files)`, () => {
  assert(found.length === Object.keys(CLASS).length, `found ${found.length}`);
});

console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
