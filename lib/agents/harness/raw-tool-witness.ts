/**
 * raw-tool-witness.ts — what an execution's tool calls ACTUALLY RETURNED, as text documents. Pure, zero-DB.
 *
 * Shared by two facts that ask different questions of the same witness (VERBATIM-QUOTE-OMISSION, 2026-10-13;
 * cline_docs/reviews/verbatim-quote-omission-2026-10-13/):
 *   - `quoteFidelity`       — does a quote in a deliverable reproduce a span of a raw result? (pairing + alignment)
 *   - `rollbackContainment` — is each restore line present in what this leg witnessed? (membership; E1 moved its
 *                             witness here from the Harvester's finalResponse, which is a TRANSCRIPTION, not a witness:
 *                             on 2026-10-01 the transcription said `$remote_actr` and the net certified it 19/19.)
 * One extractor for both, deliberately — two extractors of "what the tool returned" is the two-extractor drift class.
 *
 * ── WHAT IT READS ────────────────────────────────────────────────────────────────────────────────────────────────
 * `result.json.toolCalls[].result`, every string leaf, recursively. A string that is itself JSON is parsed and walked —
 * that is how a service's `structuredContent.files["otlp-ingress.conf"]` body is reached. Each string leaf is one
 * document, split on `\n`.
 *
 * ⚠️ `toolCalls[].result` is the PRE-R9 raw payload (sanitize-chained-output.ts: "RAW, UNSANITIZED PAYLOADS ARE
 * PERSISTED BY DESIGN"). The model saw the R9-sanitised form. So every raw line carries an ALTERNATE FORM — its
 * shipping-sanitizer rendering — whenever the call was stamped `rewritten`, and a consumer accepts either. The
 * sanitiser is applied PER LINE: site A sanitises the whole JSON envelope, so a pattern spanning a line break is not
 * reproduced here. That residue is named, not hidden: `rewritten` rides on every document a consumer reports.
 *
 * ⚠️ TWO TRUNCATIONS, both NAMED on the document, never silent:
 *   - persisted (`{truncated:true, preview}` — >50 KB at persist): only the preview's complete string literals are
 *     recoverable; lines past it are not witnessed here. The platform's own `note` is NOT walked (it is not a result).
 *   - in-loop (`resultTruncatedForLlm`): the persisted result is whole, but the model saw an 8 KB prefix, so a quote
 *     that stops short of the document is not the model's omission.
 */
import { sanitizeChainedOutput } from './sanitize-chained-output';

export interface RawToolDocument {
  /** Index into `toolCalls`. */
  call: number;
  /** `<service>.<tool>` for a `services` call, else the platform tool name. The service half is what the CALLER wrote
   *  (`arguments.targetService`) — a name or, since gateway id-first (2026-10-14), a registry id. Stamped as
   *  `quoteFidelity.findings[].source.tool`, so it never changes; a lane reads `resolvedService` instead. */
  tool: string;
  /** held-k8s 1e (2026-10-18, EF S-4 / AE S-7): the service the GATEWAY resolved — the success envelope's
   *  `content[0].data.targetService` (the same rule held-bytes capture identifies a call by, extract.ts `identify`), else
   *  `arguments.targetService`, else null (a platform tool, or an unparseable call). Read by the quoteFidelity lane only;
   *  never stamped. */
  resolvedService: string | null;
  /** Key path inside the result (`…structuredContent.files.otlp-ingress.conf`). Stamped as `source.path`; since quoteFidelity
   *  v2 (held-k8s 1e) it no longer decides the lane — the descriptor table does (quote-fidelity.ts FILE_LANE_KEYS). */
  path: string;
  lines: string[];
  persistTruncated: boolean;
  llmTruncated: boolean;
  /** The call was stamped `rewritten` by R9 site A: each line also matches its sanitised form. */
  rewritten: boolean;
}

const STR_LIT = /"((?:[^"\\]|\\.)*)"/g;

function toolNameOf(tc: Record<string, unknown>): string {
  const base = typeof tc.tool === 'string' ? tc.tool : typeof tc.name === 'string' ? tc.name : '?';
  let a: unknown = tc.arguments;
  if (typeof a === 'string') {
    try { a = JSON.parse(a); } catch { a = null; }
  }
  if (a && typeof a === 'object' && typeof (a as Record<string, unknown>).tool === 'string') {
    const ar = a as Record<string, unknown>;
    return `${typeof ar.targetService === 'string' ? ar.targetService : '?'}.${ar.tool as string}`;
  }
  return base;
}

function argsOf(tc: Record<string, unknown>): Record<string, unknown> | null {
  let a: unknown = tc.arguments;
  if (typeof a === 'string') {
    try { a = JSON.parse(a); } catch { a = null; }
  }
  return a && typeof a === 'object' && !Array.isArray(a) ? (a as Record<string, unknown>) : null;
}

/** See `RawToolDocument.resolvedService`. The envelope wins; the arguments are the fallback for a reply without one. */
function resolvedServiceOf(tc: Record<string, unknown>): string | null {
  const r = tc.result;
  if (r && typeof r === 'object' && Array.isArray((r as Record<string, unknown>).content)) {
    const first = ((r as Record<string, unknown>).content as unknown[])[0];
    if (first && typeof first === 'object' && (first as Record<string, unknown>).type === 'data') {
      const data = (first as Record<string, unknown>).data;
      if (data && typeof data === 'object' && typeof (data as Record<string, unknown>).targetService === 'string') {
        return (data as Record<string, unknown>).targetService as string;
      }
    }
  }
  const a = argsOf(tc);
  return a && typeof a.targetService === 'string' ? a.targetService : null;
}

function walk(v: unknown, path: string, out: Array<{ path: string; text: string }>, trunc: { hit: boolean }): void {
  if (typeof v === 'string') {
    const st = v.trimStart();
    if ((st.startsWith('{') || st.startsWith('[')) && st.length > 2) {
      try { walk(JSON.parse(st), path, out, trunc); return; } catch { /* not JSON — a document */ }
    }
    out.push({ path, text: v });
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((x, i) => walk(x, `${path}[${i}]`, out, trunc));
    return;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.truncated === true && typeof o.preview === 'string') {
      // Partial JSON: recover every COMPLETE string literal. The platform's `note` beside it is not a result.
      trunc.hit = true;
      for (const m of o.preview.matchAll(STR_LIT)) {
        let s: unknown;
        try { s = JSON.parse(`"${m[1]}"`); } catch { continue; }
        walk(s, `${path}.preview`, out, trunc);
      }
      return;
    }
    for (const [k, x] of Object.entries(o)) walk(x, path ? `${path}.${k}` : k, out, trunc);
  }
}

/** Every string leaf of every tool result, as a document. Never throws on a malformed entry — it skips it. */
export function extractRawToolDocuments(toolCalls: unknown): RawToolDocument[] {
  if (!Array.isArray(toolCalls)) return [];
  const docs: RawToolDocument[] = [];
  toolCalls.forEach((tc, call) => {
    if (!tc || typeof tc !== 'object') return;
    const t = tc as Record<string, unknown>;
    if (t.result == null) return;
    const strs: Array<{ path: string; text: string }> = [];
    const trunc = { hit: false };
    walk(t.result, '', strs, trunc);
    const tool = toolNameOf(t);
    const resolvedService = resolvedServiceOf(t);
    for (const s of strs) {
      docs.push({
        call, tool, resolvedService, path: s.path, lines: s.text.split('\n'),
        persistTruncated: trunc.hit,
        llmTruncated: t.resultTruncatedForLlm === true,
        rewritten: t.rewritten === true,
      });
    }
  });
  return docs;
}

/**
 * A tool result PARSED for record lookups (derivedClaims, Plan A 2026-12-09): a JSON string becomes its value, and an MCP
 * envelope `{content:[{text}]}` becomes its first text, parsed, recursively. Port of the v3 prototype's `parse`.
 */
export function parseToolValue(o: unknown): unknown {
  if (typeof o === 'string') {
    const s = o.trim();
    if (s.startsWith('{') || s.startsWith('[')) {
      try { return parseToolValue(JSON.parse(s)); } catch { return o; }
    }
    return o;
  }
  if (Array.isArray(o)) return o.map(parseToolValue);
  if (o && typeof o === 'object') {
    const d = o as Record<string, unknown>;
    const c = d.content;
    if (Array.isArray(c) && c.length > 0 && c[0] && typeof c[0] === 'object' && 'text' in (c[0] as object)) {
      return parseToolValue((c[0] as Record<string, unknown>).text);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(d)) out[k] = parseToolValue(v);
    return out;
  }
  return o;
}

export interface ServiceCallRecords {
  /** One parsed value per evidence call, labelled `<targetService>.<tool>` or `platform.task.context`. */
  sources: Array<{ call: number; source: string; value: unknown }>;
  /** Evidence calls considered (a `services` call or a `project task.context` call). */
  calls: number;
  /** Evidence calls stored as a persist preview (`{truncated:true, preview}`): they contribute no records. */
  persistTruncatedCalls: number;
}

/**
 * The record-shaped witness of an execution's tool calls: each `services` `call` result's `data.result`, and each `project
 * task.context` result, parsed. The `arguments` an agent sent are never evidence (they are its own code), nor is any other
 * tool's result. A call stored as a preview is counted and yields nothing — only whole results are records. Never throws.
 */
export function extractServiceCallRecords(toolCalls: unknown): ServiceCallRecords {
  const out: ServiceCallRecords = { sources: [], calls: 0, persistTruncatedCalls: 0 };
  if (!Array.isArray(toolCalls)) return out;
  toolCalls.forEach((tc, call) => {
    if (!tc || typeof tc !== 'object') return;
    const t = tc as Record<string, unknown>;
    const a = argsOf(t) ?? {};
    const isServiceCall = t.tool === 'services' && a.action === 'call';
    const isTaskContext = t.tool === 'project' && a.action === 'task.context';
    if (!isServiceCall && !isTaskContext) return;
    out.calls++;
    const r = t.result;
    if (r && typeof r === 'object' && (r as Record<string, unknown>).truncated === true) { out.persistTruncatedCalls++; return; }
    if (isTaskContext) { out.sources.push({ call, source: 'platform.task.context', value: parseToolValue(r) }); return; }
    const content = r && typeof r === 'object' ? (r as Record<string, unknown>).content : null;
    if (!Array.isArray(content)) return;
    for (const c of content) {
      const d = c && typeof c === 'object' ? (c as Record<string, unknown>).data : null;
      if (d && typeof d === 'object' && !Array.isArray(d) && 'result' in (d as object)) {
        out.sources.push({ call, source: `${String(a.targetService)}.${String(a.tool)}`, value: parseToolValue((d as Record<string, unknown>).result) });
      }
    }
  });
  return out;
}

/** NFKC + trim: the comparison form used on BOTH sides of every match in this domain's witness reads. */
export function normLine(s: string): string {
  return s.normalize('NFKC').trim();
}

/**
 * The forms a raw line may legitimately be quoted as: itself, and — when R9 rewrote the call — its sanitised
 * rendering. Both NFKC + trimmed. Returned de-duplicated; the first is always the raw form.
 */
export function acceptableForms(line: string, rewritten: boolean): string[] {
  const raw = normLine(line);
  if (!rewritten || !raw) return [raw];
  const san = normLine(sanitizeChainedOutput(line).text);
  return san && san !== raw ? [raw, san] : [raw];
}

export interface RawWitness {
  /** Every non-blank trimmed line the tool calls returned, plus each rewritten call's sanitised form. */
  lines: Set<string>;
  calls: number;
  persistTruncatedCalls: number;
  rewrittenCalls: number;
}

/**
 * The membership witness `rollbackContainment` reads (E1). TRIMMED EXACT LINE, the net's existing matching rule —
 * NFKC is NOT applied to the raw form here, because the restore lines it is compared with are trimmed only; the
 * sanitised alternate (which IS NFKC'd, as R9 does) covers what the model was actually shown.
 */
export function buildRawWitness(toolCalls: unknown): RawWitness {
  const docs = extractRawToolDocuments(toolCalls);
  const lines = new Set<string>();
  const calls = new Set<number>();
  const truncCalls = new Set<number>();
  const rwCalls = new Set<number>();
  for (const d of docs) {
    calls.add(d.call);
    if (d.persistTruncated) truncCalls.add(d.call);
    if (d.rewritten) rwCalls.add(d.call);
    for (const l of d.lines) {
      const t = l.trim();
      if (!t) continue;
      lines.add(t);
      if (d.rewritten) {
        const s = sanitizeChainedOutput(l).text.trim();
        if (s) lines.add(s);
      }
    }
  }
  return { lines, calls: calls.size, persistTruncatedCalls: truncCalls.size, rewrittenCalls: rwCalls.size };
}

// ── DISPOSITIONS-AT-SOURCE binding (2026-12-13; sec-ops C3 + envelope check, cline_docs/reviews/dispositions-at-source-2026-12-13/) ──
// A STRICT reader, deliberately sharing nothing with `resolvedServiceOf` / `extractServiceCallRecords`: those fall back to the
// agent-written `arguments.targetService` (G2 truncated, G3 non-envelope) and accept every content item. Here a call counts only if
// the platform's own envelope says which registered row answered, by ROW ID, and that id is on the caller's allowlist (ACTIVE,
// admin-seeded rows resolved at snapshot time). Residual, named: it proves which row answered, not that the row's upstream is honest.

export const EMBEDDED_SERVER = 'paichart-embedded-mcp';

export interface BoundServiceCall {
  call: number;
  serviceId: string;
  serviceName: string;
  tool: string;
  /** The service's own answer, unwrapped from MCP `content[0].text` JSON or `structuredContent`; null when isError/unparseable. */
  value: Record<string, unknown> | null;
  state: 'ok' | 'service-error' | 'unparseable';
}
export interface BindingRefusal {
  call: number;
  reason: 'not-a-service-call' | 'aggregate' | 'not-embedded-server' | 'call-failed' | 'truncated' | 'not-one-envelope' | 'envelope-not-success' | 'service-not-allowed' | 'service-name-mismatch';
  /** The AGENT-written `arguments.targetService` — a label for TIGHTENING only (a consumer may refuse more because of it, never
   *  accept a value because of it). */
  claimedService: string | null;
}

function unwrapServiceResult(r: unknown): { value: Record<string, unknown> | null; state: BoundServiceCall['state'] } {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return { value: null, state: 'unparseable' };
  const o = r as Record<string, unknown>;
  if (o.isError === true) return { value: null, state: 'service-error' };
  if (o.structuredContent && typeof o.structuredContent === 'object' && !Array.isArray(o.structuredContent)) {
    return { value: o.structuredContent as Record<string, unknown>, state: 'ok' };
  }
  if (Array.isArray(o.content)) {
    const t = o.content.find((c) => c && typeof c === 'object' && (c as Record<string, unknown>).type === 'text');
    const text = t ? (t as Record<string, unknown>).text : undefined;
    if (typeof text !== 'string') return { value: null, state: 'unparseable' };
    try {
      const p = JSON.parse(text);
      return p && typeof p === 'object' && !Array.isArray(p) ? { value: p as Record<string, unknown>, state: 'ok' } : { value: null, state: 'unparseable' };
    } catch {
      return { value: null, state: 'unparseable' };
    }
  }
  return { value: o, state: 'ok' };
}

/** `allow`: serviceId → serviceName (ACTIVE, admin-seeded rows only). Never throws; every refusal is named. */
export function bindServiceCalls(toolCalls: unknown, allow: ReadonlyMap<string, string>): { bound: BoundServiceCall[]; refused: BindingRefusal[] } {
  const bound: BoundServiceCall[] = [];
  const refused: BindingRefusal[] = [];
  if (!Array.isArray(toolCalls)) return { bound, refused };
  toolCalls.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const tc = raw as Record<string, unknown>;
    const a = argsOf(tc);
    if (tc.tool !== 'services' || !a || a.action !== 'call') return; // not a service call: not counted, not refused
    const claimedService = typeof a.targetService === 'string' ? a.targetService : null;
    const refuse = (reason: BindingRefusal['reason']) => void refused.push({ call: i, reason, claimedService });
    if (a.aggregate !== undefined) return refuse('aggregate');
    // Move 1b (2026-12-14): the envelope checks are ONE function shared with `recordedServiceAnswers` (below), so the two readers of
    // "which registered row answered" cannot drift. Same checks, same order, same refusal names as before the extraction.
    const env = readServiceEnvelope(tc);
    if (!env.ok) return refuse(env.reason);
    const { d, id } = env;
    const name = allow.get(id);
    if (!name) return refuse('service-not-allowed');
    if (d.targetService !== name) return refuse('service-name-mismatch');
    if (typeof d.tool !== 'string') return refuse('envelope-not-success');
    const u = unwrapServiceResult(d.result);
    bound.push({ call: i, serviceId: id, serviceName: name, tool: d.tool, value: u.value, state: u.state });
  });
  return { bound, refused };
}

/**
 * The platform's own envelope of ONE `services` call, checked: the embedded server answered, the call succeeded, the stored result is
 * whole, it is exactly one `data` envelope, and that envelope says `success:true`. Returns the envelope's `data` object and the
 * registered row id the gateway resolved (`metadata.targetServiceId`, '' when absent). Never reads the agent's arguments.
 * Shared by `bindServiceCalls` (DAS: + allow list) and `recordedServiceAnswers` (move 1b: no allow list, aggregates included).
 */
type EnvelopeRefusal = 'not-embedded-server' | 'call-failed' | 'truncated' | 'not-one-envelope' | 'envelope-not-success';
function readServiceEnvelope(tc: Record<string, unknown>): { ok: true; d: Record<string, unknown>; id: string } | { ok: false; reason: EnvelopeRefusal } {
  if (tc.server !== EMBEDDED_SERVER) return { ok: false, reason: 'not-embedded-server' };
  if (tc.success !== true) return { ok: false, reason: 'call-failed' };
  const r = tc.result as Record<string, unknown> | undefined;
  if (!r || typeof r !== 'object' || r.truncated === true) return { ok: false, reason: 'truncated' };
  const content = r.content;
  if (!Array.isArray(content) || content.length !== 1 || !content[0] || typeof content[0] !== 'object' || (content[0] as Record<string, unknown>).type !== 'data') {
    return { ok: false, reason: 'not-one-envelope' };
  }
  // X16 (sec-ops F11): only the object envelope the embedded server builds; a string `data` is refused (no live path produces it).
  const data: unknown = (content[0] as Record<string, unknown>).data;
  if (!data || typeof data !== 'object' || (data as Record<string, unknown>).success !== true) return { ok: false, reason: 'envelope-not-success' };
  const d = data as Record<string, unknown>;
  const meta = d.metadata && typeof d.metadata === 'object' ? (d.metadata as Record<string, unknown>) : {};
  return { ok: true, d, id: typeof meta.targetServiceId === 'string' ? meta.targetServiceId : '' };
}

// ── Move 1b, SOURCE-BLOCK COMPARE (2026-12-14; cline_docs/reviews/dispositions-at-source-2026-12-13/MOVE1B-SYNTHESIS.md D1) ──────────────
/** One accepted form of a recorded answer: the service's answer itself, or an envelope wrapper an agent may have copied with it (D6). */
export interface RecordedForm {
  form: 'answer' | 'wrapped';
  /** A JSON TEXT (tokenised by the comparer, so number lexemes survive) or an already-parsed value (`structuredContent`). */
  text?: string;
  value?: unknown;
}
export interface RecordedServiceAnswer {
  /** Index in `toolCalls`. */
  call: number;
  /** The GATEWAY-resolved service name and tool, from the platform's envelope — never the agent's arguments. null when not readable. */
  service: string | null;
  /** The registered row the gateway resolved: the envelope's `metadata.targetServiceId` (D11 prerequisite, 2026-12-15). null when the
   *  envelope was refused, or it carries no non-empty string id. A reader decides "registered by the platform" from THIS id
   *  (platform-service.ts), never from the name. */
  serviceId: string | null;
  tool: string | null;
  aggregate: boolean;
  state: 'ok' | 'not-checked';
  reason?: EnvelopeRefusal | 'service-error' | 'unparseable' | 'no-tool';
  forms: RecordedForm[];
  /** R9 site A rewrote what the model saw (the stored result is the RAW payload): a consumer also accepts the sanitised form. */
  rewritten: boolean;
  /** The model saw a prefix of the result and read the rest in pages (`read_more`). */
  llmTruncated: boolean;
  /** SBPW (2026-12-16): facts the platform's ENVELOPE recorded about the call — never the agent's arguments. Present only when the
   *  envelope carries them. `aggregateSpec`: the hub's `_aggregate.spec`; `codeSha256`: the echo summary of a long `code` argument
   *  (echo-code-summary.js); `sentIps`: the echoed `ips` argument as forwarded. */
  aggregateSpec?: unknown;
  codeSha256?: string;
  sentIps?: string[];
  /** SBPW: a text answer that is NOT JSON-looking (no form is made from it; `state` stays as before). Shown verbatim, never parsed. */
  plainText?: string;
}

const HUB_CODE_SUMMARY_KEYS = 'codeBytes,codeChars,codeSha256,echoed';

/**
 * ECHO-CODE-OBJECT-FORGERY (2026-12-18, sec-ops; C2 part 1): `codeSha256` is a platform fact only when the echoed `code` is EXACTLY
 * the hub's own summary (echo-code-summary.js): the four keys `codeSha256` (64 lowercase hex), `codeChars` (a positive integer),
 * `codeBytes` (an integer ≥ codeChars — UTF-8 never takes fewer bytes than UTF-16 units), `echoed: false` — and nothing else.
 * (The hub's 1,000-char threshold is deliberately NOT re-checked here: it is a size rule, not an identity rule.) The hub's closed marker for a non-string `code` (`notCode: true`, no sha) is never accepted, nor is any other
 * object. Since the fix the hub never echoes a caller's object `code`, so the shape check is the second lock, not the only one.
 * Returns the sha or null. Never throws.
 */
export function hubCodeSummarySha(code: unknown): string | null {
  if (!code || typeof code !== 'object' || Array.isArray(code)) return null;
  const c = code as Record<string, unknown>;
  if (Object.keys(c).sort().join(',') !== HUB_CODE_SUMMARY_KEYS) return null;
  if (c.echoed !== false) return null;
  if (typeof c.codeSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(c.codeSha256)) return null;
  const chars = c.codeChars;
  const bytes = c.codeBytes;
  if (typeof chars !== 'number' || !Number.isInteger(chars) || chars < 1) return null;
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < chars) return null;
  return c.codeSha256;
}

/**
 * Every `services` `call` an execution made, as the platform recorded it — aggregates included and NO allow list (move 1b D1: the
 * question is "does a copy equal what this call returned", not "may this service's values decide something"). A call is keyed by its
 * index; its label is the gateway-resolved name in the envelope. A call the envelope check refuses is listed `not-checked` with the
 * refusal's name, never dropped. Never throws.
 */
export function recordedServiceAnswers(toolCalls: unknown): RecordedServiceAnswer[] {
  const out: RecordedServiceAnswer[] = [];
  if (!Array.isArray(toolCalls)) return out;
  toolCalls.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const tc = raw as Record<string, unknown>;
    const a = argsOf(tc);
    if (tc.tool !== 'services' || !a || a.action !== 'call') return;
    const row: RecordedServiceAnswer = {
      call: i, service: null, serviceId: null, tool: null, aggregate: a.aggregate !== undefined, state: 'not-checked', forms: [],
      rewritten: tc.rewritten === true, llmTruncated: tc.resultTruncatedForLlm === true,
    };
    out.push(row);
    const env = readServiceEnvelope(tc);
    if (!env.ok) { row.reason = env.reason; return; }
    const { d } = env;
    row.service = typeof d.targetService === 'string' ? d.targetService : null;
    const echoed = d.arguments && typeof d.arguments === 'object' && !Array.isArray(d.arguments) ? (d.arguments as Record<string, unknown>) : null;
    const sha = hubCodeSummarySha(echoed?.code);
    if (sha) row.codeSha256 = sha;
    if (Array.isArray(echoed?.ips) && echoed!.ips.every((x) => typeof x === 'string')) row.sentIps = (echoed!.ips as string[]).slice(0, 256);
    row.serviceId = env.id ? env.id : null;
    if (typeof d.tool !== 'string') { row.reason = 'no-tool'; return; }
    row.tool = d.tool;
    const res = d.result;
    if (row.aggregate) {
      // The hub's aggregate answer is `result.aggregate`; an agent may copy `{aggregate}` or the whole `result` (with `_aggregate`).
      if (!res || typeof res !== 'object' || Array.isArray(res) || !('aggregate' in res)) { row.reason = 'unparseable'; return; }
      const agg = (res as Record<string, unknown>).aggregate;
      const meta = (res as Record<string, unknown>)._aggregate;
      if (meta && typeof meta === 'object' && 'spec' in (meta as object)) row.aggregateSpec = (meta as Record<string, unknown>).spec;
      row.forms.push({ form: 'answer', value: agg }, { form: 'wrapped', value: { aggregate: agg } }, { form: 'wrapped', value: res });
      row.state = 'ok';
      return;
    }
    if (!res || typeof res !== 'object' || Array.isArray(res)) { row.reason = 'unparseable'; return; }
    const o = res as Record<string, unknown>;
    if (o.isError === true) { row.reason = 'service-error'; return; }
    if (o.structuredContent && typeof o.structuredContent === 'object') row.forms.push({ form: 'answer', value: o.structuredContent });
    if (Array.isArray(o.content)) {
      const t = o.content.find((c) => c && typeof c === 'object' && (c as Record<string, unknown>).type === 'text');
      const text = t ? (t as Record<string, unknown>).text : undefined;
      if (typeof text === 'string' && /^\s*[{[]/.test(text)) row.forms.push({ form: 'answer', text });
      else if (typeof text === 'string') row.plainText = text;
    } else if (!o.structuredContent) {
      row.forms.push({ form: 'answer', value: o });
    }
    if (row.forms.length === 0) { row.reason = 'unparseable'; return; }
    row.state = 'ok';
  });
  return out;
}
