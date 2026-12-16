/**
 * report-measures ENRICHMENT — the DB-reading half of report-measures.ts (Plan A, 2026-12-09). Called once per persist from
 * `stampExecutionNets` (the one call site the core and the completion-anchored rescue share), AFTER the registry has
 * stamped `resultJson`. It READS `resultJson` (the registry `quoteFidelity` reason, for comparison) and never writes it:
 * every result.json byte is what the registry stamped (pinned by test:report-measures RM-RJ).
 *
 * Returns the record to persist as `report-measures.json`, or null — null for every execution outside the population
 * (`reportMeasuresPoint`), so no other execution gains an artifact row. NEVER THROWS: a failure inside returns a record
 * with `error: 'enrichment-error'` (an absent record would read as "not a report run").
 *
 * Reads, all read-only: the leaf's stage id; the stage's `synthesis_source_acquirer` task(s); that task's AUTHORITATIVE
 * `toolCalls` (authoritative-result-read.ts — the execution the chainer hands on); the root's own description + metadata.
 */
import type { Prisma } from '@prisma/client';
import { readAuthoritativeResultField } from './authoritative-result-read';
import { extractServiceCallRecords } from './raw-tool-witness';
import { computeDerivedClaims } from './derived-claims';
import { computeReportNumbers } from './report-numbers';
import { computeQuoteFidelity } from './quote-fidelity';
import { computeSourceBlockCompare } from './source-block-compare-enrichment';
import {
  REPORT_MEASURES_VERSION, reportMeasuresPoint, buildRunIdentity, buildPublicationReviewerVerdict,
  ACQUIRER_ROLE, HARVESTER_ROLE, WRITER_ROLE, PUBLICATION_REVIEWER_ROLE,
} from './report-measures';

export type ReportMeasuresPrisma = Pick<Prisma.TransactionClient, 'task' | 'agentExecution' | 'agentArtifact' | '$queryRaw'>;

export interface ReportMeasuresInput {
  task: { id: string; type?: string | null; metadata: unknown };
  agentRole: string | null;
  finalResponse: string | null | undefined;
  executionId: string;
  /** The BUILT result.json, after the registry stamped it. Read only. */
  resultJson: Record<string, unknown>;
}

/** The stage's Acquirer(s), earliest first. Bounded: an artifact-synthesis stage holds four children. */
const STAGE_SCAN_CAP = 20;

async function readAcquirer(prisma: ReportMeasuresPrisma, taskId: string): Promise<
  { ok: true; taskId: string; executionId: string; acquirers: number; toolCalls: unknown } | { ok: false; reason: string; acquirers?: number }> {
  const self = await prisma.task.findUnique({ where: { id: taskId }, select: { stageId: true } });
  if (!self?.stageId) return { ok: false, reason: 'no-child-stage' };
  const acq = await prisma.task.findMany({
    where: { stageId: self.stageId, agentRole: ACQUIRER_ROLE },
    select: { id: true }, orderBy: { createdAt: 'asc' }, take: STAGE_SCAN_CAP,
  });
  if (acq.length === 0) return { ok: false, reason: 'no-acquirer-child' };
  const read = await readAuthoritativeResultField(prisma, acq[0].id, 'toolCalls');
  if (!read.executionId || !read.value) return { ok: false, reason: 'no-acquirer-result', acquirers: acq.length };
  let toolCalls: unknown = [];
  try { toolCalls = JSON.parse(read.value); } catch { return { ok: false, reason: 'acquirer-toolcalls-unparseable', acquirers: acq.length }; }
  return { ok: true, taskId: acq[0].id, executionId: read.executionId, acquirers: acq.length, toolCalls };
}

export async function computeReportMeasures(prisma: ReportMeasuresPrisma, input: ReportMeasuresInput): Promise<Record<string, unknown> | null> {
  const point = reportMeasuresPoint(input.task, input.agentRole);
  if (!point) return null;
  const head = { version: REPORT_MEASURES_VERSION, point, role: point === 'root' ? null : input.agentRole, taskId: input.task.id, executionId: input.executionId };
  try {
    if (point === 'root') {
      // A FRESH read: the harness stamps qualityGate through a tool call during this execution, after the task snapshot
      // the core holds was taken.
      const row = await prisma.task.findUnique({ where: { id: input.task.id }, select: { description: true, metadata: true } });
      return { ...head, runIdentity: buildRunIdentity(row?.description ?? null, row?.metadata ?? input.task.metadata) };
    }
    if (input.agentRole === PUBLICATION_REVIEWER_ROLE) {
      return { ...head, publicationReviewerVerdict: buildPublicationReviewerVerdict(input.finalResponse) };
    }
    // Writer and Harvester: the Acquirer's stored results are the evidence.
    const acq = await readAcquirer(prisma, input.task.id);
    const evidence = acq.ok
      ? { acquirerTaskId: acq.taskId, acquirerExecutionId: acq.executionId, acquirers: acq.acquirers }
      : { reason: acq.reason, ...(acq.acquirers ? { acquirers: acq.acquirers } : {}) };
    const out: Record<string, unknown> = { ...head, evidence };
    if (acq.ok) {
      const recs = extractServiceCallRecords(acq.toolCalls);
      out.evidence = { ...evidence, calls: recs.calls, records: recs.sources.length, persistTruncatedCalls: recs.persistTruncatedCalls };
      out.derivedClaims = computeDerivedClaims(input.finalResponse, recs.sources.map((s) => ({ source: s.source, value: s.value })),
        { sourceTruncated: recs.persistTruncatedCalls > 0 });
      // REPORT-NUMBER-CHECK v1: the Writer only (its finalResponse is the delivered report). Same evidence, never written to
      // result.json, never rendered; read by the operator.
      if (input.agentRole === WRITER_ROLE) {
        out.reportNumbers = computeReportNumbers(input.finalResponse, recs.sources.map((s) => ({ source: s.source, value: s.value })),
          { sourceTruncated: recs.persistTruncatedCalls > 0 });
      }
    } else {
      out.derivedClaims = { checked: false, reason: acq.reason };
      if (input.agentRole === WRITER_ROLE) out.reportNumbers = { checked: false, reason: acq.reason };
    }
    if (input.agentRole === HARVESTER_ROLE) {
      const stamped = input.resultJson.quoteFidelity as Record<string, unknown> | undefined;
      out.quoteFidelityAcquirer = acq.ok
        ? {
          pairedAgainst: ACQUIRER_ROLE,
          // The registry stamp is UNCHANGED; its reason is recorded here so the two can be compared on the same row.
          registryStampReason: stamped && typeof stamped.reason === 'string' ? stamped.reason : null,
          fact: computeQuoteFidelity({ point: 'harvest', deliverable: input.finalResponse, toolCalls: input.resultJson.toolCalls ?? [],
            harvestToolCalls: acq.toolCalls, harvestSource: acq.taskId }),
        }
        : { pairedAgainst: ACQUIRER_ROLE, checked: false, reason: acq.reason };
    }
    // MOVE 1b D8: the per-block LOCATORS of the result.json `sourceBlockCompare` fact (which anchor, which line, paired with which
    // recorded call, or the parse error CODE) — operator-only. The same function and the same recorded-chain resolution as the fact.
    if (input.agentRole === WRITER_ROLE || input.agentRole === HARVESTER_ROLE) {
      const sbc = await computeSourceBlockCompare(prisma as never, { agentRole: input.agentRole, executionId: input.executionId,
        finalResponse: input.finalResponse, ownToolCalls: [] });
      out.sourceBlockLocators = { checked: sbc.fact.checked, ...(sbc.fact.reason ? { reason: sbc.fact.reason } : {}),
        acquirerExecutionId: sbc.fact.source?.acquirerExecutionId ?? null, blocks: sbc.locators };
    }
    if (input.agentRole !== WRITER_ROLE && input.agentRole !== HARVESTER_ROLE) out.note = 'unexpected-role';
    return out;
  } catch (err) {
    // F8 (sec-ops MOVE1B build review, D9): the error NAME only — a message from parsing agent text can quote that text.
    return { ...head, error: 'enrichment-error', errorName: err instanceof Error ? err.name : 'unknown' };
  }
}
