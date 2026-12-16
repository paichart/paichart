/**
 * SBPW v1 — the chainer arm and the placement's read (2026-12-16). ONE walk, ONE render, used by BOTH:
 *   - the chainer (context-chainer.ts): an opted-in Harvester / Writer / Publication Reviewer gets the platform-written source section on
 *     its DIRECT predecessor's entry (Harvester ← Acquirer, Writer ← Harvester, Reviewer ← Writer), rendered inside that entry's
 *     `<prior_output>` after its text (render-pipeline-context.ts), and a `pipelineMetadata.sourceData` record of what was shown;
 *   - the report placement (disposition-placement-pre.ts): report.md's last section, from the deliverable's source execution.
 * Same inputs ⇒ same bytes ⇒ the same sha256 at every reader and in report.md, which is what the release binding compares.
 *
 * Inputs, all COMMITTED rows the run cannot change: the Acquirer reached through the RECORDED chain (never a stage scan, never an id an
 * agent named), the Acquirer TASK's own snapshot (the allow list, the aggregate specs, the step-1 code sha), and the Acquirer's stored
 * result.json `toolCalls` (the record DISPOSITIONS-AT-SOURCE reads). Never throws: every break is a named `notCarried` reason.
 */
import { logger } from '@/lib/logger';
import { findChainedAcquirer } from './source-block-compare-enrichment';
import { readSourceDataSnapshot, renderSourceData, SOURCE_DATA_ACQUIRER_ROLE, SOURCE_DATA_RENDER_VERSION, SOURCE_DATA_R9_VERSION } from './source-data';

/** Reader role → the predecessor role whose entry carries the section (X18: one entry, so a Reviewer chaining two renders it once). */
export const SOURCE_DATA_READER_PREDECESSOR: Readonly<Record<string, string>> = Object.freeze({
  artifact_harvester: 'synthesis_source_acquirer',
  editorial_writer: 'artifact_harvester',
  publication_reviewer: 'editorial_writer',
});
export const SOURCE_DATA_READERS: ReadonlySet<string> = new Set(Object.keys(SOURCE_DATA_READER_PREDECESSOR));

export interface SourceDataChainDb {
  agentExecution: { findUnique(a: { where: { id: string }; select: { id: true; context: true; config: true; taskId?: true } }): Promise<{ id: string; context: unknown; config: unknown; taskId?: string | null } | null> };
  agentArtifact: { findFirst(a: { where: { executionId: string; name: string }; select: { content: true } }): Promise<{ content: string | null } | null> };
  task: { findUnique(a: { where: { id: string }; select: { metadata: true } }): Promise<{ metadata: unknown } | null> };
}

/** The closed reason set (lane 2 imports it; never copy it). `no-carrying-predecessor` is a reader-record reason only; `source-changed` a
 *  placement reason only. */
export type NotCarriedReason = 'acquirer-not-found' | 'acquirer-ambiguous' | 'chain-record-absent' | 'acquirer-result-unreadable' | 'acquirer-not-opted-in'
  | 'snapshot-invalid' | 'snapshot-unavailable' | 'read-failed' | 'over-cap' | 'render-error' | 'no-carrying-predecessor' | 'source-changed';
/** `body` = the hashed bytes, emitted verbatim inside the carrying entry's prior_output; `sectionSha256 = sourceDataSha256(body)`. */
export type CarriedSourceData =
  | { carried: { body: string; sectionSha256: string; sectionBytes: number; acquirerExecutionId: string; hops: number; renderVersion: number; r9Version: string } }
  | { notCarried: NotCarriedReason };

/** The record of what a reader was shown (`pipelineMetadata.sourceData`; agent-execution writes it as the `sourceDataShown` context key). */
export interface SourceDataShown {
  version: 1;
  status: 'shown' | 'not-carried';
  reason?: string;
  sectionSha256: string | null;
  acquirerExecutionId: string | null;
  renderVersion: number;
  r9Version: string;
  carriedByExecutionId: string | null;
}

export function shownRecord(c: CarriedSourceData | null, carriedByExecutionId: string | null, fallbackReason = 'no-carrying-predecessor'): SourceDataShown {
  if (c && 'carried' in c) {
    return { version: 1, status: 'shown', sectionSha256: c.carried.sectionSha256, acquirerExecutionId: c.carried.acquirerExecutionId,
      renderVersion: c.carried.renderVersion, r9Version: c.carried.r9Version, carriedByExecutionId };
  }
  return { version: 1, status: 'not-carried', reason: c ? c.notCarried : fallbackReason, sectionSha256: null, acquirerExecutionId: null,
    renderVersion: SOURCE_DATA_RENDER_VERSION, r9Version: SOURCE_DATA_R9_VERSION, carriedByExecutionId: null };
}

/** The Acquirer execution `startExecutionId` is, or was (transitively) given. */
async function acquirerOf(db: SourceDataChainDb, startExecutionId: string): Promise<{ id: string; toolCalls: unknown; hops: number } | { reason: NotCarriedReason }> {
  const art = await db.agentArtifact.findFirst({ where: { executionId: startExecutionId, name: 'result.json' }, select: { content: true } });
  let parsed: Record<string, unknown> | null = null;
  try { parsed = art?.content ? (JSON.parse(art.content) as Record<string, unknown>) : null; } catch { parsed = null; }
  if (parsed?.agentRole === SOURCE_DATA_ACQUIRER_ROLE) {
    return Array.isArray(parsed.toolCalls) ? { id: startExecutionId, toolCalls: parsed.toolCalls, hops: 0 } : { reason: 'acquirer-result-unreadable' };
  }
  const found = await findChainedAcquirer(db as never, startExecutionId);
  if (!found.ok) {
    const r = found.reason;
    return { reason: r === 'acquirer-ambiguous' || r === 'chain-record-absent' || r === 'acquirer-result-unreadable' ? r : 'acquirer-not-found' };
  }
  return { id: found.executionId, toolCalls: found.toolCalls, hops: found.hops };
}

/**
 * From the carrying predecessor's execution: find the Acquirer, read its OWN snapshot, render. Never throws.
 */
export async function carrySourceData(db: SourceDataChainDb, startExecutionId: string): Promise<CarriedSourceData> {
  try {
    const acq = await acquirerOf(db, startExecutionId);
    if ('reason' in acq) return { notCarried: acq.reason };
    const exec = await db.agentExecution.findUnique({ where: { id: acq.id }, select: { id: true, context: true, config: true, taskId: true } });
    if (!exec?.taskId) return { notCarried: 'acquirer-not-found' };
    const task = await db.task.findUnique({ where: { id: exec.taskId }, select: { metadata: true } });
    const snap = readSourceDataSnapshot(task?.metadata);
    if (!snap) return { notCarried: 'acquirer-not-opted-in' };
    if (!snap.ok) return { notCarried: snap.reason };
    const out = renderSourceData(snap.snapshot, acq.toolCalls);
    if (out.fact.state !== 'computed') return { notCarried: 'render-error' };
    // Whole or nothing: over the cap no reader is shown it and report.md names why (team-lead 2026-12-16, 80 KB).
    if (out.overCap) return { notCarried: 'over-cap' };
    return { carried: { body: out.body, sectionSha256: out.sectionSha256, sectionBytes: out.sectionBytes, acquirerExecutionId: acq.id, hops: acq.hops,
      renderVersion: SOURCE_DATA_RENDER_VERSION, r9Version: SOURCE_DATA_R9_VERSION } };
  } catch (err) {
    logger.warn({ startExecutionId, err: err instanceof Error ? err.name : 'unknown', errorCode: 'SOURCE_DATA_CHAIN_READ_FAILED' },
      'source data walk failed — the section is carried as not carried (read-failed)');
    return { notCarried: 'read-failed' };
  }
}
