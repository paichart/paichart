/**
 * DISPOSITIONS-AT-SOURCE — the placement's READS, done BEFORE the terminal transaction opens (code review X3: agent-execution F3,
 * execution-facts 3, sec-ops F3(ii)). Inside the transaction only the pure strip-and-place runs (disposition-report.ts), so a read
 * error can never abort the persist and the walk's ~6 reads never hold the execution-row lock.
 *
 * Reads only COMMITTED rows the run cannot change: the harness's `deliverableSourceTaskId`, the source task's spec snapshot, the
 * source's authoritative execution (the same selector options the extraction uses), and the recorded chain behind it. The transaction
 * re-selects the source execution; if it differs from the one walked here, the sections say "source-changed" rather than use this.
 *
 * Never throws. `none` ⇒ this report is not a disposition report (every other report.md is byte-identical); `unknown` ⇒ a read failed
 * before the snapshot could be seen (logged; the transaction places nothing — named residual).
 */
import type { PrismaClient } from '@prisma/client';
import { logger } from '@/lib/logger';
import { selectAuthoritativeExecution } from '@/lib/services/execution-selection';
import { carryReportDispositions, consumerSpecOf, type CarriedDispositions } from './disposition-chain';
import type { DispositionSpec } from './disposition-rules';
import { notCarriedSections, placeDispositionSectionsAsync, type PlacedReport } from './disposition-report';
import { openOutlineSession } from './markdown-outline';
import { carrySourceData, type CarriedSourceData } from './source-data-chain';
import { notCarriedSourceData, readSourceDataSnapshot, sourceDataReportSection, sourceDataSha256 } from './source-data';
import { createHash } from 'crypto';

/** Hard budget for the placement's two parses, in a worker thread (audit re-check: never on the event loop or in the transaction). */
// 4 s (audit re-check): production has 4 vCPU; a cold worker takes ~0.35–0.5 s and a real draft ~0.3 s — this runs outside the transaction.
export const PLACEMENT_PARSE_BUDGET_MS = 4000;

export type DispositionPre =
  | { kind: 'none' }
  | { kind: 'unknown' }
  | { kind: 'place'; sourceTaskId: string; sourceExecutionId: string | null; spec: DispositionSpec | null; carried: CarriedDispositions;
      /** The source's deliverable text exactly as the persist extracts it (the persist's own extractor), and its placement. */
      extractedText?: string; placement?: PlacedReport;
      /** DISPOSITIONS-AT-SOURCE sections placed? false only on an SBPW-only brief (no DISPOSITION SPEC). Absent ⇒ true (pre-SBPW shape). */
      das?: boolean;
      /** SBPW v1: present ONLY when the deliverable source opted in — the section to place (rendered, or saying why not) and its record. */
      sourceData?: { markdown: string; sectionSha256: string; carried: CarriedSourceData } };

export async function precomputeDispositionPlacement(
  db: PrismaClient,
  task: { id: string; type: string | null | undefined; povId: string | null },
  /** Test seam (audit G4): the authoritative-execution selector. Production uses the shared one. */
  select: typeof selectAuthoritativeExecution = selectAuthoritativeExecution,
  /** The persist's OWN extractor (result.json content → report text, or null), passed in so both sides produce the same bytes. */
  extract: (resultJsonContent: string) => string | null = () => null,
  outlineBudgetMs: number = PLACEMENT_PARSE_BUDGET_MS,
): Promise<DispositionPre> {
  if (task.type !== 'PIPELINE') return { kind: 'none' };
  let srcId: string;
  let spec: DispositionSpec | null;
  let das = true;
  let dasInvalid: string | null = null;
  let sdSnap: ReturnType<typeof readSourceDataSnapshot> = null;
  try {
    const harness = await db.task.findUnique({ where: { id: task.id }, select: { metadata: true } });
    const s = (harness?.metadata as Record<string, unknown> | null)?.deliverableSourceTaskId;
    if (typeof s !== 'string' || !s) return { kind: 'none' };
    srcId = s;
    const src = await db.task.findFirst({ where: { id: srcId, povId: task.povId ?? '__none__' }, select: { metadata: true } });
    if (!src) return { kind: 'none' };
    const cs = consumerSpecOf(src.metadata);
    // SBPW v1: the deliverable source's own opt-in. Neither ⇒ not a platform-sections report (every other report.md byte-identical).
    sdSnap = readSourceDataSnapshot(src.metadata);
    if (!cs && !sdSnap) return { kind: 'none' };
    if (!cs) { spec = null; das = false; }
    else if ('invalid' in cs) {
      if (!sdSnap) return { kind: 'place', sourceTaskId: srcId, sourceExecutionId: null, spec: null, carried: { notCarried: cs.reason } };
      spec = null; dasInvalid = cs.reason;
    } else spec = cs.spec;
  } catch (err) {
    // Before the spec is known: whether this is a disposition report at all is unknown (named residual; the persist records it).
    logger.warn({ taskId: task.id, err: err instanceof Error ? err.name : 'unknown', errorCode: 'DISPOSITION_PLACEMENT_PRE_FAILED' },
      'disposition placement reads failed before the spec was known — report.md is written without platform sections');
    return { kind: 'unknown' };
  }
  const sdOf = (c: CarriedSourceData) => {
    // report.md = the reserved heading + the SAME body §6 carried; the sha is the body's (the heading is outside it, as the frame is in §6).
    const markdown = 'carried' in c ? sourceDataReportSection(c.carried.body) : notCarriedSourceData(c.notCarried);
    return { markdown, sectionSha256: 'carried' in c ? c.carried.sectionSha256 : sourceDataSha256(markdown), carried: c };
  };
  const dasFields = { ...(das ? {} : { das: false as const }) };
  try {
    const { execution } = await select(db as never, srcId, { requireNonEmptyArtifact: true });
    const sdMissing = sdSnap ? { sourceData: sdOf({ notCarried: 'acquirer-not-found' }) } : {};
    if (!execution) return { kind: 'place', sourceTaskId: srcId, sourceExecutionId: null, spec, carried: { notCarried: 'acquirer-not-found' }, ...dasFields, ...sdMissing };
    const carried: CarriedDispositions = spec ? await carryReportDispositions(db as never, spec, execution.id) : { notCarried: (dasInvalid ?? 'consumer-snapshot-invalid') as never };
    // SBPW v1: the SAME walk and render as every opted-in reader's §6 (source-data-chain.ts), from the deliverable source's execution.
    const sourceData = sdSnap
      ? sdOf(sdSnap.ok ? await carrySourceData(db as never, execution.id) : { notCarried: sdSnap.reason })
      : undefined;
    const base = { kind: 'place' as const, sourceTaskId: srcId, sourceExecutionId: execution.id, spec, carried, ...dasFields, ...(sourceData ? { sourceData } : {}) };
    const art = await db.agentArtifact.findFirst({ where: { executionId: execution.id, name: 'result.json' }, orderBy: { createdAt: 'desc' }, select: { content: true } });
    const extractedText = art?.content ? extract(art.content) : null;
    if (!extractedText) return base;
    const sections = !das ? null : 'carried' in carried ? carried.carried.sections : notCarriedSections(carried.notCarried);
    const kind = 'carried' in carried ? (carried.carried.state === 'computed' ? 'computed' : 'not-computed') : 'not-carried';
    const session = openOutlineSession(outlineBudgetMs);
    try {
      const placement = await placeDispositionSectionsAsync(extractedText, sections, kind, (t) => session.outline(t),
        sourceData ? { markdown: sourceData.markdown, sectionSha256: sourceData.sectionSha256 } : null);
      return { ...base, extractedText, placement };
    } finally {
      session.close();
    }
  } catch (err) {
    // G2 (audit): the spec IS known, so the sections are still placed — saying why they could not be attached.
    logger.warn({ taskId: task.id, err: err instanceof Error ? err.name : 'unknown', errorCode: 'DISPOSITION_PLACEMENT_PRE_FAILED' },
      'disposition placement reads failed after the spec was known — the sections will say they could not be attached');
    return { kind: 'place', sourceTaskId: srcId, sourceExecutionId: null, spec, carried: { notCarried: 'read-failed' }, ...dasFields,
      ...(sdSnap ? { sourceData: sdOf({ notCarried: 'read-failed' }) } : {}) };
  }
}
