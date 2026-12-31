#!/usr/bin/env ts-node
/** npm run test:project-results: what the Result column says, and the pages of the project list (lib/pov/project-results.ts). No database. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageNumbers, pageOf, projectResult, RESULT_LABELS, RESULT_OPTIONS, resultWords } from '../lib/pov/project-results';
import type { RunState } from '../lib/pov/services/run-reports';

let n = 0; const test = (name: string, f: () => void) => { f(); n++; console.log(`✅ ${name}`); };
const run = (state: RunState, isProgram = true) => ({ taskId: 't', state, isProgram });
try {
  test('"Not started" only when no agent ever ran', () => { assert.equal(projectResult([], false).key, 'not-started'); assert.equal(projectResult([run('unfinished')], false).key, 'not-started'); assert.equal(projectResult([], true).key, 'ran-no-result'); assert.equal(projectResult([run('unfinished')], true).key, 'not-finished'); });
  test('the latest run decides, and nothing that may not be applied reads as released', () => {
    assert.equal(projectResult([run('released'), run('not-released')], true).key, 'released'); assert.equal(projectResult([run('changed-since'), run('released')], true).key, 'not-released');
    assert.equal(projectResult([run('not-released')], true).key, 'not-released'); assert.equal(projectResult([run('not-released', false)], true).key, 'needs-changes'); assert.deepEqual(projectResult([run('approved', false), run('released'), run('unfinished')], true), { key: 'approved', runs: 3, good: 2 });
  });
  test('the filter offers every result the column can show, by the same words', () => { assert.deepEqual(RESULT_OPTIONS.map((o) => o.value), Object.keys(RESULT_LABELS)); for (const o of RESULT_OPTIONS) assert.ok(RESULT_LABELS[o.value].endsWith(o.label)); assert.equal(resultWords('released'), 'Released'); assert.equal(new Set(RESULT_OPTIONS.map((o) => o.label)).size, RESULT_OPTIONS.length); });
  test('pages: every project once, whatever the number', () => { for (const total of [0, 1, 24, 25, 26, 50, 98, 101]) for (const size of [25, 50]) { const seen: number[] = []; const { pages } = pageOf(total, 1, size); for (let p = 1; p <= pages; p++) { const at = pageOf(total, p, size); for (let i = at.from; i && i <= at.to; i++) seen.push(i); } assert.deepEqual(seen, Array.from({ length: total }, (_, i) => i + 1)); } });
  test('a page that no longer exists becomes the last one', () => { assert.equal(pageOf(30, 4, 25).page, 2); assert.equal(pageOf(0, 4, 25).page, 1); for (const bad of [0, -1, NaN]) assert.equal(pageOf(98, bad, 25).page, 1); });
  test('page numbers: all of them when few, gaps when many, never a gap for one page', () => { assert.deepEqual(pageNumbers(1, 1), [1]); assert.deepEqual(pageNumbers(2, 4), [1, 2, 3, 4]); assert.deepEqual(pageNumbers(1, 4), [1, 2, 3, 4]); assert.deepEqual(pageNumbers(10, 20), [1, null, 9, 10, 11, null, 20]); });
  test('every "All ..." choice clears its filter', () => { const s = readFileSync('components/pov/POVSearchAndFilters.tsx', 'utf8'); assert.match(s, /value\?\.startsWith\('ALL_'\)/); assert.equal((s.match(/<SelectItem value="ALL_/g) ?? []).length, 4); });
  console.log(`\n✅ project results: ${n} passed`);
} catch (e) { console.error('❌', (e as Error).message); process.exit(1); }
