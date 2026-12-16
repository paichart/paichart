/**
 * DISPOSITIONS-AT-SOURCE slice 3a — the `reportDispositions` fact (design cline_docs/reviews/dispositions-at-source-2026-12-13/DESIGN.md
 * §2.2). PURE: no prisma, no logger. The registry entry (mechanical-nets.ts) calls `computeReportDispositionsFact` at the Acquirer's
 * leaf-persist with:
 *   - the Acquirer task's `metadata.dispositionSpecSnapshot` (written ONLY by the platform at the first-execution stamp; a protected key),
 *   - the BUILT result.json `toolCalls` (persist truncation already applied — a truncated call is refused by the binder, which makes
 *     the run not computed: fail closed by design).
 *
 * The path is the one the offline replay proved (24/24 over the four canary Acquirers): bindServiceCalls (raw-tool-witness.ts —
 * gateway-resolved service id on the snapshot's allow list, never the agent's `targetService`) → buildEvalInput → evaluateDispositions.
 *
 * NO SNAPSHOT ⇒ NOT STAMPED (the caller returns NOT_STAMPED): every execution before this slice, and every non-report execution,
 * replays byte-identical. A snapshot that is present but malformed is a STAMPED `not-computed` with a named reason — it can only be
 * planted or corrupt, and silence there would read as "no spec".
 *
 * A FACT, never a verdict (Protocol 10): which rule of THE BRIEF matched which IP, the values it rests on, and per-rule lists with
 * counts. The `suggest` word is the brief author's word, transcribed. Nothing reads it yet (the chainer arm and the report sections are
 * later slices); it renders nowhere in this slice.
 */
import {
  DISPOSITION_SPEC_SNAPSHOT_KEY,
  buildEvalInput,
  evaluateDispositions,
  specSha256Of,
  validateDispositionSpec,
  type DispositionSpec,
  type RestsOn,
  type SubjectOutcome,
} from './disposition-rules';
import { bindServiceCalls } from './raw-tool-witness';
import { sliceSurrogateSafe } from '../../utils/surrogate-safe';

export const REPORT_DISPOSITIONS_VERSION = 1;
export const REPORT_DISPOSITIONS_ROLE = 'synthesis_source_acquirer';

/** Bounds. The allow list is admin-seeded rows (a handful); a larger list is not a snapshot the platform wrote. */
export const ALLOW_MAX = 64;
/** A stored string value longer than this is cut and flagged (a source string, e.g. under `ne`/`notIn`/`exists`). */
export const VALUE_STRING_MAX = 64;
/** The whole fact. Over it ⇒ not-computed `fact-over-size-cap` (fail closed: a partial table would read as complete). */
export const FACT_MAX_BYTES = 65_536;

const SHA256_RE = /^[0-9a-f]{64}$/;

export type ReportDispositionsFact = {
  version: number;
  specSha256: string | null;
  state: 'computed' | 'not-computed';
  reason?: string;
  boundCalls: number;
  refusedCalls: Record<string, number>;
  outcomes: Array<
    | { subject: string; state: 'matched'; ruleId: string; suggest: string; isDefault: boolean; restsOn: StoredRestsOn[]; coverage: Record<string, string> }
    | { subject: string; state: 'not-computed'; reason: string }
  >;
  perRule: Array<{ ruleId: string; subjects: string[]; count: number }>;
};

export type StoredRestsOn = Omit<RestsOn, 'value'> & { value: string | number | boolean | null | { type: 'object' | 'array' }; valueTruncated?: true };

type SnapshotRead =
  | { ok: true; specSha256: string; spec: DispositionSpec; allow: Map<string, string> }
  | { ok: false; reason: string; specSha256: string | null };

/** null ⇔ no snapshot key at all (the caller does not stamp). */
export function readDispositionSpecSnapshot(taskMetadata: unknown): SnapshotRead | null {
  if (!taskMetadata || typeof taskMetadata !== 'object' || Array.isArray(taskMetadata)) return null;
  const md = taskMetadata as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(md, DISPOSITION_SPEC_SNAPSHOT_KEY)) return null;
  const snap = md[DISPOSITION_SPEC_SNAPSHOT_KEY];
  if (snap === null || snap === undefined) return null;
  if (typeof snap !== 'object' || Array.isArray(snap)) return { ok: false, reason: 'snapshot-malformed', specSha256: null };
  const s = snap as Record<string, unknown>;
  if (typeof s.unavailable === 'string') return { ok: false, reason: 'snapshot-unavailable', specSha256: null };
  const sha = typeof s.specSha256 === 'string' && SHA256_RE.test(s.specSha256) ? s.specSha256 : null;
  if (s.version !== 1) return { ok: false, reason: 'snapshot-version-unknown', specSha256: sha };
  if (!sha) return { ok: false, reason: 'snapshot-malformed', specSha256: null };
  // Re-validated, never trusted: the snapshot was validated at the stamp, but this read is the one that computes.
  const v = validateDispositionSpec(s.spec);
  if (!v.ok) return { ok: false, reason: 'snapshot-spec-invalid', specSha256: sha };
  // X12 (sec-ops F4, DAS-HASH): the stored sha is recomputed, never trusted (canonical JSON survives jsonb's key reordering).
  if (specSha256Of(v.spec) !== sha) return { ok: false, reason: 'snapshot-hash-mismatch', specSha256: sha };
  if (!Array.isArray(s.allow) || s.allow.length === 0) return { ok: false, reason: 'snapshot-allow-empty', specSha256: sha };
  if (s.allow.length > ALLOW_MAX) return { ok: false, reason: 'snapshot-allow-too-long', specSha256: sha };
  const allow = new Map<string, string>();
  for (const a of s.allow) {
    const r = a && typeof a === 'object' ? (a as Record<string, unknown>) : null;
    if (!r || typeof r.id !== 'string' || !r.id || typeof r.name !== 'string' || !r.name) return { ok: false, reason: 'snapshot-malformed', specSha256: sha };
    if (allow.has(r.id)) return { ok: false, reason: 'snapshot-malformed', specSha256: sha };
    allow.set(r.id, r.name);
  }
  return { ok: true, specSha256: sha, spec: v.spec, allow };
}

function storeValue(v: unknown): { value: StoredRestsOn['value']; valueTruncated?: true } {
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return { value: v as number | boolean | null };
  if (typeof v === 'string') return v.length > VALUE_STRING_MAX ? { value: sliceSurrogateSafe(v, VALUE_STRING_MAX), valueTruncated: true } : { value: v };
  return { value: { type: Array.isArray(v) ? 'array' : 'object' } };
}

function storeOutcome(o: SubjectOutcome): ReportDispositionsFact['outcomes'][number] {
  if (o.state !== 'matched') return o;
  return {
    ...o,
    restsOn: o.restsOn.map((r) => {
      const sv = storeValue(r.value);
      return { source: r.source, service: r.service, field: r.field, ...(r.op ? { op: r.op } : {}), ...sv };
    }),
  };
}

function notComputed(specSha256: string | null, reason: string, boundCalls = 0, refusedCalls: Record<string, number> = {}): ReportDispositionsFact {
  return { version: REPORT_DISPOSITIONS_VERSION, specSha256, state: 'not-computed', reason, boundCalls, refusedCalls, outcomes: [], perRule: [] };
}

/**
 * The fact, or null when there is no snapshot (⇒ NOT_STAMPED). Total: never throws on data (the registry's catch is a backstop).
 */
export function computeReportDispositionsFact(taskMetadata: unknown, toolCalls: unknown): ReportDispositionsFact | null {
  const snap = readDispositionSpecSnapshot(taskMetadata);
  if (!snap) return null;
  if (!snap.ok) return notComputed(snap.specSha256, snap.reason);
  const { bound, refused } = bindServiceCalls(toolCalls, snap.allow);
  const refusedCalls: Record<string, number> = {};
  for (const r of refused) refusedCalls[r.reason] = (refusedCalls[r.reason] ?? 0) + 1;
  const built = buildEvalInput(snap.spec, bound, refused, snap.allow.keys());
  if (!built.ok) return notComputed(snap.specSha256, built.reason, bound.length, refusedCalls);
  const r = evaluateDispositions(snap.spec, built.input);
  if (r.state !== 'computed') return notComputed(snap.specSha256, r.reason, bound.length, refusedCalls);
  const fact: ReportDispositionsFact = {
    version: REPORT_DISPOSITIONS_VERSION,
    specSha256: snap.specSha256,
    state: 'computed',
    boundCalls: bound.length,
    refusedCalls,
    outcomes: r.outcomes.map(storeOutcome),
    perRule: r.perRule,
  };
  if (Buffer.byteLength(JSON.stringify(fact), 'utf8') > FACT_MAX_BYTES) return notComputed(snap.specSha256, 'fact-over-size-cap', bound.length, refusedCalls);
  return fact;
}


/** X2: the snapshot read FRESH from the row (one key only). null ⇒ unknown — the caller falls back to its in-memory copy. Never throws. */
export async function readFreshDispositionMetadata(db: unknown, taskId: string): Promise<Record<string, unknown> | null> {
  try {
    const client = db as { $queryRaw?: (q: TemplateStringsArray, ...v: unknown[]) => Promise<Array<{ snap: unknown }>> };
    if (!client?.$queryRaw) return null;
    const rows = await client.$queryRaw`SELECT metadata->'dispositionSpecSnapshot' AS snap FROM tasks WHERE id = ${taskId}`;
    if (!rows.length) return null;
    return rows[0].snap === null || rows[0].snap === undefined ? {} : { [DISPOSITION_SPEC_SNAPSHOT_KEY]: rows[0].snap };
  } catch {
    return null;
  }
}
