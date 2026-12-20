/**
 * PATH-QUOTE-FIDELITY — `markedStringQuotes`, the impure half (2026-12-19; DESIGN-v0 §1). Reads, read-only:
 *   - the role's own deliverable (`finalResponse`, data fences included), handed in by the registry;
 *   - the recorded answers of the Acquirer reached through the RECORDED chain of this execution (`findChainedAcquirer`, the move 1b
 *     walk: server-written `context.chainedPredecessors`, never a stage scan, never an id an agent named). The report Harvester and
 *     Writer make no service calls of their own (corpus 2026-12-19: 0 of 56), so the Acquirer's calls are every recorded answer.
 *
 * Never throws: every failure is a named `checked:false` reason. Logs codes and counts only — never text.
 */
import { logger } from '@/lib/logger';
import { recordedServiceAnswers } from './raw-tool-witness';
import { findChainedAcquirer, type SourceBlockDb } from './source-block-compare-enrichment';
import { computeMarkedStringQuotes, markedStringQuotesErrorFact, type MarkedStringQuotesFact } from './marked-string-quotes';
import { ARTIFACT_SYNTHESIS_PROTOCOL } from './report-measures';

/** Is this execution a report-pipeline run? Its own stored `protocolInjection` names the artifact-synthesis protocol. */
export function isReportProtocolInjection(pi: unknown): boolean {
  if (!pi || typeof pi !== 'object') return false;
  const p = pi as { delta?: { name?: unknown } | null; protocolNames?: unknown };
  if (p.delta && typeof p.delta === 'object' && p.delta.name === ARTIFACT_SYNTHESIS_PROTOCOL) return true;
  return Array.isArray(p.protocolNames) && p.protocolNames.includes(ARTIFACT_SYNTHESIS_PROTOCOL);
}

export async function computeMarkedStringQuotesFact(db: SourceBlockDb, input: { executionId: string | null; finalResponse: string | null | undefined }): Promise<MarkedStringQuotesFact> {
  try {
    if (!input.executionId) return computeMarkedStringQuotes(input.finalResponse, { ok: false });
    const acq = await findChainedAcquirer(db, input.executionId);
    return computeMarkedStringQuotes(input.finalResponse, acq.ok
      ? { ok: true, answers: recordedServiceAnswers(acq.toolCalls), acquirerExecutionId: acq.executionId }
      : { ok: false });
  } catch (err) {
    logger.warn({ executionId: input.executionId, err: err instanceof Error ? err.name : 'unknown', errorCode: 'MARKED_STRING_QUOTES_FAILED' },
      'markedStringQuotes failed — recorded as checked:false (enrichment-error)');
    return markedStringQuotesErrorFact();
  }
}
