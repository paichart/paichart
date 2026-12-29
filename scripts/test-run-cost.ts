#!/usr/bin/env ts-node
/** npm run test:run-cost: what a project's runs cost, by program, model and tokens (lib/pov/services/run-cost.ts). No database. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRunCost, type CostPast, type CostRun, type CostTask } from '../lib/pov/services/run-cost';
import { costForExecution } from '../lib/services/llm/model-pricing';

let n = 0, bad = 0;
const test = (name: string, f: () => void) => { try { f(); n++; console.log(`✅ ${name}`); } catch (e) { bad++; console.log(`❌ ${name}\n   ${(e as Error).message}`); } };
const task = (id: string, o: Partial<CostTask> = {}): CostTask => ({ id, title: id, type: 'ACTION', status: 'COMPLETED', stageId: null, agentRole: null, ownsStageId: null, releasable: null, outcome: null, ...o });
const at = (min: number) => new Date(Date.UTC(2026, 11, 29, 19, min));
const run = (taskId: string, o: Partial<CostRun> = {}): CostRun => ({ taskId, model: 'claude-sonnet-5', start: at(0), end: at(2), created: at(0), status: 'SUCCESS', input: 1000, output: 1000, cacheRead: 10_000, cacheWrite: 2000, ...o });
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const one = costForExecution({ inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 10_000, cacheCreationTokens: 2000 }, 'claude-sonnet-5', at(0)).costUsd!;

const TASKS = [
  task('prog', { title: 'CHG1: block (protocol: pov-program)', type: 'PIPELINE', stageId: 's0', ownsStageId: 's1', agentRole: 'pipeline_harness_orchestrator', releasable: 'true', outcome: 'approved' }),
  task('plan', { stageId: 's1', agentRole: 'program_architect' }), task('leg', { type: 'PIPELINE', stageId: 's1', ownsStageId: 's2', agentRole: 'pipeline_harness_orchestrator', outcome: 'approved' }),
  task('author', { stageId: 's2', agentRole: 'config_change_author' }), task('legreview', { stageId: 's2', agentRole: 'change_reviewer' }), task('review', { stageId: 's1', agentRole: 'change_reviewer' }),
];
const RUNS = [run('prog'), run('plan', { start: at(2), end: at(5) }), run('leg'), run('author', { model: 'claude-opus-5-5' }), run('legreview'), run('review', { start: at(20), end: at(26) })];

test('every run of a program is counted under it, once, and the lines add up', () => {
  const c = buildRunCost(TASKS, RUNS, []); assert.equal(c.programs.length, 1); const p = c.programs[0];
  assert.equal(p.runs, 6); assert.equal(p.kind, 'program'); assert.equal(p.label, 'CHG1: block'); near(p.costUsd, c.costUsd); near(p.lines.reduce((s, l) => s + l.costUsd, 0), p.costUsd);
  const leg = p.lines.find((l) => l.lines)!; assert.equal(leg.runs, 3); near(leg.lines!.reduce((s, l) => s + l.costUsd, 0), leg.costUsd);
});
test('the same role is named for where it worked: the review in the step, and the final one', () => {
  const p = buildRunCost(TASKS, RUNS, []).programs[0]; const labels = p.lines.map((l) => l.label);
  assert.ok(labels.includes('Final review') && labels.includes('Planning') && labels.includes('Coordinating the program'));
  assert.deepEqual(p.lines.find((l) => l.lines)!.lines!.map((l) => l.label).sort(), ['Coordinating the step', 'Reviewing it', 'Writing the package']);
});
test('each line names its own model, and a program names all of them', () => {
  const p = buildRunCost(TASKS, RUNS, []).programs[0]; assert.deepEqual([...p.models].sort(), ['claude-opus-5-5', 'claude-sonnet-5']);
  assert.deepEqual(p.lines.find((l) => l.lines)!.lines!.find((l) => l.label === 'Writing the package')!.models, ['claude-opus-5-5']);
});
test('tokens read includes what was read again from the cache; written does not', () => { const p = buildRunCost(TASKS, [run('plan')], []).programs[0]; assert.equal(p.tokensRead, 13_000); assert.equal(p.tokensWritten, 1000); });
test('time is start to finish, waits included; agent time is the sum', () => { const p = buildRunCost(TASKS, RUNS, []).programs[0]; assert.equal(p.elapsedMs, 26 * 60_000); assert.equal(p.agentMs, 17 * 60_000); });
test('a program that was not released counts towards the cost of a released change', () => {
  const c = buildRunCost([...TASKS, task('no', { type: 'PIPELINE', ownsStageId: 's9', releasable: 'false', outcome: 'needs-revision' })], [run('prog'), run('no')], []);
  assert.equal(c.releasedChanges, 1); near(c.costPerReleasedUsd, 2 * one); assert.equal(c.programs.find((p) => p.taskId === 'no')!.result, 'not-released');
});
test('a program whose step ran again after the release is not called released here either', () => { const c = buildRunCost(TASKS, RUNS, [], new Map([['prog', 'changed-since']])); assert.equal(c.programs[0].result, 'not-released'); assert.equal(c.releasedChanges, 0); });
test('nothing released means no such figure', () => assert.equal(buildRunCost([task('a')], [run('a')], []).costPerReleasedUsd, null));
test('a report pipeline of its own is not in the cost of a released change', () => { const c = buildRunCost([...TASKS, task('rep', { type: 'PIPELINE', ownsStageId: 's8', outcome: 'approved' })], [run('prog'), run('rep')], []); near(c.costPerReleasedUsd, one); assert.equal(c.programs.find((p) => p.taskId === 'rep')!.kind, 'pipeline'); });
const PAST: CostPast[] = [{ model: 'claude-sonnet-5', day: at(0), runs: 3, input: 1000, output: 1000, cacheRead: 10_000, cacheWrite: 2000 }];
test('cleaned-up runs are in the total, on their own line, and stop the per-change figure', () => { const c = buildRunCost(TASKS, [run('prog')], PAST); near(c.costUsd, 2 * one); assert.equal(c.runs, 4); assert.equal(c.past!.runs, 3); assert.equal(c.costPerReleasedUsd, null); });
test('a run without token facts or without a price is counted as left out, never guessed', () => {
  const c = buildRunCost(TASKS, [run('prog', { input: null, output: null }), run('plan', { model: 'some-other-model' })], []); assert.deepEqual(c.notIncluded, { noTokenFacts: 1, noPrice: 1 }); assert.equal(c.costUsd, 0); assert.equal(c.runs, 0);
});
test('a running program says so, and has no finish time', () => { const p = buildRunCost(TASKS, [run('prog'), run('leg', { status: 'RUNNING', end: null, input: null, output: null })], []).programs[0]; assert.equal(p.result, 'running'); assert.equal(p.elapsedMs, null); });
test('a run outside any pipeline is on its own line', () => { const c = buildRunCost([task('a')], [run('a')], []); assert.equal(c.programs.length, 0); assert.equal(c.other!.runs, 1); });
test('two pipelines that name each other end the walk', () => { const c = buildRunCost([task('x', { type: 'PIPELINE', stageId: 'b', ownsStageId: 'a' }), task('y', { type: 'PIPELINE', stageId: 'a', ownsStageId: 'b' })], [run('x')], []); assert.equal(c.runs, 1); });
test('the address is behind the project access rule, and every query is limited to that project', () => {
  const s = readFileSync('app/api/pov/[povId]/run-cost/route.ts', 'utf8'); assert.match(s, /export const GET = withPOVAccess\(/); assert.equal((s.match(/\$queryRaw/g) ?? []).length, 3); assert.equal((s.match(/= \$\{pov\.id\}/g) ?? []).length, 3);
});
console.log(`\n${bad ? '❌' : '✅'} run cost: ${n} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
