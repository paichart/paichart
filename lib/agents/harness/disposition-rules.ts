/**
 * DISPOSITIONS-AT-SOURCE (2026-12-13; design cline_docs/reviews/dispositions-at-source-2026-12-13/DESIGN.md, option B).
 *
 * A report brief may carry a DATA rule table — a fenced JSON block under a `DISPOSITION SPEC (…)` label — that the platform
 * evaluates against the services' recorded results, so no agent applies the table or counts its own selections. This module is
 * PURE (no prisma, no logger) and is slice 1 of the build: the grammar, its validation and the evaluator. Extraction of the
 * per-service records from the Acquirer's raw tool calls (the witness binding, sec-ops C3) and rendering (sec-ops C1/C6,
 * Protocol 10 framing) are separate slices.
 *
 * Grammar limits (sec-ops C7): one fenced JSON block ≤ 4 KB; ≤ 20 rules; ≤ 16 leaf clauses per rule; nesting ≤ 3; a closed
 * operator set; no regex; `.strict()` objects; a mandatory default rule, last. Field paths use the hub aggregate's
 * `parseFieldPath` (imported, never copied).
 *
 * Missing data (sec-ops C4, execution-facts): a comparison on a missing value is false and never coerces types. A subject that
 * would fall to the DEFAULT rule while any source is not-returned/errored for it, or while a field a rule read was missing from a
 * checked record, is `not-computed` with a named reason — absence never becomes the default rule.
 */
import { createHash } from 'crypto';
import { isPlatformRegisteredService, type ServiceRegistrationRow } from './platform-service';
import { z } from 'zod';
import { sliceSurrogateSafe } from '../../utils/surrogate-safe';

const aggregateSpec = require('../../mcp/server/utils/aggregate-spec') as {
  parseFieldPath: (field: string) => { segments?: string[]; error?: string };
  FORBIDDEN_SEGMENTS: Set<string>;
};

export const DISPOSITION_SPEC_VERSION = 1;
export const DISPOSITION_SPEC_LABEL_RE = /^DISPOSITION SPEC \(/;
export const LIMITS = Object.freeze({
  SPEC_MAX_BYTES: 4096,
  RULES_MAX: 20,
  LEAF_CLAUSES_PER_RULE_MAX: 16,
  DEPTH_MAX: 3,
  SOURCES_MAX: 6,
  IN_LIST_MAX: 20,
  SUBJECTS_MAX: 500,
});

const ALIAS_RE = /^[a-z][a-zA-Z0-9]{0,15}$/;
const RULE_ID_RE = /^[A-Z][A-Za-z0-9_-]{0,15}$/;
const SERVICE_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TOOL_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const WORD_RE = /^[a-z][a-z -]{0,31}$/;

const scalar = z.union([z.string().max(64), z.number().finite(), z.boolean()]);

const fieldPath = z.string().max(128).superRefine((v, ctx) => {
  const r = aggregateSpec.parseFieldPath(v);
  if (r.error || v === '$') ctx.addIssue({ code: z.ZodIssueCode.custom, message: `field path ${r.error ?? 'must name a field'}` });
});

const SourceSchema = z
  .object({
    service: z.string().regex(SERVICE_RE),
    tool: z.string().regex(TOOL_RE),
    /** Path to the results array in the service's answer (dot names). */
    from: fieldPath,
    /** Field in each result holding the subject (an IP). */
    key: fieldPath,
    /** Optional: the record's values live under this field (AbuseIPDB `result`). */
    value: fieldPath.optional(),
    /** Optional: a result whose field is not `true` is ERRORED for that subject (AbuseIPDB `ok`). */
    okField: fieldPath.optional(),
    /** Optional: a result whose field equals this value is NOT-CHECKED (GreyNoise `checked: false`). */
    notCheckedWhen: z.object({ field: fieldPath, equals: scalar }).strict().optional(),
  })
  .strict();

const SubjectsSchema = z
  .object({ service: z.string().regex(SERVICE_RE), tool: z.string().regex(TOOL_RE), from: fieldPath })
  .strict();

type Leaf =
  | { field: string; op: 'eq' | 'ne' | 'gte' | 'lte' | 'gt' | 'lt'; value: string | number | boolean }
  | { field: string; op: 'in' | 'notIn'; value: Array<string | number | boolean> }
  | { field: string; op: 'exists' | 'missing' }
  | { field: string; op: 'contains' | 'notContains'; value: string | number | boolean }
  | { coverage: string; is: 'checked' | 'not-checked' | 'not-returned' | 'errored' | 'conflicting' };
export type Clause = Leaf | { all: Clause[] } | { any: Clause[] };

const leafSchema = z.union([
  z.object({ field: z.string().max(144), op: z.enum(['eq', 'ne', 'gte', 'lte', 'gt', 'lt']), value: scalar }).strict(),
  z.object({ field: z.string().max(144), op: z.enum(['in', 'notIn']), value: z.array(scalar).min(1).max(LIMITS.IN_LIST_MAX) }).strict(),
  z.object({ field: z.string().max(144), op: z.enum(['exists', 'missing']) }).strict(),
  z.object({ field: z.string().max(144), op: z.enum(['contains', 'notContains']), value: scalar }).strict(),
  z.object({ coverage: z.string().regex(ALIAS_RE), is: z.enum(['checked', 'not-checked', 'not-returned', 'errored', 'conflicting']) }).strict(),
]);
const clauseSchema: z.ZodType<Clause> = z.lazy(() =>
  z.union([
    leafSchema,
    z.object({ all: z.array(clauseSchema).min(1).max(LIMITS.LEAF_CLAUSES_PER_RULE_MAX) }).strict(),
    z.object({ any: z.array(clauseSchema).min(1).max(LIMITS.LEAF_CLAUSES_PER_RULE_MAX) }).strict(),
  ]),
);

const RuleSchema = z.union([
  z.object({ id: z.string().regex(RULE_ID_RE), suggest: z.string().regex(WORD_RE), when: clauseSchema }).strict(),
  z.object({ id: z.string().regex(RULE_ID_RE), suggest: z.string().regex(WORD_RE), default: z.literal(true) }).strict(),
]);

export const DispositionSpecSchema = z
  .object({
    version: z.literal(DISPOSITION_SPEC_VERSION),
    subjects: SubjectsSchema,
    sources: z.record(z.string(), SourceSchema),
    rules: z.array(RuleSchema).min(1).max(LIMITS.RULES_MAX),
    /** The rule ids whose IPs the platform lists under "Recommended containment for approval" (the owner names them; the
     *  platform never infers containment from a suggestion word). Optional: absent ⇒ the section says no rule is named. */
    containRules: z.array(z.string().regex(RULE_ID_RE)).max(LIMITS.RULES_MAX).optional(),
    /** X29 (owner 2026-12-14): rule ids whose IPs the containment section lists as already blocked this period (no new action). */
    blockedRules: z.array(z.string().regex(RULE_ID_RE)).max(LIMITS.RULES_MAX).optional(),
  })
  .strict();
export type DispositionSpec = z.infer<typeof DispositionSpecSchema>;
export type Rule = DispositionSpec['rules'][number];

export type SpecResult = { ok: true; spec: DispositionSpec } | { ok: false; error: string };

function depthOf(c: Clause): number {
  if ('all' in c) return 1 + Math.max(...c.all.map(depthOf));
  if ('any' in c) return 1 + Math.max(...c.any.map(depthOf));
  return 1;
}
function leavesOf(c: Clause): Leaf[] {
  if ('all' in c) return c.all.flatMap(leavesOf);
  if ('any' in c) return c.any.flatMap(leavesOf);
  return [c];
}

/** Validate a parsed object. Every refusal is a named string; nothing throws. */
export function validateDispositionSpec(raw: unknown): SpecResult {
  const p = DispositionSpecSchema.safeParse(raw);
  if (!p.success) {
    const i = p.error.issues[0];
    return { ok: false, error: `spec-invalid: ${i.path.join('.') || '(root)'} ${i.message}` };
  }
  const spec = p.data;
  const aliases = Object.keys(spec.sources);
  if (aliases.length === 0 || aliases.length > LIMITS.SOURCES_MAX) return { ok: false, error: `spec-invalid: sources must name 1–${LIMITS.SOURCES_MAX}` };
  for (const a of aliases) {
    if (!ALIAS_RE.test(a) || aggregateSpec.FORBIDDEN_SEGMENTS.has(a)) return { ok: false, error: `spec-invalid: source alias '${a.slice(0, 32)}'` };
  }
  const ids = new Set<string>();
  spec.rules.forEach((r) => ids.add(r.id));
  if (ids.size !== spec.rules.length) return { ok: false, error: 'spec-invalid: rule ids must be unique' };
  const defaults = spec.rules.filter((r) => 'default' in r);
  if (defaults.length !== 1 || !('default' in spec.rules[spec.rules.length - 1])) {
    return { ok: false, error: 'spec-invalid: exactly one default rule, and it must be last' };
  }
  for (const r of spec.rules) {
    if (!('when' in r)) continue;
    if (depthOf(r.when) > LIMITS.DEPTH_MAX) return { ok: false, error: `spec-invalid: rule ${r.id} nests deeper than ${LIMITS.DEPTH_MAX}` };
    const leaves = leavesOf(r.when);
    if (leaves.length > LIMITS.LEAF_CLAUSES_PER_RULE_MAX) return { ok: false, error: `spec-invalid: rule ${r.id} has more than ${LIMITS.LEAF_CLAUSES_PER_RULE_MAX} clauses` };
    for (const l of leaves) {
      if ('coverage' in l) {
        if (!spec.sources[l.coverage]) return { ok: false, error: `spec-invalid: rule ${r.id} coverage names unknown source '${l.coverage}'` };
        continue;
      }
      const dot = l.field.indexOf('.');
      const alias = dot < 0 ? '' : l.field.slice(0, dot);
      if (!spec.sources[alias]) return { ok: false, error: `spec-invalid: rule ${r.id} field '${l.field.slice(0, 64)}' must start with a source alias` };
      const fp = aggregateSpec.parseFieldPath(l.field.slice(dot + 1));
      if (fp.error) return { ok: false, error: `spec-invalid: rule ${r.id} field '${l.field.slice(0, 64)}' ${fp.error}` };
      if ((l.op === 'gte' || l.op === 'lte' || l.op === 'gt' || l.op === 'lt') && typeof l.value !== 'number') {
        return { ok: false, error: `spec-invalid: rule ${r.id} '${l.op}' compares numbers only` };
      }
    }
  }
  for (const c of spec.containRules ?? []) {
    if (!ids.has(c)) return { ok: false, error: `spec-invalid: containRules names unknown rule '${c}'` };
  }
  for (const c of spec.blockedRules ?? []) {
    if (!ids.has(c)) return { ok: false, error: `spec-invalid: blockedRules names unknown rule '${c}'` };
    if ((spec.containRules ?? []).includes(c)) return { ok: false, error: `spec-invalid: rule '${c}' is in both containRules and blockedRules` };
  }
  return { ok: true, spec };
}

/** Find the spec in a brief: the first ```json fence after a line starting `DISPOSITION SPEC (`. Absent ⇒ null (no spec). */
export function extractDispositionSpecText(brief: string): { text: string } | { error: string } | null {
  const lines = brief.split('\n');
  const at = lines.findIndex((l) => DISPOSITION_SPEC_LABEL_RE.test(l));
  if (at < 0) return null;
  const open = lines.findIndex((l, i) => i > at && /^```json\s*$/.test(l));
  if (open < 0 || open > at + 3) return { error: 'spec-invalid: no ```json block directly after the DISPOSITION SPEC label' };
  const close = lines.findIndex((l, i) => i > open && /^```\s*$/.test(l));
  if (close < 0) return { error: 'spec-invalid: the ```json block is not closed' };
  const text = lines.slice(open + 1, close).join('\n');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.SPEC_MAX_BYTES) return { error: `spec-invalid: larger than ${LIMITS.SPEC_MAX_BYTES} bytes` };
  if (lines.slice(close + 1).some((l) => DISPOSITION_SPEC_LABEL_RE.test(l))) return { error: 'spec-invalid: more than one DISPOSITION SPEC' };
  return { text };
}

export function parseDispositionSpec(brief: string): SpecResult | null {
  const t = extractDispositionSpecText(brief);
  if (t === null) return null;
  if ('error' in t) return { ok: false, error: t.error };
  let raw: unknown;
  try {
    raw = JSON.parse(t.text);
  } catch {
    return { ok: false, error: 'spec-invalid: not valid JSON' };
  }
  return validateDispositionSpec(raw);
}

// ── Subjects ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Canonical IP text (IPv4 dotted; IPv6 RFC 5952 via WHATWG URL), or null if not an IP. */
export function canonicalIp(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 64) return null;
  const s = v.trim();
  if (/^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(s)) return s;
  if (!s.includes(':') || /[^0-9a-fA-F:.]/.test(s)) return null;
  try {
    const h = new URL(`http://[${s}]/`).hostname;
    return h.slice(1, -1);
  } catch {
    return null;
  }
}

// ── Evaluation ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One source's view of one subject, as extracted (slice 2) from the recorded result. */
export type SourceRecord =
  | { state: 'checked'; values: Record<string, unknown> }
  | { state: 'not-checked'; reason?: string }
  | { state: 'not-returned' }
  | { state: 'errored' }
  /** X20: two different records for one IP from one source. */
  | { state: 'conflicting' };

export interface EvalInput {
  subjects: string[];
  /** records[alias][canonicalIp] — absent ⇒ not-returned. */
  records: Record<string, Record<string, SourceRecord>>;
}

export interface RestsOn {
  source: string;
  service: string;
  field: string;
  value: unknown;
  /** X7: the clause operator. For contains/notContains `value` is the SPEC constant; for ne/notIn/exists it is the SOURCE value. */
  op?: string;
}
export type SubjectOutcome =
  | { subject: string; state: 'matched'; ruleId: string; suggest: string; isDefault: boolean; restsOn: RestsOn[]; coverage: Record<string, SourceRecord['state']>;
      /** X22: a not-checked source's own reason (e.g. budget), cut to 64. */
      coverageNotes?: Record<string, string>;
      /** X19: fields an EARLIER rule read but a checked record did not carry — that rule could not be fully evaluated. */
      fieldsMissing?: string[] }
  | { subject: string; state: 'not-computed'; reason: string };

export type EvalResult =
  | { state: 'computed'; outcomes: SubjectOutcome[]; perRule: Array<{ ruleId: string; subjects: string[]; count: number }> }
  | { state: 'not-computed'; reason: string };

const MISSING = Symbol('missing');

function readPath(obj: unknown, segments: string[]): unknown {
  let cur: unknown = obj;
  for (const s of segments) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur) || !Object.prototype.hasOwnProperty.call(cur, s)) return MISSING;
    cur = (cur as Record<string, unknown>)[s];
  }
  return cur === undefined ? MISSING : cur;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

interface Ctx {
  spec: DispositionSpec;
  subject: string;
  input: EvalInput;
  restsOn: RestsOn[];
  missingRead: string[];
}

function recordOf(ctx: Ctx, alias: string): SourceRecord {
  return ctx.input.records[alias]?.[ctx.subject] ?? { state: 'not-returned' };
}

function evalClause(c: Clause, ctx: Ctx): boolean {
  if ('all' in c) {
    const mark = ctx.restsOn.length;
    for (const x of c.all) {
      if (!evalClause(x, ctx)) {
        ctx.restsOn.length = mark;
        return false;
      }
    }
    return true;
  }
  if ('any' in c) {
    for (const x of c.any) {
      const mark = ctx.restsOn.length;
      if (evalClause(x, ctx)) return true;
      ctx.restsOn.length = mark;
    }
    return false;
  }
  if ('coverage' in c) {
    const st = recordOf(ctx, c.coverage).state;
    const ok = st === c.is;
    if (ok) ctx.restsOn.push({ source: c.coverage, service: ctx.spec.sources[c.coverage].service, field: '(coverage)', value: st });
    return ok;
  }
  const dot = c.field.indexOf('.');
  const alias = c.field.slice(0, dot);
  const segs = aggregateSpec.parseFieldPath(c.field.slice(dot + 1)).segments ?? [];
  const rec = recordOf(ctx, alias);
  const v = rec.state === 'checked' ? readPath(rec.values, segs) : MISSING;
  if (rec.state === 'checked' && v === MISSING && c.op !== 'missing' && c.op !== 'exists' && !ctx.missingRead.includes(c.field)) ctx.missingRead.push(c.field);
  let ok: boolean;
  switch (c.op) {
    case 'exists': ok = v !== MISSING && v !== null; break;
    case 'missing': ok = rec.state === 'checked' && (v === MISSING || v === null); break;
    case 'eq': ok = v !== MISSING && v === c.value; break;
    case 'ne': ok = v !== MISSING && v !== null && typeof v === typeof c.value && v !== c.value; break;
    case 'in': ok = v !== MISSING && c.value.some((x) => x === v); break;
    case 'notIn': ok = v !== MISSING && v !== null && (typeof v === 'string' || isNum(v) || typeof v === 'boolean') && !c.value.some((x) => x === v); break;
    case 'contains': ok = Array.isArray(v) && v.some((x) => x === c.value); break;
    case 'notContains': ok = Array.isArray(v) && !v.some((x) => x === c.value); break;
    case 'gte': ok = isNum(v) && v >= (c.value as number); break;
    case 'lte': ok = isNum(v) && v <= (c.value as number); break;
    case 'gt': ok = isNum(v) && v > (c.value as number); break;
    case 'lt': ok = isNum(v) && v < (c.value as number); break;
    default: ok = false;
  }
  if (ok && c.op !== 'missing') {
    const restValue = c.op === 'contains' || c.op === 'notContains' ? c.value : v;
    ctx.restsOn.push({ source: alias, service: ctx.spec.sources[alias].service, field: c.field.slice(dot + 1), value: restValue, op: c.op });
  }
  return ok;
}

/** Evaluate. Pure and total: never throws on data, never coerces types. */
export function evaluateDispositions(spec: DispositionSpec, input: EvalInput): EvalResult {
  if (input.subjects.length === 0) return { state: 'not-computed', reason: 'no-subjects' };
  if (input.subjects.length > LIMITS.SUBJECTS_MAX) return { state: 'not-computed', reason: 'too-many-subjects' };
  const canon: string[] = [];
  for (const s of input.subjects) {
    const c = canonicalIp(s);
    if (!c) return { state: 'not-computed', reason: 'subject-not-an-ip' };
    if (canon.includes(c)) return { state: 'not-computed', reason: 'duplicate-subject' };
    canon.push(c);
  }
  const aliases = Object.keys(spec.sources);
  const outcomes: SubjectOutcome[] = [];
  for (const subject of canon) {
    const coverage: Record<string, SourceRecord['state']> = {};
    const coverageNotes: Record<string, string> = {};
    for (const a of aliases) {
      const rec = input.records[a]?.[subject] ?? { state: 'not-returned' as const };
      coverage[a] = rec.state;
      if (rec.state === 'not-checked' && rec.reason) coverageNotes[a] = sliceSurrogateSafe(rec.reason, 64);
    }
    const extras = (missing: string[]) => ({
      ...(Object.keys(coverageNotes).length ? { coverageNotes } : {}),
      ...(missing.length ? { fieldsMissing: [...missing] } : {}),
    });
    let done = false;
    const missingRead: string[] = [];
    for (const rule of spec.rules) {
      if ('default' in rule) {
        const absent = aliases.find((a) => coverage[a] === 'not-returned' || coverage[a] === 'errored' || coverage[a] === 'conflicting');
        if (absent) outcomes.push({ subject, state: 'not-computed', reason: `${coverage[absent]}:${absent}` });
        else if (missingRead.length) outcomes.push({ subject, state: 'not-computed', reason: `field-missing:${missingRead[0]}` });
        else outcomes.push({ subject, state: 'matched', ruleId: rule.id, suggest: rule.suggest, isDefault: true, restsOn: [], coverage, ...extras([]) });
        done = true;
        break;
      }
      const ctx: Ctx = { spec, subject, input, restsOn: [], missingRead };
      if (evalClause(rule.when, ctx)) {
        outcomes.push({ subject, state: 'matched', ruleId: rule.id, suggest: rule.suggest, isDefault: false, restsOn: ctx.restsOn, coverage, ...extras(missingRead) });
        done = true;
        break;
      }
    }
    if (!done) outcomes.push({ subject, state: 'not-computed', reason: 'no-rule' });
  }
  const perRule = spec.rules.map((r) => {
    const subjects = outcomes.filter((o) => o.state === 'matched' && o.ruleId === r.id).map((o) => o.subject);
    return { ruleId: r.id, subjects, count: subjects.length };
  });
  return { state: 'computed', outcomes, perRule };
}

// ── Slice 2: records from the BOUND service calls (raw-tool-witness `bindServiceCalls`) ─────────────────────────────────────────

export interface BoundCallLike {
  serviceName: string;
  tool: string;
  value: Record<string, unknown> | null;
  state: 'ok' | 'service-error' | 'unparseable';
}
export interface RefusalLike {
  reason: string;
  claimedService: string | null;
}

function readField(obj: unknown, path: string): unknown {
  const segs = aggregateSpec.parseFieldPath(path).segments ?? [];
  return readPath(obj, segs);
}

/**
 * Build the evaluator's input. Fail closed (sec-ops C4/C6): any refused call that is not an aggregate and claims (agent label,
 * tightening only) a service the spec reads — or claims nothing — makes the RUN not-computed, because a refused call's IPs would
 * otherwise read as "not returned", which a rule may treat as "not checked".
 */
export function buildEvalInput(
  spec: DispositionSpec,
  bound: BoundCallLike[],
  refused: RefusalLike[],
  /** X5 (sec-ops F2): the snapshot's allow-list ROW IDS — the gateway resolves an agent's label id-first, so a refused call labelled
   *  by an allowed id tightens exactly like one labelled by a spec service name. Tightening only. */
  allowIds: Iterable<string> = [],
): { ok: true; input: EvalInput } | { ok: false; reason: string } {
  const specServices = new Set<string>([spec.subjects.service, ...Object.values(spec.sources).map((s) => s.service), ...allowIds]);
  const blocking = refused.find((r) => r.reason !== 'aggregate' && (r.claimedService === null || specServices.has(r.claimedService)));
  if (blocking) return { ok: false, reason: `unbound-call:${blocking.reason}` };

  // Subjects: exactly one distinct list across the matching calls.
  const subjCalls = bound.filter((b) => b.serviceName === spec.subjects.service && b.tool === spec.subjects.tool);
  const lists: string[] = [];
  for (const c of subjCalls) {
    if (c.state !== 'ok') return { ok: false, reason: `subjects-${c.state}` };
    const l = readField(c.value, spec.subjects.from);
    if (l === MISSING) continue;
    if (!Array.isArray(l) || !l.every((x) => typeof x === 'string')) return { ok: false, reason: 'subjects-not-a-list' };
    lists.push(JSON.stringify(l));
  }
  const distinct = [...new Set(lists)];
  if (distinct.length === 0) return { ok: false, reason: 'subjects-not-found' };
  if (distinct.length > 1) return { ok: false, reason: 'subjects-ambiguous' };
  const subjects = JSON.parse(distinct[0]) as string[];

  const records: EvalInput['records'] = {};
  for (const [alias, src] of Object.entries(spec.sources)) {
    const recs: Record<string, SourceRecord> = {};
    const seen: Record<string, string> = {};
    const calls = bound.filter((b) => b.serviceName === src.service && b.tool === src.tool);
    // execution-facts (slice 3a): a source the Acquirer never called (only its aggregate, say) would read "not-returned" for every
    // IP, and a rule treating not-returned as "not checked" would then match. Zero bound calls ⇒ the run is not computed. An IP
    // missing from a call that WAS made stays not-returned (that is a fact about the call).
    if (calls.length === 0) return { ok: false, reason: `source-not-called:${alias}` };
    let anyBad = false;
    for (const c of calls) {
      if (c.state !== 'ok') { anyBad = true; continue; }
      const arr = readField(c.value, src.from);
      if (!Array.isArray(arr)) { anyBad = true; continue; }
      for (const item of arr) {
        const ip = canonicalIp(readField(item, src.key));
        if (!ip) continue;
        let rec: SourceRecord;
        if (src.okField && readField(item, src.okField) !== true) rec = { state: 'errored' };
        else if (src.notCheckedWhen && readField(item, src.notCheckedWhen.field) === src.notCheckedWhen.equals) {
          const reason = readField(item, 'reason');
          rec = { state: 'not-checked', reason: typeof reason === 'string' ? sliceSurrogateSafe(reason, 64) : undefined };
        } else {
          const vals = src.value ? readField(item, src.value) : item;
          rec = vals && typeof vals === 'object' && !Array.isArray(vals) ? { state: 'checked', values: vals as Record<string, unknown> } : { state: 'errored' };
        }
        const sig = JSON.stringify(rec);
        if (seen[ip] === undefined) { seen[ip] = sig; recs[ip] = rec; }
        else if (seen[ip] !== sig) { seen[ip] = 'conflict'; recs[ip] = { state: 'conflicting' }; }
      }
    }
    if (anyBad) for (const s of subjects) { const c = canonicalIp(s); if (c && !recs[c]) recs[c] = { state: 'errored' }; }
    records[alias] = recs;
  }
  return { ok: true, input: { subjects, records } };
}

// ── Slice 3: the snapshot decision (pure; the capture in disposition-spec-capture.ts does the reads) ──────────────────────────

export const DISPOSITION_SPEC_SNAPSHOT_KEY = 'dispositionSpecSnapshot' as const;

/** Canonical JSON (object keys sorted, arrays in order): Postgres jsonb reorders keys, so a hash of plain JSON.stringify could not be
 *  recomputed from the stored snapshot (execution-facts, slice 3a). Anyone can recompute this one from the stored spec. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
export function specSha256Of(spec: DispositionSpec): string {
  return createHash('sha256').update(canonicalJson(spec)).digest('hex');
}

export interface DispositionSpecSnapshot {
  version: 1;
  fromTaskId: string;
  specSha256: string;
  spec: DispositionSpec;
  /** ACTIVE, ownerless rows resolved now, by name → id. The binding accepts a call only by these ids. */
  allow: Array<{ id: string; name: string }>;
  takenAt: string;
}

/** G3 (audit): the brief carries a spec but it could not be captured (service rows unreadable) — the run proceeds and every reader says
 *  the sections could not be attached; never a frozen task, never a silently specless run. */
export interface DispositionSpecUnavailable { version: 1; fromTaskId: string; unavailable: string; takenAt: string }
export type DispositionCapture = null | { snapshot: DispositionSpecSnapshot | DispositionSpecUnavailable } | { refuse: string };
/** What the pure decision can produce (never `unavailable` — that is only the capture's DB-failure answer). */
export type DecidedSnapshot = null | { snapshot: DispositionSpecSnapshot } | { refuse: string };

type ServiceRow = ServiceRegistrationRow;

/** Pure decision over the brief text and the service rows (exported for tests). */
export function decideDispositionSnapshot(
  fromTaskId: string,
  brief: string,
  rowsFor: (names: string[]) => ServiceRow[],
  isSafe: (text: string) => boolean,
  now: string,
  /** X17 (agent-execution F5): only the Acquirer computes from the services, so only it is refused for an unusable service; every
   *  other child snapshots the spec for rendering, with an empty allow list. */
  requireServices = true,
): DecidedSnapshot {
  const t = extractDispositionSpecText(brief);
  if (t === null) return null;
  if ('error' in t) return { refuse: t.error };
  if (!isSafe(t.text)) return { refuse: 'spec-invalid: failed the injection check' };
  let raw: unknown;
  try {
    raw = JSON.parse(t.text);
  } catch {
    return { refuse: 'spec-invalid: not valid JSON' };
  }
  const v = validateDispositionSpec(raw);
  if (!v.ok) return { refuse: v.error };
  const names = [...new Set([v.spec.subjects.service, ...Object.values(v.spec.sources).map((s) => s.service)])].sort();
  const rows = rowsFor(names);
  const allow: Array<{ id: string; name: string }> = [];
  for (const n of names) {
    const r = rows.filter((x) => x.name === n);
    if (r.length !== 1 || !isPlatformRegisteredService(r[0])) {
      if (requireServices) return { refuse: `spec-invalid: service '${n}' is not an active platform service` };
      continue;
    }
    allow.push({ id: r[0].id, name: r[0].name });
  }
  const specSha256 = specSha256Of(v.spec);
  return { snapshot: { version: 1, fromTaskId, specSha256, spec: v.spec, allow, takenAt: now } };
}


/** The refusal text for the CanNeverRunError message (X15, sec-ops F10): the check and WHERE in the spec, never a value; ≤ 96 chars. */
export function refusalDetail(refuse: string): string {
  // G10 (audit): quoted segments carry spec text (a field path, a service name) — dropped; ≤ 64 characters.
  return refuse.replace(/'[^']*'/g, '').replace(/[^A-Za-z0-9_ .:()\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
}
