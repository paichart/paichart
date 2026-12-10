/**
 * measure-derived-claims — run the SHIPPING derivedClaims check (lib/agents/harness/derived-claims.ts) over saved report
 * runs, read-only, $0. Plan A item 2 (2026-12-09).
 *
 * The data is PRIVATE security data and lives OUTSIDE git. This runner holds no data and prints COUNTS by default; `--show`
 * prints the non-consistent claims (short fragments) for a hand read on the operator's own machine, never into a file in
 * the repo.
 *
 * Input layout (the consult's extraction, consult-ef/d/): per run `<run>.<role>.md` (the deliverable text) and
 * `<run>.synthesis_source_acquirer.tools.json` (the Acquirer's stored `toolCalls`).
 *
 *   npx ts-node -r tsconfig-paths/register scripts/measure-derived-claims.ts --dir <d/> [--runs tri3,post2,rep1,rep2]
 *       [--role editorial_writer|artifact_harvester] [--bindings anchored-only|prototype-v3] [--show]
 *
 * `--bindings prototype-v3` reproduces the consult's v3 rules (its out4.txt totals) — the port-parity check. Production stamps
 * `anchored-only`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { computeDerivedClaims } from '../lib/agents/harness/derived-claims';
import { extractServiceCallRecords } from '../lib/agents/harness/raw-tool-witness';

function arg(name: string, dflt?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
}
const dir = arg('dir');
if (!dir) { console.error('usage: --dir <dir> [--runs a,b] [--role r] [--bindings b] [--show]'); process.exit(2); }
const runs = (arg('runs', 'tri3,post2,rep1,rep2') as string).split(',');
const role = arg('role', 'editorial_writer') as string;
const bindings = arg('bindings', 'anchored-only') as 'anchored-only' | 'prototype-v3';
const show = process.argv.includes('--show');

const total = { claims: 0, consistent: 0, contradicted: 0, unbound: 0, pointer: 0 };
for (const run of runs) {
  const md = fs.readFileSync(path.join(dir, `${run}.${role}.md`), 'utf8');
  const toolCalls = JSON.parse(fs.readFileSync(path.join(dir, `${run}.synthesis_source_acquirer.tools.json`), 'utf8'));
  const ev = extractServiceCallRecords(toolCalls);
  const fact = computeDerivedClaims(md, ev.sources.map((s) => ({ source: s.source, value: s.value })),
    { bindings, sourceTruncated: ev.persistTruncatedCalls > 0 });
  console.log(`${run} ${role} ${bindings} checked=${fact.checked} reason=${fact.reason} truncatedCalls=${ev.persistTruncatedCalls} ${JSON.stringify(fact.counts)}`);
  for (const k of Object.keys(total) as Array<keyof typeof total>) total[k] += fact.counts[k];
  if (show) {
    for (const c of fact.claims) {
      if (c.status === 'consistent') continue;
      console.log(`   L${c.line} ${c.class} ${c.status} "${c.text.slice(0, 40)}" ${c.reason ?? ''} ${c.basis} ${c.computed ? JSON.stringify(c.computed) : ''}`);
    }
  }
}
console.log(`TOTAL ${JSON.stringify(total)}`);
