/**
 * Move 1b — SOURCE-BLOCK COMPARE, the impure half (2026-12-14; MOVE1B-SYNTHESIS.md). Reads, all read-only:
 *   - the agent's deliverable (finalResponse), parsed ONCE by the reference markdown parser in a WORKER with a hard budget
 *     (markdown-outline.ts — the DAS shape; nothing parses markdown on the calling thread);
 *   - the recorded `toolCalls` of the Acquirer:
 *       · the Acquirer itself — its OWN built result (`ctx.toolCalls`, persist truncation applied);
 *       · a Harvester or Writer — found by walking the RECORDED chain from this execution (`context.chainedPredecessors`, server
 *         written; the DAS7 rule), never a stage scan and never an id an agent named. Each hop reads a predecessor's result.json.
 *
 * Never throws: every failure is a named `checked:false` reason. Logs carry codes and counts only — never `err.message`, never block
 * text (D9: a V8 JSON error message quotes its input). A look-alike anchor heading is a security event (sec-ops F3/C6).
 */
import { logger } from '@/lib/logger';
import { readChainedRecord } from './chained-record';
import { recordedServiceAnswers } from './raw-tool-witness';
import { parseSourceBlocksInWorker, type SourceBlockNode } from './markdown-outline';
import { skeleton, plainHeadingForm, withinParseGuard } from './disposition-report';
import {
  compareSourceBlocks, extractSourceBlocks, notChecked, SOURCE_BLOCK_ACQUIRER_ROLE, type BlockLocator, type SourceBlockCompareFact,
} from './source-block-compare';

/** One worker parse per persist; the DAS placement budget. */
export const SOURCE_BLOCK_PARSE_BUDGET_MS = 4000;
/** Acquirer → Harvester → Writer: the Writer's Acquirer is two hops up. One spare. */
export const SOURCE_BLOCK_CHAIN_MAX_HOPS = 3;
/** The roles a walk may pass THROUGH on its way to the Acquirer. */
const PASS_THROUGH_ROLES: ReadonlySet<string> = new Set(['artifact_harvester']);

export interface SourceBlockDb {
  agentExecution: { findUnique(a: { where: { id: string }; select: { id: true; context: true; config: true } }): Promise<{ id: string; context: unknown; config: unknown } | null> };
  agentArtifact: { findFirst(a: { where: { executionId: string; name: string }; select: { content: true } }): Promise<{ content: string | null } | null> };
}

type AcquirerRead = { ok: true; executionId: string; toolCalls: unknown; hops: number } | { ok: false; reason: string };

/** Walk the recorded chain from `executionId` to the Acquirer execution it was (transitively) given. */
export async function findChainedAcquirer(db: SourceBlockDb, executionId: string): Promise<AcquirerRead> {
  let frontier = [executionId];
  const seen = new Set<string>([executionId]);
  for (let hop = 1; hop <= SOURCE_BLOCK_CHAIN_MAX_HOPS; hop++) {
    const preds: string[] = [];
    for (const id of frontier) {
      const exec = await db.agentExecution.findUnique({ where: { id }, select: { id: true, context: true, config: true } });
      if (!exec) continue;
      const { record } = readChainedRecord(exec);
      if (record?.status === 'chained') for (const p of Object.values(record.ids)) if (!seen.has(p)) { seen.add(p); preds.push(p); }
    }
    if (!preds.length) return { ok: false, reason: hop === 1 ? 'chain-record-absent' : 'acquirer-not-in-chain' };
    const found: Array<{ id: string; toolCalls: unknown }> = [];
    const next: string[] = [];
    for (const id of preds) {
      const art = await db.agentArtifact.findFirst({ where: { executionId: id, name: 'result.json' }, select: { content: true } });
      let parsed: Record<string, unknown> | null = null;
      try { parsed = art?.content ? (JSON.parse(art.content) as Record<string, unknown>) : null; } catch { parsed = null; }
      if (!parsed) continue;
      if (parsed.agentRole === SOURCE_BLOCK_ACQUIRER_ROLE) found.push({ id, toolCalls: parsed.toolCalls });
      else if (typeof parsed.agentRole === 'string' && PASS_THROUGH_ROLES.has(parsed.agentRole)) next.push(id);
    }
    if (found.length > 1) return { ok: false, reason: 'acquirer-ambiguous' };
    if (found.length === 1) {
      return Array.isArray(found[0].toolCalls)
        ? { ok: true, executionId: found[0].id, toolCalls: found[0].toolCalls, hops: hop }
        : { ok: false, reason: 'acquirer-result-unreadable' };
    }
    if (!next.length) return { ok: false, reason: 'acquirer-not-in-chain' };
    frontier = next;
  }
  return { ok: false, reason: 'acquirer-not-in-chain' };
}

export interface SourceBlockCompareInput {
  agentRole: string | null;
  executionId: string | null;
  finalResponse: string | null | undefined;
  ownToolCalls: unknown;
  /** Test seam: the worker parse (production: `parseSourceBlocksInWorker`). */
  parse?: (text: string, budgetMs: number) => Promise<SourceBlockNode[]>;
}

/** The fact and the per-block locators (the locators go to report-measures.json only, D8). Never throws. */
export async function computeSourceBlockCompare(db: SourceBlockDb, input: SourceBlockCompareInput): Promise<{ fact: SourceBlockCompareFact; locators: BlockLocator[] }> {
  try {
    const text = typeof input.finalResponse === 'string' ? input.finalResponse : '';
    if (!text) return { fact: notChecked('no-deliverable'), locators: [] };
    let toolCalls: unknown;
    let source: SourceBlockCompareFact['source'];
    if (input.agentRole === SOURCE_BLOCK_ACQUIRER_ROLE) {
      toolCalls = input.ownToolCalls;
      source = { role: 'self', acquirerExecutionId: input.executionId, hops: 0 };
    } else {
      if (!input.executionId) return { fact: notChecked('no-execution-id'), locators: [] };
      const acq = await findChainedAcquirer(db, input.executionId);
      if (!acq.ok) return { fact: notChecked(acq.reason), locators: [] };
      toolCalls = acq.toolCalls;
      source = { role: 'chained', acquirerExecutionId: acq.executionId, hops: acq.hops };
    }
    if (!withinParseGuard(text)) return { fact: notChecked('parse-guarded', { source }), locators: [] };
    let nodes: SourceBlockNode[];
    try {
      nodes = await (input.parse ?? parseSourceBlocksInWorker)(text, SOURCE_BLOCK_PARSE_BUDGET_MS);
    } catch (err) {
      const code = err instanceof Error && err.message === 'outline-timeout' ? 'parse-timeout' : 'parse-failed';
      return { fact: notChecked(code, { source }), locators: [] };
    }
    const ex = extractSourceBlocks(nodes, skeleton, plainHeadingForm);
    if (ex.lookalikeAnchors > 0) {
      logger.warn({ executionId: input.executionId, securityEvent: true, errorCode: 'SOURCE_BLOCK_ANCHOR_LOOKALIKE', count: ex.lookalikeAnchors },
        'a source-block heading written with look-alike letters was read as an anchor (its blocks are compared)');
    }
    return compareSourceBlocks(recordedServiceAnswers(toolCalls), ex, source);
  } catch (err) {
    // D9: the error NAME only — a JSON or parser error message can quote the agent's text.
    logger.warn({ executionId: input.executionId, err: err instanceof Error ? err.name : 'unknown', errorCode: 'SOURCE_BLOCK_COMPARE_FAILED' },
      'source-block compare failed — recorded as checked:false (enrichment-error)');
    return { fact: notChecked('enrichment-error'), locators: [] };
  }
}
