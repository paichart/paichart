/**
 * SOURCE-BLOCK-PLATFORM-WRITTEN (SBPW) v1 — the platform writes a report pipeline's source data section from the RECORDED service calls
 * (2026-12-16; cline_docs/reviews/dispositions-at-source-2026-12-13/SBPW-OWNER-DECISIONS.md, which wins over SBPW-SYNTHESIS.md v2).
 * PURE: no prisma, no logger, no environment. Three halves:
 *
 *   1. THE OPT-IN SNAPSHOT (decided here, captured by source-data-capture.ts at each report child's first execution): a brief that carries
 *      the opt-in line on its own line gets `metadata.sourceDataSnapshot` — the platform-registered service rows (the ONE predicate,
 *      platform-service.ts), the brief's labelled aggregate specs and the sha256 of its step-1 code. No line ⇒ no snapshot ⇒ nothing new
 *      renders or is placed anywhere (shipped INERT).
 *   2. THE RENDERER: the Acquirer's stored `toolCalls` (result.json, the record DAS reads) + the ACQUIRER's snapshot ⇒ ONE body, the
 *      same bytes in §6 (inside the carrying entry's prior_output) and in report.md (under the reserved heading, which is OUTSIDE the
 *      hashed body), so `sourceDataSha256(body)` binds them. No `#` heading in the body (frame text X10: bold labels only). Per answer:
 *      R9-sanitised (V = R9(B)), PER-ROW layout (one row / value per line, key order and number lexemes kept — measured +1.6 % over compact,
 *      pretty +46 %: SBPW-MEASURES-R9-R10.md), re-parse equal to V (else shown as returned with a fact bullet), whole or "not shown". The
 *      whole body is capped at 80 KB UTF-8: over it, the section is not carried at all ('over-cap'), never cut.
 *   3. THE FACT (`sourceData`, Acquirer leaf-persist, operator tail): per call, what was rendered and why not.
 *
 * Facts, never verdicts (Protocol 10): "equal to the brief's step-1 code" is a byte comparison, shown not gated (owner question A = (a));
 * the coverage table says only what the recorded calls show (returned / not returned with the service's own field / not sent).
 */
import { createHash } from 'crypto';
import { isIP } from 'net';
import { R9_VERSION, sanitizeChainedOutput } from './sanitize-chained-output';
import { recordedServiceAnswers, type RecordedServiceAnswer } from './raw-tool-witness';
import { diffJv, fromJs, parseStrictJson, type JV } from './source-block-compare';
import { isPlatformRegisteredService, type ServiceRegistrationRow } from './platform-service';
import { fenceFor } from './held-bytes/render-held';
// The hub's OWN spec canonicaliser (defaults applied, the form `_aggregate.spec` echoes) — shared, never copied (as disposition-rules.ts).
const aggregateSpec = require('../../mcp/server/utils/aggregate-spec') as {
  validateAggregateSpec: (raw: unknown) => { ok: true; spec: unknown } | { ok: false; code: string; message: string };
};

export const SOURCE_DATA_SNAPSHOT_KEY = 'sourceDataSnapshot';
/** PLACEHOLDER until prompt-construction proposes the brief text (owner question E = (a): its own line). One constant, every reader. */
/** The opt-in marker (prompt-construction, BRIEF-TRIAGE-v4.16-DRAFT.md): its own whole line, case-sensitive, on the root brief. Exactly one
 *  occurrence opts in; two or more give an UNAVAILABLE snapshot (named, fail closed — the launch check refuses it before spend). */
export const SOURCE_DATA_OPT_IN_LINE = 'SOURCE DATA: platform-written';
/** 2 (2026-12-17, COVERAGE-COUNT-AT-SOURCE): the coverage table's rows start from `enrichIpList` (else `allIpList`) and one count line per
 *  column follows it. Stored on the `sourceData` fact and every shown record, so the series is keyed on a stored field. */
export const SOURCE_DATA_RENDER_VERSION = 2;
/** The R9 transport screen in effect at render — the body's bytes depend on it, so every shape that records a sha records it too. */
export const SOURCE_DATA_R9_VERSION = R9_VERSION;
/** The ONE hash of a section body: lowercase hex sha256 of its UTF-8 bytes. The renderer, the chainer, placement and the lane-2 belt all
 *  call this; none hashes on its own. */
export { sourceDataSha256 } from './source-data-sha';
import { sourceDataSha256 } from './source-data-sha';
/** The section's heading in report.md and §6 — also a RESERVED heading on opted-in briefs (an agent's copy is removed). */
export const SOURCE_DATA_HEADING = '## Source totals (as returned)';
export const SOURCE_DATA_RESERVED_HEADINGS = ['Source totals (as returned)', 'SOURCE BLOCK (verbatim)'] as const;
export const SOURCE_DATA_ROLES: ReadonlySet<string> = new Set(['synthesis_source_acquirer', 'artifact_harvester', 'editorial_writer', 'publication_reviewer']);
export const SOURCE_DATA_ACQUIRER_ROLE = 'synthesis_source_acquirer';

/** Bounds. One answer ≤ 48 K chars rendered (the largest stored step-1 is 24 K compact); the section ≤ 160 K chars. Measured before the
 *  §6 cap is set (owner decision 9 / B3): `scripts/measure-source-data.ts`. */
export const SOURCE_DATA_LIMITS = Object.freeze({ ALLOW: 64, AGG_SPECS: 32, CALLS: 64, COVERAGE_IPS: 256, SECTION_BYTES: 80 * 1024 });

const SHA256_RE = /^[0-9a-f]{64}$/;
const sha256 = (s: string) => sourceDataSha256(s);

// ── 1. The snapshot ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The brief opted in but the service rows could not be read at the first execution: named, never an empty allow list. */
export interface SourceDataSnapshotUnavailable { version: 1; fromTaskId: string; unavailable: 'service-rows-unreadable' | 'opt-in-line-repeated'; takenAt: string }

export interface SourceDataSnapshot {
  version: 1;
  fromTaskId: string;
  /** Platform-registered rows (ACTIVE, ownerless) at the first execution: the ONLY calls whose bytes are rendered. */
  allow: Array<{ id: string; name: string }>;
  /** The brief's labelled aggregate specs (`- A-…: services(… aggregate:{…})`), canonical JSON. A label is attached only on an exact match. */
  aggregateSpecs: Array<{ label: string; spec: unknown }>;
  /** sha256 of the brief's first ```js code block, or null when it has none. */
  step1CodeSha256: string | null;
  takenAt: string;
}

/** How many lines are exactly the marker (case-sensitive; trailing CR and surrounding spaces ignored). */
export function briefOptInCount(description: string | null | undefined): number {
  if (typeof description !== 'string') return 0;
  return description.split('\n').filter((l) => l.trim() === SOURCE_DATA_OPT_IN_LINE).length;
}
/** The brief carries the marker at least once (one ⇒ a snapshot; two or more ⇒ an unavailable snapshot). */
export function briefOptsIn(description: string | null | undefined): boolean {
  return briefOptInCount(description) > 0;
}

/** The first fenced block whose info string is `js` / `javascript`, exactly as written between its fences. */
export function briefStep1Code(description: string): string | null {
  const lines = description.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(`{3,})\s*(js|javascript)\s*$/.exec(lines[i]);
    if (!m) continue;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (new RegExp(`^\`{${m[1].length},}\\s*$`).test(lines[j])) return body.join('\n');
      body.push(lines[j]);
    }
    return null;
  }
  return null;
}

/** A strict reader for the brief's JavaScript object literals (`{ from:'results', groupBy:['observed'], … }`): identifier or quoted
 *  keys, single- or double-quoted strings, arrays, numbers, true/false/null. Anything else ⇒ null (the label is then never attached). */
export function parseJsLiteral(text: string): unknown | null {
  let i = 0;
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const fail = (): never => { throw new Error('x'); };
  const str = (): string => {
    const q = text[i++]; let out = '';
    while (i < text.length && text[i] !== q) {
      if (text[i] === '\\') { out += text[i + 1] ?? ''; i += 2; continue; }
      out += text[i++];
    }
    if (text[i] !== q) fail();
    i++; return out;
  };
  const val = (depth: number): unknown => {
    if (depth > 16) fail();
    ws();
    const c = text[i];
    if (c === '{') {
      i++; const o: Record<string, unknown> = Object.create(null);
      ws(); if (text[i] === '}') { i++; return { ...o }; }
      for (;;) {
        ws();
        let k: string;
        if (text[i] === '"' || text[i] === "'") k = str();
        else { const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i)); if (!m) return fail(); k = m[0]; i += k.length; }
        ws(); if (text[i] !== ':') fail(); i++;
        if (Object.prototype.hasOwnProperty.call(o, k)) fail();
        o[k] = val(depth + 1);
        ws();
        if (text[i] === ',') { i++; ws(); if (text[i] === '}') { i++; break; } continue; }
        if (text[i] === '}') { i++; break; }
        fail();
      }
      return { ...o };
    }
    if (c === '[') {
      i++; const a: unknown[] = []; ws(); if (text[i] === ']') { i++; return a; }
      for (;;) { a.push(val(depth + 1)); ws(); if (text[i] === ',') { i++; ws(); if (text[i] === ']') { i++; break; } continue; } if (text[i] === ']') { i++; break; } fail(); }
      return a;
    }
    if (c === '"' || c === "'") return str();
    const lit = /^(true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!lit) return fail();
    i += lit[0].length;
    return lit[0] === 'true' ? true : lit[0] === 'false' ? false : lit[0] === 'null' ? null : Number(lit[0]);
  };
  try { const v = val(0); ws(); return i === text.length ? v : null; } catch { return null; }
}

/** The balanced `{…}` starting at `from` (quotes respected), or null. */
function balancedObject(text: string, from: number): string | null {
  if (text[from] !== '{') return null;
  let depth = 0; let q: string | null = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return text.slice(from, i + 1); }
  }
  return null;
}

/** `- A-NAME: services(… aggregate:{…})` lines of the brief ⇒ [{label, spec}]. A line whose spec cannot be read strictly is skipped. */
export function briefAggregateSpecs(description: string): Array<{ label: string; spec: unknown }> {
  const out: Array<{ label: string; spec: unknown }> = [];
  for (const line of description.split('\n')) {
    const m = /^\s*-\s*(A-[A-Z0-9-]{1,40})\s*:\s*services\(/.exec(line);
    if (!m) continue;
    const at = line.indexOf('aggregate:', m[0].length);
    if (at < 0) continue;
    const open = line.indexOf('{', at);
    const obj = open >= 0 ? balancedObject(line, open) : null;
    const raw = obj ? parseJsLiteral(obj) : null;
    // Canonicalised by the hub's own validator, so the brief's spec is compared in exactly the form the hub records (defaults applied,
    // e.g. `limit`). A spec the hub would refuse is skipped: its label can never match a recorded call.
    const v = raw && typeof raw === 'object' ? aggregateSpec.validateAggregateSpec(raw) : null;
    if (v && v.ok && !out.some((x) => x.label === m[1])) out.push({ label: m[1], spec: v.spec });
    if (out.length >= SOURCE_DATA_LIMITS.AGG_SPECS) break;
  }
  return out;
}

/** Pure decision: no line ⇒ null. Rows: every platform-registered row (the ONE predicate), id-sorted, bounded. */
export function decideSourceDataSnapshot(fromTaskId: string, description: string | null | undefined, rows: readonly ServiceRegistrationRow[],
  now: string): SourceDataSnapshot | SourceDataSnapshotUnavailable | null {
  const n = briefOptInCount(description);
  if (n === 0) return null;
  if (n > 1) return { version: 1, fromTaskId, unavailable: 'opt-in-line-repeated', takenAt: now };
  const d = description as string;
  const allow = rows.filter((r) => isPlatformRegisteredService(r) && typeof r.id === 'string' && r.id && typeof r.name === 'string' && r.name)
    .map((r) => ({ id: r.id, name: r.name })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, SOURCE_DATA_LIMITS.ALLOW);
  const code = briefStep1Code(d);
  return { version: 1, fromTaskId, allow, aggregateSpecs: briefAggregateSpecs(d), step1CodeSha256: code === null ? null : sha256(code), takenAt: now };
}

/** Re-validated on every read, never trusted. null ⇔ no key. */
export function readSourceDataSnapshot(metadata: unknown): { ok: true; snapshot: SourceDataSnapshot } | { ok: false; reason: 'snapshot-invalid' | 'snapshot-unavailable' } | null {
  const md = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : null;
  if (!md || !Object.prototype.hasOwnProperty.call(md, SOURCE_DATA_SNAPSHOT_KEY)) return null;
  const s = md[SOURCE_DATA_SNAPSHOT_KEY];
  if (s === null || s === undefined) return null;
  const bad = { ok: false as const, reason: 'snapshot-invalid' as const };
  if (typeof s !== 'object' || Array.isArray(s)) return bad;
  const o = s as Record<string, unknown>;
  if (o.version === 1 && typeof o.unavailable === 'string') return { ok: false, reason: 'snapshot-unavailable' };
  if (o.version !== 1 || typeof o.fromTaskId !== 'string' || !Array.isArray(o.allow) || !Array.isArray(o.aggregateSpecs)) return bad;
  if (o.allow.length > SOURCE_DATA_LIMITS.ALLOW || o.aggregateSpecs.length > SOURCE_DATA_LIMITS.AGG_SPECS) return bad;
  if (!o.allow.every((a) => a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string' && typeof (a as { name?: unknown }).name === 'string')) return bad;
  if (!o.aggregateSpecs.every((a) => a && typeof a === 'object' && typeof (a as { label?: unknown }).label === 'string')) return bad;
  if (!(o.step1CodeSha256 === null || (typeof o.step1CodeSha256 === 'string' && SHA256_RE.test(o.step1CodeSha256)))) return bad;
  return { ok: true, snapshot: o as unknown as SourceDataSnapshot };
}

// ── 2. The renderer ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Canonical JSON of a JS value (sorted keys) — the exact-spec-match key for aggregate labels. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

/** The tokeniser's value, PER-ROW: a container whose members are all scalars (or empty containers) prints compact on ONE line; any
 *  other container prints one member per line. Keys in order, number lexemes as written, strings re-escaped as JSON. */
const isFlat = (v: JV): boolean => v.t === 'o' ? v.e.every(([, x]) => !((x.t === 'o' && x.e.length) || (x.t === 'a' && x.v.length)))
  : v.t === 'a' ? v.v.every((x) => !((x.t === 'o' && x.e.length) || (x.t === 'a' && x.v.length))) : true;
function compactJv(v: JV): string {
  switch (v.t) {
    case 'o': return `{${v.e.map(([k, x]) => `${JSON.stringify(k)}:${compactJv(x)}`).join(',')}}`;
    case 'a': return `[${v.v.map(compactJv).join(',')}]`;
    case 's': return JSON.stringify(v.v);
    case 'n': return v.lex ?? v.v;
    case 'b': return v.v ? 'true' : 'false';
    default: return 'null';
  }
}
export function rowJv(v: JV, indent = ''): string {
  if ((v.t !== 'o' && v.t !== 'a') || isFlat(v)) return compactJv(v);
  const next = `${indent}  `;
  if (v.t === 'o') return `{\n${v.e.map(([k, x]) => `${next}${JSON.stringify(k)}:${rowJv(x, next)}`).join(',\n')}\n${indent}}`;
  return `[\n${v.v.map((x) => `${next}${rowJv(x, next)}`).join(',\n')}\n${indent}]`;
}
/** String leaves of V carrying an R10 placeholder. */
function placeholderCount(v: JV): number {
  switch (v.t) {
    case 'o': return v.e.reduce((n, [, x]) => n + placeholderCount(x), 0);
    case 'a': return v.v.reduce((n, x) => n + placeholderCount(x), 0);
    case 's': return /<<REDACTED/.test(v.v) ? 1 : 0;
    default: return 0;
  }
}

export type SourceCallState = 'shown' | 'not-shown' | 'not-rendered' | 'not-returned';
export interface SourceCallFact {
  handle: string;
  call: number;
  service: string | null;
  serviceId: string | null;
  tool: string | null;
  aggregate: boolean;
  state: SourceCallState;
  reason?: string;
  formatted?: boolean;
  chars?: number;
  rewritten?: true;
  rewriteClasses?: string[];
  rewrittenStrings?: number;
  placeholders?: number;
  label?: string;
  codeSha256?: string;
  codeEqualsBrief?: 'equal' | 'differs' | 'brief-has-no-step1-code';
}
export interface SourceDataFact {
  version: number;
  r9Version: string;
  state: 'computed' | 'not-computed';
  reason?: string;
  /** The body is over SOURCE_DATA_LIMITS.SECTION_BYTES: no reader is shown it, report.md says so. */
  overCap?: true;
  sectionSha256?: string;
  sectionBytes?: number;
  /** S2: distinct items sent to a coverage call that the IP parser does not read as an IP (counted, never printed). */
  coverageNotAnIp?: number;
  /** S2: the whole-body defang changed something outside the answer views (should not happen; named if it does). */
  bodyRewritten?: true;
  bodyRewriteClasses?: string[];
  calls?: SourceCallFact[];
  counts?: Record<SourceCallState, number>;
}
/** `body` is the hashed bytes (no heading); `sectionSha256 = sourceDataSha256(body)`. */
export interface RenderedSourceData { body: string; sectionSha256: string; sectionBytes: number; overCap: boolean; fact: SourceDataFact }

/** What a service answer IS, as text: the text-JSON form, else the structured value serialised. */
function answerText(r: RecordedServiceAnswer): string | null {
  const answer = r.forms.find((f) => f.form === 'answer');
  if (!answer) return null;
  if (answer.text !== undefined) return answer.text;
  try { return JSON.stringify(answer.value); } catch { return null; }
}

/** Platform codes for a call that has no bytes to show (the item's state word, never agent text). */
const NOT_RETURNED_CODES: ReadonlySet<string> = new Set(['call-failed', 'not-embedded-server', 'not-one-envelope', 'envelope-not-success', 'service-error', 'unparseable', 'no-tool']);
const n0 = (x: number) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// SBPW S1/S2 (sec-ops build review 2026-12-16): every platform-written line OUTSIDE a fenced answer view prints only strings that pass a
// GRAMMAR, else a fixed placeholder — never an agent's or a registrant's string, escaped or not. The D11 name grammars; the brief's label
// grammar; an IP only when the platform's own parser reads it as one.
export const SOURCE_DATA_SERVICE_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;
export const SOURCE_DATA_TOOL_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export const SOURCE_DATA_LABEL_RE = /^A-[A-Z0-9-]{1,40}$/;
const svcName = (s: string | null) => (typeof s === 'string' && SOURCE_DATA_SERVICE_RE.test(s) ? s : '[service]');
const toolName = (s: string | null) => (typeof s === 'string' && SOURCE_DATA_TOOL_RE.test(s) ? s : '[tool]');
const labelName = (s: string) => (SOURCE_DATA_LABEL_RE.test(s) ? s : '[label]');
/** An IP as the platform's parser reads one (IPv4 or IPv6, ≤ 45 chars), else null. Never escaped-and-printed: printed or not at all. */
export function sourceDataIp(s: unknown): string | null {
  return typeof s === 'string' && s.length <= 45 && isIP(s) !== 0 ? s : null;
}

/** The step-1 answer's list of IPs to enrich, by field name: `enrichIpList` (triage v4.16+), else the older `allIpList`. The name is printed
 *  in the coverage lines, so it must be one of these two fixed words, never a key read from the answer. */
export const SOURCE_DATA_IP_LIST_FIELDS = ['enrichIpList', 'allIpList'] as const;
export type SourceDataIpListField = (typeof SOURCE_DATA_IP_LIST_FIELDS)[number];

/** COVERAGE-COUNT-AT-SOURCE (2026-12-17): ONE facts-only line per coverage column, after the table, so a reader can quote the count instead
 *  of forming it. Same row set (the step-1 IP list) and the SAME `cell` classification as the table: `returned`, `not returned (…)` (any
 *  reason), `not sent`. sent = returned + not returned; sent + not sent = the list's distinct IPs. IPs print only through `sourceDataIp`.
 *  Exported for the tests; the renderer is the only production caller. */
export function coverageCountLine(handle: string, service: string | null, listField: SourceDataIpListField | null, listIps: readonly string[],
  sentIps: readonly unknown[], cellOf: (ip: string) => string): string {
  const cap = SOURCE_DATA_LIMITS.COVERAGE_IPS;
  const named = (ips: string[]) => (ips.length ? `: ${ips.slice(0, cap).join(', ')}${ips.length > cap ? ` (+${ips.length - cap} not listed)` : ''}` : '');
  const head = `- ${handle} ${svcName(service)} coverage`;
  const sentDistinctIps = [...new Set(sentIps.map(sourceDataIp).filter((x): x is string => x !== null))];
  const returned: string[] = []; const notReturned: string[] = []; const notSent: string[] = [];
  const classify = (ip: string) => { const c = cellOf(ip); (c === 'returned' ? returned : c === 'not sent' ? notSent : notReturned).push(ip); };
  if (listField === null) {
    sentDistinctIps.forEach(classify);
    return `${head}: sent ${sentDistinctIps.length} (no enrichIpList in the recorded step-1 answer); returned ${returned.length}${named(returned)}; not returned ${notReturned.length}${named(notReturned)}`;
  }
  listIps.forEach(classify);
  const inList = new Set(listIps);
  const outside = sentDistinctIps.filter((ip) => !inList.has(ip));
  return `${head}: sent ${returned.length + notReturned.length} of ${listField} ${listIps.length}; returned ${returned.length}${named(returned)}`
    + `; not returned ${notReturned.length}${named(notReturned)}; not sent ${notSent.length}${named(notSent)}`
    + (outside.length ? `; sent outside ${listField} ${outside.length}${named(outside)}` : '');
}

/** Facts-only coverage: per IP sent to an enrichment call, what that call's answer shows. */
function coverageTable(rows: Array<{ handle: string; r: RecordedServiceAnswer; value: unknown }>, ipList: string[], notIp: { n: number },
  list: { field: SourceDataIpListField; items: unknown[] } | null = null): string[] {
  const cols = rows.filter(({ r }) => !r.aggregate && Array.isArray(r.sentIps) && r.sentIps.length > 0);
  if (!cols.length) return [];
  // S2: rows are IPs from the ANSWERS first (the step-1 allIpList, then each answer's result rows), then the sent lists — and only what
  // the IP parser accepts. A sent item that is not an IP is counted and named once below the table, never printed.
  const answerIps = cols.flatMap(({ value }) => {
    const res = value && typeof value === 'object' ? (value as Record<string, unknown>).results : null;
    return Array.isArray(res) ? res.map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>).ip : null)) : [];
  });
  const sent = cols.flatMap(({ r }) => r.sentIps ?? []);
  notIp.n = new Set(sent.filter((x) => sourceDataIp(x) === null)).size;
  const ips = [...new Set([...ipList, ...answerIps, ...sent].map(sourceDataIp).filter((x): x is string => x !== null))].slice(0, SOURCE_DATA_LIMITS.COVERAGE_IPS);
  const cell = (c: { r: RecordedServiceAnswer; value: unknown }, ip: string): string => {
    if (!(c.r.sentIps ?? []).includes(ip)) return 'not sent';
    const results = c.value && typeof c.value === 'object' ? (c.value as Record<string, unknown>).results : null;
    const hit = Array.isArray(results) ? results.find((x) => x && typeof x === 'object' && (x as Record<string, unknown>).ip === ip) as Record<string, unknown> | undefined : undefined;
    if (!hit) return 'not returned (no row for this IP)';
    if (hit.checked === false) return 'not returned (checked: false)';
    if (hit.ok === false) return 'not returned (ok: false)';
    return 'returned';
  };
  // The coverage lines' row set: the step-1 list's distinct IPs (its non-IP items counted below, never printed).
  const listIps = list ? [...new Set(list.items.map(sourceDataIp).filter((x): x is string => x !== null))] : [];
  const listNotIp = list ? new Set(list.items.filter((x) => sourceDataIp(x) === null).map((x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? 'null'))).size : 0;
  return [
    '', '**Coverage (platform-written from the recorded calls):**', '',
    `| IP | ${cols.map(({ handle, r }) => `${handle} ${svcName(r.service)}`).join(' | ')} |`,
    `|---|${cols.map(() => '---').join('|')}|`,
    ...ips.map((ip) => `| ${ip} | ${cols.map((c) => cell(c, ip)).join(' | ')} |`),
    '',
    ...cols.map((c) => coverageCountLine(c.handle, c.r.service, list ? list.field : null, listIps, c.r.sentIps ?? [], (ip) => cell(c, ip))),
    ...(listNotIp ? [`- ${listNotIp} item(s) in ${list!.field} are not IPs; they are counted here and not shown.`] : []),
    ...(notIp.n ? [`- ${notIp.n} item(s) sent to these calls are not IPs; they are counted here and not shown.`] : []),
  ];
}

/** S2 belt and braces, named so it is pinned: the prior_output defang over a whole body, before the hash. */
export function defangSourceDataBody(raw: string): { text: string; rewritten: boolean; rewriteClasses: readonly string[] } {
  const r = sanitizeChainedOutput(raw);
  return { text: r.text, rewritten: r.rewritten, rewriteClasses: [...r.rewriteClasses] };
}

const NOT_SHOWN_SENTENCE = 'The platform could not show this result whole in this run; a value from it is "not computed".';

/**
 * ONE function, deterministic: the same snapshot and toolCalls give the same body (so §6 and report.md bind by sha256). Never throws.
 */
export function renderSourceData(snapshot: SourceDataSnapshot, toolCalls: unknown): RenderedSourceData {
  try {
    const allow = new Map(snapshot.allow.map((a) => [a.id, a.name]));
    const recorded = recordedServiceAnswers(toolCalls).slice(0, SOURCE_DATA_LIMITS.CALLS);
    const specs = new Map(snapshot.aggregateSpecs.map((a) => [canonical(a.spec), a.label]));
    // "call k of n" for a service + tool (non-aggregate) recorded more than once.
    const keyOf = (r: RecordedServiceAnswer) => `${r.service ?? '?'}\u0000${r.tool ?? '?'}\u0000${r.aggregate ? 'a' : ''}`;
    const totalOf = new Map<string, number>();
    for (const r of recorded) totalOf.set(keyOf(r), (totalOf.get(keyOf(r)) ?? 0) + 1);
    const seenOf = new Map<string, number>();
    const calls: SourceCallFact[] = [];
    const blocks: string[] = [];
    const covRows: Array<{ handle: string; r: RecordedServiceAnswer; value: unknown }> = [];
    let stepIps: string[] = [];
    let stepList: { field: SourceDataIpListField; items: unknown[] } | null = null;
    recorded.forEach((r, n) => {
      const handle = `S${n + 1}`;
      const k = keyOf(r);
      const ord = (seenOf.get(k) ?? 0) + 1; seenOf.set(k, ord);
      const ordinal = (totalOf.get(k) ?? 1) > 1 ? ` (call ${ord} of ${totalOf.get(k)})` : '';
      const f: SourceCallFact = { handle, call: r.call, service: r.service, serviceId: r.serviceId, tool: r.tool, aggregate: r.aggregate, state: 'not-rendered' };
      calls.push(f);
      const svc = svcName(r.service);
      const tool = toolName(r.tool);
      const label = r.aggregate && r.aggregateSpec !== undefined ? specs.get(canonical(r.aggregateSpec)) : undefined;
      const name = r.aggregate
        ? (label ? `${handle} — ${labelName(label)} (${svc} aggregate)` : `${handle} — ${svc} aggregate (spec not the brief's)`)
        : `${handle} — ${svc} ${tool}${r.codeSha256 ? ' (step 1)' : ''}${ordinal}`.replace(/\s+\(/g, ' (').trim();
      const notShown = (state: SourceCallState, reason: string, words: string) => {
        f.state = state; f.reason = reason;
        blocks.push('', `**${name} · ${words}**`, NOT_SHOWN_SENTENCE);
      };
      // A call the platform's envelope check refused before any service was named: named as not returned, never as "not platform".
      if (r.state !== 'ok' && !r.serviceId) {
        if (r.reason === 'truncated') notShown('not-shown', 'stored-record-over-limit', 'not shown (stored-truncated)');
        else notShown('not-returned', r.reason ?? 'unparseable', `not returned (${r.reason ?? 'unparseable'})`);
        return;
      }
      // P1: bytes only for a platform-registered row, matched BY ID with its name as recorded at the snapshot.
      if (!r.serviceId || allow.get(r.serviceId) !== r.service) {
        f.reason = 'not-platform-registered';
        blocks.push('', `**${name} · not shown (not a platform-registered service)**`, NOT_SHOWN_SENTENCE);
        return;
      }
      if (r.codeSha256) {
        f.codeSha256 = r.codeSha256;
        f.codeEqualsBrief = snapshot.step1CodeSha256 === null ? 'brief-has-no-step1-code' : r.codeSha256 === snapshot.step1CodeSha256 ? 'equal' : 'differs';
      }
      const codeBullet = f.codeEqualsBrief ? [`- code sha256 ${f.codeSha256!.slice(0, 12)} · ${f.codeEqualsBrief === 'equal' ? "equal to the brief's step-1 code" : f.codeEqualsBrief === 'differs' ? "differs from the brief's step-1 code" : 'not compared: the brief has no step-1 code'}`] : [];
      if (r.state !== 'ok' && r.reason === 'unparseable' && typeof r.plainText === 'string') {
        // A plain-text answer (not JSON): shown as returned, R9-sanitised, with a fact bullet.
        const v = sanitizeChainedOutput(r.plainText);
        f.state = 'shown'; f.formatted = false; f.chars = v.text.length;
        if (v.rewritten) { f.rewritten = true; f.rewriteClasses = [...v.rewriteClasses].sort(); }
        const fence = fenceFor(v.text);
        blocks.push('', `**${name} · ${n0(v.text.length)} chars**`, ...codeBullet,
          ...(f.rewritten ? ['- string(s) the transport screen rewrote are shown as rewritten.'] : []),
          '- shown as returned, not reformatted: the result is not JSON.', `${fence}text`, v.text, fence);
        return;
      }
      if (r.state !== 'ok') {
        const why = r.reason ?? 'unparseable';
        if (why === 'truncated') notShown('not-shown', 'stored-record-over-limit', 'not shown (stored-truncated)');
        else notShown('not-returned', NOT_RETURNED_CODES.has(why) ? why : 'unparseable', `not returned (${NOT_RETURNED_CODES.has(why) ? why : 'unparseable'})`);
        return;
      }
      const text = answerText(r);
      if (text === null) { notShown('not-returned', 'unparseable', 'not returned (unparseable)'); return; }
      const r9 = sanitizeChainedOutput(text);
      const view = r9.text;
      if (label) f.label = label;
      // Format through the tokeniser; the re-parse must equal V, else V is shown as returned.
      const parsed = parseStrictJson(view);
      let body = view;
      let formatted = false;
      if (parsed.ok) {
        const rows = rowJv(parsed.value);
        const back = parseStrictJson(rows);
        if (back.ok && diffJv(parsed.value, back.value, false).leaves === 0) { body = rows; formatted = true; }
        f.placeholders = placeholderCount(parsed.value);
      }
      if (r9.rewritten) {
        f.rewritten = true; f.rewriteClasses = [...r9.rewriteClasses].sort();
        const raw = parseStrictJson(text);
        if (raw.ok && parsed.ok) f.rewrittenStrings = diffJv(raw.value, parsed.value, false).leaves;
      }
      const value = parsed.ok ? (() => { try { return JSON.parse(view); } catch { return null; } })() : null;
      if (r.tool === 'execute' && value && typeof value === 'object' && !Array.isArray(value)) {
        // The step-1 list of IPs to enrich: the FIRST field of SOURCE_DATA_IP_LIST_FIELDS the answer carries as an array.
        const field = SOURCE_DATA_IP_LIST_FIELDS.find((k) => Array.isArray((value as Record<string, unknown>)[k]));
        if (field) {
          const items = (value as Record<string, unknown>)[field] as unknown[];
          stepList = { field, items };
          stepIps = items.filter((x): x is string => typeof x === 'string');
        }
      }
      f.formatted = formatted;
      f.state = 'shown';
      f.chars = body.length;
      if (!r.aggregate) covRows.push({ handle, r, value });
      const facts: string[] = [...codeBullet];
      if (f.rewritten) facts.push(`- ${f.rewrittenStrings ? `${f.rewrittenStrings} ` : ''}string(s) the transport screen rewrote are shown as rewritten.`);
      if (f.placeholders) facts.push(`- ${f.placeholders} value(s) carry a redaction placeholder (\`<<REDACTED-…>>\`): quote them as shown.`);
      if (!formatted) facts.push('- shown as returned, not reformatted: the result is not JSON.');
      const fence = fenceFor(body);
      blocks.push('', `**${name} · ${n0(body.length)} chars**`, ...facts, `${fence}${formatted ? 'json' : 'text'}`, body, fence);
    });
    const counts = { shown: 0, 'not-shown': 0, 'not-rendered': 0, 'not-returned': 0 } as Record<SourceCallState, number>;
    for (const c of calls) counts[c.state]++;
    const notIp = { n: 0 };
    const coverage = coverageTable(covRows, stepIps, notIp, stepList);
    // Items first (call order), then the coverage table; no heading; no leading blank line.
    const raw = [...blocks, ...coverage].join('\n').replace(/^\n+/, '');
    // S2 belt and braces: the prior_output defang over the WHOLE body once, before hashing — any future line outside a view is safe by
    // construction. The sha covers these bytes, which every reader and report.md get. The per-answer views were already through it.
    const whole = defangSourceDataBody(raw);
    const body = whole.text;
    const sectionSha256 = sha256(body);
    const sectionBytes = Buffer.byteLength(body, 'utf8');
    const overCap = sectionBytes > SOURCE_DATA_LIMITS.SECTION_BYTES;
    return {
      body, sectionSha256, sectionBytes, overCap,
      fact: { version: SOURCE_DATA_RENDER_VERSION, r9Version: SOURCE_DATA_R9_VERSION, state: 'computed', ...(overCap ? { overCap: true as const } : {}),
        sectionSha256, sectionBytes, calls, counts, ...(notIp.n ? { coverageNotAnIp: notIp.n } : {}),
        ...(whole.rewritten ? { bodyRewritten: true as const, bodyRewriteClasses: [...whole.rewriteClasses].sort() } : {}) },
    };
  } catch {
    return { body: '', sectionSha256: sha256(''), sectionBytes: 0, overCap: false,
      fact: { version: SOURCE_DATA_RENDER_VERSION, r9Version: SOURCE_DATA_R9_VERSION, state: 'not-computed', reason: 'render-error' } };
  }
}

/** report.md: the reserved heading (outside the hashed body) + the body. */
export function sourceDataReportSection(body: string): string {
  return `${SOURCE_DATA_HEADING}\n\n${body}`;
}

/** report.md when nothing is shown — the same heading, a named platform reason. Never silence. */
export function notCarriedSourceData(reason: string): string {
  return `${SOURCE_DATA_HEADING}\n\nThe platform could not write this section for this run (${reason.replace(/[^\w-]/g, '')}). No agent wrote or copied it; nothing here is a copy of the source data.`;
}
