#!/usr/bin/env ts-node
/**
 * replay-program-apply-guide.ts — RENDER-REPLAY ACCEPTANCE for REPORT-HOW-TO-APPLY (2026-12-06; pattern
 * render-replay-acceptance-pattern.md). Drives the SHIPPING read half (`computeProgramApplyGuideFact`, through a dump-backed
 * `ApplyGuideReader`) and the SHIPPING render (`appendProgramApplyGuideSection`) over every stored program root in a READ-ONLY
 * dump, and buckets the result. $0, no DB connection, no write.
 *
 *   ts-node -r tsconfig-paths/register scripts/replay-program-apply-guide.ts --dump <roots.jsonl.gz> [--out <dir>] [--show id,id]
 *
 * Dump: one JSON object per root line (gzip), produced by a READ-ONLY SELECT piped over ssh stdin (the SQL is in the build record,
 * cline_docs/reviews/program-report-fidelity-2026-12-06/BUILD-B-apply-guide.md). Fields: root, title, status, protocol, stageId,
 * qualityGate, children[{id,title,type,status,protocol}], legEdits{legId:{executionId, editApplication, live}}, refs[{executionId,
 * path,target,sourceRevision}], acts[{taskId,at,userId,name}]. Production data: keep the dump and --out OUT of the repo.
 *
 * Limits (stated in the record): the leg execution is the newest non-superseded SUCCESS with a pipeline-index.json (production uses
 * the chainer's selection, which also skips an empty deliverable); gates and releases are read as of the dump, not as of each root's
 * SYNTHESIZE. `live` is read only to BUCKET (git-only / git-live); the guide never reads it.
 *
 * EXIT RULE (non-zero on any breach): the dump parsed (> 0 rows); 0 throws; every pov-program root with a stage and ≥ 1 leg renders;
 * no rendered guide contains a platform verdict word outside a quoted title; every "released by" line has a stored completion.
 */
/* eslint-disable no-console */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import {
  computeProgramApplyGuideFact, appendProgramApplyGuideSection, APPLY_GUIDE_PROTOCOLS, type ApplyGuideReader,
} from '../lib/agents/harness/program-apply-guide';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const dumpPath = arg('--dump'); const outDir = arg('--out'); const show = (arg('--show') ?? '').split(',').filter(Boolean);
if (!dumpPath) { console.error('usage: --dump <roots.jsonl.gz> [--out <dir>] [--show id,id]'); process.exit(2); }

type Dump = {
  root: string; title: string; status: string; protocol: string; stageId: string; qualityGate: string | null;
  children: Array<{ id: string; title: string; type: string; status: string; protocol: string | null }>;
  legEdits: Record<string, { executionId: string | null; editApplication: unknown; live: string | null }>;
  refs: Array<{ executionId: string; path: string; target: string; sourceRevision: string | null }>;
  acts: Array<{ taskId: string; at: string; userId: string; name: string | null }>;
};
const utcDate = (s: string) => new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

function readerOf(d: Dump): ApplyGuideReader {
  return {
    async stageTasks(stageId, cap) { return stageId === d.stageId ? d.children.slice(0, cap) : []; },
    async legEdit(id) { const e = d.legEdits[id]; return { executionId: e?.executionId ?? null, editApplication: e?.editApplication ?? null }; },
    async heldBaseRefs(ex, cap) { return d.refs.filter((r) => r.executionId === ex).slice(0, cap); },
    async gateCompletions(ids, cap) {
      return d.acts.filter((a) => ids.includes(a.taskId)).map((a) => ({ taskId: a.taskId, at: utcDate(a.at), userId: a.userId, name: a.name }))
        .sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, cap);
    },
  };
}

const VERDICT = /\b(approved|passed|verified|validated|safe|ready|correct|successful)\b/i;
(async () => {
  const rows = zlib.gunzipSync(fs.readFileSync(dumpPath)).toString('utf8').split('\n').filter((l) => l.trim().startsWith('{'));
  let parsed = 0, throws = 0, rendered = 0, notRendered = 0, verdictLines = 0, releasedWithoutRecord = 0, programRootsMissing = 0;
  const bucket: Record<string, { roots: number; rendered: number }> = {};
  const reasons: Record<string, number> = {};
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  for (const line of rows) {
    let d: Dump;
    try { d = JSON.parse(line); parsed++; } catch { throws++; continue; }
    try {
      const fact = await computeProgramApplyGuideFact(readerOf(d), d.stageId);
      const legs = d.children.filter((c) => c.type === 'PIPELINE');
      const lives = legs.map((l) => d.legEdits[l.id]?.live).filter(Boolean) as string[];
      const shape = [
        d.protocol === 'pov-program-protocol' ? 'pov-program' : 'value-chain(retired)',
        legs.some((l) => l.protocol === 'network-derivation-protocol') ? 'value-chain' : 'no-value-leg',
        lives.includes('all-read') || lives.includes('some-not-read') ? 'git-live' : lives.includes('git-only') ? 'git-only' : 'no-live-fact',
        legs.some((l) => l.status !== 'COMPLETED') ? 'failed/unfinished-leg' : 'all-legs-completed',
      ].join(' · ');
      bucket[shape] = bucket[shape] ?? { roots: 0, rendered: 0 };
      bucket[shape].roots++;
      const { content, appended } = appendProgramApplyGuideSection('', fact, { qualityGateOutcome: d.qualityGate });
      if (!appended) { notRendered++; reasons[`${fact.reason}`] = (reasons[`${fact.reason}`] ?? 0) + 1;
        if (APPLY_GUIDE_PROTOCOLS.has(d.protocol) && legs.length) programRootsMissing++; continue; }
      rendered++; bucket[shape].rendered++;
      for (const l of content.split('\n')) {
        const platformOnly = l.replace(/"[^"]*"/g, '""');   // quoted titles are stored text, not platform words
        if (VERDICT.test(platformOnly)) { verdictLines++; console.log(`  VERDICT WORD ${d.root}: ${l}`); }
        if (/released by/.test(l)) {
          const id = /\(task `([^`]+)`\)/.exec(l)?.[1];
          if (!id || !d.acts.some((a) => a.taskId === id)) { releasedWithoutRecord++; console.log(`  RELEASED WITHOUT RECORD ${d.root}: ${l}`); }
        }
      }
      if (outDir) fs.writeFileSync(path.join(outDir, `${d.root}.md`), `<!-- ${shape} -->\n${content}`);
      if (show.includes(d.root)) console.log(`\n===== ${d.root} (${shape})\n${content}`);
    } catch (err) { throws++; console.log(`  THROW ${d.root}: ${(err as Error).message}`); }
  }
  console.log(`\nrows ${rows.length} · parsed ${parsed} · rendered ${rendered} · not rendered ${notRendered} ${JSON.stringify(reasons)} · throws ${throws}`);
  for (const [k, v] of Object.entries(bucket).sort()) console.log(`  ${k.padEnd(78)} ${String(v.roots).padStart(4)} roots · ${v.rendered} rendered`);
  let fail = false;
  const check = (c: boolean, m: string) => { console.log(`${c ? '✅' : '❌'} ${m}`); if (!c) fail = true; };
  check(parsed > 0 && rendered > 0, 'the dump parsed and rendered (0 rows would read as clean)');
  check(throws === 0, `0 throws (${throws})`);
  check(programRootsMissing === 0, `every pov-program root with ≥ 1 leg renders (${programRootsMissing} missing)`);
  check(verdictLines === 0, `no platform verdict word in any rendered guide (${verdictLines})`);
  check(releasedWithoutRecord === 0, `every "released by" has a stored COMPLETED activity (${releasedWithoutRecord})`);
  process.exit(fail ? 1 : 0);
})();
