/**
 * DISPOSITIONS-AT-SOURCE chainer arm (2026-12-13; design §2.3, execution-facts R2). Delivers the Acquirer's stamped
 * `reportDispositions` to the Writer and the Reviewer, which are two and three hops downstream (Acquirer → Harvester → Writer →
 * Reviewer; each chains only its direct predecessor).
 *
 * BINDING: the walk follows the RECORDED chain only — each execution's server-stamped `context.chainedPredecessors` (which
 * predecessor executions it was actually given) — never "the stage's newest Acquirer". So a re-run Acquirer can never put a fresh
 * table beside a draft written from the old one. The fact must also carry the SAME spec sha as the consumer's own snapshot.
 *
 * Readers: the Writer and the Reviewer only (prompt-construction R3 — never the Harvester, whose retyped copy would reach the
 * Writer inside `<prior_output>`). Any break ⇒ a named `notCarried` reason, rendered as one line; never silence.
 * Never throws.
 */
import { logger } from '@/lib/logger';
import { sliceSurrogateSafe } from '../../utils/surrogate-safe';
import { readChainedRecord } from './chained-record';
import { canonicalIp, specSha256Of, validateDispositionSpec, DISPOSITION_SPEC_SNAPSHOT_KEY, type DispositionSpec, type EvalResult } from './disposition-rules';
import { renderDispositionSections, type RenderedDispositions } from './disposition-render';

export const DISPOSITION_READERS: ReadonlySet<string> = new Set(['editorial_writer', 'publication_reviewer']);
export const DISPOSITION_CHAIN_MAX_HOPS = 3;
/** The direct predecessor of a reader (the Writer's Harvester, the Reviewer's Writer). Checked FIRST, from the already-loaded
 *  dependency row, so no other chain on the platform gains a query. */
export const DISPOSITION_PREDECESSOR_ROLES: ReadonlySet<string> = new Set(['artifact_harvester', 'editorial_writer']);
/** X18 (agent-execution F10): which direct predecessor each reader walks from — so a Reviewer that depends on BOTH the Writer and the
 *  Harvester renders the sections once, from the Writer. */
export const DISPOSITION_READER_PREDECESSOR: Readonly<Record<string, string>> = Object.freeze({
  editorial_writer: 'artifact_harvester',
  publication_reviewer: 'editorial_writer',
});

export interface DispositionChainDb {
  agentExecution: { findUnique(a: { where: { id: string }; select: { id: true; context: true; config: true } }): Promise<{ id: string; context: unknown; config: unknown } | null> };
  agentArtifact: { findFirst(a: { where: { executionId: string; name: string }; select: { content: true } }): Promise<{ content: string | null } | null> };
}

export type CarriedDispositions =
  /** X11: only what a reader renders — never the fact's per-IP values (they are in the sections already). */
  | { carried: { fromExecutionId: string; hops: number; state: string; reason?: string; sections: RenderedDispositions } }
  | { notCarried: 'consumer-snapshot-invalid' | 'spec-unavailable' | 'chain-record-absent' | 'acquirer-not-found' | 'ambiguous' | 'spec-mismatch' | 'read-failed' };

/** The consumer's own snapshot spec, or null when it has none (⇒ the arm does nothing at all). */
export function consumerSpecOf(metadata: unknown): { spec: DispositionSpec } | { invalid: true; reason: 'consumer-snapshot-invalid' | 'spec-unavailable' } | null {
  const snap = (metadata as Record<string, unknown> | null)?.[DISPOSITION_SPEC_SNAPSHOT_KEY];
  if (snap === undefined || snap === null) return null;
  if (typeof (snap as { unavailable?: unknown }).unavailable === 'string') return { invalid: true, reason: 'spec-unavailable' };
  const spec = (snap as { spec?: unknown }).spec;
  const v = validateDispositionSpec(spec);
  return v.ok ? { spec: v.spec } : { invalid: true, reason: 'consumer-snapshot-invalid' };
}

export async function carryReportDispositions(db: DispositionChainDb, consumerSpec: DispositionSpec, startExecutionId: string): Promise<CarriedDispositions> {
  try {
    const want = specSha256Of(consumerSpec);
    let frontier = [startExecutionId];
    const seen = new Set<string>();
    for (let hop = 0; hop <= DISPOSITION_CHAIN_MAX_HOPS && frontier.length; hop++) {
      const found: Array<{ fact: Record<string, unknown>; id: string }> = [];
      const next: string[] = [];
      for (const id of frontier) {
        if (seen.has(id)) continue;
        seen.add(id);
        const art = await db.agentArtifact.findFirst({ where: { executionId: id, name: 'result.json' }, select: { content: true } });
        let parsed: Record<string, unknown> | null = null;
        try { parsed = art?.content ? (JSON.parse(art.content) as Record<string, unknown>) : null; } catch { parsed = null; }
        const fact = parsed?.reportDispositions;
        if (fact && typeof fact === 'object' && !Array.isArray(fact)) {
          found.push({ fact: fact as Record<string, unknown>, id });
          continue;
        }
        const exec = await db.agentExecution.findUnique({ where: { id }, select: { id: true, context: true, config: true } });
        if (!exec) continue;
        const { record } = readChainedRecord(exec);
        if (record?.status === 'chained') next.push(...Object.values(record.ids));
      }
      if (found.length > 1 && new Set(found.map((f) => JSON.stringify(f.fact))).size > 1) return { notCarried: 'ambiguous' };
      if (found.length) {
        const f = found[0];
        // X6: only a COMPUTED fact asserts rules, so only it must match the consumer's spec. A not-computed fact (errorFact, a
        // malformed snapshot) carries its own reason, never "spec-mismatch".
        if (f.fact.state === 'computed' && f.fact.specSha256 !== want) return { notCarried: 'spec-mismatch' };
        return { carried: { fromExecutionId: f.id, hops: hop, state: sliceSurrogateSafe(String(f.fact.state ?? 'unknown'), 32),
          ...(typeof f.fact.reason === 'string' ? { reason: sliceSurrogateSafe(f.fact.reason, 64) } : {}), sections: sectionsFromFact(consumerSpec, f.fact) } };
      }
      if (!next.length && hop === 0) return { notCarried: 'chain-record-absent' };
      frontier = next;
    }
    return { notCarried: 'acquirer-not-found' };
  } catch (err) {
    // X13: codes only, never values.
    logger.warn({ startExecutionId, err: err instanceof Error ? err.name : 'unknown', errorCode: 'DISPOSITION_CHAIN_READ_FAILED' },
      'disposition chain walk failed — the sections are carried as not carried (read-failed)');
    return { notCarried: 'read-failed' };
  }
}

/** The three sections from a stored fact + the spec. ONE function for §6 and for report.md, so both carry the same bytes. */
export function sectionsFromFact(spec: DispositionSpec, fact: Record<string, unknown>): RenderedDispositions {
  // X12: outcomes are checked, never trusted — a non-IP subject is dropped (an unknown rule id is dropped by the renderer).
  const outcomes = Array.isArray(fact.outcomes)
    ? (fact.outcomes as Array<Record<string, unknown>>).filter((o) => o && typeof o === 'object' && canonicalIp(o.subject) === o.subject)
    : null;
  const r: EvalResult = fact.state === 'computed' && outcomes && Array.isArray(fact.perRule)
    ? { state: 'computed', outcomes: outcomes as never, perRule: fact.perRule as never }
    : { state: 'not-computed', reason: typeof fact.reason === 'string' ? sliceSurrogateSafe(fact.reason, 64) : 'unknown' };
  return renderDispositionSections(spec, r);
}
