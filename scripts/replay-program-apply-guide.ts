#!/usr/bin/env ts-node
/**
 * replay-program-apply-guide.ts — RENDER-REPLAY ACCEPTANCE for REPORT-HOW-TO-APPLY (2026-12-06) and APPLY-GUIDE-FIRST +
 * APPLY-GUIDE-NAMES-AUTHOR (2026-12-07; pattern render-replay-acceptance-pattern.md). Drives the SHIPPING read half
 * (`computeProgramApplyGuideFact`, through a dump-backed `ApplyGuideReader`) and the SHIPPING render over every stored program root
 * in a READ-ONLY dump, and buckets the result. $0, no DB connection, no write.
 *
 *   ts-node -r tsconfig-paths/register scripts/replay-program-apply-guide.ts --dump <roots.jsonl.gz> [--out <dir>] [--show id,id]
 *        [--base <worktree at the previous commit>]
 *
 * Dump: one JSON object per root line (gzip), produced by a READ-ONLY SELECT piped over ssh stdin (the SQL is in the build records,
 * cline_docs/reviews/program-report-fidelity-2026-12-06/BUILD-B-apply-guide.md and BUILD-APPLY-GUIDE-FIRST.md). Fields: root, title,
 * status, protocol, stageId, qualityGate, children[{id,title,type,status,protocol}], legEdits{legId:{executionId, editApplication,
 * reportMdSource, banner, sourceRole, live}}, refs[…], acts[…], rootRun{executionId, reportMd, reviewerWarnings, reportMdSource}.
 * Production data: keep the dump and --out OUT of the repo.
 *
 * LAYOUT (2026-12-07): for a root with a stored report.md, the stored platform sections are taken OFF its end (the apply guide, then
 * the reviewer warnings) to recover the report body the persist started from; then
 *   - with --base: the PREVIOUS commit's append order (warnings, then the v1 guide at the end) is re-run on that body and must equal
 *     the stored bytes — the proof the body was recovered right (a mismatch is counted, never hidden);
 *   - the NEW order (the v2 guide placed at the top, the warnings last) is rendered and written to --out.
 *
 * Limits (stated in the record): the leg execution and the source task's execution are the newest non-superseded SUCCESS (production
 * uses the chainer's selection, which also skips an empty deliverable); gates and releases are read as of the dump; `live` is read
 * only to BUCKET. R10 runs after the sections in production and is not re-run here.
 *
 * EXIT RULE (non-zero on any breach): the dump parsed; 0 throws; every pov-program root with ≥ 1 leg renders; no platform verdict
 * word; every "released by" has a stored completion; "Author task" only for a leg whose source role is config_change_author; the
 * "delete any object" undo only on kubernetes-gitops legs; every laid-out report opens with the guide (after banner/H1) and ends
 * with the warnings when it has any; with --base, every recovered body reproduces the stored bytes.
 */
/* eslint-disable no-console */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import {
  computeProgramApplyGuideFact, placeProgramApplyGuideSection, renderProgramApplyGuide, legDeletesAddedObjects, APPLY_GUIDE_PROTOCOLS,
  APPLY_GUIDE_HEADING, type ApplyGuideReader,
} from '../lib/agents/harness/program-apply-guide';
import { appendReviewerWarningsSection, WARNINGS_SECTION_HEADING } from '../lib/services/report-warnings-section';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const dumpPath = arg('--dump'); const outDir = arg('--out'); const show = (arg('--show') ?? '').split(',').filter(Boolean);
const baseTree = arg('--base');
if (!dumpPath) { console.error('usage: --dump <roots.jsonl.gz> [--out <dir>] [--show id,id] [--base <tree>]'); process.exit(2); }
const base = baseTree ? require(path.resolve(baseTree, 'lib/agents/harness/program-apply-guide')) : null;

type LegEdit = { executionId: string | null; editApplication: unknown; reportMdSource?: unknown; banner?: boolean | null; sourceRole?: string | null; live: string | null };
type Dump = {
  root: string; title: string; status: string; protocol: string; stageId: string; qualityGate: string | null;
  children: Array<{ id: string; title: string; type: string; status: string; protocol: string | null }>;
  legEdits: Record<string, LegEdit>;
  refs: Array<{ executionId: string; path: string; target: string; sourceRevision: string | null }>;
  acts: Array<{ taskId: string; at: string; userId: string; name: string | null }>;
  rootRun?: { executionId: string; reportMd: string | null; reviewerWarnings: unknown; reportMdSource: Record<string, unknown> | null } | null;
};
const utcDate = (s: string) => new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

function readerOf(d: Dump): ApplyGuideReader {
  const roleBySource = new Map<string, string | null>();
  for (const e of Object.values(d.legEdits)) {
    const sid = (e?.reportMdSource as Record<string, unknown> | null)?.sourceTaskId;
    if (typeof sid === 'string') roleBySource.set(sid, e.sourceRole ?? null);
  }
  return {
    async stageTasks(stageId, cap) { return stageId === d.stageId ? d.children.slice(0, cap) : []; },
    async legEdit(id) {
      const e = d.legEdits[id];
      return { executionId: e?.executionId ?? null, editApplication: e?.editApplication ?? null, reportMdSource: e?.reportMdSource ?? null, reportBanner: e?.banner === true };
    },
    async taskRole(id) { return roleBySource.get(id) ?? null; },
    async heldBaseRefs(ex, cap) { return d.refs.filter((r) => r.executionId === ex).slice(0, cap); },
    async gateCompletions(ids, cap) {
      return d.acts.filter((a) => ids.includes(a.taskId)).map((a) => ({ taskId: a.taskId, at: utcDate(a.at), userId: a.userId, name: a.name }))
        .sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, cap);
    },
  };
}

/** Take the stored platform sections off the end: the guide (appended last until 2026-12-07), then the reviewer warnings. */
function recoverBody(stored: string): { body: string; hadGuide: boolean; hadWarnings: boolean } {
  let body = stored; let hadGuide = false; let hadWarnings = false;
  const g = body.lastIndexOf(`\n\n---\n\n${APPLY_GUIDE_HEADING}\n`);
  if (g >= 0) { body = body.slice(0, g); hadGuide = true; }
  const w = body.lastIndexOf(`\n\n---\n\n${WARNINGS_SECTION_HEADING}\n`);
  if (w >= 0) { body = body.slice(0, w); hadWarnings = true; }
  return { body, hadGuide, hadWarnings };
}

const VERDICT = /\b(approved|passed|verified|validated|safe|ready|correct|successful)\b/i;
(async () => {
  const rows = zlib.gunzipSync(fs.readFileSync(dumpPath)).toString('utf8').split('\n').filter((l) => l.trim().startsWith('{'));
  let parsed = 0, throws = 0, rendered = 0, notRendered = 0, verdictLines = 0, releasedWithoutRecord = 0, programRootsMissing = 0;
  let authorNamed = 0, authorWrong = 0, deleteWrong = 0, deleteMissing = 0, changeLegs = 0, undoChecked = 0;
  let laid = 0, layoutBad = 0, baseSame = 0, baseDiff = 0, baseSkipped = 0, afterH1 = 0, warningsLastN = 0;
  let maxGuideLines = 0, maxGuideRoot = '', maxApplyLine = 0, maxApplyRoot = '';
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
      const changeProtos = new Set(legs.filter((l) => l.protocol !== 'network-derivation-protocol').map((l) => l.protocol ?? 'unstamped'));
      const shape = [
        d.protocol === 'pov-program-protocol' ? 'pov-program' : 'value-chain(retired)',
        legs.some((l) => l.protocol === 'network-derivation-protocol') ? 'value-chain' : 'no-value-leg',
        lives.includes('all-read') || lives.includes('some-not-read') ? 'git-live' : lives.includes('git-only') ? 'git-only' : 'no-live-fact',
        legs.some((l) => l.status !== 'COMPLETED') ? 'failed/unfinished-leg' : 'all-legs-completed',
        changeProtos.size >= 2 ? `mixed-${changeProtos.size}-domain` : 'one-domain',
      ].join(' · ');
      bucket[shape] = bucket[shape] ?? { roots: 0, rendered: 0 };
      bucket[shape].roots++;
      const guide = renderProgramApplyGuide(fact, { qualityGateOutcome: d.qualityGate });
      if (!guide) { notRendered++; reasons[`${fact.reason}`] = (reasons[`${fact.reason}`] ?? 0) + 1;
        if (APPLY_GUIDE_PROTOCOLS.has(d.protocol) && legs.length) programRootsMissing++; continue; }
      rendered++; bucket[shape].rendered++;
      const gl = guide.split('\n').length;
      if (gl > maxGuideLines) { maxGuideLines = gl; maxGuideRoot = d.root; }
      for (const l of guide.split('\n')) {
        const platformOnly = l.replace(/"[^"]*"/g, '""');   // quoted titles are stored text, not platform words
        if (VERDICT.test(platformOnly)) { verdictLines++; console.log(`  VERDICT WORD ${d.root}: ${l}`); }
        if (/released by/.test(l)) {
          const id = /\(task `([^`]+)`\)/.exec(l)?.[1];
          if (!id || !d.acts.some((a) => a.taskId === id)) { releasedWithoutRecord++; console.log(`  RELEASED WITHOUT RECORD ${d.root}: ${l}`); }
        }
      }
      for (const leg of fact.legs ?? []) {
        if (leg.kind !== 'change') continue;
        changeLegs++;
        const named = guide.includes(`(task \`${leg.taskId}\`). Its report is the Author's package`) || guide.includes(`(task \`${leg.taskId}\`, status \`${leg.status}\`). Its report is the Author's package`);
        if (named) authorNamed++;
        if (named && d.legEdits[leg.taskId]?.sourceRole !== 'config_change_author') { authorWrong++; console.log(`  AUTHOR NAMED FOR NON-AUTHOR ${d.root} ${leg.taskId}`); }
        const undoLines = guide.split('\n').filter((x) => x.startsWith('   - Leg ') && (x.includes(': restore ') || x.includes(': follow the rollback')));
        const mine = undoLines.find((x) => x.startsWith(`   - Leg "${leg.title.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\\`*_[\]<>!#|]/g, (c) => `\\${c}`)}":`));
        if (!mine) continue;
        undoChecked++;
        const k8s = legDeletesAddedObjects(leg);
        if (!k8s && mine.includes('delete any object')) { deleteWrong++; console.log(`  DELETE ON NON-K8S ${d.root}: ${mine}`); }
        if (k8s && !mine.includes('delete any object')) { deleteMissing++; console.log(`  NO DELETE ON K8S ${d.root}: ${mine}`); }
      }
      // ── layout
      let layout: string | null = null;
      const stored = d.rootRun?.reportMd ?? null;
      if (stored) {
        const { body, hadGuide } = recoverBody(stored);
        if (base && hadGuide) {
          const oldFact = await base.computeProgramApplyGuideFact(readerOf(d), d.stageId);
          let old = appendReviewerWarningsSection(body, d.rootRun!.reviewerWarnings).content;
          old = base.appendProgramApplyGuideSection(old, oldFact, { qualityGateOutcome: d.qualityGate }).content;
          if (old === stored) baseSame++; else { baseDiff++; console.log(`  BASE RECOVERY MISMATCH ${d.root} (stored ${stored.length} vs ${old.length})`); }
        } else if (base) baseSkipped++;
        const placed = placeProgramApplyGuideSection(body, fact, { qualityGateOutcome: d.qualityGate });
        const w = appendReviewerWarningsSection(placed.content, d.rootRun!.reviewerWarnings);
        layout = w.content; laid++;
        if (placed.afterH1) afterH1++;
        const iGuide = layout.indexOf(APPLY_GUIDE_HEADING);
        const iBodyStart = layout.indexOf('\n\n---\n\n', iGuide);
        const iW = layout.lastIndexOf(WARNINGS_SECTION_HEADING);
        const head = layout.slice(0, iGuide);
        const okTop = iGuide >= 0 && (head === '' || /^(> ⚠ \*\*NOT RELEASED[\s\S]*?\n\n)?(# [^\n]*\n\n)?$/.test(head)) && iBodyStart > iGuide;
        const okEnd = w.appended === 0 || (iW > iBodyStart && layout.slice(iW).indexOf(APPLY_GUIDE_HEADING) < 0);
        if (w.appended > 0) warningsLastN++;
        if (!okTop || !okEnd) { layoutBad++; console.log(`  LAYOUT ${d.root} top=${okTop} end=${okEnd}`); }
        const ln = layout.split('\n').findIndex((x) => x.startsWith('3. **Apply.**')) + 1;
        if (ln > maxApplyLine) { maxApplyLine = ln; maxApplyRoot = d.root; }
      }
      if (outDir) {
        fs.writeFileSync(path.join(outDir, `${d.root}.guide.md`), `<!-- ${shape} -->\n${guide}\n`);
        if (layout !== null) fs.writeFileSync(path.join(outDir, `${d.root}.report.md`), layout);
        if (stored) fs.writeFileSync(path.join(outDir, `${d.root}.stored.md`), stored);
      }
      if (show.includes(d.root)) console.log(`\n===== ${d.root} (${shape})\n${guide}`);
    } catch (err) { throws++; console.log(`  THROW ${d.root}: ${(err as Error).stack}`); }
  }
  console.log(`\nrows ${rows.length} · parsed ${parsed} · rendered ${rendered} · not rendered ${notRendered} ${JSON.stringify(reasons)} · throws ${throws}`);
  for (const [k, v] of Object.entries(bucket).sort()) console.log(`  ${k.padEnd(100)} ${String(v.roots).padStart(4)} roots · ${v.rendered} rendered`);
  console.log(`change legs naming the Author: ${authorNamed} · layouts: ${laid} (guide after H1 ${afterH1}, at the very top ${laid - afterH1}; warnings last ${warningsLastN})`);
  console.log(`longest guide: ${maxGuideLines} lines (${maxGuideRoot}) · latest "3. Apply" line in a laid-out report: ${maxApplyLine} (${maxApplyRoot})`);
  if (base) console.log(`base recovery: ${baseSame} reproduce the stored bytes · ${baseDiff} differ · ${baseSkipped} stored before the guide existed (not compared)`);
  let fail = false;
  const check = (c: boolean, m: string) => { console.log(`${c ? '✅' : '❌'} ${m}`); if (!c) fail = true; };
  check(parsed > 0 && rendered > 0, 'the dump parsed and rendered (0 rows would read as clean)');
  check(throws === 0, `0 throws (${throws})`);
  check(programRootsMissing === 0, `every pov-program root with ≥ 1 leg renders (${programRootsMissing} missing)`);
  check(verdictLines === 0, `no platform verdict word in any rendered guide (${verdictLines})`);
  check(releasedWithoutRecord === 0, `every "released by" has a stored COMPLETED activity (${releasedWithoutRecord})`);
  check(authorWrong === 0 && authorNamed > 0, `"Author task" only where the source role is config_change_author (${authorNamed} named, ${authorWrong} wrong)`);
  check(deleteWrong === 0 && deleteMissing === 0 && undoChecked === changeLegs,
    `"delete any object" on kubernetes-gitops legs only, every change leg's undo line found (${undoChecked}/${changeLegs} checked, ${deleteWrong} wrong, ${deleteMissing} missing)`);
  check(laid > 0 && layoutBad === 0, `every laid-out report opens with the guide and ends with the warnings (${laid} laid out, ${layoutBad} bad)`);
  if (base) check(baseDiff === 0 && baseSame > 0, `with --base, every recovered body reproduces the stored report (${baseSame} same, ${baseDiff} differ)`);
  process.exit(fail ? 1 : 0);
})();
