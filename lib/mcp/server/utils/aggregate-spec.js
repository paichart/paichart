/**
 * Hub compute step — the ONE aggregate module (HUB-COMPUTE-SERVICE; design
 * cline_docs/reviews/hub-compute-service-2026-12-08/DESIGN-v0.2.md, S0 trace S0-TRACE.md).
 *
 * PURE: no database, no logger, no network, no handler import. Every call site that offers `aggregate` calls
 * `aggregateCallResult` on the RAW SDK `CallToolResult`, immediately after the call and before any site-specific reshaping
 * or filtering (SO-F-9, TA-F2, BC-F1). The only outside code it reaches is R10 (redact-artifact-secrets.ts, itself pure),
 * loaded lazily so the schema half stays loadable without it.
 *
 * What it does, in order (v0.2 §4.3, §5, §6, §7, §8.1):
 *   1. `AggregateSpecSchema` — strict at every level; every issue message starts `AGGREGATE_SPEC_INVALID:` and names the key path.
 *      String form via an idempotent preprocess (≤ 4 KB before parse); the whole spec ≤ 4 KB serialised in either form.
 *   2. `selectAggregateInput` — service error ⇒ pass-through (never aggregated); else `structuredContent`; else exactly one text
 *      item parsed as JSON after the length check; never both twins. Size walk before evaluation (iterative, bounded).
 *   3. `evaluateAggregate` — no recursion, own properties only, groups in a Map, an operation budget (the reproducible limit) and a
 *      monotonic deadline checked every 1,000 items (a backstop only).
 *   4. Redact-on-copy: every copied STRING (group keys, `values:`, `first/last`, siblings) passes R10 under its SOURCE field name.
 *      Counting runs on the raw values; the input is never redacted before counting.
 *
 * Refusal-first: every failure is a named code with a fact text. Nothing in this module ever returns raw response data in place
 * of an aggregate (owner decision §9.3); the only response bytes that can leave are scalar siblings (Q-1), a service's own error
 * text ≤ 2,000 chars (Q-2) and top-level key names/types in a path error (Q-3).
 */
'use strict';

const { z } = require('zod');

const AGGREGATE_SPEC_VERSION = 1;

// ── Limits (v0.2 §5.1, §6.5, §7) ─────────────────────────────────────────────────────────────────────────────────────────
const LIMITS = Object.freeze({
  SPEC_MAX_CHARS: 4096,            // whole spec, serialised, either form (SO-F-10)
  FROM_MAX_CHARS: 256,             // SO-F-5
  FROM_MAX_SEGMENTS: 8,
  FROM_MAX_WILDCARDS: 2,           // C-15
  FIELD_MAX_SEGMENTS: 6,
  WHERE_MAX: 10,
  WHERE_STRING_MAX: 200,
  WHERE_LIST_MAX: 50,
  GROUP_BY_MAX: 3,
  METRICS_MIN: 1,
  METRICS_MAX: 12,
  LIMIT_DEFAULT: 25,
  LIMIT_MAX: 50,                   // C-2
  TEXT_MAX_CHARS: 1000000,         // 1 MB, checked on the string BEFORE parse (C-5)
  WALK_MAX_NODES: 200000,
  WALK_MAX_DEPTH: 64,
  ITEMS_MAX: 20000,
  GROUP_KEY_MAX_CHARS: 1024,
  OPS_BUDGET: 4000000,             // the reproducible limit (BC-F18)
  DEADLINE_MS: 2000,               // backstop only, checked every 1,000 items (not reproducible)
  DEADLINE_EVERY: 1000,
  COPIED_STRING_MAX: 512,          // SO-F-6
  TRUNCATED_HEAD: 200,
  VALUES_SHOWN_MAX: 20,            // SO-F-12, BC-V
  SIBLINGS_MAX_KEYS: 20,           // BC-F4 / Q-1
  SIBLING_VALUE_MAX: 200,
  SERVICE_ERROR_MAX_CHARS: 2000,   // Q-2
  TOP_KEYS_MAX: 20,                // Q-3
  ENVELOPE_PRINTED_MAX: 7500,      // H3 / C-1 revised [A-2]
});

const SPEC_INVALID = 'AGGREGATE_SPEC_INVALID';

/** Every fixed key of the output (v0.2 §5.1 [A-4]): never a metric name or an `as` name. Anything starting `_` too. */
const RESERVED_NAMES = Object.freeze(new Set([
  'rows', 'rest', 'totals', 'siblings', 'missing', 'restGroups', 'restItems', 'inputItems', 'matchedItems', 'groups', 'skipped',
  'mixedTypeKeys', 'tiedAtCutoff', 'values', 'distinct', 'shown', 'truncated', 'length', 'head',
]));
const FORBIDDEN_SEGMENTS = Object.freeze(new Set(['__proto__', 'constructor', 'prototype']));

const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const METRIC_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const METRIC_OPS = Object.freeze(['count', 'countDistinct', 'sum', 'min', 'max', 'first', 'last', 'values']);
const WHERE_OPS = Object.freeze(['eq', 'ne', 'in', 'notIn', 'exists', 'missing', 'gte', 'lte', 'contains']);
const SORTABLE_OPS = Object.freeze(new Set(['count', 'countDistinct', 'sum', 'min', 'max', 'first', 'last']));

// ── Path grammar ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// `from`: dot-separated tokens; a token is an optional NAME followed by any number of `[n]` / `[*]`. `[*]` flattens one level.
const TOKEN_RE = /^([A-Za-z0-9_][A-Za-z0-9_-]{0,63})?((?:\[(?:\d{1,6}|\*)\])*)$/;
const BRACKET_RE = /\[(\d{1,6}|\*)\]/g;

/** Parse a `from` path into steps, or `{ error }`. Steps: { kind: 'name', name } | { kind: 'index', n } | { kind: 'all' }. */
function parseFromPath(from) {
  if (typeof from !== 'string' || from.length === 0) return { error: 'must be a non-empty string' };
  if (from.length > LIMITS.FROM_MAX_CHARS) return { error: `is longer than ${LIMITS.FROM_MAX_CHARS} characters` };
  const tokens = from.split('.');
  if (tokens.length > LIMITS.FROM_MAX_SEGMENTS) return { error: `has more than ${LIMITS.FROM_MAX_SEGMENTS} segments` };
  const steps = [];
  let wildcards = 0;
  for (const tok of tokens) {
    const m = TOKEN_RE.exec(tok);
    if (!m || tok.length === 0) return { error: `segment '${tok.slice(0, 64)}' is not a name with optional [n] or [*]` };
    if (m[1] !== undefined) {
      if (FORBIDDEN_SEGMENTS.has(m[1])) return { error: `segment '${m[1]}' is not allowed` };
      steps.push({ kind: 'name', name: m[1] });
    } else if (steps.length > 0 && m[2] === '') {
      return { error: 'has an empty segment' };
    }
    const br = m[2] || '';
    BRACKET_RE.lastIndex = 0;
    let b;
    while ((b = BRACKET_RE.exec(br)) !== null) {
      if (b[1] === '*') { wildcards++; steps.push({ kind: 'all' }); }
      else steps.push({ kind: 'index', n: Number(b[1]) });
    }
  }
  if (steps.length === 0) return { error: 'names nothing' };
  if (wildcards > LIMITS.FROM_MAX_WILDCARDS) return { error: `uses [*] more than ${LIMITS.FROM_MAX_WILDCARDS} times` };
  return { steps };
}

/** Parse an item field path ('$' or dot names, no brackets). */
function parseFieldPath(field) {
  if (field === '$') return { segments: [] };
  if (typeof field !== 'string' || field.length === 0 || field.length > LIMITS.FROM_MAX_CHARS) return { error: 'must be "$" or a dot path of names' };
  const segments = field.split('.');
  if (segments.length > LIMITS.FIELD_MAX_SEGMENTS) return { error: `has more than ${LIMITS.FIELD_MAX_SEGMENTS} segments` };
  for (const s of segments) {
    if (!NAME_RE.test(s)) return { error: `segment '${s.slice(0, 64)}' is not a name (no brackets in a field path)` };
    if (FORBIDDEN_SEGMENTS.has(s)) return { error: `segment '${s}' is not allowed` };
  }
  return { segments };
}

// ── Schema (v0.2 §5.3) — refines only, no transforms; defaults are applied by `canonicalSpec` after validation ─────────────
const em = (prefix) => ({
  errorMap: (_issue, ctx) => ({ message: ctx.defaultError.startsWith(`${SPEC_INVALID}:`) ? ctx.defaultError : `${prefix}: ${ctx.defaultError}` }),
});
const P = em(SPEC_INVALID);
const msg = (path, text) => `${SPEC_INVALID}: ${path} ${text}`;

// FACTORIES, not shared instances (S4): zod-to-json-schema emits a `$ref` for a schema OBJECT it meets twice, and the `services`
// tool block carries no `$ref` today. Every use builds fresh sub-schemas, so the flag-on JSON Schema is fully inlined.
const scalarValue = () => z.union([
  z.string(P).max(LIMITS.WHERE_STRING_MAX, msg('where.value', `string longer than ${LIMITS.WHERE_STRING_MAX}`)),
  z.number(P).finite(msg('where.value', 'must be finite')),
  z.boolean(P),
  z.null(P),
], P);

const fieldPath = () => z.string(P).superRefine((v, ctx) => {
  const r = parseFieldPath(v);
  if (r.error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: msg('field', r.error) });
});

const whereClause = () => z.object({
  field: fieldPath(),
  op: z.enum(WHERE_OPS, P),
  value: z.union([scalarValue(), z.array(scalarValue(), P).min(1, msg('where.value', 'list is empty')).max(LIMITS.WHERE_LIST_MAX, msg('where.value', `list longer than ${LIMITS.WHERE_LIST_MAX}`))], P).optional(),
}, P).strict().superRefine((c, ctx) => {
  const has = Object.prototype.hasOwnProperty.call(c, 'value');
  if (c.op === 'exists' || c.op === 'missing') {
    if (has) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: msg('where.value', `must be absent for op '${c.op}'`) });
    return;
  }
  if (!has) { ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: msg('where.value', `is required for op '${c.op}'`) }); return; }
  const isList = Array.isArray(c.value);
  if ((c.op === 'in' || c.op === 'notIn') !== isList) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: msg('where.value', isList ? `a list is only for 'in'/'notIn'` : `op '${c.op}' needs a list`) });
    return;
  }
  if ((c.op === 'gte' || c.op === 'lte') && typeof c.value !== 'number' && typeof c.value !== 'string') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: msg('where.value', `op '${c.op}' needs a number or a string`) });
  }
  if (c.op === 'contains' && typeof c.value !== 'string') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: msg('where.value', `op 'contains' needs a string`) });
  }
});

const groupByEntry = () => z.union([
  fieldPath(),
  z.object({
    field: fieldPath(),
    as: z.string(P).regex(METRIC_NAME_RE, msg('groupBy.as', 'must match ^[A-Za-z][A-Za-z0-9_]{0,39}$')),
  }, P).strict(),
], P);

const metricSpec = () => z.string(P).max(LIMITS.FROM_MAX_CHARS + 16, msg('metrics', 'value too long')).superRefine((v, ctx) => {
  const r = parseMetricSpec(v);
  if (r.error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: msg('metrics', r.error) });
});

const makeAggregateSpecObject = () => z.object({
  from: z.string(P).superRefine((v, ctx) => {
    const r = parseFromPath(v);
    if (r.error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: msg('from', r.error) });
  }),
  where: z.array(whereClause(), P).max(LIMITS.WHERE_MAX, msg('where', `has more than ${LIMITS.WHERE_MAX} clauses`)).optional(),
  groupBy: z.array(groupByEntry(), P).max(LIMITS.GROUP_BY_MAX, msg('groupBy', `has more than ${LIMITS.GROUP_BY_MAX} fields`)).optional(),
  metrics: z.record(metricSpec(), P).optional(),
  sort: z.object({ by: z.string(P).max(64, msg('sort.by', 'too long')), dir: z.enum(['asc', 'desc'], P) }, P).strict().optional(),
  limit: z.number(P).int(msg('limit', 'must be an integer')).min(1, msg('limit', 'must be at least 1')).max(LIMITS.LIMIT_MAX, msg('limit', `must be at most ${LIMITS.LIMIT_MAX}`)).optional(),
}, P).strict().superRefine((spec, ctx) => {
  const add = (path, text) => ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: msg(path.join('.'), text) });
  let size = 0;
  try { size = JSON.stringify(spec).length; } catch { size = Infinity; }
  if (size > LIMITS.SPEC_MAX_CHARS) add([], `is ${size === Infinity ? 'not serialisable' : `${size} characters`}; the whole spec must be at most ${LIMITS.SPEC_MAX_CHARS} serialised`);
  const metrics = spec.metrics === undefined ? { count: 'count' } : spec.metrics;
  const names = Object.keys(metrics);
  if (names.length < LIMITS.METRICS_MIN || names.length > LIMITS.METRICS_MAX) add(['metrics'], `must name ${LIMITS.METRICS_MIN}–${LIMITS.METRICS_MAX} metrics (got ${names.length})`);
  const rowKeys = [];
  for (const g of spec.groupBy || []) {
    const key = groupRowKey(g);
    if (key === null) continue;
    if (rowKeys.includes(key)) add(['groupBy'], `row key '${key}' is used twice; name one with { field, as }`);
    rowKeys.push(key);
    if (isReserved(key)) add(['groupBy'], `row key '${key}' is a reserved output name; name it with { field, as }`);
  }
  for (const n of names) {
    if (!METRIC_NAME_RE.test(n)) { add(['metrics', n.slice(0, 40)], 'name must match ^[A-Za-z][A-Za-z0-9_]{0,39}$'); continue; }
    if (isReserved(n)) add(['metrics', n], `name '${n}' is a reserved output name`);
    if (rowKeys.includes(n)) add(['metrics', n], `name '${n}' equals a group row key`);
  }
  if (spec.sort) {
    const by = spec.sort.by;
    if (!rowKeys.includes(by)) {
      if (!Object.prototype.hasOwnProperty.call(metrics, by)) add(['sort', 'by'], `'${by.slice(0, 40)}' is neither a metric name nor a group row key`);
      else {
        const m = parseMetricSpec(metrics[by]);
        if (!m.error && !SORTABLE_OPS.has(m.op)) add(['sort', 'by'], `metric '${by}' (${m.op}) cannot be sorted on`);
      }
    }
  }
});
const AggregateSpecObject = makeAggregateSpecObject();

/** The row key a groupBy entry produces: its `as`, else the last segment of its field ('$' ⇒ 'value'). */
function groupRowKey(g) {
  if (typeof g === 'string') { const p = parseFieldPath(g); return p.error ? null : (p.segments.length ? p.segments[p.segments.length - 1] : 'value'); }
  if (g && typeof g === 'object' && typeof g.as === 'string') return g.as;
  return null;
}
function isReserved(n) { return RESERVED_NAMES.has(n) || n.startsWith('_'); }

function parseMetricSpec(v) {
  if (typeof v !== 'string') return { error: 'must be a string like "count" or "countDistinct:<field>"' };
  const i = v.indexOf(':');
  const op = i < 0 ? v : v.slice(0, i);
  if (!METRIC_OPS.includes(op)) return { error: `'${op.slice(0, 40)}' is not one of ${METRIC_OPS.join(', ')}` };
  if (op === 'count') return i < 0 ? { op } : { error: "'count' takes no field" };
  if (i < 0) return { error: `'${op}' needs a field: '${op}:<field>'` };
  const p = parseFieldPath(v.slice(i + 1));
  if (p.error) return { error: `'${op}' field ${p.error}` };
  return { op, field: v.slice(i + 1), segments: p.segments };
}

/**
 * Idempotent preprocess (TA-F9). A string ≤ 4 KB is parsed; an object is bounded (≤ 2,000 values) and cloned. Both are deep-
 * stripped of `__proto__` / `constructor` / `prototype` keys. The caller's object is never mutated. → { value } | { error }.
 */
const SPEC_MAX_NODES = 2000;
function preprocessSpec(v) {
  if (typeof v === 'string') {
    if (v.length > LIMITS.SPEC_MAX_CHARS) return { error: `string form is ${v.length} characters; at most ${LIMITS.SPEC_MAX_CHARS}` };
    try { return { value: deepStrip(JSON.parse(v)) }; } catch { return { error: 'string form is not JSON' }; }
  }
  if (v && typeof v === 'object') {
    let n = 0;
    const stack = [v];
    while (stack.length) {
      const o = stack.pop();
      if (++n > SPEC_MAX_NODES) return { error: `has more than ${SPEC_MAX_NODES} values; the whole spec must be at most ${LIMITS.SPEC_MAX_CHARS} characters` };
      if (o && typeof o === 'object') for (const k of Object.keys(o)) stack.push(o[k]);
    }
    try { return { value: deepStrip(JSON.parse(JSON.stringify(v))) }; } catch { return { error: 'is not serialisable' }; }
  }
  return { value: v };
}
function parseIfJsonString(v, ctx) {
  const p = preprocessSpec(v);
  if (p.error && ctx) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: msg('aggregate', p.error) }); return v; }
  return p.error ? v : p.value;
}
function deepStrip(x) {
  // Iterative; the input is ≤ 4 KB so its size is bounded.
  if (!x || typeof x !== 'object') return x;
  const stack = [x];
  while (stack.length) {
    const o = stack.pop();
    if (!o || typeof o !== 'object') continue;
    for (const k of Object.keys(o)) {
      if (FORBIDDEN_SEGMENTS.has(k)) { delete o[k]; continue; }
      if (o[k] && typeof o[k] === 'object') stack.push(o[k]);
    }
  }
  return x;
}

/** The L1 / L2 schema: the object form is what JSON Schema advertises; the string form is accepted by the preprocess. */
const makeAggregateSpecSchema = () => z.preprocess(parseIfJsonString, makeAggregateSpecObject(), P);
const AggregateSpecSchema = makeAggregateSpecSchema();

/**
 * Validate a spec (object or JSON string). → { ok: true, spec } (canonical, defaults applied) | { ok: false, code, message }.
 * The handler calls this at every site even when L1 already ran (stored named workflows never pass L1 — H1c). The canonical
 * spec is built from zod's OUTPUT (strict objects copy only known keys), never from the caller's object.
 */
function validateAggregateSpec(raw) {
  const pre = preprocessSpec(raw);
  if (pre.error) return { ok: false, code: SPEC_INVALID, message: `${SPEC_INVALID}: aggregate ${pre.error}` };
  const r = AggregateSpecObject.safeParse(pre.value);
  if (!r.success) {
    const issues = r.error.issues.slice(0, 5).map((i) => {
      const path = i.path && i.path.length ? `[${i.path.map((p) => safeKey(p)).join('.')}] ` : '';
      const m = String(i.message || '');
      return m.startsWith(`${SPEC_INVALID}:`) ? `${path}${m.slice(SPEC_INVALID.length + 2)}` : `${path}${m}`;
    });
    return { ok: false, code: SPEC_INVALID, message: `${SPEC_INVALID}: ${issues.join('; ')}` };
  }
  return { ok: true, spec: canonicalSpec(r.data) };
}

/** Defaults applied, keys in a fixed order. The echo in `_aggregate.spec` and the audit row use this form. */
function canonicalSpec(s) {
  const out = { from: s.from };
  if (s.where && s.where.length) out.where = s.where.map((c) => (Object.prototype.hasOwnProperty.call(c, 'value') ? { field: c.field, op: c.op, value: c.value } : { field: c.field, op: c.op }));
  out.groupBy = (s.groupBy || []).map((g) => (typeof g === 'string' ? g : { field: g.field, as: g.as }));
  const metrics = s.metrics === undefined ? { count: 'count' } : s.metrics;
  out.metrics = {};
  for (const k of Object.keys(metrics)) out.metrics[k] = metrics[k];
  if (s.sort) out.sort = { by: s.sort.by, dir: s.sort.dir };
  out.limit = s.limit === undefined ? LIMITS.LIMIT_DEFAULT : s.limit;
  return out;
}

// ── Errors (v0.2 §9) ─────────────────────────────────────────────────────────────────────────────────────────────────────
const CODES = Object.freeze({
  SPEC_INVALID,
  DISABLED: 'AGGREGATE_DISABLED',
  NOT_SUPPORTED: 'AGGREGATE_NOT_SUPPORTED',
  MISPLACED: 'AGGREGATE_MISPLACED',
  RATE_LIMITED: 'AGGREGATE_RATE_LIMITED',
  NOT_JSON: 'AGGREGATE_NOT_JSON',
  AMBIGUOUS_INPUT: 'AGGREGATE_AMBIGUOUS_INPUT',
  PATH_NOT_ARRAY: 'AGGREGATE_PATH_NOT_ARRAY',
  INPUT_TOO_LARGE: 'AGGREGATE_INPUT_TOO_LARGE',
  TIMEOUT: 'AGGREGATE_TIMEOUT',
  BUDGET_EXCEEDED: 'AGGREGATE_BUDGET_EXCEEDED',
  GROUP_KEY_TOO_LONG: 'AGGREGATE_GROUP_KEY_TOO_LONG',
  FIELD_NOT_SCALAR: 'AGGREGATE_FIELD_NOT_SCALAR',
  UNSAFE_INTEGER: 'AGGREGATE_UNSAFE_INTEGER',
  OUTPUT_TOO_LARGE: 'AGGREGATE_OUTPUT_TOO_LARGE',
});
const PRE_CALL_CODES = Object.freeze(new Set([CODES.SPEC_INVALID, CODES.DISABLED, CODES.NOT_SUPPORTED, CODES.MISPLACED, CODES.RATE_LIMITED]));
const NOT_SUPPORTED_REASONS = Object.freeze(['internal-service', 'platform-drift', 'git-file-source', 'held-grant', 'declared-source', 'change-leg', 'not-opted-in', 'route-not-built']);
const AGGREGATE_ERROR_TYPE = 'AGGREGATE';

/**
 * The agent-facing error text (v0.2 §9 [A-3], S0 T-2): the FIRST sentence states the code and whether the service call
 * completed (and, after the call, the input source); a fixed trailer repeats the facts machine-readably. `detail` is
 * structure only — a spec key path, a type, top-level key names — never a response value.
 */
function aggregateErrorText(code, { callCompleted, inputSource = null, detail = '', reason = null } = {}) {
  const done = callCompleted
    ? `the service call completed; the hub could not aggregate its response, and nothing from the response is returned${inputSource ? ` (input: ${inputSource})` : ''}.`
    : 'the service was not called.';
  const why = reason ? ` Reason: ${reason}.` : '';
  const d = detail ? ` ${detail}` : '';
  return `${code}: ${done}${why}${d} [errorType: ${AGGREGATE_ERROR_TYPE} · aggregateError: ${code} · callCompleted: ${callCompleted ? 'true' : 'false'}${reason ? ` · reason: ${reason}` : ''}]`;
}

/**
 * An `isError` MCP result for an aggregate refusal on `services` (never a throw — Bug Class 30). `meta` adds the resolved
 * service facts (targetService, targetServiceId, requestedTool) when known. `_meta` keys beyond the gateway-meta allowlist are
 * dropped before any stored record; the TEXT is the contract an agent reads (S0 T-2).
 */
function aggregateRefusalResult(code, { callCompleted = false, reason = null, detail = '', inputSource = null, meta = {} } = {}) {
  return {
    content: [{ type: 'text', text: aggregateErrorText(code, { callCompleted, reason, detail, inputSource }) }],
    isError: true,
    _meta: {
      tool: 'services',
      errorType: AGGREGATE_ERROR_TYPE,
      aggregateError: code,
      callCompleted: !!callCompleted,
      ...(reason ? { aggregateReason: reason } : {}),
      ...meta,
      timestamp: new Date().toISOString(),
    },
  };
}

/** The text a flag-off refusal carries (one wording on every route). */
const DISABLED_DETAIL = 'Aggregation (the `aggregate` parameter) is not enabled on this hub.';

// ── Input selection (v0.2 §4.3) ──────────────────────────────────────────────────────────────────────────────────────────
function textOfContent(content) {
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
}

/** Iterative size walk (no recursion): node count and depth, stopping early. → null when within the caps, else a fact text. */
function sizeWalk(root) {
  let nodes = 0;
  const stack = [[root, 1]];
  while (stack.length) {
    const [v, depth] = stack.pop();
    nodes++;
    if (nodes > LIMITS.WALK_MAX_NODES) return `more than ${LIMITS.WALK_MAX_NODES} JSON values`;
    if (depth > LIMITS.WALK_MAX_DEPTH) return `nested deeper than ${LIMITS.WALK_MAX_DEPTH}`;
    if (v && typeof v === 'object') {
      if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) stack.push([v[i], depth + 1]); }
      else { for (const k of Object.keys(v)) stack.push([v[k], depth + 1]); }
    }
  }
  return null;
}

/**
 * Select the one payload to aggregate from a RAW `CallToolResult`.
 *   { kind: 'service-error', text }                         — the service's own error; never aggregated (Q-2)
 *   { kind: 'payload', payload, inputSource, inputChars }
 *   { kind: 'refused', code, detail, inputSource? }
 */
function selectAggregateInput(result) {
  if (!result || typeof result !== 'object') return { kind: 'refused', code: CODES.NOT_JSON, detail: 'The response is not an object.' };
  const sc = result.structuredContent;
  if (result.isError === true || (sc && typeof sc === 'object' && !Array.isArray(sc) && sc.success === false)) {
    let text = textOfContent(result.content);
    if (!text && sc && typeof sc === 'object' && typeof sc.error === 'string') text = sc.error;
    if (text.length > LIMITS.SERVICE_ERROR_MAX_CHARS) text = `${text.slice(0, LIMITS.SERVICE_ERROR_MAX_CHARS)} [… ${text.length - LIMITS.SERVICE_ERROR_MAX_CHARS} more characters not shown]`;
    return { kind: 'service-error', text };
  }
  if (sc !== undefined && sc !== null) {
    if (typeof sc !== 'object') return { kind: 'refused', code: CODES.NOT_JSON, inputSource: 'structuredContent', detail: 'structuredContent is not an object or array.' };
    const over = sizeWalk(sc);
    if (over) return { kind: 'refused', code: CODES.INPUT_TOO_LARGE, inputSource: 'structuredContent', detail: `structuredContent has ${over}.` };
    let inputChars = 0;
    try { inputChars = JSON.stringify(sc).length; } catch { inputChars = -1; }
    return { kind: 'payload', payload: sc, inputSource: 'structuredContent', inputChars };
  }
  const content = Array.isArray(result.content) ? result.content : [];
  if (content.length > 1) return { kind: 'refused', code: CODES.AMBIGUOUS_INPUT, detail: `The response has ${content.length} content items and no structuredContent; the hub aggregates exactly one.` };
  const item = content[0];
  if (!item || item.type !== 'text' || typeof item.text !== 'string') {
    return { kind: 'refused', code: CODES.NOT_JSON, detail: content.length ? `The one content item is of type '${String(item && item.type).slice(0, 20)}', not text.` : 'The response has no content.' };
  }
  const text = item.text;
  if (text.length > LIMITS.TEXT_MAX_CHARS) return { kind: 'refused', code: CODES.INPUT_TOO_LARGE, inputSource: 'content[0].text', detail: `The text is ${text.length} characters; at most ${LIMITS.TEXT_MAX_CHARS} are parsed.` };
  let payload;
  try { payload = JSON.parse(text); } catch { return { kind: 'refused', code: CODES.NOT_JSON, inputSource: 'content[0].text', detail: 'The text item is not JSON.' }; }
  if (payload === null || typeof payload !== 'object') return { kind: 'refused', code: CODES.NOT_JSON, inputSource: 'content[0].text', detail: `The text item is JSON ${payload === null ? 'null' : typeof payload}, not an object or array.` };
  const over = sizeWalk(payload);
  if (over) return { kind: 'refused', code: CODES.INPUT_TOO_LARGE, inputSource: 'content[0].text', detail: `The parsed text has ${over}.` };
  return { kind: 'payload', payload, inputSource: 'content[0].text', inputChars: text.length };
}

/** Top-level key names with value types and array lengths, ≤ 20 (Q-3). Never a value. */
function describeTopLevel(payload) {
  if (Array.isArray(payload)) return `The payload root is an array of ${payload.length}.`;
  if (!payload || typeof payload !== 'object') return '';
  const keys = Object.keys(payload);
  const shown = keys.slice(0, LIMITS.TOP_KEYS_MAX).map((k) => `${safeKey(k)}(${typeOf(payload[k])})`);
  return `Top-level keys: ${shown.join(', ')}${keys.length > shown.length ? `, … ${keys.length - shown.length} more` : ''}.`;
}
function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `array ${v.length}`;
  return typeof v;
}
/** A key name echoed in an error: printable, short, no quotes or brackets. */
function safeKey(k) { return String(k).replace(/[^A-Za-z0-9_.$-]/g, '?').slice(0, 64); }

// ── Evaluation ───────────────────────────────────────────────────────────────────────────────────────────────────────────
class AggError extends Error { constructor(code, detail) { super(detail); this.code = code; this.detail = detail; } }

function hasOwn(o, k) { return o !== null && typeof o === 'object' && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, k); }

/** Read an item field: { present, value }. Never descends through an array (no brackets in a field path). */
function readField(item, segments, fieldLabel) {
  let v = item;
  for (let i = 0; i < segments.length; i++) {
    if (Array.isArray(v)) throw new AggError(CODES.FIELD_NOT_SCALAR, `Field '${fieldLabel}' passes through an array at '${segments.slice(0, i).join('.') || '$'}'.`);
    if (!hasOwn(v, segments[i])) return { present: false, value: undefined };
    v = v[segments[i]];
  }
  return { present: true, value: v };
}

function isScalar(v) { return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'; }
function checkKeyValue(v, label, counts) {
  if (!isScalar(v)) { counts.nonScalar++; throw new AggError(CODES.FIELD_NOT_SCALAR, `Field '${label}' holds a ${Array.isArray(v) ? 'array' : 'object'}; group and distinct fields must be scalars.`); }
  if (typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v)) throw new AggError(CODES.UNSAFE_INTEGER, `Field '${label}' holds an integer beyond 2^53; JSON parsing has already rounded it.`);
}
/** Typed identity of a scalar: 443 and "443" differ; absent differs from null. */
function typedKey(present, v) {
  if (!present) return 'a';
  if (v === null) return 'n';
  return `${typeof v === 'number' ? 'd' : typeof v === 'string' ? 's' : 'b'}${typeof v === 'string' ? v : String(v)}`;
}
const TYPE_RANK = { a: 0, n: 1, b: 2, d: 3, s: 4 };
function compareScalar(a, b) {
  // a, b: { present, value }
  const ta = a.present ? (a.value === null ? 'n' : typeof a.value === 'boolean' ? 'b' : typeof a.value === 'number' ? 'd' : 's') : 'a';
  const tb = b.present ? (b.value === null ? 'n' : typeof b.value === 'boolean' ? 'b' : typeof b.value === 'number' ? 'd' : 's') : 'a';
  if (ta !== tb) return TYPE_RANK[ta] - TYPE_RANK[tb];
  if (ta === 'a' || ta === 'n') return 0;
  if (a.value < b.value) return -1;
  if (a.value > b.value) return 1;
  return 0;
}

function matchWhere(clause, item, ops) {
  const r = readField(item, clause.segments, clause.field);
  ops.n++;
  const v = r.present ? r.value : undefined;
  switch (clause.op) {
    case 'exists': return r.present && v !== null;
    case 'missing': return !r.present || v === null;
    case 'eq': return r.present && v === clause.value;
    case 'ne': return !(r.present && v === clause.value);
    case 'in': return r.present && clause.value.some((x) => x === v);
    case 'notIn': return !(r.present && clause.value.some((x) => x === v));
    case 'gte': return r.present && typeof v === typeof clause.value && (typeof v === 'number' || typeof v === 'string') && v >= clause.value;
    case 'lte': return r.present && typeof v === typeof clause.value && (typeof v === 'number' || typeof v === 'string') && v <= clause.value;
    case 'contains':
      if (!(r.present && typeof v === 'string')) return false;
      ops.n += Math.ceil(v.length / 1000);
      return v.includes(clause.value);
    default: return false;
  }
}

/** Resolve `from` over the payload without recursion. → items array, the parent object (for siblings) and the array's field name. */
function resolveFrom(payload, steps, from) {
  let nodes = [payload];
  let parent = null;            // the single object holding the array to aggregate, when the path has not flattened before it
  let parentPath = '';
  let arrayName = null;
  let flattened = false;
  let pathSoFar = '';
  for (let s = 0; s < steps.length; s++) {
    const st = steps[s];
    const next = [];
    if (st.kind === 'name') {
      if (!flattened && nodes.length === 1 && nodes[0] && typeof nodes[0] === 'object' && !Array.isArray(nodes[0])) { parent = nodes[0]; parentPath = pathSoFar; }
      arrayName = st.name;
      for (const n of nodes) {
        if (!hasOwn(n, st.name)) throw new AggError(CODES.PATH_NOT_ARRAY, `'${from}' did not resolve: segment '${st.name}' is absent on ${nodes.length === 1 ? 'the node' : 'a node'} it was read from.`);
        next.push(n[st.name]);
      }
    } else if (st.kind === 'index') {
      for (const n of nodes) {
        if (!Array.isArray(n)) throw new AggError(CODES.PATH_NOT_ARRAY, `'${from}' did not resolve: [${st.n}] applied to a ${typeOf(n)}.`);
        if (st.n >= n.length) throw new AggError(CODES.PATH_NOT_ARRAY, `'${from}' did not resolve: [${st.n}] is past an array of ${n.length}.`);
        next.push(n[st.n]);
      }
    } else {
      for (const n of nodes) {
        if (!Array.isArray(n)) throw new AggError(CODES.PATH_NOT_ARRAY, `'${from}' did not resolve: [*] applied to a ${typeOf(n)}.`);
        for (let i = 0; i < n.length; i++) {
          next.push(n[i]);
          if (next.length > LIMITS.ITEMS_MAX) throw new AggError(CODES.INPUT_TOO_LARGE, `'${from}' yields more than ${LIMITS.ITEMS_MAX} items.`);
        }
      }
      flattened = true;
    }
    pathSoFar = st.kind === 'name' ? (pathSoFar ? `${pathSoFar}.${st.name}` : st.name) : `${pathSoFar}[${st.kind === 'all' ? '*' : st.n}]`;
    nodes = next;
  }
  let items;
  if (steps[steps.length - 1].kind === 'all') items = nodes;
  else {
    items = [];
    for (const n of nodes) {
      if (!Array.isArray(n)) throw new AggError(CODES.PATH_NOT_ARRAY, `'${from}' did not resolve to an array (found ${typeOf(n)}).`);
      for (let i = 0; i < n.length; i++) {
        items.push(n[i]);
        if (items.length > LIMITS.ITEMS_MAX) throw new AggError(CODES.INPUT_TOO_LARGE, `'${from}' yields more than ${LIMITS.ITEMS_MAX} items.`);
      }
    }
  }
  return { items, parent, parentPath, arrayName };
}

// ── Redaction on copy (v0.2 §8.1, SO-F-2) ────────────────────────────────────────────────────────────────────────────────
let r10 = null;
function r10Module() {
  if (!r10) r10 = require('../../../agents/harness/redact-artifact-secrets');
  return r10;
}
/**
 * Redact ONE copied string under its source field name, with the context R10's structured families need: an env pair's sibling
 * `name` (field `value`), an `args`/`command` list. Returns { value, redacted }.
 */
function redactCopiedString(str, sourceField, item, redactor) {
  let probe;
  const field = sourceField || 'value';
  if (field === 'value' && item && typeof item === 'object' && !Array.isArray(item) && typeof item.name === 'string') probe = { name: item.name, value: str };
  else if (field === 'args' || field === 'command') probe = { [field]: [str] };
  else probe = { [field]: str };
  const r = redactor(probe);
  if (!r || !r.redactedCount) return { value: str, redacted: 0 };
  const out = r.value;
  let v;
  if (field === 'args' || field === 'command') { const arr = out && Object.values(out)[0]; v = Array.isArray(arr) ? arr[0] : str; }
  else if (probe.name !== undefined) v = out && (out.value !== undefined ? out.value : Object.values(out)[1]);
  else v = out && Object.values(out)[0];
  if (typeof v !== 'string') v = r10Module().PLACEHOLDER;
  return { value: v, redacted: r.redactedCount };
}
/**
 * The object that OWNS a field path's last segment (sec-ops S4 review, Finding A): R10's env-pair rule reads the `name` beside
 * `value`, so the context must be the field's own parent — never the top-level item (`env0.value` beside `env0.name`).
 * '$' (the item itself) has no owning object ⇒ null.
 */
function parentOf(item, segments) {
  if (!segments || segments.length === 0) return null;
  let o = item;
  for (let i = 0; i < segments.length - 1; i++) {
    if (!hasOwn(o, segments[i])) return null;
    o = o[segments[i]];
  }
  return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
}
function defaultRedactor(obj) { return r10Module().redactSecretsDeep(obj); }

/** Apply redaction then the 512-character cap to one copied value. Non-strings pass unchanged. */
function copyValue(v, sourceField, item, state) {
  if (typeof v !== 'string') return v;
  const r = redactCopiedString(v, sourceField, item, state.redactor);
  state.redactedValues += r.redacted;
  const s = r.value;
  if (s.length > LIMITS.COPIED_STRING_MAX) return { truncated: true, length: s.length, head: s.slice(0, LIMITS.TRUNCATED_HEAD) };
  return s;
}

// AGGREGATE-DATE-MINMAX (2026-12-10): `min` / `max` also take ISO-8601 date strings, compared as instants and returned as the
// string the source sent. Only a date (YYYY-MM-DD, read as UTC midnight) or a date-time WITH a zone (Z or ±hh:mm) counts: a
// zoneless date-time would be read in the hub's own time zone, so it stays `nonNumeric`. A metric takes the kind of the first value
// it sees; a value of the other kind is counted in `skipped.<metric>.mixedKind`, never compared across kinds.
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2}))?$/;
function isoInstant(v) {
  if (typeof v !== 'string' || v.length > 40 || !ISO_DATE_RE.test(v)) return null;
  const ms = Date.parse(v.replace(' ', 'T'));
  return Number.isFinite(ms) ? ms : null;
}

// ── Metrics ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
function newAcc(metric) {
  switch (metric.op) {
    case 'count': return { n: 0 };
    case 'countDistinct': return { set: new Set() };
    case 'sum': return { sum: 0, seen: 0 };
    case 'min': case 'max': return { v: null, seen: 0, kind: null, s: null };
    case 'first': case 'last': return { has: false, v: null, item: null };
    case 'values': return { order: [], set: new Set(), items: [] };
    default: return {};
  }
}

function feed(metric, acc, item, skipped, ops) {
  ops.n++;
  if (metric.op === 'count') { acc.n++; return; }
  const r = readField(item, metric.segments, metric.field);
  const v = r.present ? r.value : undefined;
  const sk = skipped[metric.name];
  switch (metric.op) {
    case 'countDistinct':
    case 'values': {
      if (!r.present || v === null) { if (sk) sk.missing++; return; }
      checkKeyValue(v, metric.field, { nonScalar: 0 });
      const k = typedKey(true, v);
      if (metric.op === 'countDistinct') { acc.set.add(k); return; }
      if (!acc.set.has(k)) { acc.set.add(k); if (acc.order.length < LIMITS.VALUES_SHOWN_MAX) { acc.order.push(v); acc.items.push(item); } }
      return;
    }
    case 'sum': case 'min': case 'max': {
      if (!r.present || v === null) { if (sk) sk.missing++; return; }
      const isNum = typeof v === 'number' && Number.isFinite(v);
      if (metric.op === 'sum' || isNum) {
        if (!isNum) { if (sk) sk.nonNumeric++; return; }
        if (metric.op !== 'sum' && acc.kind === 'date') { if (sk) sk.mixedKind++; return; }
        acc.seen++;
        if (metric.op === 'sum') { acc.sum += v; return; }
        acc.kind = 'number';
        if (acc.v === null || (metric.op === 'min' ? v < acc.v : v > acc.v)) acc.v = v;
        return;
      }
      const ms = isoInstant(v);
      if (ms === null) { if (sk) sk.nonNumeric++; return; }
      if (acc.kind === 'number') { if (sk) sk.mixedKind++; return; }
      acc.seen++; acc.kind = 'date';
      if (acc.v === null || (metric.op === 'min' ? ms < acc.v : ms > acc.v)) { acc.v = ms; acc.s = v; }
      return;
    }
    case 'first': case 'last': {
      if (!r.present) return;
      checkKeyValue(v, metric.field, { nonScalar: 0 });
      if (metric.op === 'first' && acc.has) return;
      acc.has = true; acc.v = v; acc.item = item;
      return;
    }
    default:
  }
}

function finish(metric, acc, state) {
  switch (metric.op) {
    case 'count': return acc.n;
    case 'countDistinct': return acc.set.size;
    case 'sum': return acc.seen ? acc.sum : null;
    case 'min': case 'max': return acc.kind === 'date' ? copyValue(acc.s, lastSeg(metric), null, state) : acc.v;
    case 'first': case 'last': return acc.has ? copyValue(acc.v, lastSeg(metric), parentOf(acc.item, metric.segments), state) : null;
    case 'values': return { values: acc.order.map((v, i) => copyValue(v, lastSeg(metric), parentOf(acc.items[i], metric.segments), state)), distinct: acc.set.size, shown: acc.order.length };
    default: return null;
  }
}
function lastSeg(metric) { return metric.segments.length ? metric.segments[metric.segments.length - 1] : metric.arrayName; }

/**
 * Evaluate a canonical spec over a selected payload. → { ok: true, aggregate, meta } | { ok: false, code, detail }.
 * `opts.redactor(obj) → { value, redactedCount }` defaults to R10's redactSecretsDeep; tests inject one.
 */
function evaluateAggregate(payload, spec, opts = {}) {
  const t0 = process.hrtime.bigint();
  const deadline = t0 + BigInt((opts.deadlineMs ?? LIMITS.DEADLINE_MS) * 1e6);
  const budget = opts.opsBudget ?? LIMITS.OPS_BUDGET;
  const ops = { n: 0 };
  const state = { redactor: opts.redactor || defaultRedactor, redactedValues: 0 };
  try {
    const fp = parseFromPath(spec.from);
    if (fp.error) throw new AggError(CODES.SPEC_INVALID, `from ${fp.error}`);
    const { items, parent, parentPath, arrayName } = resolveFrom(payload, fp.steps, spec.from);
    ops.n += items.length;
    const where = (spec.where || []).map((c) => ({ ...c, segments: parseFieldPath(c.field).segments }));
    const groupBy = (spec.groupBy || []).map((g) => {
      const field = typeof g === 'string' ? g : g.field;
      const segments = parseFieldPath(field).segments;
      return { field, segments, key: groupRowKey(g), copyField: segments.length ? segments[segments.length - 1] : arrayName };
    });
    const metrics = Object.keys(spec.metrics).map((name) => {
      const m = parseMetricSpec(spec.metrics[name]);
      return { name, op: m.op, field: m.field, segments: m.segments || [], arrayName };
    });
    const skipped = {};
    for (const m of metrics) if (m.op !== 'count' && m.op !== 'first' && m.op !== 'last') skipped[m.name] = (m.op === 'min' || m.op === 'max') ? { nonNumeric: 0, missing: 0, mixedKind: 0 } : { nonNumeric: 0, missing: 0 };

    // `totals.skipped` describes the TOTALS (AGGREGATE-DATE-MINMAX): a number-vs-date clash can exist only across groups, so the
    // totals keep their own counters (nonNumeric / missing are the same counts either way).
    const totalsSkipped = {};
    for (const k of Object.keys(skipped)) totalsSkipped[k] = { ...skipped[k] };
    const groups = new Map();            // composite key → { keyVals: [{present, value}], items: [], accs, firstItem }
    const totalsAcc = metrics.map(newAcc);
    const typeSeen = groupBy.map(() => new Set());
    let matched = 0;
    for (let i = 0; i < items.length; i++) {
      if (i % LIMITS.DEADLINE_EVERY === 0 && i > 0 && process.hrtime.bigint() > deadline) throw new AggError(CODES.TIMEOUT, `The evaluation passed the ${opts.deadlineMs ?? LIMITS.DEADLINE_MS} ms backstop after ${i} items (not reproducible: wall clock).`);
      if (ops.n > budget) throw new AggError(CODES.BUDGET_EXCEEDED, `The evaluation passed its operation budget of ${budget} after ${i} of ${items.length} items.`);
      const item = items[i];
      let ok = true;
      for (const c of where) { if (!matchWhere(c, item, ops)) { ok = false; break; } }
      if (!ok) continue;
      matched++;
      const keyVals = groupBy.map((g, gi) => {
        const r = readField(item, g.segments, g.field);
        ops.n++;
        if (r.present) {
          checkKeyValue(r.value, g.field, { nonScalar: 0 });
          if (r.value !== null) typeSeen[gi].add(typeof r.value);
        }
        return r;
      });
      const composite = JSON.stringify(keyVals.map((r) => typedKey(r.present, r.value)));
      if (composite.length > LIMITS.GROUP_KEY_MAX_CHARS) throw new AggError(CODES.GROUP_KEY_TOO_LONG, `A group key is ${composite.length} characters; at most ${LIMITS.GROUP_KEY_MAX_CHARS}.`);
      let g = groups.get(composite);
      if (!g) { g = { keyVals, items: [], accs: metrics.map(newAcc), firstItem: item }; groups.set(composite, g); }
      g.items.push(item);
      for (let m = 0; m < metrics.length; m++) { feed(metrics[m], g.accs[m], item, skipped, ops); feed(metrics[m], totalsAcc[m], item, totalsSkipped, ops); }
    }
    if (ops.n > budget) throw new AggError(CODES.BUDGET_EXCEEDED, `The evaluation passed its operation budget of ${budget}.`);

    // Rows: sort (tie-break by group key ascending, BC-F18), cut at limit.
    const list = [...groups.values()].map((g) => ({ g, vals: g.accs.map((a, m) => (SORTABLE_OPS.has(metrics[m].op) || metrics[m].op === 'values' ? rawMetric(metrics[m], a) : null)) }));
    const keyCmp = (x, y) => { for (let k = 0; k < groupBy.length; k++) { const c = compareScalar(x.g.keyVals[k], y.g.keyVals[k]); if (c) return c; } return 0; };
    let sortVal = null;
    if (spec.sort) {
      const gi = groupBy.findIndex((g) => g.key === spec.sort.by);
      const mi = metrics.findIndex((m) => m.name === spec.sort.by);
      sortVal = (x) => (gi >= 0 ? x.g.keyVals[gi] : { present: true, value: x.vals[mi] });
      const dir = spec.sort.dir === 'desc' ? -1 : 1;
      list.sort((x, y) => (compareScalar(sortVal(x), sortVal(y)) * dir) || keyCmp(x, y));
    } else {
      list.sort(keyCmp);
    }
    ops.n += list.length;
    const kept = list.slice(0, spec.limit);
    const restList = list.slice(spec.limit);
    let tiedAtCutoff = 0;
    if (restList.length && kept.length) {
      const last = kept[kept.length - 1];
      for (const x of restList) {
        const same = sortVal ? compareScalar(sortVal(x), sortVal(last)) === 0 : keyCmp(x, last) === 0;
        if (same) tiedAtCutoff++; else break;
      }
    }

    const rows = kept.map(({ g }) => {
      const row = {};
      groupBy.forEach((gb, gi) => { const kv = g.keyVals[gi]; row[gb.key] = kv.present ? copyValue(kv.value, gb.copyField, parentOf(g.firstItem, gb.segments), state) : null; });
      if (groupBy.length === 1) row.missing = !g.keyVals[0].present;
      else if (groupBy.length > 1) row.missing = groupBy.filter((_, gi) => !g.keyVals[gi].present).map((gb) => gb.key);
      metrics.forEach((m, mi) => { row[m.name] = finish(m, g.accs[mi], state); });
      return row;
    });

    // `rest`: RECOMPUTED over the items of the groups past `limit` (TA-F7, BC-F6) — never summed from rows.
    const rest = { restGroups: restList.length, restItems: 0 };
    const restAcc = metrics.map(newAcc);
    for (const { g } of restList) {
      rest.restItems += g.items.length;
      for (const item of g.items) for (let m = 0; m < metrics.length; m++) { if (restRecomputable(metrics[m])) feed(metrics[m], restAcc[m], item, {}, ops); }
    }
    metrics.forEach((m, mi) => { if (restRecomputable(m)) rest[m.name] = finish(m, restAcc[mi], state); });

    const totals = { inputItems: items.length, matchedItems: matched, groups: groups.size };
    metrics.forEach((m, mi) => { totals[m.name] = finish(m, totalsAcc[mi], state); });
    totals.skipped = {};
    for (const k of Object.keys(totalsSkipped)) if (totalsSkipped[k].nonNumeric || totalsSkipped[k].missing || totalsSkipped[k].mixedKind) totals.skipped[k] = totalsSkipped[k];
    totals.mixedTypeKeys = groupBy.filter((_, gi) => typeSeen[gi].size > 1).map((gb) => gb.key);
    totals.tiedAtCutoff = tiedAtCutoff;

    const { siblings, omitted } = collectSiblings(payload, parent, parentPath, state);
    const aggregate = { rows, rest, totals, siblings };
    const computeMs = Number((process.hrtime.bigint() - t0) / 1000000n);
    return { ok: true, aggregate, meta: { computeOps: ops.n, computeMs, redactedValues: state.redactedValues, siblingsOmitted: omitted } };
  } catch (e) {
    if (e instanceof AggError) return { ok: false, code: e.code, detail: e.detail };
    throw e;
  }
}
function restRecomputable(m) { return m.op === 'count' || m.op === 'countDistinct' || m.op === 'sum' || m.op === 'min' || m.op === 'max'; }
function rawMetric(m, a) {
  switch (m.op) {
    case 'count': return a.n;
    case 'countDistinct': return a.set.size;
    case 'sum': return a.seen ? a.sum : null;
    case 'min': case 'max': return a.v;
    case 'first': case 'last': return a.has ? a.v : null;
    default: return null;
  }
}

/** Scalar fields beside the `from` array: on the payload root (by name) and on its single parent object (by dotted path, e.g.
 *  `data.total`) (BC-F4, Q-1). */
function collectSiblings(payload, parent, parentPath, state) {
  const siblings = {};
  let omitted = 0;
  const take = (obj, prefix) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (!isScalar(v) || FORBIDDEN_SEGMENTS.has(k)) continue;
      const name = prefix ? `${prefix}${k}` : k;
      if (Object.prototype.hasOwnProperty.call(siblings, name)) continue;
      if (Object.keys(siblings).length >= LIMITS.SIBLINGS_MAX_KEYS) { omitted++; continue; }
      let c = copyValue(v, k, obj, state);
      if (typeof c === 'string' && c.length > LIMITS.SIBLING_VALUE_MAX) c = { truncated: true, length: c.length, head: c.slice(0, LIMITS.TRUNCATED_HEAD) };
      else if (c && typeof c === 'object' && c.truncated) c = { truncated: true, length: c.length, head: c.head.slice(0, LIMITS.SIBLING_VALUE_MAX) };
      siblings[name] = c;
    }
  };
  take(payload, '');
  if (parent && parent !== payload) take(parent, `${parentPath}.`);
  return { siblings, omitted };
}

// ── The one entry point for a call site ──────────────────────────────────────────────────────────────────────────────────
/**
 * Aggregate a RAW `CallToolResult` with a CANONICAL spec (from `validateAggregateSpec`).
 *   { outcome: 'ok', body: { aggregate, _aggregate } }
 *   { outcome: 'service-error', text }                     — pass the service's error through, `aggregateApplied: false`
 *   { outcome: 'error', code, text, inputSource }          — a post-call AGGREGATE_* refusal (`callCompleted: true`)
 */
function aggregateCallResult(rawResult, spec, opts = {}) {
  const sel = selectAggregateInput(rawResult);
  if (sel.kind === 'service-error') {
    return { outcome: 'service-error', text: `The service returned an error; nothing was aggregated.${sel.text ? ` ${sel.text}` : ''}` };
  }
  if (sel.kind === 'refused') {
    return { outcome: 'error', code: sel.code, inputSource: sel.inputSource || null,
      text: aggregateErrorText(sel.code, { callCompleted: true, inputSource: sel.inputSource || null, detail: sel.detail }) };
  }
  const ev = evaluateAggregate(sel.payload, spec, opts);
  if (!ev.ok) {
    const detail = ev.code === CODES.PATH_NOT_ARRAY ? `${ev.detail} ${describeTopLevel(sel.payload)}` : ev.detail;
    return { outcome: 'error', code: ev.code, inputSource: sel.inputSource,
      text: aggregateErrorText(ev.code, { callCompleted: true, inputSource: sel.inputSource, detail }) };
  }
  const _aggregate = {
    specVersion: AGGREGATE_SPEC_VERSION,
    spec,
    inputSource: sel.inputSource,
    inputChars: sel.inputChars,
    computeOps: ev.meta.computeOps,
    computeMs: ev.meta.computeMs,
    outputChars: JSON.stringify(ev.aggregate).length,
    redactedValues: ev.meta.redactedValues,
    copiedStringsFrom: opts.serviceName || null,
    valuesOrder: 'first-seen',
    ...(ev.meta.siblingsOmitted ? { siblingsOmitted: ev.meta.siblingsOmitted } : {}),
  };
  return { outcome: 'ok', body: { aggregate: ev.aggregate, _aggregate } };
}

// ── The printed-envelope measure (v0.2 §6.5 [A-2], S0 T-1) ───────────────────────────────────────────────────────────────
/**
 * The length of what an in-loop agent reads for a plain-object envelope: `embedded-server.ts enhanceWithStructuredOutput` wraps
 * it as `content[{ type: 'data', data, annotations: { dataType, itemCount } }]`, `mcpService.callEmbeddedTool` rebuilds it as
 * `{ content, isError, _meta: { executionTime, serverName, toolName } }`, and the loop prints `JSON.stringify(x, null, 2)`
 * (`agentic-tool-loop.ts:846`). `executionTime` is a 13-digit `Date.now()`. Pinned against the real wrapper (test).
 */
function printedEnvelopeLength(envelope) {
  const wrapped = {
    content: [{ type: 'data', data: envelope, annotations: { dataType: Array.isArray(envelope) ? 'array' : 'object', itemCount: Array.isArray(envelope) ? envelope.length : Object.keys(envelope).length } }],
    isError: false,
    _meta: { executionTime: 1765000000000, serverName: 'paichart-embedded-mcp', toolName: 'services' },
  };
  return JSON.stringify(wrapped, null, 2).length;
}

/**
 * The envelope cap check (≤ 7,500 printed). → null when within the cap, else the refusal text with the wrapper/body split.
 * The body is at `envelope[bodyKey]` by default (services.call); a workflow step passes `locate` to read and replace the body at
 * its own nesting (`stepResults[0].data`), so the measure is always of the envelope the agent reads.
 */
function envelopeCapRefusal(envelope, bodyKey = 'result', locate = null) {
  const getBody = locate ? locate.get : (env) => env && env[bodyKey];
  const placeBody = locate ? locate.place : (env, b) => ({ ...env, [bodyKey]: b });
  const total = printedEnvelopeLength(envelope);
  if (total <= LIMITS.ENVELOPE_PRINTED_MAX) return null;
  const body = getBody(envelope);
  const withoutBody = printedEnvelopeLength(placeBody(envelope, null));
  const bodyChars = total - withoutBody;
  const rows = body && body.aggregate && Array.isArray(body.aggregate.rows) ? body.aggregate.rows : [];
  let fit = 0;
  if (rows.length) {
    const perRow = Math.max(1, Math.ceil((total - printedEnvelopeLength(placeBody(envelope, { ...body, aggregate: { ...body.aggregate, rows: [] } }))) / rows.length));
    fit = Math.max(0, rows.length - Math.ceil((total - LIMITS.ENVELOPE_PRINTED_MAX) / perRow));
  }
  return aggregateErrorText(CODES.OUTPUT_TOO_LARGE, {
    callCompleted: true,
    inputSource: body && body._aggregate ? body._aggregate.inputSource : null,
    detail: `The result would print as ${total} characters (wrapper ${total - bodyChars}, body ${bodyChars}); the cap is ${LIMITS.ENVELOPE_PRINTED_MAX}. About ${fit} of ${rows.length} rows would fit: lower 'limit', drop metrics, or narrow 'where'.`,
  });
}

module.exports = {
  // DISPOSITIONS-AT-SOURCE (2026-12-13): the field-path grammar is shared, never copied (lib/agents/harness/disposition-rules.ts).
  parseFieldPath,
  FORBIDDEN_SEGMENTS,
  AGGREGATE_SPEC_VERSION,
  AGGREGATE_ERROR_TYPE,
  LIMITS,
  CODES,
  PRE_CALL_CODES,
  NOT_SUPPORTED_REASONS,
  RESERVED_NAMES,
  AggregateSpecSchema,
  AggregateSpecObject,
  makeAggregateSpecSchema,
  parseIfJsonString,
  preprocessSpec,
  validateAggregateSpec,
  canonicalSpec,
  selectAggregateInput,
  evaluateAggregate,
  aggregateCallResult,
  aggregateErrorText,
  aggregateRefusalResult,
  DISABLED_DETAIL,
  describeTopLevel,
  printedEnvelopeLength,
  envelopeCapRefusal,
  // exported for tests
  _internal: { parseFromPath, parseFieldPath, parseMetricSpec, redactCopiedString, sizeWalk },
};
