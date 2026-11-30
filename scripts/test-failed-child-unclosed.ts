#!/usr/bin/env ts-node
/**
 * SYN-1 FAILED_CHILD_UNCLOSED (2026-11-29) — the fact, the comment, the teardown READ and the persist branch's source
 * shape. CI-safe: pure functions + source pins, no database. Behaviour on the dev DB:
 * scripts/test-synthesize-dead-end-behavioral.ts S1–S17 (+ S5b, mixed). Statement order: test:terminal-persist-shape.
 * Design: cline_docs/reviews/syn1-platform-arm-2026-11-29/SYNTHESIS.md (folds 1–17).
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  buildFailedChildUnclosedFact, renderFailedChildUnclosedComment,
  FAILED_CHILD_UNCLOSED_KEY, UPSTREAM_FAILED_CHILD_UNCLOSED, FAILED_CHILD_UNCLOSED_TERMINALIZED,
} from '../lib/services/failed-child-unclosed';
import type { FailedChildRow } from '../lib/services/child-stage-settled';
import { AUDIT_STRIP_KEYS, stripAuditFacts } from '../lib/tasks/services/protected-task-metadata';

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

const row = (id: string, o: Partial<FailedChildRow> = {}): FailedChildRow =>
  ({ id, title: `T ${id}`, casualty: false, failedDependencyTaskId: null, dependencyStatus: null, dependencyExecutionStatus: null, ...o });
const fact = (failedRows: FailedChildRow[], registered: Array<{ id: string; name: string; status: string }> = [], cone = ['cone1']) =>
  buildFailedChildUnclosedFact({ executionId: 'exec1', childStageId: 'stage1', at: '2026-11-29T00:00:00.000Z', failed: failedRows, coneTaskIds: cone, registered });
const titles = (rows: FailedChildRow[]) => new Map(rows.map((r) => [r.id, r.title] as [string, string]));

console.log('🧪 SYN-1 FAILED_CHILD_UNCLOSED — fact, comment, teardown read, source shape\n');

test('F1 names state the observation (fold #1): key, cone code, log code', () => {
  assert(FAILED_CHILD_UNCLOSED_KEY === 'failedChildUnclosed', 'metadata key');
  assert(UPSTREAM_FAILED_CHILD_UNCLOSED === 'UPSTREAM_FAILED_CHILD_UNCLOSED', 'cone reasonCode');
  assert(FAILED_CHILD_UNCLOSED_TERMINALIZED === 'FAILED_CHILD_UNCLOSED_TERMINALIZED', 'log code');
  const src = read('lib/services/failed-child-unclosed.ts') + read('lib/services/execution-terminal-persist.ts');
  assert(!/FAILED_CHILD_ABORT|failedChildAbort|synthesis not attempted/.test(stripComments(src)), 'a behaviour-named (rejected) name is in code');
});

test('F2 fact shape (fold #3): ids only, casualties ⊆ failed with the named task\'s state, coneTaskIds, teardown, no version', () => {
  const rows = [row('a'), row('b', { casualty: true, failedDependencyTaskId: 'a', dependencyStatus: 'IN_PROGRESS', dependencyExecutionStatus: 'FAILED' })];
  const f = fact(rows, [{ id: 's1', name: 'svc', status: 'INACTIVE' }]);
  assert(JSON.stringify(Object.keys(f)) === JSON.stringify(['executionId', 'childStageId', 'at', 'failedChildTaskIds', 'casualties', 'coneTaskIds', 'teardown']), `keys ${Object.keys(f)}`);
  assert(JSON.stringify(f.failedChildTaskIds) === '["a","b"]', 'every FAILED child, in the read\'s order');
  assert(f.casualties.length === 1 && f.casualties[0].taskId === 'b' && f.casualties.every((c) => f.failedChildTaskIds.includes(c.taskId)), 'casualties ⊆ failed');
  assert(f.casualties[0].dependencyStatus === 'IN_PROGRESS' && f.casualties[0].dependencyExecutionStatus === 'FAILED', 'named task state stored');
  assert(!JSON.stringify(f).includes('T a'), 'no title in the stored fact (X2)');
  assert(f.teardown.registered[0].status === 'INACTIVE', 'teardown status stored');
});

test('F3 comment: heading, conjuncts as facts, roots and casualties grouped, cone count, Protocol 10 (no should/cause)', () => {
  const rows = [row('a'), row('b', { casualty: true, failedDependencyTaskId: 'a', dependencyStatus: 'IN_PROGRESS', dependencyExecutionStatus: 'FAILED' })];
  const t = renderFailedChildUnclosedComment(fact(rows), titles(rows), 'leg1');
  assert(t.startsWith('⛔ **SYNTHESIZE ended unclosed with a FAILED child** (`FAILED_CHILD_UNCLOSED`).'), 'heading');
  for (const s of ['(`exec1`)', '(`stage1`) settled', '2 child task(s) with `executionStatus: FAILED`', 'no `qualityGate` stamp', 'the task not completed', 'no child dispatched by this run'])
    assert(t.includes(s), `missing conjunct fact: ${s}`);
  assert(t.includes('FAILED and not marked `blockedByUpstreamFailure` (1): `a` — T a.'), 'root group');
  assert(t.includes('FAILED and marked `blockedByUpstreamFailure` (1): `b` — T b (names `a`, which now reads `status: IN_PROGRESS`, `executionStatus: FAILED`).'), 'casualty group');
  assert(t.includes('1 same-stage dependent(s) blocked (`UPSTREAM_FAILED_CHILD_UNCLOSED`)'), 'cone count from the fact');
  assert(!/None of these FAILED children/.test(t), 'no zero-root sentence when a root exists');
  assert(!/\bshould\b|\bbecause\b|\bre-run\b|\bsafely\b|not attempted/i.test(t), 'verdict-shaped wording in a facts-only comment');
});

test('F4 zero-root (S5b, fold #4): the fixed sentence when every named task reads COMPLETED; a weaker one otherwise', () => {
  const rows = [row('b', { casualty: true, failedDependencyTaskId: 'r', dependencyStatus: 'COMPLETED', dependencyExecutionStatus: 'SUCCESS' })];
  const t = renderFailedChildUnclosedComment(fact(rows), titles(rows), 'leg1');
  assert(t.includes('None of these FAILED children is itself a failure root; each carries `blockedByUpstreamFailure`, and the task it names now reads `status: COMPLETED`; the forward-cone marks were not removed.'), 'fold #4 sentence verbatim');
  assert(!t.includes('not marked `blockedByUpstreamFailure`'), 'no root group');
  const rows2 = [row('b', { casualty: true, failedDependencyTaskId: 'r', dependencyStatus: 'IN_PROGRESS', dependencyExecutionStatus: 'FAILED' })];
  const t2 = renderFailedChildUnclosedComment(fact(rows2), titles(rows2), 'leg1');
  assert(t2.includes('None of these FAILED children is itself a failure root; each carries `blockedByUpstreamFailure`; the forward-cone marks were not removed.') && !t2.includes('now reads `status: COMPLETED`;'),
    'the COMPLETED claim is made only when every named task reads COMPLETED');
});

test('F5 mixed roots + casualties: per-casualty named-task state; no zero-root sentence', () => {
  const rows = [row('a'), row('b', { casualty: true, failedDependencyTaskId: 'a', dependencyStatus: 'IN_PROGRESS', dependencyExecutionStatus: 'FAILED' }),
    row('c', { casualty: true, failedDependencyTaskId: 'd', dependencyStatus: 'COMPLETED', dependencyExecutionStatus: 'SUCCESS' })];
  const t = renderFailedChildUnclosedComment(fact(rows), titles(rows), 'leg1');
  assert(t.includes('(1): `a`') && t.includes('(2): `b`') && t.includes('names `d`, which now reads `status: COMPLETED`'), 'grouped per casualty');
  assert(!t.includes('None of these'), 'no zero-root sentence');
});

test('F6 teardown line is a READ (fold #5): none / still carry name (status); never "none self-provisioned"', () => {
  const rows = [row('a')];
  const t0 = renderFailedChildUnclosedComment(fact(rows, []), titles(rows), 'leg1');
  assert(t0.includes('**Teardown (read):** no service carries `provisionedByRunScope = leg1`.'), 'empty read wording');
  const t1 = renderFailedChildUnclosedComment(fact(rows, [{ id: 's1', name: 'net-svc', status: 'INACTIVE' }, { id: 's2', name: 'x', status: 'ACTIVE' }]), titles(rows), 'leg1');
  assert(t1.includes('**Teardown (read):** still carry `provisionedByRunScope = leg1`: net-svc (INACTIVE); x (ACTIVE).'), 'registered wording with status');
  assert(!/none self-provisioned/i.test(t0 + t1), 'absence-as-clean wording');
});

test('F7 lists are capped in the comment (first 5 + count), uncapped in the fact; titles one-line, backtick-free', () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(`id${i}`, { title: i === 0 ? 'evil `title`\nnext' : `t${i}` }));
  const f = fact(rows);
  assert(f.failedChildTaskIds.length === 8, 'fact uncapped');
  const t = renderFailedChildUnclosedComment(f, titles(rows), 'leg1');
  assert(t.includes('; and 3 more.'), 'cap + count');
  assert(t.includes('`id0` — evil title next') && !t.includes('`title`'), 'title sanitized (no backticks/newlines)');
});

test('F8 teardown SQL (DB follow-up A5): parameterised, NO `::` cast, NO `jsonb_` call, NO status filter, ORDER BY id', () => {
  const src = read('lib/services/failed-child-unclosed.ts');
  const fn = src.slice(src.indexOf('export async function readRunScopedServices'), src.indexOf('export function buildFailedChildUnclosedFact'));
  const sql = fn.slice(fn.indexOf('$queryRaw'), fn.indexOf('`;') + 2);
  assert(/FROM mcp_tools WHERE configuration->>'provisionedByRunScope' = \$\{legTaskId\} ORDER BY id/.test(sql), `teardown SQL changed: ${sql}`);
  assert(!sql.includes('::'), 'a cast in the teardown read (a data-dependent throw would roll back the SUCCESS persist)');
  assert(!/jsonb_/.test(sql), 'a jsonb_ function call in the teardown read');
  assert(!/status\s*=/.test(sql), 'a status filter (an INACTIVE/ERROR leftover is still registered — DB D1)');
  assert(!/try\s*\{/.test(fn), 'no try/catch (without a savepoint it leaves the tx aborted, 25P02)');
});

test('F9 platform-only: an AUDIT_STRIP_KEYS member, stripped from a client write; never a result-json summary key', () => {
  assert((AUDIT_STRIP_KEYS as readonly string[]).includes('failedChildUnclosed'), 'not an audit-strip key');
  const incoming: Record<string, unknown> = { failedChildUnclosed: { forged: true }, other: 1 };
  stripAuditFacts(incoming);
  assert(!('failedChildUnclosed' in incoming) && 'other' in incoming, 'a forged failedChildUnclosed survived the strip');
  assert(!read('lib/services/execution-artifacts.ts').match(/RESULT_JSON_SUMMARY_KEYS = \[[^\]]*failedChildUnclosed/), 'a task fact must never be a result-json summary key (EF F4)');
});

test('F10 persist branch source: after pre-flight bail, before the task write; every conjunct; reads in order; m3 cited', () => {
  const p = read('lib/services/execution-terminal-persist.ts');
  const bail = p.indexOf('PRE_FLIGHT_BAIL terminalization');
  const arm = p.indexOf('SYN-1 FAILED_CHILD_UNCLOSED (2026-11-29)');
  const write = p.indexOf("  await tx.task.update({\n    where: { id: task.id },\n    data: {\n      executionStatus: 'SUCCESS',");
  assert(bail > 0 && arm > bail && write > arm, 'branch must sit after pre-flight bail and before the task write');
  const g = p.slice(arm, write);
  for (const c of ['isPipelineTask &&', 'input.resolvedSynthesize &&', "currentTaskType?.status !== 'COMPLETED' &&", 'legGateFresh?.outcome == null &&',
    'deadEndChildStageId &&', '!deadEndExempt &&', '!programLegCompletion.status &&', '!programLegCompletion.executionStatus &&', '(await programLeg())'])
    assert(g.includes(c), `conjunct missing: ${c}`);
  // in-memory conjuncts precede the first query (DB D5)
  assert(g.indexOf('!programLegCompletion.executionStatus &&') < g.indexOf('(await programLeg())'), 'a query precedes an in-memory conjunct');
  const iL = g.indexOf('await listFailedChildren('), iD = g.indexOf('await childTasksDispatchedBy('), iC = g.indexOf('await countUnsettledChildren(');
  assert(iL > 0 && iL < iD && iD < iC, 'reads must be listFailedChildren → dispatch fact → countUnsettledChildren (LAST)');
  assert(g.includes('reExecutionExit') && g.includes('pipelineProtocolValidator.ts'), 'the validator m3 note is not cited');
  assert(!/legFailureMetaMerge\s*=/.test(stripComments(g)), 'this branch must leave legFailureMetaMerge null (P1 condition 1)');
});

test('F11 cone label set by the branch that fires (fold #6): no input-derived ternary; every cone branch sets coneReason', () => {
  const p = stripComments(read('lib/services/execution-terminal-persist.ts'));
  assert(!p.includes('const isTruncation = input.truncationStalled') && !p.includes('isPreFlightBail'), 'the input-derived label ternary is back');
  const sets = (p.match(/coneStageIdToMark = /g) ?? []).length;
  const reasons = (p.match(/coneReason = \{/g) ?? []).length;
  assert(sets === 5 && reasons === 5, `each of the 5 cone-setting branches must set coneReason (sets ${sets}, reasons ${reasons})`);
  const codes = [`reasonCode: 'UPSTREAM_DUPLICATE_HALT'`, `reasonCode: 'UPSTREAM_TRUNCATION_STALL'`, `reasonCode: 'UPSTREAM_HARNESS_NO_OUTPUT'`,
    `reasonCode: 'UPSTREAM_PRE_FLIGHT_BAIL'`, 'reasonCode: UPSTREAM_FAILED_CHILD_UNCLOSED'];
  const at = codes.map((c) => p.indexOf(c));
  assert(at.every((i) => i > 0) && at.every((i, k) => k === 0 || i > at[k - 1]), `branch order changed (F17 > R4 > HNO > bail > SYN-1): ${at.join(',')}`);
});

console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
