#!/usr/bin/env ts-node
/**
 * Bug Class 87 — leg detection by display name (2026-11-29, SYN-1 fold #17). CI-safe source pins, no database.
 *
 * A "program LEG" is a harness-owned PIPELINE task: its stage is another PIPELINE task's `metadata.pipelineStageId`
 * (the link retrigger Guard 3 walks). Until 2026-11-29 three sites decided it with `stage.name.startsWith('Program: ')`,
 * which is also true of a program ROOT that a person put in a "Program: …" stage (27 of 848 prod PIPELINE tasks), so F20
 * could COMPLETE an escalated root and the budget/reap paths could cone-mark one.
 *
 *   LD1 no code in lib/ or app/ detects a leg by the stage name (`startsWith('Program: ')` / `LIKE 'Program: %'`)
 *   LD1b positive control: the detector matches the shape it guards
 *   LD2 the three sites read the ONE shared definition (child-stage-settled.ts)
 *   LD3 the single-task form is the batch form's SQL (it calls harnessOwnedTaskIds), so the two cannot drift
 * Behaviour (dev DB): test:child-stage-settled D11b/D17b, test:reactor-budget-exhausted H2/H2b,
 * test-synthesize-dead-end-behavioral S16/S17. Registry: .claude/knowledge/domain/mcp/bug-class-registry.md BC87.
 */
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

let passed = 0;
const failed: string[] = [];
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${e instanceof Error ? e.message : String(e)}`); }
}
function assert(cond: unknown, msg: string) { if (!cond) throw new Error(msg); }

const NAME_TEST = /startsWith\(\s*['"`]Program: ['"`]\s*\)|LIKE\s+'Program: %'/;

console.log('🧪 Bug Class 87 — program-leg detection by ownership, never by stage name\n');

test('LD1 no stage-name leg detection in lib/ or app/ (code, comments stripped)', () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules' || e.name.startsWith('.')) return [];
    const p = path.join(d, e.name);
    return e.isDirectory() ? walk(p) : /\.(ts|tsx|js)$/.test(e.name) ? [p] : [];
  });
  const offenders = [...walk(path.join(ROOT, 'lib')), ...walk(path.join(ROOT, 'app'))]
    .map((f) => path.relative(ROOT, f))
    .filter((f) => NAME_TEST.test(stripComments(read(f))));
  assert(offenders.length === 0, `stage-name leg detection in: ${offenders.join(', ')} — use isProgramLeg / isProgramLegRow`);
});

test('LD1b positive control: the detector matches the pre-fix shapes', () => {
  assert(NAME_TEST.test(`const isProgramLeg = isPipelineTask && !!currentTaskType?.stage?.name?.startsWith('Program: ');`), 'TS shape');
  assert(NAME_TEST.test(`WHERE s.name LIKE 'Program: %'`), 'SQL shape');
});

test('LD2 the three leg-detection sites read the shared definition', () => {
  const sites: Array<[string, RegExp]> = [
    ['lib/services/execution-terminal-persist.ts', /await isProgramLeg\(tx, \{ id: task\.id, type: currentTaskType\?\.type \}\)/],
    ['lib/services/reaped-task-persist.ts', /isProgramLegRow\(t\.type, owned\.has\(taskId\)\)/],
    ['lib/services/reactor-budget-exhausted-persist.ts', /await isProgramLeg\(tx, \{ id: input\.harnessTaskId, type: harness\.type \}\)/],
  ];
  const missing = sites.filter(([f, re]) => !re.test(stripComments(read(f)))).map(([f]) => f);
  assert(missing.length === 0, `sites not reading the shared definition: ${missing.join(', ')}`);
});

test('LD3 isHarnessOwnedTask is the batch SQL (calls harnessOwnedTaskIds); isProgramLeg = PIPELINE ∧ owned', () => {
  const src = stripComments(read('lib/services/child-stage-settled.ts'));
  const one = src.slice(src.indexOf('export async function isHarnessOwnedTask'), src.indexOf('export async function isProgramLeg'));
  assert(/harnessOwnedTaskIds\(client, \[taskId\]\)/.test(one) && !one.includes('$queryRaw'), 'single-task form must call the batch form, not carry its own SQL');
  assert(/return type === 'PIPELINE' && harnessOwned;/.test(src), 'isProgramLegRow definition changed');
  const leg = src.slice(src.indexOf('export async function isProgramLeg'));
  assert(/if \(task\.type !== 'PIPELINE'\) return false;/.test(leg), 'a non-PIPELINE task must issue no ownership read');
});

console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
