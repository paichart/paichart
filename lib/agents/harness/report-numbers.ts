/**
 * reportNumbers — REPORT-NUMBER-CHECK v1 (2026-12-11). PURE: report text and parsed evidence in, fact out. No prisma, no logger.
 *
 * THE QUESTION (one only): for each number in a report, did its sentence CITE a returned field, and does that field hold the
 * value? It never says a number is right or wrong. It never judges a comparison, a superlative, a trend or a ranking, and it
 * never asks where a value came from.
 *
 * MEASURE-ONLY (Protocol 10; owner go 2026-12-11). Written to the operator artifact `report-measures.json` (report-measures.ts),
 * which no agent tool returns. Not a registry net, not a result.json key, not rendered, read by no gate, card or reviewer. Its
 * reader is the OPERATOR (the HAND-AUDIT row per brief version) and the brief author (the uncited list).
 *
 * THE SHAPE (DESIGN.md §2, shapes (b) and (c) of the corpus measure; shape (a) "value anywhere" and subject binding are NOT
 * built — (a) caught 0 of 12 known wrong numbers, and subject binding added 62 false flags for no catch):
 *   cited   — the number is the value of a `key: value` / `key=value` / `"key": value` form whose key is a field the evidence
 *             holds or a code identifier (`field`); or it sits in a table column whose header is a returned field name
 *             (`column`); or its line names a hub aggregate label `A-…` (`label`, bound only to "some aggregate row metric
 *             of this run": the stored result does not carry the label).
 *   statuses of a cited number — `match` (the cited field holds the value somewhere in the evidence); `mismatch` (the field
 *             is there, the value is not); `unknown-field` (the evidence holds no such field); `unbound` (a mismatch held back
 *             because an evidence call was stored as a preview — a preview never contradicts). A LABEL-cited number has
 *             no field, so it is never a mismatch: a value outside the run's aggregate values is counted `citedLabelMiss`
 *             (v2, REPORTNUMBERS-AGGREGATE-ROWS-BINDING — v1 flagged correct quotes of other fields on an aggregate-naming
 *             line: 13 of 13 L-BRR crib flags; label binding caught 0 of 12 known wrong numbers in the v1 corpus).
 *   uncited — every other number, listed with its form (pair "N of M", count word, percent, digit). A POINTER for the brief
 *             author, never "unsupported": 0 of 212 uncited numbers on the three 10 Dec reports were wrong.
 *
 * LIMITS, PINNED (scripts/test-report-measures.ts RN-*): key-only binding lets a wrong value through when the same field holds
 * it in another record (20% of seeded wrong values passed in the corpus) — so `match` is a binding fact, never "verified".
 *
 * IN-SAMPLE: every rate in the build record was measured on the 13 stored report runs the extraction rules were set on. Before
 * anything reads this fact it is re-measured on the next ≥ 5 stored report runs (held out).
 *
 * EVIDENCE: the caller passes the Acquirer's authoritative stored results (extractServiceCallRecords — `services.call` results
 * and `project task.context` results). Never the SOURCE BLOCK or any agent prose. A hub aggregate's `_aggregate` spec echo is
 * dropped: it is never evidence. Only DATA fences of the report are skipped (report-body.ts — the rule derivedClaims v2 shares).
 */
import { reportTextLines } from './report-body';
import type { EvidenceSource } from './derived-claims';

/** 1 (2026-12-11): field/column/label citation, key-only binding, uncited list.
 *  2 (2026-12-13): a label-cited number outside the aggregate values is `citedLabelMiss`, never a mismatch. */
export const REPORT_NUMBERS_VERSION = 2;
export const MAX_LISTED_UNCITED = 200;
export const MAX_LISTED_FLAGS = 50;
const SENTENCE_CAP = 120;

export type CitedBy = 'field' | 'column' | 'label';
export type CitedStatus = 'match' | 'mismatch' | 'unknown-field' | 'unbound';
export type UncitedForm = 'pair' | 'word' | 'percent' | 'digit';

export interface ReportNumbersFact {
  version: number;
  checked: boolean;
  reason: string;
  sourceTruncated: boolean;
  counts: {
    numbers: number;
    cited: { field: number; column: number; label: number };
    citedMatch: number; citedMismatch: number; citedUnknownField: number; citedUnbound: number;
    /** v2: label-cited numbers not among the run's aggregate values — a binding miss, never a mismatch (no field to contradict). */
    citedLabelMiss: number;
    uncited: { pair: number; word: number; percent: number; digit: number };
  };
  mismatches: Array<{ line: number; citedBy: CitedBy; field: string; claimed: number; fieldValues: { distinct: number; sample: number[] }; sentence: string; reason?: string }>;
  unknownFields: Array<{ line: number; field: string; claimed: number; sentence: string }>;
  uncited: Array<{ line: number; form: UncitedForm; raw: string; sentence: string }>;
  overflow?: { mismatches?: number; unknownFields?: number; uncited?: number };
}

// ── evidence ────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Leaf { keys: string[]; value: unknown }
export interface NumberEvidence { leaves: Leaf[]; keys: Set<string>; aggregateValues: number[] }

function parseMaybeJson(s: string): unknown {
  const t = s.trim();
  if (t.startsWith('{') || t.startsWith('[')) { try { return JSON.parse(t); } catch { /* prose */ } }
  return undefined;
}

export function numberEvidence(sources: EvidenceSource[]): NumberEvidence {
  const ev: NumberEvidence = { leaves: [], keys: new Set(), aggregateValues: [] };
  const walk = (o: unknown, keys: string[], inAgg: boolean) => {
    if (Array.isArray(o)) { for (const v of o) walk(v, keys, inAgg); return; }
    if (o && typeof o === 'object') {
      for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
        if (k === '_aggregate') continue; // the hub's spec echo is never evidence
        ev.keys.add(k);
        walk(v, [...keys, k], inAgg || k === 'aggregate');
      }
      return;
    }
    if (typeof o === 'string') {
      const p = parseMaybeJson(o);
      if (p !== undefined) { walk(p, keys, inAgg); return; }
    }
    ev.leaves.push({ keys, value: o });
    if (inAgg && typeof o === 'number' && Number.isFinite(o)) ev.aggregateValues.push(o);
  };
  for (const s of sources) walk(s.value, [], false);
  return ev;
}

const NUM_IN_TEXT = /(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?!\w)|(?<![\w.])\d+(?:\.\d+)?/g;

function leafNumbers(v: unknown): number[] {
  if (typeof v === 'number' && Number.isFinite(v)) return [v];
  if (typeof v === 'string') return [...v.matchAll(NUM_IN_TEXT)].map((m) => Number(m[0].replace(/,/g, '')));
  return [];
}

function suffixMatch(keys: string[], parts: string[]): boolean {
  if (keys.length >= parts.length && parts.every((p, i) => keys[keys.length - parts.length + i] === p)) return true;
  return parts.length > 1 && keys[keys.length - 1] === parts[parts.length - 1];
}
function containsMatch(keys: string[], parts: string[]): boolean {
  for (let i = 0; i + parts.length <= keys.length; i++) if (parts.every((p, j) => keys[i + j] === p)) return true;
  return false;
}

/** The values a cited field holds anywhere in the evidence: the leaves whose key path ENDS with the cited path, else the
 *  leaves UNDER a path containing it (`priorContainmentSummary: 6` → that object's leaves). `present` = the field exists. */
export function fieldValues(ev: NumberEvidence, field: string): { present: boolean; values: number[] } {
  const parts = field.split('.').filter(Boolean);
  for (const fn of [suffixMatch, containsMatch]) {
    let present = false; const values: number[] = [];
    for (const l of ev.leaves) {
      if (!l.keys.length || !fn(l.keys, parts)) continue;
      present = true;
      values.push(...leafNumbers(l.value));
    }
    if (present) return { present, values };
  }
  return { present: false, values: [] };
}

/** Integers exactly; a report decimal with d places matches a source value rounded to d places. */
export function valueIn(claimed: number, raw: string, pool: number[]): boolean {
  const d = raw.includes('.') ? raw.split('.')[1].replace(/\D.*$/, '').length : 0;
  if (d === 0) return pool.includes(claimed);
  return pool.some((x) => Number(x.toFixed(d)) === claimed);
}

// ── extraction ──────────────────────────────────────────────────────────────────────────────────────────────────────

const WORDS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const WORD_RE = new RegExp(String.raw`\b(${WORDS.join('|')})\b`, 'gi');
const NUMWORD = String.raw`(?:\d+|${WORDS.join('|')})`;
const PAIR_RE = new RegExp(String.raw`\b(${NUMWORD})\x60?\s*(?:of|out of)\s*(?:the\s+)?\x60?(${NUMWORD})\b`, 'gi');
const PCT_RE = /(?<![\w.])(\d+(?:\.\d+)?)\s?%/g;
/** Tokens masked before any number is read: never numbers (IPs, dates, ids, AS numbers, hostnames, paths, versions, labels). */
const TOKENS: RegExp[] = [
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?\b/g,
  /(?<!\w)\d{2}:\d{2}(?::\d{2})?(?:\s?UTC|Z)?\b|:\d{2}:\d{2}Z/g,
  /\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4})+:\.\.\.[0-9a-f]{1,4}\b/gi,
  /\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b(?:\/\d{1,3})?|\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?(?:\/\d{1,3})?/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g,
  /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b/g,
  /\bc[a-z0-9]{20,}\b/g,
  /\bAS\d{2,7}\b/g,
  /\b(?=[\w.-]*[A-Za-z])(?=[\w.-]*\d)[\w-]+(?:\.[\w-]+){2,}\b/g,
  /\bv?\d+\.\d+\.\d+\b/g,
  /(?:^|(?<=[\s`"'([,]))\/(?=[\w.~-]*[A-Za-z])[\w.~-]+(?:\/[\w.~-]+)*/g,
  /\bA-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/g,
  /\b[A-Za-z]+\/\d+\.\d+(?:\.\d+)*/g,
];
/** Structural numerals: list/heading numbers, "(2a)", "pair 1", "/16", "Finding 9", ordinals. */
const STRUCT = /\(\d+[a-z]?\)|\bpair \d+\b|\/\d{1,3}\b|^\s*(?:#+\s*)?\d+[.)]\s|(?:§|Finding|Phase|Phases|Step|step-|Gap|Run|run|Check|check|Tier|Priority|Correlation|item|Item|Brief|brief|v)\s?\d+(?:\.\d+)?\b|\b\d+(?:st|nd|rd|th)\b/g;
const KEYVAL = /(?:"([^"\n]{1,60})"|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*))`?\s*[:=]\s*`?\s*(\[[^\]]*\]|"?-?\d+(?:\.\d+)?"?(?![\w.]))/g;
const KEYTICK = /`([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)`\s+`?(-?\d+(?:\.\d+)?)`?(?![\w.%])|\b([a-z]+[A-Z]\w*(?:\.[A-Za-z_]\w*)*)\s+`(-?\d+(?:\.\d+)?)`/g;
const LABEL = /\bA-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/;
const CONFIDENCE = /^\s*\**Confidence\**\s*:/i;
const SEPARATOR_ROW = /^\s*\|[\s:|-]+\|\s*$/;

const blank = (s: string, a: number, b: number) => s.slice(0, a) + ' '.repeat(b - a) + s.slice(b);
const maskAll = (s: string, rx: RegExp) => s.replace(rx, (m) => ' '.repeat(m.length));

export interface ExtractedNumber {
  kind: 'number' | 'pair';
  form: UncitedForm;
  raw: string;
  value: number;
  pos: number;
  field?: string;
  citedBy?: CitedBy;
}

function wordValue(w: string): number { const i = WORDS.indexOf(w.toLowerCase()); return i >= 0 ? i : Number(w); }

function splitRow(line: string): string[] | null {
  const s = line.trim();
  if (!(s.startsWith('|') && s.endsWith('|'))) return null;
  return s.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim());
}

/** The numbers of one report line. `headerFields[i]` is the field name of table column i (or null). */
export function extractNumbers(line: string, evKeys: Set<string>, headerFields: Array<string | null> | null): ExtractedNumber[] {
  // a list or object of values is never a thousands-grouped number: "[22,123]" is 22 and 123
  const work = line.replace(/\[[^\]]*\]|\{[^}]*\}/g, (m) => m.replace(/,/g, ', '));
  const citable = (k: string) => evKeys.has(k) || evKeys.has(k.split('.').pop() ?? '') || /^[a-z][a-z0-9]*[A-Z]|[._]/.test(k);
  const cites: Array<{ s: number; e: number; key: string; v: string }> = [];
  for (const m of work.matchAll(KEYVAL)) {
    const key = m[1] ?? m[2]; const v = m[3]; const s = m.index! + m[0].length - v.length;
    if (citable(key)) cites.push({ s, e: s + v.length, key, v });
  }
  for (const m of work.matchAll(KEYTICK)) {
    const key = m[1] ?? m[3]; const v = m[2] ?? m[4];
    const s = m.index! + m[0].indexOf(v, m[0].indexOf(key) + key.length);
    if (citable(key)) cites.push({ s, e: s + v.length, key, v });
  }
  let masked = work;
  for (const rx of TOKENS) masked = maskAll(masked, rx);
  masked = maskAll(masked, STRUCT);
  const out: ExtractedNumber[] = [];
  for (const c of cites) {
    const seg = masked.slice(c.s, c.e);
    if (!seg.trim()) continue;
    if (c.v.startsWith('[')) {
      for (const m of seg.matchAll(NUM_IN_TEXT)) out.push({ kind: 'number', form: 'digit', raw: m[0], value: Number(m[0]), pos: c.s + m.index!, field: c.key, citedBy: 'field' });
    } else {
      const raw = c.v.replace(/"/g, '');
      out.push({ kind: 'number', form: 'digit', raw, value: Number(raw), pos: c.s, field: c.key, citedBy: 'field' });
    }
    masked = blank(masked, c.s, c.e);
  }
  for (const m of masked.matchAll(PAIR_RE)) {
    out.push({ kind: 'pair', form: 'pair', raw: m[0], value: wordValue(m[1]), pos: m.index! });
  }
  masked = maskAll(masked, PAIR_RE);
  for (const m of masked.matchAll(PCT_RE)) out.push({ kind: 'number', form: 'percent', raw: m[0], value: Number(m[1]), pos: m.index! });
  masked = maskAll(masked, PCT_RE);
  for (const m of masked.matchAll(NUM_IN_TEXT)) out.push({ kind: 'number', form: 'digit', raw: m[0], value: Number(m[0].replace(/,/g, '')), pos: m.index! });
  for (const m of masked.matchAll(WORD_RE)) out.push({ kind: 'number', form: 'word', raw: m[0], value: wordValue(m[1]), pos: m.index! });
  if (headerFields && splitRow(work)) {
    const pipes = [...work.matchAll(/(?<!\\)\|/g)].map((m) => m.index!);
    for (const n of out) {
      if (n.citedBy || n.kind !== 'number' || n.form !== 'digit') continue;
      const col = pipes.filter((p) => p < n.pos).length - 1;
      const f = col >= 0 ? headerFields[col] : null;
      if (f) { n.field = f; n.citedBy = 'column'; }
    }
  }
  if (LABEL.test(line)) for (const n of out) if (!n.citedBy && n.kind === 'number' && n.form !== 'word') n.citedBy = 'label';
  return out.sort((a, b) => a.pos - b.pos);
}

// ── the fact ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReportNumbersOptions { sourceTruncated?: boolean }

export function computeReportNumbers(deliverable: string | null | undefined, evidence: EvidenceSource[],
  opts: ReportNumbersOptions = {}): ReportNumbersFact {
  const sourceTruncated = opts.sourceTruncated === true;
  const fact: ReportNumbersFact = {
    version: REPORT_NUMBERS_VERSION, checked: false, reason: '', sourceTruncated,
    counts: {
      numbers: 0, cited: { field: 0, column: 0, label: 0 },
      citedMatch: 0, citedMismatch: 0, citedUnknownField: 0, citedUnbound: 0, citedLabelMiss: 0,
      uncited: { pair: 0, word: 0, percent: 0, digit: 0 },
    },
    mismatches: [], unknownFields: [], uncited: [],
  };
  if (typeof deliverable !== 'string' || !deliverable.trim()) return { ...fact, reason: 'no-deliverable' };
  const ev = numberEvidence(evidence);
  if (ev.leaves.length === 0) return { ...fact, reason: 'no-evidence-records' };
  const over = { mismatches: 0, unknownFields: 0, uncited: 0 };

  const lines = reportTextLines(deliverable);
  let header: Array<string | null> | null = null;
  lines.forEach((l, i) => {
    const text = l.text;
    if (!text.trim() || text.startsWith('>') || CONFIDENCE.test(text)) { header = null; return; }
    const row = splitRow(text);
    if (!row) header = null;
    if (SEPARATOR_ROW.test(text)) return;
    const next = lines[i + 1];
    if (row && next && next.line === l.line + 1 && SEPARATOR_ROW.test(next.text)) {
      header = row.map((c) => {
        const k = c.replace(/^[*`"]+|[*`"]+$/g, '');
        return /^[A-Za-z_][\w.]*$/.test(k) && (ev.keys.has(k) || ev.keys.has(k.split('.').pop() ?? '')) ? k : null;
      });
      return;
    }
    const sentence = text.trim().slice(0, SENTENCE_CAP);
    for (const n of extractNumbers(text, ev.keys, header)) {
      fact.counts.numbers++;
      if (!n.citedBy) {
        fact.counts.uncited[n.form]++;
        if (fact.uncited.length < MAX_LISTED_UNCITED) fact.uncited.push({ line: l.line, form: n.form, raw: n.raw.slice(0, 40), sentence });
        else over.uncited++;
        continue;
      }
      fact.counts.cited[n.citedBy]++;
      const fv = n.citedBy === 'label' ? { present: ev.aggregateValues.length > 0, values: ev.aggregateValues } : fieldValues(ev, n.field!);
      const field = n.citedBy === 'label' ? 'aggregate-rows' : n.field!;
      if (!fv.present) {
        fact.counts.citedUnknownField++;
        if (fact.unknownFields.length < MAX_LISTED_FLAGS) fact.unknownFields.push({ line: l.line, field, claimed: n.value, sentence });
        else over.unknownFields++;
        continue;
      }
      if (valueIn(n.value, n.raw, fv.values)) { fact.counts.citedMatch++; continue; }
      // v2: "some aggregate row metric of this run" names no field, so a miss contradicts nothing — the line's other numbers
      // (a quoted `totals.events`, a count of not-listed IPs) are bound here only because the line names a label.
      if (n.citedBy === 'label') { fact.counts.citedLabelMiss++; continue; }
      const distinct = [...new Set(fv.values)];
      const flag = { line: l.line, citedBy: n.citedBy, field, claimed: n.value, fieldValues: { distinct: distinct.length, sample: distinct.slice(0, 5) }, sentence };
      if (sourceTruncated) { fact.counts.citedUnbound++; Object.assign(flag, { reason: 'source-truncated' }); }
      else fact.counts.citedMismatch++;
      if (fact.mismatches.length < MAX_LISTED_FLAGS) fact.mismatches.push(flag);
      else over.mismatches++;
    }
  });
  const overflow = Object.fromEntries(Object.entries(over).filter(([, v]) => v > 0));
  return {
    ...fact, checked: true, reason: fact.counts.numbers ? 'numbers-found' : 'no-numbers',
    ...(Object.keys(overflow).length ? { overflow } : {}),
  };
}
