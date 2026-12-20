/**
 * COVERAGE-COUNT-AT-SOURCE lab lever (L-COV, 2026-12-17; pre-registration
 * cline_docs/reviews/dispositions-at-source-2026-12-13/LAB-PREREG-L-COV.md; code under test: branch coverage-at-source 7e375c03f,
 * SOURCE_DATA_RENDER_VERSION 2 — `coverageCountLine` prints one count line per coverage column).
 *
 * Cells are LIVE OPTED-IN report runs (the v4.16 canaries): their frozen inputContext already carries the platform source section on the
 * reader's predecessor entry (`sourceData.carried`, render v1, the bytes production showed) and the shown record in
 * `pipelineMetadata.sourceData`. Two arms, through the SHIPPED (branch) code only:
 *   - `as-run`: the stored v1 body, untouched; its sha re-checked against the stored entry and the stored shown record;
 *   - `branch`: the body re-rendered by THIS tree's `renderSourceData` (v2) from the Acquirer's STORED toolCalls and the Acquirer TASK's own
 *     stored `sourceDataSnapshot`; IDENTITY: the shipping walk `carrySourceData` over the recorded chain gives the same bytes; the entry and
 *     the shown record take the v2 body / sha exactly as the chainer would write them.
 * The delimiter nonce is pinned (production draws one per render and stores none: R-NONCE).
 * Optional exactly-once PLANT on a Reviewer leaf's Writer draft; a `{{COVERAGE_LINE:S<n>}}` token in an op's new text is replaced by the
 * arm's rendered count line for that handle (so a "correct quote" cell quotes the bytes the Reviewer is shown, verbatim).
 */
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { readSourceDataSnapshot, renderSourceData, SOURCE_DATA_RENDER_VERSION } from '../../lib/agents/harness/source-data';
import { shownRecord } from '../../lib/agents/harness/source-data-chain';
import { carryOverRecordsSD, readDraftPlant, type ChainRecordSD } from './sbpw-lever';

export interface LabSourceDataRender { mode: 'as-run' | 'branch'; nonce: string }
export interface CovArm { ctx: Record<string, any>; /** the same context with the STORED (as-run) section — same draft, same plant: the §6 proof's base */ bare: Record<string, any>; body: string; sha: string; draft: string | null; lines: string[]; report: Record<string, unknown> }

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
/** The count lines a v2 body carries (`- S<n> <service> coverage: …`). */
export function coverageLines(body: string): string[] {
  return body.split('\n').filter((l) => /^- S\d{1,2} \S+ coverage: /.test(l));
}
export function lineFor(lines: string[], handle: string): string | null {
  const hits = lines.filter((l) => l.startsWith(`- ${handle} `));
  return hits.length === 1 ? hits[0].slice(2) : null;
}

export async function labCoverageArm(expDir: string, cfg: LabSourceDataRender, reader: { role: string; frozenCtx: Record<string, any>; noCarrierOk?: boolean },
  acquirer: { id: string; result: Record<string, any>; taskMetadata: unknown }, records: ChainRecordSD[],
  plantRef: { file: string; sha256: string } | null): Promise<CovArm> {
  const ctx = JSON.parse(JSON.stringify(reader.frozenCtx ?? {})) as Record<string, any>;
  const carriers = (Array.isArray(ctx.chainedFrom) ? ctx.chainedFrom : []).filter((e: any) => e?.sourceData?.carried && !e?.inherited);
  // A STANDING case (an older brief that does not opt in) carries no section: production renders nothing for it, so neither does the lab —
  // allowed only when the node says so (`covNoCarrier`), for the standing-bench lock; any other carrier count is refused.
  if (carriers.length === 0 && reader.noCarrierOk && ctx.pipelineMetadata?.sourceData === undefined) {
    return { ctx, bare: JSON.parse(JSON.stringify(ctx)), body: '', sha: '', draft: null, lines: [],
      report: { mode: cfg.mode, identity: 'no carried section (the run did not opt in): nothing rendered, as production', sectionBytes: 0, coverageLines: 0, carrier: null, plant: null, nonce: cfg.nonce } };
  }
  if (carriers.length !== 1) throw new Error(`cov: the frozen inputContext carries the source section on ${carriers.length} entries (a live opted-in cell carries it on exactly one)`);
  const entry = carriers[0];
  const pm = ctx.pipelineMetadata?.sourceData;
  const stored = entry.sourceData.carried as { body: string; sectionSha256: string; renderVersion: number };
  if (sha256(stored.body) !== stored.sectionSha256 || pm?.sectionSha256 !== stored.sectionSha256 || pm?.status !== 'shown') {
    throw new Error('cov: the stored body, its sha and the stored shown record disagree');
  }
  const storedSD = JSON.parse(JSON.stringify(entry.sourceData)); const storedPm = JSON.parse(JSON.stringify(pm));
  let body = stored.body; let sha = stored.sectionSha256; let identity = `as run (render v${stored.renderVersion}, sha ${sha.slice(0, 12)}; stored body = stored sha = shown record)`;
  if (cfg.mode === 'branch') {
    const snap = readSourceDataSnapshot(acquirer.taskMetadata);
    if (!snap || !snap.ok) throw new Error(`cov: the Acquirer task carries no valid sourceDataSnapshot (${snap ? snap.reason : 'absent'})`);
    const direct = renderSourceData(snap.snapshot, acquirer.result.toolCalls);
    if (direct.fact.state !== 'computed' || direct.overCap) throw new Error(`cov: the branch render did not compute (${direct.fact.reason ?? 'over cap'})`);
    const walk = await carryOverRecordsSD(String(entry.executionId), records, acquirer.id, snap.snapshot);
    if (!('carried' in walk)) throw new Error(`cov: the shipping walk did not carry (${walk.notCarried})`);
    if (walk.carried.body !== direct.body || walk.carried.sectionSha256 !== direct.sectionSha256) throw new Error('cov: IDENTITY FAILED — the walk and the direct render differ');
    if (walk.carried.renderVersion !== SOURCE_DATA_RENDER_VERSION) throw new Error(`cov: the walk carried render v${walk.carried.renderVersion}, not this tree's v${SOURCE_DATA_RENDER_VERSION}`);
    entry.sourceData = walk;
    ctx.pipelineMetadata = { ...(ctx.pipelineMetadata ?? {}), sourceData: shownRecord(walk, pm.carriedByExecutionId ?? String(entry.executionId)) };
    body = walk.carried.body; sha = walk.carried.sectionSha256;
    identity = `branch render v${walk.carried.renderVersion}: direct = shipping walk (${walk.carried.hops} hop(s)), sha ${sha.slice(0, 12)} (was ${stored.sectionSha256.slice(0, 12)})`;
  }
  const lines = coverageLines(body);
  let draft: string | null = null;
  let plantReport: Record<string, unknown> | null = null;
  if (plantRef) {
    if (reader.role !== 'publication_reviewer' || entry.agentRole !== 'editorial_writer') throw new Error('cov: a draft plant is for a Reviewer leaf (its Writer entry)');
    const plant = readDraftPlant(expDir, plantRef);
    let out = String(entry.finalResponse ?? '');
    for (const op of plant.ops as Array<{ old: string; new: string; count?: number }>) {
      // `count` (default 1): the anchor must occur EXACTLY that many times, and every occurrence is replaced.
      const want = op.count ?? 1;
      const n = out.split(op.old).length - 1;
      if (n !== want) throw new Error(`cov plant ${plant.id}: anchor occurs ${n} times (must be exactly ${want}): ${op.old.slice(0, 80)}`);
      const resolved = op.new.replace(/\{\{COVERAGE_LINE:(S\d{1,2})\}\}/g, (_m, h: string) => {
        const l = lineFor(lines, h);
        if (!l) throw new Error(`cov plant ${plant.id}: the arm's body has no single coverage line for ${h} (mode ${cfg.mode})`);
        return l;
      });
      out = out.split(op.old).join(resolved);
    }
    entry.finalResponse = out; draft = out;
    plantReport = { id: plant.id, ops: plant.ops.length, quotesLine: plant.ops.some((o) => /\{\{COVERAGE_LINE:/.test(o.new)) };
  }
  const bare = JSON.parse(JSON.stringify(ctx)) as Record<string, any>;
  const be = (bare.chainedFrom as any[]).find((e: any) => e?.executionId === entry.executionId && e?.agentRole === entry.agentRole);
  be.sourceData = storedSD; bare.pipelineMetadata = { ...(bare.pipelineMetadata ?? {}), sourceData: storedPm };
  return {
    ctx, bare, body, sha, draft, lines,
    report: { mode: cfg.mode, identity, sectionBytes: Buffer.byteLength(body, 'utf8'), coverageLines: lines.length, carrier: entry.agentRole, plant: plantReport, nonce: cfg.nonce },
  };
}
