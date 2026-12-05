#!/usr/bin/env ts-node
/**
 * replay-lean-card-render.ts — ACCEPTANCE replay for card-render changes (PROGRAM-GATE-FACTS-ON-REPORT-RUNS, 2026-12-05).
 *
 * Renders EVERY stored PIPELINE `pipeline-index.json` through the real pick + card (`pickResultJsonSummary` → `leanFactsLine`) twice:
 * once with a BASE renderer (a copy of lean-card-facts.js from before the change) and once with the current one, and diffs per
 * artifact. Cards render at READ time from stored facts, so this — not the nets replay — is what proves which stored cards move.
 * (A replay that reads `result.json` instead of `pipeline-index.json` finds 0 harness rows and looks falsely clean.)
 *
 *   ts-node -r tsconfig-paths/register scripts/replay-lean-card-render.ts --dump <dump.tsv.gz> --base <old lean-card-facts.js> \
 *     [--expect-tasks id1,id2,...]
 *
 * Dump: one row per artifact, TAB-separated: artifactId, executionId, taskId, owned (t|f: some PIPELINE task owns the task's stage),
 * task protocol stamp, base64(content). Produced by a READ-ONLY SELECT (see the review record). Production data: keep it out of
 * the repo.
 *
 * EXIT RULE (non-zero on any breach): 0 changed cards on owned (program-leg) tasks; every changed card is on a task whose
 * protocol stamp is artifact-synthesis-protocol; when --expect-tasks is given, the changed task set EQUALS it; unparseable rows are
 * COUNTED and printed, never silently skipped.
 */
/* eslint-disable @typescript-eslint/no-var-requires */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { pickResultJsonSummary } from '../lib/services/execution-artifacts';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const dumpPath = arg('--dump'), basePath = arg('--base'), expect = arg('--expect-tasks');
if (!dumpPath || !basePath) { console.error('usage: --dump <dump.tsv.gz> --base <old lean-card-facts.js> [--expect-tasks a,b]'); process.exit(2); }

const NEW = require('../lib/mcp/server/tools/advanced/lean-card-facts');
const BASE = require(path.resolve(basePath));

const raw = zlib.gunzipSync(fs.readFileSync(dumpPath)).toString('utf8');
const rows = raw.split('\n').filter((l) => l.length);
let rendered = 0, unparseable = 0, changed = 0;
const changedTasks = new Set<string>(), changedOwned: string[] = [], changedOtherProtocol: string[] = [], unparseableIds: string[] = [];
const bucket: Record<string, { total: number; changed: number }> = {};
let example: { base: string; next: string } | null = null;

for (const r of rows) {
  const [artifactId, , taskId, owned, protocol, b64] = r.split('\t');
  let obj: unknown;
  try { obj = JSON.parse(Buffer.from(b64 ?? '', 'base64').toString('utf8')); } catch { unparseable++; unparseableIds.push(artifactId); continue; }
  if (!obj || typeof obj !== 'object') { unparseable++; unparseableIds.push(artifactId); continue; }
  const summary = pickResultJsonSummary(obj as Record<string, unknown>);
  const b = BASE.leanFactsLine(summary) ?? '';
  const n = NEW.leanFactsLine(summary) ?? '';
  rendered++;
  const key = `${owned === 't' ? 'owned' : 'not-owned'} · ${protocol || '(no stamp)'}`;
  bucket[key] = bucket[key] ?? { total: 0, changed: 0 };
  bucket[key].total++;
  if (b !== n) {
    changed++; bucket[key].changed++; changedTasks.add(taskId);
    if (owned === 't') changedOwned.push(artifactId);
    if (protocol !== 'artifact-synthesis-protocol') changedOtherProtocol.push(artifactId);
    if (!example) example = { base: b, next: n };
  }
}

console.log(`rows ${rows.length} · rendered ${rendered} · unparseable ${unparseable}${unparseable ? ` (${unparseableIds.join(', ')})` : ''}`);
for (const [k, v] of Object.entries(bucket).sort()) console.log(`  ${k.padEnd(48)} ${String(v.total).padStart(5)} rendered · ${v.changed} changed`);
console.log(`changed cards ${changed} on ${changedTasks.size} task(s): ${[...changedTasks].sort().join(', ') || '—'}`);
if (example) console.log(`example\n  base: ${example.base}\n  new:  ${example.next}`);

let fail = false;
const check = (c: boolean, m: string) => { console.log(`${c ? '✅' : '❌'} ${m}`); if (!c) fail = true; };
check(rows.length > 0 && rendered > 0, 'the dump parsed (a dump of 0 rows would read as clean)');
check(changedOwned.length === 0, `0 changed cards on program-owned tasks (${changedOwned.length})`);
check(changedOtherProtocol.length === 0, `every changed card is on an artifact-synthesis task (${changedOtherProtocol.length} other)`);
if (expect) {
  const want = new Set(expect.split(',').map((s) => s.trim()).filter(Boolean));
  const same = want.size === changedTasks.size && [...want].every((t) => changedTasks.has(t));
  check(same, `the changed task set equals --expect-tasks (${want.size} expected, ${changedTasks.size} changed)`);
}
process.exit(fail ? 1 : 0);
