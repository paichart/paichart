/**
 * Move 1b — SOURCE-BLOCK COMPARE (2026-12-14). PURE: no prisma, no logger, no parse of markdown (the caller hands in the parsed
 * node list from the worker — markdown-outline.ts `parseSourceBlocksInWorker`).
 *
 * Design: cline_docs/reviews/dispositions-at-source-2026-12-13/MOVE1B-SYNTHESIS.md (D1–D10), the execution-facts and sec-ops reviews
 * beside it. THE QUESTION, and only this one: does each json block an agent placed under its "SOURCE BLOCK (verbatim)" / "Source totals
 * (as returned)" heading EQUAL what the Acquirer's recorded service call returned? A FACT (Protocol 10): per recorded call, `equal`,
 * `differs` at a path (with a kind and a leaf count), `not-in-block`, or `not-checked` with a named reason. No adjective, no verdict.
 *
 * WHAT IS COMPARED — parsed JSON VALUES of json code blocks under every anchor heading. NOT prose, NOT tables (the coverage table), NOT
 * an error text under a label. A consumer must say so (sec-ops F8).
 *
 * The rules, each from a measured case (MOVE1B-REVIEW-execution-facts.md):
 *   - ROWS ARE RECORDED CALLS (D2), never the agent's labels or block order.
 *   - EVERY code block from the FIRST anchor to the end is read (F1; a non-JSON one is counted `not-json`, F7); a call is `equal` only if every block matched to it equals it (D3, the every-copy
 *     rule) — a faithful copy first and an altered one second reads `differs`; an empty duplicate heading changes nothing.
 *   - A TOKENISING parse (D4): a duplicate key is `duplicate-key` (JSON.parse keeps the last one, a reader sees the first); objects are
 *     entry lists (no prototype); numbers are compared as exact canonical decimals from their lexemes; a printable-ASCII `\u` escape
 *     is `escaped`. Caps on size, depth and nodes; a parse failure carries an error CODE, never input bytes (D9).
 *   - Non-equal blocks are paired to calls by MINIMUM TOTAL diff (D5), with a top-level shape gate (share of the RECORDED keys) AND a similarity gate (at least half
 *     of EITHER side's leaves agree — `SIMILARITY_MIN_AGREE`), also through a one-level unwrap of a single-key block (F2); ties go to document order. A block that passes neither is `unmatched`.
 *   - The `{aggregate}` wrapper (or the whole hub result) an agent copied is accepted and named `form: 'wrapped'` (D6). An `equal` row carries `unmatchedBlocks` when any code block under the anchor
 *     matched no call (F2: never plain `equal` beside an unread block). A call that paired with NO whole block may still read `equal`
 *     when its answer appears EXACTLY as a value nested inside a block — named by `nestedAt` / `nestedInCall`, never fuzzy (2026-12-16). One work budget bounds the whole comparison (F3, `work-cap`).
 *   - R9: the stored result is the RAW payload; when the call was `rewritten`, a string leaf also matches its sanitised form (once or
 *     twice applied) — `rewritten` is named on the row (sec-ops C1). R10: a `<<REDACTED…>>` placeholder on the RECORDED side only (F4) matches
 *     any text in its place — `redactionMatched` is named (the stored side is post-R10, a Harvester/Writer block is pre-R10 at persist).
 *   - PATHS (D7): integer indices, and keys matching `^[A-Za-z_][A-Za-z0-9_]{0,63}$` that exist in the RECORDED value; any other key —
 *     and every key only the agent's copy has — renders `[key]`. At most 12 segments and 200 characters.
 */
import { sanitizeChainedOutput } from './sanitize-chained-output';
import type { RecordedServiceAnswer } from './raw-tool-witness';
import type { SourceBlockNode } from './markdown-outline';

export const SOURCE_BLOCK_COMPARE_VERSION = 1;
export const SOURCE_BLOCK_COMPARE_KEY = 'sourceBlockCompare';
export const SOURCE_BLOCK_ACQUIRER_ROLE = 'synthesis_source_acquirer';
export const SOURCE_BLOCK_ROLES: ReadonlySet<string> = new Set(['synthesis_source_acquirer', 'artifact_harvester', 'editorial_writer']);

/** Bounds. Real step-1 blocks are ≤ ~32 KB; a report holds ≤ ~13 calls and ≤ ~12 blocks (corpus 2026-12-14). */
export const LIMITS = Object.freeze({
  BLOCK_CHARS: 262_144,
  DEPTH: 64,
  NODES: 200_000,
  NUMBER_CHARS: 400,
  BLOCKS: 64,
  CALLS: 64,
  DIFF_LEAVES: 10_000,
  PATH_SEGMENTS: 12,
  PATH_CHARS: 200,
});

/** The anchor headings, in the comparison form (`skeleton`): the brief's "SOURCE BLOCK (verbatim)" and the Writer's "Source totals (as
 *  returned)". A heading whose comparison form STARTS with one is an anchor. */
export const ANCHOR_FORMS = ['source block verbatim', 'source totals as returned'] as const;

// ── The tokenising parser ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type JV =
  | { t: 'o'; e: Array<[string, JV]>; dup?: string }
  | { t: 'a'; v: JV[] }
  | { t: 's'; v: string; esc?: true }
  | { t: 'n'; v: string; /** the lexeme as written (SBPW renders it unchanged); comparisons use `v` */ lex?: string }
  | { t: 'b'; v: boolean }
  | { t: 'z' };

export type ParseErrorCode =
  | 'unexpected-end' | 'unexpected-token' | 'bad-escape' | 'bad-number' | 'control-char' | 'trailing-data'
  | 'depth-cap' | 'size-cap' | 'node-cap' | 'number-cap'
  /** A code block under the anchor that is not JSON (F7: counted, never silently skipped). */
  | 'not-json';

class ParseFail { constructor(readonly code: ParseErrorCode) {} }

/** An exact canonical decimal (`-123e-2`) from a JSON number lexeme — no float rounding, so 2^53 neighbours stay distinct. */
export function canonicalNumber(lex: string): string | null {
  const m = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(lex);
  if (!m) return null;
  const [, sign, int, frac = '', expRaw = '0'] = m;
  if (expRaw.replace(/^[+-]/, '').length > 9) return null;
  let digits = (int + frac).replace(/^0+/, '');
  let exp = Number(expRaw) - frac.length;
  if (!digits) return '0';
  const trail = digits.length - digits.replace(/0+$/, '').length;
  digits = digits.slice(0, digits.length - trail);
  exp += trail;
  return `${sign}${digits}e${exp}`;
}

/** Strict JSON → JV. Throws nothing: returns `{ ok:false, code }`. */
export function parseStrictJson(text: string): { ok: true; value: JV } | { ok: false; code: ParseErrorCode } {
  if (text.length > LIMITS.BLOCK_CHARS) return { ok: false, code: 'size-cap' };
  let i = 0;
  let nodes = 0;
  const ws = () => { while (i < text.length) { const c = text.charCodeAt(i); if (c === 32 || c === 9 || c === 10 || c === 13) i++; else break; } };
  const fail = (code: ParseErrorCode): never => { throw new ParseFail(code); };
  const str = (): { v: string; esc: boolean } => {
    i++; // opening quote
    let out = '';
    let esc = false;
    for (;;) {
      if (i >= text.length) fail('unexpected-end');
      // A run of plain characters is copied as ONE slice (F3: per-character concatenation made long answers slow).
      let j = i;
      for (;;) { const k = text.charCodeAt(j); if (j >= text.length || k === 34 || k === 92 || k < 0x20) break; j++; }
      if (j > i) { out += text.slice(i, j); i = j; continue; }
      const c = text[i];
      const code = text.charCodeAt(i);
      if (c === '"') { i++; return { v: out, esc }; }
      if (code < 0x20) fail('control-char');
      const n = text[i + 1];
      if (n === undefined) fail('unexpected-end');
      const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (n in simple) { out += simple[n]; i += 2; continue; }
      if (n !== 'u') fail('bad-escape');
      const hex = text.slice(i + 2, i + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('bad-escape');
      const cp = parseInt(hex, 16);
      if (cp >= 0x20 && cp <= 0x7e) esc = true;
      out += String.fromCharCode(cp);
      i += 6;
    }
  };
  const value = (depth: number): JV => {
    if (depth > LIMITS.DEPTH) fail('depth-cap');
    if (++nodes > LIMITS.NODES) fail('node-cap');
    ws();
    if (i >= text.length) fail('unexpected-end');
    const c = text[i];
    if (c === '{') {
      i++;
      const e: Array<[string, JV]> = [];
      const seen = new Set<string>();
      let dup: string | undefined;
      ws();
      if (text[i] === '}') { i++; return { t: 'o', e }; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(i >= text.length ? 'unexpected-end' : 'unexpected-token');
        const k = str().v;
        ws();
        if (text[i] !== ':') fail(i >= text.length ? 'unexpected-end' : 'unexpected-token');
        i++;
        const v = value(depth + 1);
        if (seen.has(k)) { if (dup === undefined) dup = k; } else seen.add(k);
        e.push([k, v]);
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; break; }
        fail(i >= text.length ? 'unexpected-end' : 'unexpected-token');
      }
      return dup !== undefined ? { t: 'o', e, dup } : { t: 'o', e };
    }
    if (c === '[') {
      i++;
      const v: JV[] = [];
      ws();
      if (text[i] === ']') { i++; return { t: 'a', v }; }
      for (;;) {
        v.push(value(depth + 1));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; break; }
        fail(i >= text.length ? 'unexpected-end' : 'unexpected-token');
      }
      return { t: 'a', v };
    }
    if (c === '"') { const s = str(); return s.esc ? { t: 's', v: s.v, esc: true } : { t: 's', v: s.v }; }
    if (text.startsWith('true', i)) { i += 4; return { t: 'b', v: true }; }
    if (text.startsWith('false', i)) { i += 5; return { t: 'b', v: false }; }
    if (text.startsWith('null', i)) { i += 4; return { t: 'z' }; }
    const m = /^-?\d[\d.eE+-]*/.exec(text.slice(i, i + LIMITS.NUMBER_CHARS + 1));
    if (!m) return fail('unexpected-token');
    if (m[0].length > LIMITS.NUMBER_CHARS) fail('number-cap');
    const canon = canonicalNumber(m[0]);
    if (canon === null) fail('bad-number');
    i += m[0].length;
    return { t: 'n', v: canon as string, lex: m[0] };
  };
  try {
    const v = value(0);
    ws();
    if (i !== text.length) return { ok: false, code: 'trailing-data' };
    return { ok: true, value: v };
  } catch (e) {
    if (e instanceof ParseFail) return { ok: false, code: e.code };
    return { ok: false, code: 'depth-cap' }; // a native stack overflow — bounded by DEPTH in practice
  }
}

/** A JS value (a stored `structuredContent`, an aggregate) → JV. Numbers through their JSON lexeme. Bounded like the parser. */
export function fromJs(v: unknown, depth = 0): JV {
  if (depth > LIMITS.DEPTH) return { t: 'z' };
  if (v === null || v === undefined) return { t: 'z' };
  if (typeof v === 'string') return { t: 's', v };
  if (typeof v === 'boolean') return { t: 'b', v };
  if (typeof v === 'number') { const c = Number.isFinite(v) ? canonicalNumber(JSON.stringify(v)) : null; const lex = JSON.stringify(v); return c === null ? { t: 'z' } : { t: 'n', v: c, lex }; }
  if (Array.isArray(v)) return { t: 'a', v: v.map((x) => fromJs(x, depth + 1)) };
  if (typeof v === 'object') {
    const e: Array<[string, JV]> = [];
    for (const k of Object.keys(v as object)) {
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined || typeof x === 'function') continue; // JSON.stringify drops them
      e.push([k, fromJs(x, depth + 1)]);
    }
    return { t: 'o', e };
  }
  return { t: 'z' };
}

// ── The comparison ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type DiffKind = 'value' | 'type' | 'key-missing' | 'key-extra' | 'length' | 'duplicate-key' | 'escaped';
type Seg = { i: number } | { k: string; recorded: boolean };
export interface Diff { leaves: number; first: { path: string; kind: DiffKind } | null; r9: boolean; r10: boolean; /** block leaves equal to the recorded leaf at the same path */ agree: number }

const KEY_GRAMMAR = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** D7. The path a person and the Reviewer see: never a value, never an agent-chosen key. */
export function renderPath(segs: readonly Seg[]): string {
  const parts: string[] = [];
  for (const s of segs.slice(0, LIMITS.PATH_SEGMENTS)) {
    if ('i' in s) parts.push(`[${s.i}]`);
    else parts.push(s.recorded && KEY_GRAMMAR.test(s.k) ? `.${s.k}` : '[key]');
  }
  let out = '$';
  for (const p of parts) {
    if (out.length + p.length > LIMITS.PATH_CHARS - 3) { out += '[…]'; return out; }
    out += p;
  }
  if (segs.length > LIMITS.PATH_SEGMENTS) out += '[…]';
  return out;
}

/**
 * F3 (sec-ops build review, S1): ONE work budget per comparison — node visits plus characters sanitised. An agent decides how many calls it
 * makes and how big each answer is, and attacker request paths are what trip R9, so the comparison is bounded like the parse. Over the
 * budget the whole fact reads `not-checked: work-cap` (never a partial table). The sanitised forms of a recorded string are computed ONCE
 * per comparison (a cache), not once per (call, block, form) cell.
 */
export const WORK_LIMITS = Object.freeze({ VISITS: 2_000_000, SANITISED_CHARS: 4_000_000 });
export interface Work { visits: number; sanitisedChars: number; sanitised: Map<string, [string, string]> }
export function newWork(): Work { return { visits: 0, sanitisedChars: 0, sanitised: new Map() }; }
export class WorkCapExceeded { readonly code = 'work-cap'; }
function sanitisedForms(rec: string, w: Work): [string, string] {
  const hit = w.sanitised.get(rec);
  if (hit) return hit;
  w.sanitisedChars += rec.length * 2;
  if (w.sanitisedChars > WORK_LIMITS.SANITISED_CHARS) throw new WorkCapExceeded();
  const once = sanitizeChainedOutput(rec).text;
  const forms: [string, string] = [once, sanitizeChainedOutput(once).text];
  w.sanitised.set(rec, forms);
  return forms;
}

const R10_RE = /<<REDACTED[^<>\n]{0,40}>>/g;
/** `pattern` with its R10 placeholders as wildcards matches `text` (left-to-right literal scan — linear, no regex built from data). */
function wildcardMatch(pattern: string, text: string): boolean {
  if (!pattern.includes('<<REDACTED')) return false; // the common case, without a regex split per leaf (F3)
  const lits = pattern.split(R10_RE);
  if (lits.length === 1) return false;
  if (!text.startsWith(lits[0])) return false;
  let pos = lits[0].length;
  for (let k = 1; k < lits.length - 1; k++) {
    const at = text.indexOf(lits[k], pos);
    if (at < 0) return false;
    pos = at + lits[k].length;
  }
  const last = lits[lits.length - 1];
  return text.length - last.length >= pos && text.endsWith(last);
}

function stringsMatch(rec: string, blk: string, rewritten: boolean, d: Diff, w: Work): boolean {
  if (rec === blk) return true;
  if (rewritten) {
    const [once, twice] = sanitisedForms(rec, w);
    if (once === blk || twice === blk) { d.r9 = true; return true; }
  }
  // F4: the placeholder is a wildcard ONLY on the RECORDED side (the stored, post-R10 result). A placeholder the agent wrote in its block
  // matches nothing — R10 never runs on a Harvester's or Writer's in-memory block before this comparison.
  if (wildcardMatch(rec, blk)) { d.r10 = true; return true; }
  return false;
}

const KEY_MAPS = new WeakMap<object, Map<string, JV>>();
function firstKeyMap(o: Extract<JV, { t: 'o' }>): Map<string, JV> {
  let m = KEY_MAPS.get(o);
  if (!m) { m = new Map(); for (const [k, v] of o.e) if (!m.has(k)) m.set(k, v); KEY_MAPS.set(o, m); }
  return m;
}

/** Recorded `r` against block `b`. Walk order = recorded key order, then block-only keys. Stops counting at DIFF_LEAVES. */
export function diffJv(r: JV, b: JV, rewritten: boolean, w: Work = newWork()): Diff {
  const d: Diff = { leaves: 0, first: null, r9: false, r10: false, agree: 0 };
  const segs: Seg[] = [];
  const hit = (kind: DiffKind, n = 1, extra?: Seg) => {
    if (!d.first) d.first = { path: renderPath(extra ? [...segs, extra] : segs), kind };
    d.leaves = Math.min(LIMITS.DIFF_LEAVES, d.leaves + n);
  };
  const walk = (x: JV, y: JV) => {
    if (d.leaves >= LIMITS.DIFF_LEAVES) return;
    if (++w.visits > WORK_LIMITS.VISITS) throw new WorkCapExceeded();
    if (x.t !== y.t) { hit('type'); return; }
    switch (x.t) {
      case 'o': {
        const yo = y as Extract<JV, { t: 'o' }>;
        if (yo.dup !== undefined) hit('duplicate-key', 1, { k: yo.dup, recorded: x.e.some(([k]) => k === yo.dup) });
        // A reader of the block sees the FIRST occurrence of a key; the duplicate is already a difference above. The key map of a block
        // object is built once per comparison and reused across every call it is compared with (F3).
        const ym = firstKeyMap(yo);
        const xk = new Set<string>();
        for (const [k, v] of x.e) {
          if (xk.has(k)) continue;
          xk.add(k);
          const w = ym.get(k);
          if (w === undefined) { hit('key-missing', 1, { k, recorded: true }); continue; }
          segs.push({ k, recorded: true });
          walk(v, w);
          segs.pop();
        }
        for (const k of ym.keys()) if (!xk.has(k)) hit('key-extra', 1, { k, recorded: false });
        return;
      }
      case 'a': {
        const ya = (y as Extract<JV, { t: 'a' }>).v;
        if (x.v.length !== ya.length) hit('length', Math.abs(x.v.length - ya.length));
        const n = Math.min(x.v.length, ya.length);
        for (let k = 0; k < n; k++) { segs.push({ i: k }); walk(x.v[k], ya[k]); segs.pop(); }
        return;
      }
      case 's': {
        const ys = y as Extract<JV, { t: 's' }>;
        if (!stringsMatch(x.v, ys.v, rewritten, d, w)) hit('value');
        // F5: `escaped` only when the AGENT introduced the escape — a recorded text that was itself escaped, copied verbatim, is equal.
        else if (ys.esc && !(x as { esc?: true }).esc && x.v === ys.v) hit('escaped');
        else d.agree++;
        return;
      }
      case 'n': case 'b': if (x.v !== (y as typeof x).v) hit('value'); else d.agree++; return;
      default: d.agree++; return;
    }
  };
  walk(r, b);
  return d;
}

/**
 * The shape gate for pairing a NON-equal block with a call: at least half of the RECORDED top-level keys are in the block (F2: a share of
 * the recorded keys, not Jaccard — added junk keys cannot push a block out), or both arrays.
 */
function shapeCompatible(r: JV, b: JV): boolean {
  if (r.t === 'o' && b.t === 'o') {
    const A = new Set(r.e.map(([k]) => k)); const B = new Set(b.e.map(([k]) => k));
    if (A.size === 0) return true;
    let inter = 0; for (const k of A) if (B.has(k)) inter++;
    return inter / A.size >= 0.5;
  }
  return r.t === b.t;
}

/** The views of a block a call may be paired through: the block, and (F2) the value inside a single-key object (`{"data": …}`). The
 *  diff that is REPORTED is always against the block itself — the wrap is a difference. */
function blockViews(b: JV): JV[] {
  if (b.t === 'o' && b.e.length === 1 && (b.e[0][1].t === 'o' || b.e[0][1].t === 'a')) return [b, b.e[0][1]];
  return [b];
}

/** Leaves of a value (scalars, empty containers count 1), bounded. */
export function leafCount(v: JV, cap = LIMITS.NODES): number {
  let n = 0;
  const stack: JV[] = [v];
  while (stack.length && n < cap) {
    const x = stack.pop() as JV;
    if (x.t === 'o') { if (!x.e.length) n++; for (const [, y] of x.e) stack.push(y); }
    else if (x.t === 'a') { if (!x.v.length) n++; for (const y of x.v) stack.push(y); }
    else n++;
  }
  return n;
}

/**
 * The SIMILARITY gate for pairing a NON-equal block with a call: at least half of EITHER side's leaves agree (F2, sec-ops build review) —
 * the block's side keeps the dropped-fields case below; the recorded side defeats padding (junk leaves added until the block-side share
 * falls under half). A different call's answer agrees on few leaves of either. Originally (31e9b8cc5) block side only: Without it a faithful copy of a call that cannot be checked (a truncated result) — or of a call whose block is missing — would
 * be paired with a DIFFERENT call of the same shape (GreyNoise `{results,budget}` with InternetDB `{results,budget}`) and read as that
 * call's `differs`: a false fact. Measured on the block's side, not the recorded side: an agent that DROPS fields keeps every leaf it
 * copied in agreement (the 2026-12-10 stage dropped `rest`, `siblings` and `rows[].missing` from five aggregates — a recorded-side
 * fraction read those as unmatched), while a different call's answer agrees on few of its leaves.
 */
export const SIMILARITY_MIN_AGREE = 0.5;

/** Minimum-cost assignment (Hungarian, rows ≤ cols). cost[i][j] = Infinity ⇒ forbidden. Returns col per row, or -1. */
export function minCostAssign(cost: number[][]): number[] {
  const n = cost.length; if (!n) return [];
  const m = cost[0].length;
  if (m < n) {
    const t = Array.from({ length: m }, (_, j) => cost.map((row) => row[j]));
    const colOf = minCostAssign(t);
    const rowAns = new Array(n).fill(-1);
    colOf.forEach((i, j) => { if (i >= 0) rowAns[i] = j; });
    return rowAns;
  }
  const BIG = 1e15;
  const c = cost.map((row) => row.map((x) => (Number.isFinite(x) ? x : BIG)));
  const u = new Array(n + 1).fill(0); const v = new Array(m + 1).fill(0);
  const p = new Array(m + 1).fill(0); const way = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Array(m + 1).fill(Infinity); const used = new Array(m + 1).fill(false);
    do {
      used[j0] = true; const i0 = p[j0]; let delta = Infinity; let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = c[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta; }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const ans = new Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j] > 0 && c[p[j] - 1][j - 1] < BIG) ans[p[j] - 1] = j - 1;
  return ans;
}

// ── Extraction from the parsed node list ──────────────────────────────────────────────────────────────────────────────────────────
export interface ExtractedBlock { anchor: number; line: number; parse: { ok: true; value: JV } | { ok: false; code: ParseErrorCode } }
export interface Extraction { anchors: number; lookalikeAnchors: number; blocks: ExtractedBlock[]; overflow: boolean }

/** Is a code node a JSON block? The report-body.ts rule: info string json, or the first non-blank character opens a JSON value. */
function isJsonCode(lang: string, value: string): boolean {
  return /^json\b/i.test(lang) || /^\s*[{[]/.test(value);
}

/**
 * The anchors and every code block from the FIRST anchor to the end of the document (F1, sec-ops build review: a heading a reader cannot
 * see — one inside an HTML comment, an empty `##` — must not end the section; the brief makes the SOURCE BLOCK the last section and the
 * platform places its sections BEFORE it, so nothing legitimate follows). A code block that is not JSON is counted `not-json` (F7).
 * `anchor` on a block is the index of the last anchor before it. `formOf` is the
 * comparison form (disposition-report.ts `skeleton`, look-alike letters mapped); `plainOf` the plain form — an anchor whose plain
 * form is NOT an anchor was written with look-alike letters (counted; the caller logs it as a security event).
 */
export function extractSourceBlocks(nodes: readonly SourceBlockNode[], formOf: (t: string) => string, plainOf: (t: string) => string): Extraction {
  const isAnchor = (t: string) => ANCHOR_FORMS.some((a) => t.startsWith(a));
  const out: Extraction = { anchors: 0, lookalikeAnchors: 0, blocks: [], overflow: false };
  let open: { index: number } | null = null;
  for (const n of nodes) {
    if (n.kind === 'h') {
      const text = n.text ?? '';
      if (isAnchor(formOf(text))) {
        if (!isAnchor(plainOf(text))) out.lookalikeAnchors++;
        open = { index: out.anchors++ };
      }
      continue;
    }
    if (!open) continue;
    if (out.blocks.length >= LIMITS.BLOCKS) { out.overflow = true; continue; }
    out.blocks.push({ anchor: open.index, line: n.line ?? 0,
      parse: isJsonCode(n.lang ?? '', n.value ?? '') ? parseStrictJson(n.value ?? '') : { ok: false, code: 'not-json' } });
  }
  return out;
}

// ── The fact ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type CallState = 'equal' | 'differs' | 'not-in-block' | 'not-checked';
export interface CallRow {
  call: number;
  service: string | null;
  /** D11 prerequisite (2026-12-15): the registered row id from the recorded envelope (`metadata.targetServiceId`), null when absent. */
  serviceId: string | null;
  tool: string | null;
  aggregate: boolean;
  state: CallState;
  reason?: string;
  form?: 'answer' | 'wrapped';
  copies?: number;
  rewritten?: true;
  llmTruncated?: true;
  redactionMatched?: true;
  /** F2: on an `equal` row — code blocks under the anchor that matched NO call (unmatched or not parsed). Never plain `equal` beside them. */
  unmatchedBlocks?: number;
  diff?: { path: string; kind: DiffKind; leaves: number };
  /** NESTED-ANSWER match (2026-12-16): this call paired with no whole block, but its answer appears EXACTLY (same strict comparison) as a
   *  value nested inside a code block after the anchor. `nestedAt` is the path inside that block (the D7 grammar; a key is printed only
   *  if the containing block's call has it there); `nestedInCall` is the call that block is paired with, null when it is unmatched. */
  nestedAt?: string;
  nestedInCall?: number | null;
}
export interface SourceBlockCompareFact {
  version: number;
  checked: boolean;
  reason?: string;
  source?: { role: 'self' | 'chained'; acquirerExecutionId: string | null; hops: number };
  anchors?: { found: number; lookalike: number };
  blocks?: { code: number; json: number; notParsed: number; notParsedCodes: Record<string, number>; unmatched: number; overflow?: true };
  calls?: CallRow[];
  counts?: { equal: number; differs: number; notInBlock: number; notChecked: number };
  /** F2: code blocks under the anchor that matched no call — unmatched parsed blocks plus blocks not parsed (incl. `not-json`). */
  unmatchedBlocks?: number;
}
/** Per block, for the operator artifact (report-measures.json, D8): where it is and what it was paired with. No values. */
export interface BlockLocator { anchor: number; line: number; state: 'paired' | 'unmatched' | 'not-parsed'; call?: number; code?: ParseErrorCode }

export function notChecked(reason: string, extra: Partial<SourceBlockCompareFact> = {}): SourceBlockCompareFact {
  return { version: SOURCE_BLOCK_COMPARE_VERSION, checked: false, reason, ...extra };
}

/** A nested match needs an answer of at least this many leaves: a tiny answer (`{}`, `{"ok":true}`) would match by coincidence. */
export const NESTED_MIN_LEAVES = 3;

/**
 * For each checkable call with NO assigned block: the first value, in document order (blocks in order, then pre-order inside each block,
 * the block root excluded — a whole-block equal is pairing's job), that equals one of the call's `answer` forms EXACTLY (`diffJv` leaves 0:
 * the same R9/R10 alternates, duplicate keys and escapes count as differences). A candidate must be an object or array of the same leaf
 * count as the answer — a cheap filter before the comparison. Every comparison is charged to the work budget.
 */
function findNestedAnswers(calls: readonly RecordedServiceAnswer[], forms: Array<Array<{ form: 'answer' | 'wrapped'; jv: JV }>>, blocks: JV[],
  blockCall: Array<number | null>, assigned: number[][], work: Work): Map<number, { at: string; inCall: number | null }> {
  const out = new Map<number, { at: string; inCall: number | null }>();
  calls.forEach((c, ci) => {
    if (c.state !== 'ok' || assigned[ci].length > 0) return;
    const answers = forms[ci].filter((f) => f.form === 'answer').map((f) => ({ jv: f.jv, n: leafCount(f.jv) }))
      .filter((a) => (a.jv.t === 'o' || a.jv.t === 'a') && a.n >= NESTED_MIN_LEAVES);
    if (!answers.length) return;
    for (let bi = 0; bi < blocks.length; bi++) {
      const inCall = blockCall[bi];
      const ref = inCall === null ? null : forms[inCall].find((f) => f.form === 'answer')?.jv ?? null;
      const hit = searchNested(blocks[bi], answers, c.rewritten, work, ref);
      if (hit !== null) { out.set(ci, { at: hit, inCall }); return; }
    }
  });
  return out;
}

/** Pre-order search below the root. Returns the rendered path of the first exact match, or null. `ref` is the containing block's
 *  recorded answer: a key segment is printed only where that answer has the same key on the same path (else `[key]`). */
function searchNested(root: JV, answers: Array<{ jv: JV; n: number }>, rewritten: boolean, work: Work, ref: JV | null): string | null {
  const segs: Seg[] = [];
  const refAt = (r: JV | null, seg: Seg): JV | null => {
    if (!r) return null;
    if ('i' in seg) return r.t === 'a' ? r.v[seg.i] ?? null : null;
    return r.t === 'o' ? r.e.find(([k]) => k === seg.k)?.[1] ?? null : null;
  };
  // Leaf counts of every container in the block, computed ONCE bottom-up (not per node — that would be quadratic in depth).
  const counts = new WeakMap<object, number>();
  const count = (x: JV): number => {
    if (x.t === 'o') { const n = x.e.length ? x.e.reduce((s, [, v]) => s + count(v), 0) : 1; counts.set(x, n); return n; }
    if (x.t === 'a') { const n = x.v.length ? x.v.reduce((s, v) => s + count(v), 0) : 1; counts.set(x, n); return n; }
    return 1;
  };
  count(root);
  const visit = (x: JV, r: JV | null, isRoot: boolean): string | null => {
    if (++work.visits > WORK_LIMITS.VISITS) throw new WorkCapExceeded();
    if (!isRoot && (x.t === 'o' || x.t === 'a')) {
      const n = counts.get(x) ?? 0;
      for (const a of answers) {
        if (a.n === n && a.jv.t === x.t && diffJv(a.jv, x, rewritten, work).leaves === 0) return renderPath(segs);
      }
    }
    if (x.t === 'o') {
      const seen = new Set<string>();
      for (const [k, v] of x.e) {
        if (seen.has(k)) continue; // a reader sees the first occurrence
        seen.add(k);
        const seg: Seg = { k, recorded: false };
        const rr = refAt(r, { k, recorded: true });
        seg.recorded = rr !== null;
        segs.push(seg);
        const hit = visit(v, rr, false);
        segs.pop();
        if (hit !== null) return hit;
      }
    } else if (x.t === 'a') {
      for (let k = 0; k < x.v.length; k++) {
        segs.push({ i: k });
        const hit = visit(x.v[k], refAt(r, { i: k }), false);
        segs.pop();
        if (hit !== null) return hit;
      }
    }
    return null;
  };
  return visit(root, ref, true);
}

/** The comparison. `recorded` from `recordedServiceAnswers`, `ex` from `extractSourceBlocks`. Total: never throws on data. */
export function compareSourceBlocks(recorded: readonly RecordedServiceAnswer[], ex: Extraction, source: SourceBlockCompareFact['source']):
  { fact: SourceBlockCompareFact; locators: BlockLocator[] } {
  const anchors = { found: ex.anchors, lookalike: ex.lookalikeAnchors };
  if (ex.anchors === 0) return { fact: notChecked('no-source-block-heading', { source, anchors }), locators: [] };
  if (recorded.length === 0) return { fact: notChecked('no-recorded-service-calls', { source, anchors }), locators: [] };
  const calls = recorded.slice(0, LIMITS.CALLS);
  // Every accepted form of every checkable call, as JV.
  const forms = calls.map((c) => c.state !== 'ok' ? [] : c.forms.map((f) => {
    if (f.text !== undefined) { const p = parseStrictJson(f.text); return p.ok ? { form: f.form, jv: p.value } : null; }
    return { form: f.form, jv: fromJs(f.value) };
  }).filter((x): x is { form: 'answer' | 'wrapped'; jv: JV } => x !== null));
  const parsed = ex.blocks.map((b, idx) => ({ idx, b })).filter((x) => x.b.parse.ok) as Array<{ idx: number; b: ExtractedBlock & { parse: { ok: true; value: JV } } }>;

  // Best comparison of each (call, block): a compatible form first, then the fewest differing leaves. Bounded by ONE work budget (F3).
  const work = newWork();
  const formLeaves = forms.map((fs) => fs.map((f) => leafCount(f.jv)));
  const views = parsed.map((p) => blockViews(p.b.parse.value).map((v) => ({ v, n: leafCount(v) })));
  type Cell = { diff: Diff; form: 'answer' | 'wrapped'; compatible: boolean };
  let cell: Cell[][];
  try {
    cell = calls.map((c, ci) => parsed.map((p, pi) => {
      let best: Cell | null = null;
      forms[ci].forEach((f, fi) => {
        const diff = diffJv(f.jv, p.b.parse.value, c.rewritten, work);
        let compatible = false;
        for (const [vi, view] of views[pi].entries()) {
          if (!shapeCompatible(f.jv, view.v)) continue;
          const dv = vi === 0 ? diff : diffJv(f.jv, view.v, c.rewritten, work);
          if (dv.agree >= SIMILARITY_MIN_AGREE * view.n || dv.agree >= SIMILARITY_MIN_AGREE * formLeaves[ci][fi]) { compatible = true; break; }
        }
        const cand = { diff, form: f.form, compatible };
        // A compatible form beats an incompatible one whatever their counts: an unrelated wrapper form ({aggregate} against a block of
        // rows) differs in 3 leaves at the root and would otherwise hide the 24-leaf comparison that is the real one.
        const better = !best || (cand.compatible && !best.compatible)
          || (cand.compatible === best.compatible && (diff.leaves < best.diff.leaves || (diff.leaves === best.diff.leaves && f.form === 'answer' && best.form !== 'answer')));
        if (better) best = cand;
      });
      return best ?? { diff: { leaves: Infinity, first: null, r9: false, r10: false, agree: 0 }, form: 'answer', compatible: false };
    }));
  } catch (e) {
    if (e instanceof WorkCapExceeded) return { fact: notChecked('work-cap', { source, anchors }), locators: [] };
    throw e;
  }
  const isEq = (ci: number, bi: number) => forms[ci].length > 0 && cell[ci][bi].diff.leaves === 0;

  const assigned: number[][] = calls.map(() => []); // per call: parsed-block indexes
  const blockCall: number[] = parsed.map(() => -1);
  // 1. Equal blocks, in document order: to the first equal call that has no equal copy yet, else to the first equal call (a copy).
  parsed.forEach((_, bi) => {
    const eqCalls = calls.map((_, ci) => ci).filter((ci) => isEq(ci, bi));
    if (!eqCalls.length) return;
    const ci = eqCalls.find((x) => assigned[x].length === 0) ?? eqCalls[0];
    assigned[ci].push(bi); blockCall[bi] = ci;
  });
  // 2. Non-equal blocks to calls with no block, by minimum total diff (ties to document order).
  const restB = parsed.map((_, bi) => bi).filter((bi) => blockCall[bi] < 0);
  const freeC = calls.map((_, ci) => ci).filter((ci) => assigned[ci].length === 0 && forms[ci].length > 0);
  if (restB.length && freeC.length) {
    const cost = restB.map((bi, r) => freeC.map((ci, k) => {
      const x = cell[ci][bi];
      return x.compatible && Number.isFinite(x.diff.leaves) ? x.diff.leaves * 1000 + Math.abs(r - k) : Infinity;
    }));
    minCostAssign(cost).forEach((k, r) => { if (k >= 0) { const bi = restB[r]; const ci = freeC[k]; assigned[ci].push(bi); blockCall[bi] = ci; } });
  }
  // 3. Every-copy rule (D3): a still-unpaired block attaches to its closest compatible call, even one with an equal copy.
  for (const bi of restB) {
    if (blockCall[bi] >= 0) continue;
    let best = -1;
    calls.forEach((_, ci) => {
      const x = cell[ci][bi];
      if (!forms[ci].length || !x.compatible || !Number.isFinite(x.diff.leaves)) return;
      if (best < 0 || x.diff.leaves < cell[best][bi].diff.leaves) best = ci;
    });
    if (best >= 0) { assigned[best].push(bi); blockCall[bi] = best; }
  }

  const unmatchedBlocks = blockCall.filter((c) => c < 0).length + (ex.blocks.length - parsed.length);
  // NESTED-ANSWER match (owner go 2026-12-16, lab L-SBC A1): only for a call that paired with NO whole block. Exact only (leaves 0 under the
  // same rules as a whole block), first match in document order, bounded by the same work budget; never touches a row that has blocks.
  let nested: Map<number, { at: string; inCall: number | null }>;
  try {
    nested = findNestedAnswers(calls, forms, parsed.map((p) => p.b.parse.value), blockCall.map((x) => (x >= 0 ? x : null)), assigned, work);
  } catch (e) {
    if (e instanceof WorkCapExceeded) return { fact: notChecked('work-cap', { source, anchors }), locators: [] };
    throw e;
  }
  const rows: CallRow[] = calls.map((c, ci) => {
    const row: CallRow = { call: c.call, service: c.service, serviceId: c.serviceId, tool: c.tool, aggregate: c.aggregate, state: 'not-checked' };
    if (c.rewritten) row.rewritten = true;
    if (c.llmTruncated) row.llmTruncated = true;
    if (c.state !== 'ok' || !forms[ci].length) { row.reason = c.reason ?? 'unparseable'; return row; }
    const mine = [...assigned[ci]].sort((a, b) => a - b);
    if (!mine.length) {
      const n = nested.get(ci);
      if (n) {
        row.state = 'equal';
        row.form = 'answer';
        row.nestedAt = n.at;
        row.nestedInCall = n.inCall === null ? null : calls[n.inCall].call;
        if (unmatchedBlocks > 0) row.unmatchedBlocks = unmatchedBlocks;
        return row;
      }
      row.state = 'not-in-block';
      return row;
    }
    row.copies = mine.length;
    const firstBad = mine.find((bi) => !isEq(ci, bi));
    if (firstBad === undefined) {
      row.state = 'equal';
      row.form = mine.every((bi) => cell[ci][bi].form === 'answer') ? 'answer' : 'wrapped';
      if (mine.some((bi) => cell[ci][bi].diff.r10)) row.redactionMatched = true;
      if (unmatchedBlocks > 0) row.unmatchedBlocks = unmatchedBlocks;
      return row;
    }
    const x = cell[ci][firstBad];
    row.state = 'differs';
    row.form = x.form;
    row.diff = { path: x.diff.first?.path ?? '$', kind: x.diff.first?.kind ?? 'value', leaves: x.diff.leaves };
    return row;
  });
  if (recorded.length > LIMITS.CALLS) rows.push({ call: -1, service: null, serviceId: null, tool: null, aggregate: false, state: 'not-checked', reason: 'call-cap' });

  const notParsedCodes: Record<string, number> = {};
  for (const b of ex.blocks) if (!b.parse.ok) notParsedCodes[b.parse.code] = (notParsedCodes[b.parse.code] ?? 0) + 1;
  const locators: BlockLocator[] = ex.blocks.map((b, idx) => {
    if (!b.parse.ok) return { anchor: b.anchor, line: b.line, state: 'not-parsed', code: b.parse.code };
    const pi = parsed.findIndex((p) => p.idx === idx);
    const ci = blockCall[pi];
    return ci >= 0 ? { anchor: b.anchor, line: b.line, state: 'paired', call: calls[ci].call } : { anchor: b.anchor, line: b.line, state: 'unmatched' };
  });
  const count = (s: CallState) => rows.filter((r) => r.state === s).length;
  const fact: SourceBlockCompareFact = {
    version: SOURCE_BLOCK_COMPARE_VERSION,
    checked: true,
    source,
    anchors,
    blocks: {
      code: ex.blocks.length,
      json: ex.blocks.filter((b) => b.parse.ok || b.parse.code !== 'not-json').length,
      notParsed: ex.blocks.length - parsed.length,
      notParsedCodes,
      unmatched: blockCall.filter((c) => c < 0).length,
      ...(ex.overflow ? { overflow: true as const } : {}),
    },
    calls: rows,
    counts: { equal: count('equal'), differs: count('differs'), notInBlock: count('not-in-block'), notChecked: count('not-checked') },
    unmatchedBlocks,
  };
  return { fact, locators };
}
