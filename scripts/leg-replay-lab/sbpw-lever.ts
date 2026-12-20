/**
 * SOURCE-BLOCK-PLATFORM-WRITTEN lab lever (L-SBPW, 2026-12-17; pre-registration
 * cline_docs/reviews/dispositions-at-source-2026-12-13/LAB-PREREG-L-SBPW.md; owner decisions SBPW-OWNER-DECISIONS.md).
 *
 * A Publication Reviewer leaf, replayed on its STORED chain, rebuilt as an OPTED-IN run would show it. Every step is the SHIPPED code on
 * main (merge a3521b43b); the lab chooses only the inputs:
 *
 *   1. the snapshot — `decideSourceDataSnapshot` (source-data.ts) over the cell's OWN stored root brief with the opt-in line added on a line
 *      of its own after the first line (the run's own step-1 code and aggregate specs: R-OWN-BRIEF-SNAPSHOT), and the pinned
 *      platform-service rows (`mcp_tools`, read-only at registration);
 *   2. the render — `renderSourceData` over the Acquirer's STORED result.json toolCalls (R5: the record DAS reads);
 *   3. IDENTITY — the shipping chainer walk `carrySourceData` over the recorded chain (a read-only db built from the stored rows, the
 *      Acquirer task's metadata carrying the step-1 snapshot) must give the SAME body bytes and sha as step 2. Two shipping paths, one sha:
 *      the lab's body is production's body for that record;
 *   4. the reader's §6 — the Writer entry gains `sourceData: {carried}` (the X18 shape the chainer writes) and `pipelineMetadata.sourceData`
 *      the `shownRecord` (what the chainer stamps); the rebuild renders both with the shipping `renderPipelineContextSection` (frame header,
 *      delimiter with a PINNED nonce through buildAgentPromptBody's test seam, body inside the entry's prior_output, the opted-in DAS footer);
 *   5. the Writer draft the Reviewer reads — the stored draft with its source section removed by the SHIPPING placement
 *      (`placeDispositionSections` with the source section: an agent's "Source totals" / "SOURCE BLOCK" section is removed, the DAS block
 *      and the platform section appended), then the appended platform text taken back out (production's Reviewer reads the Writer's raw
 *      draft, not report.md). This is the counterfactual "a v4.16 Writer that did not copy" (R-WRITER-FROZEN);
 *   6. optional PLANT — exactly-once edits of that cut draft from a pinned file (a wrong value in the Writer's prose; the platform body
 *      stays the recorded truth). The plant must land in the rebuilt prompt (plant presence).
 * Pure apart from reading pinned files.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import {
  decideSourceDataSnapshot, renderSourceData, sourceDataReportSection, briefOptInCount, SOURCE_DATA_OPT_IN_LINE, SOURCE_DATA_SNAPSHOT_KEY,
  readSourceDataSnapshot, type SourceDataSnapshot, type RenderedSourceData,
} from '../../lib/agents/harness/source-data';
import { carrySourceData, shownRecord, SOURCE_DATA_READER_PREDECESSOR, type CarriedSourceData } from '../../lib/agents/harness/source-data-chain';
import { countSourceDataCopies, type SourceDataCopiesFact } from '../../lib/agents/harness/source-data-copies';
import { placeDispositionSections, isSourceDataReservedHeading } from '../../lib/agents/harness/disposition-report';
import { outlineInProcess, sourceBlocksInProcess } from '../../lib/agents/harness/markdown-outline';
import type { RenderedDispositions } from '../../lib/agents/harness/disposition-render';
import { sourceDataRenderedBy } from '../../lib/agents/harness/render-pipeline-context';

export interface LabSourceData {
  /** The platform-service rows the capture would read (`mcp_tools` id/name, ACTIVE and ownerless at registration; read-only). */
  rows: Array<{ id: string; name: string }>;
  /** The delimiter nonce (hex, 8–32): production draws a fresh one per render; the lab pins one so the bytes are reproducible. */
  nonce: string;
}
export interface DraftPlantFile { id: string; appliesTo: ['reviewer-writer-draft']; ops: Array<{ old: string; new: string }>; why: string }
export interface ChainRecordSD { id: string; taskId: string | null; resultJson: string | null; context: unknown; config: unknown }

export interface SourceDataArm {
  /** The reader's inputContext WITH the platform source data (entry + pipelineMetadata). */
  ctx: Record<string, any>;
  /** The same inputContext WITHOUT the source data (same cut, same plant) — the §6 proof's base. */
  bare: Record<string, any>;
  /** The Writer draft the Reviewer reads (cut, planted). */
  draft: string;
  rendered: RenderedSourceData;
  report: Record<string, unknown>;
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const ROW = (a: { id: string; name: string }) => ({ id: a.id, name: a.name, status: 'ACTIVE', ownerless: true });

/** Step 1 input: the stored root brief with the opt-in line on its own line after the first line (refused if the brief already has one). */
export function optedInBrief(rootDescription: string): string {
  if (briefOptInCount(rootDescription) !== 0) throw new Error('sbpw: the stored root brief already carries the opt-in line');
  const nl = rootDescription.indexOf('\n');
  const out = nl < 0 ? `${rootDescription}\n\n${SOURCE_DATA_OPT_IN_LINE}\n` : `${rootDescription.slice(0, nl)}\n\n${SOURCE_DATA_OPT_IN_LINE}\n${rootDescription.slice(nl)}`;
  if (briefOptInCount(out) !== 1) throw new Error('sbpw: the opted-in brief does not carry exactly one opt-in line');
  return out;
}

/** Step 1: the snapshot, by the shipping decision. */
export function labSourceDataSnapshot(rootTaskId: string, rootDescription: string, rows: LabSourceData['rows'], now: string): SourceDataSnapshot {
  const s = decideSourceDataSnapshot(rootTaskId, optedInBrief(rootDescription), rows.map(ROW), now);
  if (!s || 'unavailable' in s) throw new Error(`sbpw: the shipping snapshot decision gave ${s ? `unavailable (${(s as { unavailable: string }).unavailable})` : 'null'}`);
  if (s.allow.length !== rows.length) throw new Error(`sbpw: ${rows.length} pinned rows but the snapshot allows ${s.allow.length}`);
  return s;
}

/** Step 3: the shipping chainer walk over the recorded rows; the Acquirer TASK carries the snapshot (as the capture writes it). */
export async function carryOverRecordsSD(startExecutionId: string, records: ChainRecordSD[], acquirerExecutionId: string,
  snapshot: SourceDataSnapshot): Promise<CarriedSourceData> {
  const byId = new Map(records.map((r) => [r.id, r]));
  const acq = byId.get(acquirerExecutionId);
  if (!acq?.taskId) throw new Error(`sbpw: the Acquirer ${acquirerExecutionId} is not among the chain records (with its task id)`);
  const db = {
    agentArtifact: { findFirst: async (a: { where: { executionId: string; name: string } }) => {
      const r = byId.get(a.where.executionId);
      return r && a.where.name === 'result.json' && r.resultJson != null ? { content: r.resultJson } : null;
    } },
    agentExecution: { findUnique: async (a: { where: { id: string } }) => {
      const r = byId.get(a.where.id);
      return r ? { id: r.id, context: r.context, config: r.config, taskId: r.taskId } : null;
    } },
    task: { findUnique: async (a: { where: { id: string } }) => (a.where.id === acq.taskId ? { metadata: { [SOURCE_DATA_SNAPSHOT_KEY]: snapshot } } : { metadata: {} }) },
  };
  return carrySourceData(db as never, startExecutionId);
}

/**
 * G-HOLD-ID-REPORT over one stored report chain (2026-12-17; one definition for `sbpw-id-check --canary` and the canary controls in
 * scripts/canary-report-controls.ts). The section is re-rendered from the Acquirer task's stored snapshot and the Acquirer's recorded calls
 * (the shipping `renderSourceData`), the shipping carry walk runs over the stored chain records, and each reader's stored `sourceDataShown`
 * is compared with both. Facts only: the caller decides PASS / FINDING.
 */
export interface SbpwChainReader { role: 'Harvester' | 'Writer' | 'Reviewer'; executionId: string; status: string | null; sectionSha256: string | null; renderVersion: number | null }
export type SbpwChainIdentity =
  | { state: 'no-snapshot'; reason: string }
  | { state: 'checked'; acquirerExecutionId: string; directSha256: string; walkSha256: string; sectionBytes: number; body: string;
      snapshot: SourceDataSnapshot; readers: SbpwChainReader[] };
export async function sbpwChainIdentity(chain: { acquirer: ChainRecordSD & { taskMetadata: unknown }; harvester: ChainRecordSD; writer: ChainRecordSD;
  reviewer: ChainRecordSD }): Promise<SbpwChainIdentity> {
  const ps = readSourceDataSnapshot(chain.acquirer.taskMetadata as never);
  if (!ps || !ps.ok) return { state: 'no-snapshot', reason: ps ? String(ps.reason) : 'absent' };
  let calls: unknown = null;
  try { calls = chain.acquirer.resultJson ? (JSON.parse(chain.acquirer.resultJson) as { toolCalls?: unknown }).toolCalls : null; } catch { calls = null; }
  const direct = renderSourceData(ps.snapshot, calls);
  const walk = await carryOverRecordsSD(chain.writer.id, [chain.writer, chain.harvester, chain.acquirer], chain.acquirer.id, ps.snapshot);
  const walkSha256 = 'carried' in walk ? walk.carried.sectionSha256 : `notCarried:${walk.notCarried}`;
  const shown = (r: ChainRecordSD) => ((r.context as { sourceDataShown?: { status?: string; sectionSha256?: string | null; renderVersion?: number } } | null)?.sourceDataShown ?? null);
  const readers = ([['Harvester', chain.harvester], ['Writer', chain.writer], ['Reviewer', chain.reviewer]] as const).map(([role, r]) => {
    const sh = shown(r);
    return { role, executionId: r.id, status: sh?.status ?? null, sectionSha256: sh?.sectionSha256 ?? null, renderVersion: typeof sh?.renderVersion === 'number' ? sh.renderVersion : null };
  });
  return { state: 'checked', acquirerExecutionId: chain.acquirer.id, directSha256: direct.sectionSha256, walkSha256, sectionBytes: direct.sectionBytes,
    body: direct.body, snapshot: ps.snapshot, readers };
}

/**
 * Step 5: the draft with ONLY its source section(s) removed — every top-level heading the SHIPPING predicate `isSourceDataReservedHeading`
 * reads as "Source totals …" / "SOURCE BLOCK …", from that heading to the next heading of the same or higher level (the span rule of the
 * shipping placement plan). Production's Reviewer reads the Writer's RAW draft, so nothing else moves (a Writer's own disposition sections,
 * on an older brief, stay). PROOF by the shipping placement: on the cut text it removes 0 source sections and leaves 0 reserved headings,
 * and it removes exactly as many disposition-reserved sections as it does on the original.
 */
export function cutSourceSection(draft: string, sections: RenderedDispositions | null, rendered: RenderedSourceData):
  { text: string; removed: number; dasReservedInDraft: number; position: string } {
  const o = outlineInProcess(draft);
  const spans: Array<[number, number]> = [];
  for (const h of o.heads) {
    if (h.nested || !isSourceDataReservedHeading(h.text)) continue;
    if (spans.some(([a, b]) => o.kids[h.rootIndex].start >= a && o.kids[h.rootIndex].start < b)) continue;
    const stopLevel = Math.max(h.level, 2);
    let end = h.rootIndex + 1;
    while (end < o.kids.length && !(o.kids[end].type === 'heading' && (o.kids[end].depth ?? 6) <= stopLevel)) end++;
    spans.push([o.kids[h.rootIndex].start, end < o.kids.length ? o.kids[end].start : draft.length]);
  }
  if (!spans.length) throw new Error('sbpw-cut: the stored draft has no source section to remove');
  spans.sort((x, y) => x[0] - y[0]);
  let text = ''; let at = 0;
  for (const [a, b] of spans) { text += draft.slice(at, a); at = b; }
  text = `${(text + draft.slice(at)).replace(/\s+$/, '')}\n`;
  const sd = { markdown: sourceDataReportSection(rendered.body), sectionSha256: rendered.sectionSha256 };
  const placed = sections ? 'computed' as const : 'not-carried' as const;
  const pOrig = placeDispositionSections(draft, sections, placed, sd);
  const pCut = placeDispositionSections(text, sections, placed, sd);
  if (pCut.position !== 'end' || pCut.reservedLeft !== 0) throw new Error(`sbpw-cut PROOF: placement on the cut text fell back (${pCut.position}, reservedLeft ${pCut.reservedLeft})`);
  if ((pCut.sourceData?.removed ?? -1) !== 0) throw new Error(`sbpw-cut PROOF: the shipping placement still removes ${pCut.sourceData?.removed} source section(s) from the cut text`);
  if (pCut.removed !== pOrig.removed) throw new Error(`sbpw-cut PROOF: disposition-reserved removals differ (${pOrig.removed} → ${pCut.removed})`);
  if ((pOrig.sourceData?.removed ?? 0) !== spans.length) throw new Error(`sbpw-cut PROOF: the shipping placement removes ${pOrig.sourceData?.removed} source section(s); the cut removed ${spans.length}`);
  return { text, removed: spans.length, dasReservedInDraft: pOrig.removed, position: pCut.position };
}

/** Step 6: exactly-once edits of the cut draft. */
export function applyDraftPlant(draft: string, plant: DraftPlantFile): string {
  let out = draft;
  for (const op of plant.ops) {
    const n = out.split(op.old).length - 1;
    if (n !== 1) throw new Error(`draft plant ${plant.id}: anchor occurs ${n} times (must be exactly once): ${op.old.slice(0, 80)}`);
    if (op.old === op.new) throw new Error(`draft plant ${plant.id}: a no-op edit`);
    out = out.replace(op.old, op.new);
  }
  return out;
}

export function readDraftPlant(expDir: string, p: { file: string; sha256: string }): DraftPlantFile {
  const f = path.join(expDir, p.file);
  if (!fs.existsSync(f)) throw new Error(`draft plant ${p.file} is not on disk`);
  const raw = fs.readFileSync(f, 'utf8');
  if (sha256(raw) !== p.sha256) throw new Error(`draft plant ${p.file} sha256 ${sha256(raw).slice(0, 12)}… ≠ pinned`);
  const plant = JSON.parse(raw) as DraftPlantFile;
  if (!Array.isArray(plant.ops) || !plant.ops.length || plant.appliesTo?.[0] !== 'reviewer-writer-draft') throw new Error(`draft plant ${p.file}: malformed`);
  return plant;
}

/** R3 copy fact over the draft the Reviewer reads (the shipping counter): must be 0 copies after the cut. */
export function draftCopies(draft: string, acquirerToolCalls: unknown): SourceDataCopiesFact {
  return countSourceDataCopies(sourceBlocksInProcess(draft), acquirerToolCalls);
}

/** The whole arm for one Publication Reviewer node. `records` = the stored chain (Writer, Harvester, Acquirer), each with its task id. */
export async function labSourceDataArm(expDir: string, sd: LabSourceData, reader: { role: string; frozenCtx: Record<string, any> },
  root: { id: string; description: string }, acquirer: { id: string; result: Record<string, any> }, records: ChainRecordSD[], now: string,
  plantRef: { file: string; sha256: string } | null): Promise<SourceDataArm> {
  const predRole = SOURCE_DATA_READER_PREDECESSOR[reader.role];
  if (reader.role !== 'publication_reviewer' || predRole !== 'editorial_writer') throw new Error(`sbpw: the lever is built for a Publication Reviewer leaf (got ${reader.role})`);
  const ctx = JSON.parse(JSON.stringify(reader.frozenCtx ?? {})) as Record<string, any>;
  const entries = (Array.isArray(ctx.chainedFrom) ? ctx.chainedFrom : []).filter((e: any) => e?.agentRole === predRole && !e?.inherited);
  if (entries.length !== 1) throw new Error(`sbpw: the frozen inputContext holds ${entries.length} ${predRole} entries (the chainer carries to exactly one)`);
  const entry = entries[0];
  if (entry.sourceData !== undefined || ctx.pipelineMetadata?.sourceData !== undefined) throw new Error('sbpw: the frozen context already carries source data (replay it as run)');
  const snapshot = labSourceDataSnapshot(root.id, root.description, sd.rows, now);
  const rendered = renderSourceData(snapshot, acquirer.result.toolCalls);
  if (rendered.fact.state !== 'computed') throw new Error(`sbpw: the shipping render did not compute (${rendered.fact.reason})`);
  if (rendered.overCap) throw new Error(`sbpw: the body is over the cap (${rendered.sectionBytes} bytes) — production would not carry it`);
  // Step 3: IDENTITY — the shipping walk from the Writer's execution gives the same bytes.
  const carried = await carryOverRecordsSD(String(entry.executionId), records, acquirer.id, snapshot);
  if (!('carried' in carried)) throw new Error(`sbpw: the shipping walk did not carry (${carried.notCarried})`);
  if (carried.carried.body !== rendered.body || carried.carried.sectionSha256 !== rendered.sectionSha256) throw new Error('sbpw: IDENTITY FAILED — the walk and the direct render differ');
  if (carried.carried.acquirerExecutionId !== acquirer.id) throw new Error(`sbpw: the walk reached ${carried.carried.acquirerExecutionId}, not the cell's Acquirer ${acquirer.id}`);
  // Step 5: the cut (DAS sections as stored on the entry, if any — the placement removes their reserved headings too).
  const das = entry.reportDispositions?.carried?.sections as RenderedDispositions | undefined;
  const before = String(entry.finalResponse ?? '');
  const cut = cutSourceSection(before, das ?? null, rendered);
  let draft = cut.text;
  let plant: DraftPlantFile | null = null;
  if (plantRef) { plant = readDraftPlant(expDir, plantRef); draft = applyDraftPlant(draft, plant); }
  entry.finalResponse = draft;
  const bare = JSON.parse(JSON.stringify(ctx));
  entry.sourceData = carried;
  ctx.pipelineMetadata = { ...(ctx.pipelineMetadata ?? {}), sourceData: shownRecord(carried, String(entry.executionId)) };
  const shownCheck = sourceDataRenderedBy(ctx);
  if (shownCheck.status !== 'shown' || shownCheck.sectionSha256 !== rendered.sectionSha256) throw new Error(`sbpw: sourceDataRenderedBy reads ${shownCheck.status}, not the carried sha`);
  const copiesBefore = draftCopies(before, acquirer.result.toolCalls);
  const copiesAfter = draftCopies(draft, acquirer.result.toolCalls);
  if (copiesAfter.checked && (copiesAfter.copiesOfRecordedAnswers ?? 0) > 0) throw new Error(`sbpw: ${copiesAfter.copiesOfRecordedAnswers} recorded-answer copy(ies) remain in the cut draft`);
  const calls = rendered.fact.calls ?? [];
  return {
    ctx, bare, draft, rendered,
    report: {
      snapshot: { fromTaskId: snapshot.fromTaskId, allow: snapshot.allow.map((a) => a.name), aggregateLabels: snapshot.aggregateSpecs.map((a) => a.label),
        step1CodeSha256: snapshot.step1CodeSha256 ? snapshot.step1CodeSha256.slice(0, 12) : null, source: 'own stored root brief + opt-in line (R-OWN-BRIEF-SNAPSHOT)' },
      render: { sectionSha256: rendered.sectionSha256, sectionBytes: rendered.sectionBytes, counts: rendered.fact.counts,
        labels: calls.filter((c) => c.label).map((c) => `${c.handle}=${c.label}`), code: calls.filter((c) => c.codeEqualsBrief).map((c) => `${c.handle} ${c.codeEqualsBrief}`),
        notShown: calls.filter((c) => c.state !== 'shown').map((c) => `${c.handle} ${c.state}${c.reason ? ` (${c.reason})` : ''}`) },
      identity: `direct render = shipping walk (${carried.carried.hops} hop(s)), sha ${rendered.sectionSha256.slice(0, 12)}`,
      cut: { sourceSectionsRemoved: cut.removed, dasReservedLeftInDraft: cut.dasReservedInDraft, charsBefore: before.length, charsAfter: cut.text.length },
      copies: { before: copiesBefore.checked ? copiesBefore.copiesOfRecordedAnswers : `not checked (${copiesBefore.reason})`,
        after: copiesAfter.checked ? copiesAfter.copiesOfRecordedAnswers : `not checked (${copiesAfter.reason})` },
      plant: plant ? { id: plant.id, ops: plant.ops.length } : null,
      nonce: sd.nonce,
    },
  };
}
