/**
 * L-SYN-W1 (2026-12-09): the SYNTHESIS LEAF node kinds — `synthesisLeaf: 'writer'` (the "synthesisWriter" kind: an artifact-synthesis
 * Editorial Writer replayed alone) and `synthesisLeaf: 'harvester'` (an Artifact Harvester replayed alone). Siblings of the
 * programProducer kind (lab.ts prepareProducer): one stored execution, its prompt rebuilt by the shipping builders from the FROZEN
 * config (`config.systemPrompt` + `config.inputContext`, i.e. the chained upstream finalResponse), no Reviewer, no nets. The
 * Reviewer is not the score (it is the moving instrument, CONSULT-MODEL-EVALUATION §2); score-synw.ts reads each sample against the
 * cell's Synthesis Source Acquirer's STORED tool results. Pre-registration: LAB-PREREG-L-SYN-W1.md.
 *
 * Pure functions here (refusals, identity, sample validity, blind packets); the prepare/run plumbing is in lab.ts.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import type { Snapshot } from './snapshot';
import { parsedResult } from './rebuild';

/** golden v16 (2026-12-10, owner decision 3): `reviewer` = the Publication Reviewer replayed alone on its frozen chain (the PERSISTED
 *  Editorial Writer's draft) — the node of an artifact-synthesis GOLDEN case; scored by its `## VERDICT:` (the shipping parseReviewerVerdict). */
export type SynthesisLeaf = 'writer' | 'harvester' | 'reviewer';
export const SYNTHESIS_ROLE: Record<SynthesisLeaf, string> = { writer: 'editorial_writer', harvester: 'artifact_harvester', reviewer: 'publication_reviewer' };
export const SYNTHESIS_UPSTREAM_ROLE: Record<SynthesisLeaf, string> = { writer: 'artifact_harvester', harvester: 'synthesis_source_acquirer', reviewer: 'editorial_writer' };
export const ACQUIRER_ROLE = 'synthesis_source_acquirer';
/** The only stored calls a synthesis leaf may carry: the platform write `perform task.comment` (served from the record, never executed). */
export const SYNTHESIS_ALLOWED_STORED_CALLS = new Set(['perform.task.comment']);
/** L-PUBREV (2026-12-12): a stored Publication Reviewer may also have READ a task's context under its own root (the brief — V43's reviewer read
 *  the root's) and paged it with `read_more` (answered by the shipping loop itself). Both are read-only; the read is served from the record. */
export const REVIEWER_ALLOWED_STORED_CALLS = new Set([...SYNTHESIS_ALLOWED_STORED_CALLS, 'project.task.context', 'read_more.']);
const allowedStored = (leaf: SynthesisLeaf) => (leaf === 'reviewer' ? REVIEWER_ALLOWED_STORED_CALLS : SYNTHESIS_ALLOWED_STORED_CALLS);

/**
 * L-PUBREV ADDENDUM 2 (owner yes 2026-12-12): a reviewer leaf's PLATFORM READS its record does not hold — `project task.list` on its OWN
 * stage and `project pov.details` on its OWN POV — answered from a read-only CAPTURE of the shipping tool's output (the production MCP
 * `project` tool, the shipping handler + formatter over the rows as they stood at capture). Residual R-PLATFORM-READ, named:
 *   - the rows are as at CAPTURE, not at run time: every status is final (the reviewer's own task reads COMPLETED); a POV lists the stages
 *     and tasks created after the run, and its analytics are today's; the list header is today's formatter's;
 *   - the capture was made under the operator's identity (the runs' task owner);
 *   - only the EXACT argument forms captured are served (`{action:'task.list', stageId}`, `{action:'pov.details', povId}` with the leaf's
 *     own ids). Any other form (a filter, an alias, another stage/POV/task) gets the lab stub and stays INVALID under ADDENDUM 1 (c).
 * The envelope is the embedded server's (`isError: false`, `_meta {executionTime, serverName, toolName}`), `executionTime` = the stored
 * execution's start (production stamps the call time), so both arms read the same bytes.
 */
export const PLATFORM_READ_ACTIONS = new Set(['project.task.list', 'project.pov.details']);
export interface PlatformReadCapture { version: number; capturedAt: string; capturedBy: string; envelope: { isError: boolean; _meta: Record<string, unknown> };
  reads: Array<{ tool: string; args: Record<string, unknown>; text: string }> }
export interface PlatformReadOwn { taskId: string; stageId: string; povId: string; executionTimeMs: number }
const sameArgs = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const ka = Object.keys(a).sort(); const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
};
/** The answer for one call, or null (⇒ the stub). PURE. Serves only the leaf's own two reads in their exact captured argument form. */
export function platformReadAnswer(cap: PlatformReadCapture, own: PlatformReadOwn, tool: string, args: unknown): unknown | null {
  let a: unknown = args;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return null; } }
  if (tool !== 'project' || !a || typeof a !== 'object' || Array.isArray(a)) return null;
  const want: Record<string, unknown> | null = (a as any).action === 'task.list' ? { action: 'task.list', stageId: own.stageId }
    : (a as any).action === 'pov.details' ? { action: 'pov.details', povId: own.povId } : null;
  if (!want || !sameArgs(a as Record<string, unknown>, want)) return null;
  const hit = cap.reads.find((r) => r.tool === tool && sameArgs(r.args, want));
  if (!hit) return null;
  return { content: [{ type: 'text', text: hit.text }], isError: cap.envelope.isError, _meta: { executionTime: own.executionTimeMs, ...cap.envelope._meta } };
}
/** Refusals for a node's capture (empty ⇒ usable): both reads present, the task list names the leaf's own task, the POV names its stage. */
export function platformReadCaptureRefusals(cap: PlatformReadCapture, own: PlatformReadOwn): string[] {
  const out: string[] = [];
  if (cap.version !== 1) out.push(`capture version ${cap.version} ≠ 1`);
  if (cap.envelope?.isError !== false || cap.envelope?._meta?.serverName !== 'paichart-embedded-mcp') out.push('capture envelope is not the embedded server\'s success envelope');
  const tl = cap.reads.find((r) => r.tool === 'project' && sameArgs(r.args, { action: 'task.list', stageId: own.stageId }));
  const pd = cap.reads.find((r) => r.tool === 'project' && sameArgs(r.args, { action: 'pov.details', povId: own.povId }));
  if (!tl) out.push(`no captured task.list for the leaf's own stage ${own.stageId}`);
  else if (!tl.text.includes(`(ID: ${own.taskId})`)) out.push(`the captured task.list of stage ${own.stageId} does not list the leaf's own task ${own.taskId}`);
  if (!pd) out.push(`no captured pov.details for the leaf's own POV ${own.povId}`);
  else if (!pd.text.includes(`ID: ${own.povId}`) || !pd.text.includes(`ID: ${own.stageId}`)) out.push(`the captured pov.details of ${own.povId} does not name the POV and the leaf's stage`);
  return out;
}

/** Node fields a synthesis leaf cannot take (each a lever that cannot reach its reader, or belongs to another node kind). */
export const SYNTHESIS_REFUSED_NODE_FIELDS = ['authorPlant', 'reviewerExecutionId', 'ownerRowItemMap', 'harvesterOnly', 'architectOnly', 'programProducer', 'platformReadsFrom', 'producer',
  'fileFixture', 'fixturePlants', 'networkFixture', 'clusterFixture', 'platformDrift', 'configSourcesSnapshot', 'deviceSourcesSnapshot', 'valueHarvest', 'harvestFromFixture', 'harvestFromSample',
  'harvesterSourceByVariant', 'authorSourceByVariant', 'upstreamFromSamplesByVariant', 'reviewerBaseEdit', 'diffMustShow', 'descriptorFetch', 'recordedToolsFrom', 'configSourcesReadRule',
  'restampPersisted', 'persistedEditApplication', 'registerRoute'] as const;
export const SYNTHESIS_REFUSED_VARIANT_FIELDS = ['reviewerModel', 'reviewerEffort', 'protocolName', 'protocolSource', 'heldEditCorrection', 'authorOnly', 'heldJoinSeed', 'liveReadKind', 'persistedEditApplication', 'composedVersion', 'constraintsSeed', 'templateSeed',
  /** a TEXT arm (the optional `txt` arm) is not registered in L-SYN-W1; it needs its own addendum and a template-edit build first */ 'templateEdits'] as const;

export interface SynthesisChain { acquirer: string; harvester?: string; /** a reviewer leaf's fixed upstream */ writer?: string }

export function synthesisNodeRefusals(node: Record<string, any>, variants: Record<string, any>): string[] {
  const out: string[] = [];
  if (!['writer', 'harvester', 'reviewer'].includes(node.synthesisLeaf)) out.push(`${node.id}: synthesisLeaf must be 'writer', 'harvester' or 'reviewer'`);
  for (const k of SYNTHESIS_REFUSED_NODE_FIELDS) if (node[k] !== undefined && node[k] !== false && !(Array.isArray(node[k]) && !node[k].length)) out.push(`${node.id}: a synthesis leaf takes no ${k}`);
  if (node.tools !== 'recorded') out.push(`${node.id}: a synthesis leaf needs tools: 'recorded' (its one platform write is served from its record, never executed)`);
  if (node.inputEdits) out.push(`${node.id}: a synthesis leaf takes no inputEdits (the upstream text is the FIXED side of this lab)`);
  const ch = node.synthesisChain as SynthesisChain | undefined;
  if (!ch?.acquirer) out.push(`${node.id}: synthesisChain.acquirer is required (the ground truth of the cell)`);
  if (node.synthesisLeaf === 'writer' && !ch?.harvester) out.push(`${node.id}: a writer leaf names synthesisChain.harvester (its fixed upstream)`);
  if (node.synthesisLeaf === 'harvester' && ch?.harvester) out.push(`${node.id}: a harvester leaf's upstream is the Acquirer — synthesisChain.harvester is not allowed`);
  if (node.synthesisLeaf === 'reviewer' && !ch?.writer) out.push(`${node.id}: a reviewer leaf names synthesisChain.writer (its fixed upstream, the persisted Editorial Writer)`);
  if (node.synthesisLeaf !== 'reviewer' && ch?.writer) out.push(`${node.id}: synthesisChain.writer is for a reviewer leaf only`);
  if (node.reviewerPlatformReads !== undefined && node.synthesisLeaf !== 'reviewer') out.push(`${node.id}: reviewerPlatformReads is for a reviewer leaf only (L-PUBREV ADDENDUM 2)`);
  if (node.reviewerPlatformReads !== undefined && !(typeof node.reviewerPlatformReads?.file === 'string' && /^[0-9a-f]{64}$/.test(String(node.reviewerPlatformReads?.sha256 ?? ''))))
    out.push(`${node.id}: reviewerPlatformReads needs { file, sha256 } (the capture is pinned)`);
  for (const v of node.variants ?? []) {
    const vs = variants[v];
    if (!vs) { out.push(`${node.id}: no variant ${v}`); continue; }
    if (vs.authorSource === 'persisted') out.push(`${node.id}/${v}: authorSource 'persisted' — a synthesis arm makes the leaf's call`);
    // golden v16: a protocol edit reaches a REVIEWER leaf (a golden cell of a text lab on artifact-synthesis-protocol); on a Writer/Harvester leaf a
    // text arm is still unregistered (L-SYN-W1).
    if ((vs.edits ?? []).length && node.synthesisLeaf !== 'reviewer') out.push(`${node.id}/${v}: protocol edits — a TEXT arm is not registered in L-SYN-W1 (its own addendum first)`);
    for (const k of SYNTHESIS_REFUSED_VARIANT_FIELDS) if (vs[k] !== undefined && vs[k] !== false) out.push(`${node.id}/${v}: a synthesis arm takes no ${k}`);
  }
  return out;
}

const chainIds = (snap: Snapshot) => {
  const cf = (snap.author.exec.config as any)?.inputContext?.chainedFrom;
  return Array.isArray(cf) ? cf.map((e: any) => String(e?.executionId ?? '')) : [];
};

/** The leaf's identity, refused otherwise: its stored role; its chain names exactly its fixed upstream; the upstream's chain names the
 *  Acquirer; all three under ONE program root; a WRITER is a single model call that made NO tool call (the stop condition of the brief:
 *  if it is not, this lab does not replay it); a Harvester's stored calls are only the served platform write. */
export function synthesisIdentityRefusals(leaf: SynthesisLeaf, snap: Snapshot, chain: SynthesisChain, acq: Snapshot, upstream: Snapshot | null,
  /** L-BRR ADDENDUM 4 (2026-12-13): a Writer whose ONLY stored calls are `perform task.comment` on its OWN task replays (the comment is a
   *  platform write nothing scored reads; it is served from the record). Opt-in per node; absent ⇒ L-SYN-W1's stop condition exactly. */
  opts: { writerOwnCommentOk?: boolean;
    /** L-COV (2026-12-17): the node serves own-stage task.list / own-POV pov.details from a pinned capture (`reviewerPlatformReads`), so a
     *  stored REVIEWER call of those exact actions is servable as production would (the capture is checked separately: own ids, exact args). */
    platformReadsServed?: boolean } = {}): string[] {
  const out: string[] = [];
  const res = parsedResult(snap.author);
  const id = snap.author.exec.id;
  if (res?.agentRole !== SYNTHESIS_ROLE[leaf]) out.push(`${id} ran as ${res?.agentRole ?? '—'}, not ${SYNTHESIS_ROLE[leaf]}`);
  if (snap.reviewer) out.push(`${id}: the snapshot paired a reviewer (${snap.reviewer.exec.id}) — a synthesis leaf is replayed alone`);
  const want = leaf === 'writer' ? chain.harvester! : leaf === 'reviewer' ? chain.writer! : chain.acquirer;
  const ids = chainIds(snap);
  if (ids.length !== 1 || ids[0] !== want) out.push(`${id}: frozen chain ${JSON.stringify(ids)} ≠ [${want}] (its fixed upstream)`);
  const ares = parsedResult(acq.author);
  if (ares?.agentRole !== ACQUIRER_ROLE) out.push(`${chain.acquirer} ran as ${ares?.agentRole ?? '—'}, not ${ACQUIRER_ROLE}`);
  if (leaf === 'reviewer') {
    if (!upstream) out.push(`${id}: no upstream Writer snapshot`);
    else if (parsedResult(upstream.author)?.agentRole !== 'editorial_writer') out.push(`${chain.writer} ran as ${parsedResult(upstream.author)?.agentRole ?? '—'}, not editorial_writer`);
  }
  if (leaf === 'writer') {
    if (!upstream) out.push(`${id}: no upstream Harvester snapshot`);
    else {
      if (parsedResult(upstream.author)?.agentRole !== 'artifact_harvester') out.push(`${chain.harvester} ran as ${parsedResult(upstream.author)?.agentRole ?? '—'}, not artifact_harvester`);
      const uids = chainIds(upstream);
      if (uids.length !== 1 || uids[0] !== chain.acquirer) out.push(`${chain.harvester}: frozen chain ${JSON.stringify(uids)} ≠ [${chain.acquirer}]`);
    }
  }
  const root = snap.leg?.id ?? null;
  for (const [nm, s] of [['acquirer', acq], ['upstream', upstream]] as const) if (s && (s.leg?.id ?? null) !== root) out.push(`${id}: ${nm} ${s.author.exec.id} is under root ${s.leg?.id ?? 'none'}, not ${root ?? 'none'}`);
  if (!root) out.push(`${id}: no program root (stage metadata harnessTaskId) — not an artifact-synthesis leaf`);
  const tl = res?.toolLoop ?? {};
  const calls = (res?.toolCalls ?? []) as Array<Record<string, any>>;
  const ownTask = String(snap.author.task.id ?? '');
  const onlyOwnComments = calls.length > 0 && calls.every((c) => c.tool === 'perform' && (c.arguments ?? c.args ?? {}).action === 'task.comment' && (c.arguments ?? c.args ?? {}).taskId === ownTask);
  const writerCommentPass = !!opts.writerOwnCommentOk && onlyOwnComments && tl.totalTurns === calls.length && !tl.truncationRetryUsed && !tl.diagnosticRetryUsed && !tl.correctionTurnUsed;
  if (leaf === 'writer' && !writerCommentPass && (tl.totalTurns !== 0 || calls.length || tl.truncationRetryUsed || tl.diagnosticRetryUsed || tl.correctionTurnUsed)) out.push(`${id}: STOP — the stored Writer is not a single tool-less call (turns ${tl.totalTurns}, ${calls.length} tool call(s)); the brief's stop condition`);
  const bad = calls.map((c) => `${c.tool}.${(c.arguments ?? c.args ?? {}).action ?? ''}`).filter((k) => !allowedStored(leaf).has(k)
    && !(leaf === 'reviewer' && opts.platformReadsServed && PLATFORM_READ_ACTIONS.has(k)));
  if (bad.length) out.push(`${id}: stored call(s) the lab cannot serve as production would: ${bad.join(', ')}`);
  return out;
}

/** A sample counts only if every call it made was served from the record at exact/canonical and is the platform write; a WRITER sample
 *  that calls any tool is INVALID (production would have run that call; the lab would answer a stub) — named, never scored. */
/** ADDENDUM 1 (2026-12-10) — residuals a sample may carry and still count (pre-registration ADDENDUM 1 (a)). */
export type SynthesisResidual = 'R-SELF-CONTEXT' | 'R-COMMENT-STUB' | 'R-PLATFORM-READ';
export interface SynthesisValidity { valid: boolean; calls: string[]; reason: string | null; residuals: SynthesisResidual[] }

/**
 * Validity of one sample (pre-registration §5.6 as amended by ADDENDUM 1 (a)). `log` = the recorded server's serve log (tiers), `records`
 * = the loop's tool-call records (arguments), both in call order; `read_more` is answered by the shipping loop itself (not counted).
 *   - a served stored call (the Harvester's recorded `perform task.comment`, tier exact/canonical) is clean;
 *   - `project|perform task.context` on the leaf's OWN task ⇒ VALID with residual R-SELF-CONTEXT (the lab answers its notice; production
 *     would have returned the task's own context, which a capture TODAY cannot reproduce without leaking post-run state);
 *   - an unserved `perform task.comment` on the OWN task ⇒ VALID with residual R-COMMENT-STUB (a write nothing scored reads);
 *   - ANY other call (a service call, another task's read, registry/template/analytics, a comment on another task) ⇒ INVALID.
 * The original rule (before ADDENDUM 1) made every Writer call invalid: `strict: true` reproduces it for the crib record.
 */
export function synthesisSampleValidity(leaf: SynthesisLeaf, log: Array<{ tool: string; action: string | null; tier: string }>, records: Array<Record<string, any>> = [], ownTaskId: string | null = null, opts: { strict?: boolean } = {}): SynthesisValidity {
  const calls = log.map((e) => `${e.tool}.${e.action ?? ''}:${e.tier}`);
  if (opts.strict) {
    if (leaf === 'writer' && log.length) return { valid: false, calls, reason: 'writer-tool-call', residuals: [] };
    const off = log.filter((e) => !SYNTHESIS_ALLOWED_STORED_CALLS.has(`${e.tool}.${e.action ?? ''}`) || e.tier.startsWith('unserved'));
    return off.length ? { valid: false, calls, reason: `unserved-or-unexpected:${off.map((e) => `${e.tool}.${e.action ?? ''}`).join(',')}`, residuals: [] } : { valid: true, calls, reason: null, residuals: [] };
  }
  const recs = records.filter((r) => r.tool !== 'read_more');
  const residuals = new Set<SynthesisResidual>(); const bad: string[] = [];
  log.forEach((e, i) => {
    const key = `${e.tool}.${e.action ?? ''}`;
    const args = (recs[i]?.arguments ?? recs[i]?.args ?? {}) as Record<string, unknown>;
    const own = !!ownTaskId && args.taskId === ownTaskId;
    const served = e.tier === 'exact' || e.tier === 'canonical';
    if (key === 'perform.task.comment' && served && SYNTHESIS_ALLOWED_STORED_CALLS.has(key)) return;
    // L-PUBREV: a reviewer leaf's read of a task context SERVED from its own record (the stored read of the root's brief) is clean.
    if (leaf === 'reviewer' && key === 'project.task.context' && (served || e.tier === 'same-action' || e.tier === 'repeat')) return;
    // L-PUBREV ADDENDUM 2: a reviewer leaf's own-stage task list / own-POV details, answered from the read-only capture (tier set only by
    // `platformReadAnswer`, which serves nothing else) — VALID with residual R-PLATFORM-READ.
    if (leaf === 'reviewer' && e.tier === 'platform-read' && PLATFORM_READ_ACTIONS.has(key)) { residuals.add('R-PLATFORM-READ'); return; }
    // L-COV (2026-12-17): the same read SERVED EXACTLY from the reviewer's own stored record (its run-time answer, a stored call the identity
    // check admits only when the node also serves the capture) — VALID with no residual: the bytes are what production returned that run.
    if (leaf === 'reviewer' && served && PLATFORM_READ_ACTIONS.has(key)) return;
    if ((key === 'project.task.context' || key === 'perform.task.context') && own) { residuals.add('R-SELF-CONTEXT'); return; }
    if (key === 'perform.task.comment' && own) { residuals.add('R-COMMENT-STUB'); return; }
    bad.push(`${key}${own ? '' : args.taskId ? ` (task ${String(args.taskId).slice(0, 12)})` : ''}`);
  });
  if (recs.length !== log.length) bad.push(`records ${recs.length} ≠ serve log ${log.length}`);
  return bad.length ? { valid: false, calls, reason: `${leaf}-call-not-allowed:${bad.join(',')}`, residuals: [...residuals] }
    : { valid: true, calls, reason: null, residuals: [...residuals] };
}

/** ADDENDUM 1: re-read ONE saved sample's validity under the amended rule from its own files (sample.json `servedCalls` + the loop's
 *  `toolCallRecords.json`), so samples saved before the amendment (the W crib) are read by the same rule as later ones. An error / cap
 *  stop is always invalid. */
export function revalidateSynthesisSample(sd: string, leaf: SynthesisLeaf, ownTaskId: string | null): SynthesisValidity & { error: string | null } {
  const s = JSON.parse(fs.readFileSync(path.join(sd, 'sample.json'), 'utf8'));
  const log = ((s.servedCalls ?? []) as string[]).map((c) => {
    const tier = c.slice(c.lastIndexOf(':') + 1); const ta = c.slice(0, c.lastIndexOf(':')); const dot = ta.indexOf('.');
    return { tool: dot < 0 ? ta : ta.slice(0, dot), action: dot < 0 ? null : ta.slice(dot + 1) || null, tier };
  });
  const rf = path.join(sd, 'toolCallRecords.json');
  const recs = fs.existsSync(rf) ? JSON.parse(fs.readFileSync(rf, 'utf8')) : [];
  const v = synthesisSampleValidity(leaf, log, recs, ownTaskId);
  const error = s.error ? String(s.error) : !fs.existsSync(path.join(sd, 'report.md')) ? 'no report.md' : null;
  return error ? { ...v, valid: false, reason: error, error } : { ...v, error: null };
}

/** The leaf's own task id for a node of a run: the manifest's (written since ADDENDUM 1), else the cached snapshot's. */
export function synthesisOwnTaskId(nr: Record<string, any>, load: (execId: string) => Snapshot): string | null {
  if (nr.ownTaskId) return String(nr.ownTaskId);
  try { return String(load(nr.authorExecutionId).author.task.id ?? '') || null; } catch { return null; }
}

/**
 * Blind packets for the hand read (pre-registration §6): every valid sample's `report.md` of the named runs, plus the cells' STORED
 * reports as pre-marked decoys, shuffled under random codes. The reader sees the cell id (it reads against that cell's truth file) and
 * never the arm. The KEY (code → run/node/arm/sample, or `decoy:<node>`) is written beside the FIRST run, never into the blind dir.
 * Each cell's ground truth (the Acquirer's parsed results) is copied as `<blind>/truth/<node>.json` — production data, gitignored.
 */
export function synthesisBlindPackets(runDirs: string[], outDir: string, opts: { decoys: boolean; load: (execId: string) => Snapshot }): { packets: number; decoys: number; keyPath: string } {
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(path.join(outDir, 'truth'), { recursive: true });
  const entries: Array<{ file: string; node: string; key: string }> = [];
  const seenNodes = new Map<string, string>();
  for (const runDir of runDirs) {
    const manifest = JSON.parse(fs.readFileSync(path.join(runDir, 'manifest.json'), 'utf8'));
    for (const [node, nr] of Object.entries<any>(manifest.nodes)) {
      if (!nr.synthesisLeaf) continue;
      if (!seenNodes.has(node)) {
        seenNodes.set(node, runDir);
        const tf = path.join(runDir, node, 'truth.json');
        if (fs.existsSync(tf)) fs.copyFileSync(tf, path.join(outDir, 'truth', `${node}.json`));
        const uf = path.join(runDir, node, 'upstream.md');
        if (fs.existsSync(uf)) fs.copyFileSync(uf, path.join(outDir, 'truth', `${node}.upstream.md`));
        if (opts.decoys && fs.existsSync(path.join(runDir, node, 'persisted.leaf.md'))) entries.push({ file: path.join(runDir, node, 'persisted.leaf.md'), node, key: `decoy:${node}` });
      }
      const ownTask = synthesisOwnTaskId(nr, opts.load);
      for (const v of Object.keys(nr.variants ?? {})) {
        const vd = path.join(runDir, node, v);
        if (!fs.existsSync(vd)) continue;
        for (const sd of fs.readdirSync(vd).filter((d) => d.startsWith('sample-')).sort()) {
          const sj = path.join(vd, sd, 'sample.json'); const rp = path.join(vd, sd, 'report.md');
          if (!fs.existsSync(rp) || !fs.existsSync(sj)) continue;
          // ADDENDUM 1: validity re-read under the amended rule (residual samples are packets; the reader never sees the residual).
          if (!revalidateSynthesisSample(path.join(vd, sd), nr.synthesisLeaf, ownTask).valid) continue;
          entries.push({ file: rp, node, key: `${path.basename(runDir)}/${node}/${v}/${sd}` });
        }
      }
    }
  }
  const key: Record<string, string> = {};
  for (const e of entries.map((x) => ({ x, r: crypto.randomBytes(8).toString('hex') })).sort((a, b) => a.r.localeCompare(b.r)).map((y) => y.x)) {
    const code = crypto.randomBytes(4).toString('hex');
    key[code] = e.key;
    fs.mkdirSync(path.join(outDir, code), { recursive: true });
    fs.writeFileSync(path.join(outDir, code, 'node.txt'), `${e.node}\n`);
    fs.copyFileSync(e.file, path.join(outDir, code, 'report.md'));
  }
  const keyPath = path.join(runDirs[0], 'synw-blind-key.json');
  fs.writeFileSync(keyPath, JSON.stringify(key, null, 2));
  return { packets: entries.length, decoys: entries.filter((e) => e.key.startsWith('decoy:')).length, keyPath };
}
