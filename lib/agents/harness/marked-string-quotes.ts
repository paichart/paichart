/**
 * PATH-QUOTE-FIDELITY — `markedStringQuotes`, the pure half (2026-12-19, owner go 2026-12-18 on DESIGN-v0, Q1–Q6 as recommended).
 * Record: cline_docs/reviews/path-quote-fidelity-2026-12-18/DESIGN-v0.md. Register: PATH-QUOTE-FIDELITY.
 *
 * WHY. A report brief's code cuts long strings and marks the cut: `safe()` keeps 80 chars and appends `...[+N chars]`. The marker is
 * part of the RETURNED string, so every marker an agent writes claims "the text right before me is a returned cut string". Canary 5b
 * (`cmxtj55dx…`) broke that claim: the Harvester shortened two paths in the MIDDLE and kept the marker; the Writer copied them and the
 * Reviewer approved. This fact checks the claim mechanically — no delimiter parsing is needed, because the marker always ends the string.
 *
 * PER OCCURRENCE (three closed states), in this order:
 *   - `equal`       — some returned string ending in this exact marker is, in one of its accepted written forms, exactly the text that
 *                     ends at this position;
 *   - `bare-marker` — otherwise, nothing is claimed before the marker (line start, whitespace, a quote or a backtick): an agent naming
 *                     the marker in prose (`truncated with "...[+517 chars]"`). Recorded, never binding (owner Q3);
 *   - `mismatch`    — otherwise. The claimed text is not any returned string.
 * Accepted written forms of a returned string: as returned; JSON-escaped (what a json fence shows); and, when R9 rewrote what the model
 * saw, the sanitised form and its JSON escape (the shared `acceptableForms` rule). A Markdown `\|` escape is NOT accepted (no case).
 *
 * SHORTHAND (owner Q2): a backticked or double-quoted `/…` string with no marker that carries an ellipsis (`...` or `…`) and is not a
 * returned string is the agent's own shorthand. COUNTED (`shorthandRefs`), never binding.
 *
 * Facts, never verdicts (Protocol 10): counts, closed states, line numbers and the fixed-grammar marker — no agent text (C4).
 * The consumer (the report gate, report-gate-carrier.ts) decides what a mismatch means.
 */
import { acceptableForms, type RecordedServiceAnswer } from './raw-tool-witness';
import { HARVESTER_ROLE, WRITER_ROLE } from './report-measures';

export const MARKED_STRING_QUOTES_VERSION = 1;
export const MARKED_STRING_QUOTES_KEY = 'markedStringQuotes';
/** The report roles whose own text is checked. Never the Acquirer (it holds the calls) and never the Reviewer (it cites markers). */
export const MARKED_STRING_QUOTES_ROLES: ReadonlySet<string> = new Set([HARVESTER_ROLE, WRITER_ROLE]);

/** At most this many non-equal occurrences are listed; the rest are counted in `locationsNotListed`. */
export const MAX_LOCATIONS = 20;
/** Budgets: a text or an answer set past any of these is `over-budget` (checked:false — the consumer fails closed). */
export const MAX_MARKERS = 5000;
export const MAX_RETURNED_STRINGS = 200_000;
export const MAX_COMPARE_CHARS = 50_000_000;
const MAX_DEPTH = 64;

/** The brief code's cut marker. Digits bounded so a hostile run of digits cannot make the scan super-linear. */
const MARK_RE = /\.\.\.\[\+(\d{1,9}) chars\]/g;
const ENDS_WITH_MARK_RE = /\.\.\.\[\+\d{1,9} chars\]$/;
/** Quoted path-like strings for the shorthand count (the corpus measure's rule). */
const QUOTED_PATH_RE = /[`"](\/[^`"\s]{5,})[`"]/g;
const ELLIPSIS_RE = /\.\.\.|…/;

export type MarkedStringQuotesReason = 'checked' | 'no-markers' | 'no-recorded-answers' | 'chain-unreadable' | 'over-budget' | 'enrichment-error';
export type MarkerState = 'equal' | 'mismatch' | 'bare-marker';

export interface MarkedStringQuotesFact {
  version: number;
  checked: boolean;
  reason: MarkedStringQuotesReason;
  markers: number | null;
  equal: number | null;
  mismatches: number | null;
  bareMarkers: number | null;
  shorthandRefs: number | null;
  recordedAnswers: number | null;
  acquirerExecutionId: string | null;
  /** Non-equal occurrences in text order: 1-based line, the marker (fixed grammar), the state. */
  locations: Array<{ line: number; marker: string; state: MarkerState }>;
  locationsNotListed?: number;
}

/** The recorded answers, or why there are none: the enrichment hands this over after walking the recorded chain. */
export type RecordedAnswersInput =
  | { ok: true; answers: RecordedServiceAnswer[]; acquirerExecutionId: string | null }
  | { ok: false };

function fact(p: Partial<MarkedStringQuotesFact> & Pick<MarkedStringQuotesFact, 'checked' | 'reason'>): MarkedStringQuotesFact {
  // PINNED KEY ORDER (DESIGN-v0 §1): the gate and the replay compare serialized bytes.
  const out: MarkedStringQuotesFact = {
    version: MARKED_STRING_QUOTES_VERSION,
    checked: p.checked,
    reason: p.reason,
    markers: p.markers ?? null,
    equal: p.equal ?? null,
    mismatches: p.mismatches ?? null,
    bareMarkers: p.bareMarkers ?? null,
    shorthandRefs: p.shorthandRefs ?? null,
    recordedAnswers: p.recordedAnswers ?? null,
    acquirerExecutionId: p.acquirerExecutionId ?? null,
    locations: p.locations ?? [],
  };
  if (p.locationsNotListed) out.locationsNotListed = p.locationsNotListed;
  return out;
}

/** The catch arm (registry errorFact): checked:false, so the gate fails closed. */
export function markedStringQuotesErrorFact(): MarkedStringQuotesFact {
  return fact({ checked: false, reason: 'enrichment-error' });
}

class BudgetExceeded extends Error {}

/** Every string value and object key in one returned value (depth- and count-bounded). */
function collectStrings(v: unknown, out: Set<string>, depth = 0): void {
  if (depth > MAX_DEPTH) return;
  if (typeof v === 'string') { out.add(v); if (out.size > MAX_RETURNED_STRINGS) throw new BudgetExceeded(); return; }
  if (Array.isArray(v)) { for (const x of v) collectStrings(x, out, depth + 1); return; }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      out.add(k); if (out.size > MAX_RETURNED_STRINGS) throw new BudgetExceeded();
      collectStrings(x, out, depth + 1);
    }
  }
}

const jsonEscaped = (s: string): string => JSON.stringify(s).slice(1, -1);

/** The written forms a returned string may legitimately appear as (de-duplicated). */
export function writtenForms(s: string, rewritten: boolean): string[] {
  const forms = new Set<string>([s, jsonEscaped(s)]);
  if (rewritten) {
    // R9 shows the model the NFKC'd, sanitised text: every acceptable form (NFKC raw, sanitised) and its JSON escape.
    for (const f of acceptableForms(s, true)) { forms.add(f); forms.add(jsonEscaped(f)); }
  }
  return [...forms];
}

/** Returned strings from the recorded answers: every `ok` answer's value (a JSON text form is parsed). */
export function returnedStrings(answers: readonly RecordedServiceAnswer[]): { all: Map<string, boolean>; okAnswers: number } {
  // value: was it seen in a call R9 rewrote (then the sanitised forms are accepted too)
  const all = new Map<string, boolean>();
  let okAnswers = 0;
  for (const a of answers) {
    if (a.state !== 'ok') continue;
    okAnswers++;
    const set = new Set<string>();
    for (const f of a.forms) {
      if (f.value !== undefined) collectStrings(f.value, set);
      if (f.text !== undefined) {
        let parsed: unknown;
        try { parsed = JSON.parse(f.text); } catch { continue; }
        collectStrings(parsed, set);
      }
    }
    for (const s of set) { all.set(s, (all.get(s) ?? false) || a.rewritten); if (all.size > MAX_RETURNED_STRINGS) throw new BudgetExceeded(); }
  }
  return { all, okAnswers };
}

const isDelimiter = (c: string | undefined): boolean => c === undefined || c === '`' || c === '"' || c === "'" || /\s/.test(c);

/**
 * The fact for one role's own text. `answers` is what the enrichment read from the recorded chain (`ok:false` = unreadable).
 * Never throws.
 */
export function computeMarkedStringQuotes(text: string | null | undefined, recorded: RecordedAnswersInput): MarkedStringQuotesFact {
  try {
    const t = typeof text === 'string' ? text : '';
    // 1. The occurrences (no answers needed to count them).
    const occ: Array<{ index: number; end: number; marker: string }> = [];
    MARK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MARK_RE.exec(t))) {
      occ.push({ index: m.index, end: m.index + m[0].length, marker: m[0] });
      if (occ.length > MAX_MARKERS) return fact({ checked: false, reason: 'over-budget' });
    }
    const acquirerExecutionId = recorded.ok ? recorded.acquirerExecutionId : null;
    // 2. The returned strings.
    let all: Map<string, boolean> | null = null;
    let okAnswers: number | null = null;
    if (recorded.ok) {
      try { const r = returnedStrings(recorded.answers); all = r.all; okAnswers = r.okAnswers; } catch (e) {
        if (e instanceof BudgetExceeded) return fact({ checked: false, reason: 'over-budget', markers: occ.length, acquirerExecutionId });
        throw e;
      }
    }
    // 3. Shorthand references (counted only; needs the returned strings).
    let shorthandRefs: number | null = null;
    if (all && all.size > 0) {
      const pathForms = new Set<string>();
      for (const [s, rw] of all) if (s.startsWith('/')) for (const f of writtenForms(s, rw)) pathForms.add(f);
      shorthandRefs = 0;
      QUOTED_PATH_RE.lastIndex = 0;
      let q: RegExpExecArray | null;
      while ((q = QUOTED_PATH_RE.exec(t))) {
        const s = q[1];
        MARK_RE.lastIndex = 0;
        if (MARK_RE.test(s) || !ELLIPSIS_RE.test(s) || pathForms.has(s)) continue;
        shorthandRefs++;
      }
    }
    if (occ.length === 0) {
      return fact({ checked: true, reason: 'no-markers', markers: 0, equal: 0, mismatches: 0, bareMarkers: 0, shorthandRefs,
        recordedAnswers: okAnswers, acquirerExecutionId });
    }
    if (!recorded.ok || !all) return fact({ checked: false, reason: 'chain-unreadable', markers: occ.length });
    if (!okAnswers) return fact({ checked: false, reason: 'no-recorded-answers', markers: occ.length, recordedAnswers: 0, acquirerExecutionId });

    // 4. Index the marked returned strings by their trailing marker.
    const byMarker = new Map<string, string[]>();
    for (const [s, rw] of all) {
      const mm = ENDS_WITH_MARK_RE.exec(s);
      if (!mm) continue;
      const key = mm[0];
      const list = byMarker.get(key) ?? [];
      for (const f of writtenForms(s, rw)) if (f.endsWith(key) && !list.includes(f)) list.push(f);
      byMarker.set(key, list);
    }
    // 5. Judge each occurrence.
    let equal = 0, mismatches = 0, bare = 0, compared = 0, notListed = 0;
    const locations: MarkedStringQuotesFact['locations'] = [];
    let line = 1, scanned = 0;
    for (const o of occ) {
      for (; scanned < o.index; scanned++) if (t.charCodeAt(scanned) === 10) line++;
      const candidates = byMarker.get(o.marker) ?? [];
      let ok = false;
      for (const f of candidates) {
        compared += f.length;
        if (compared > MAX_COMPARE_CHARS) return fact({ checked: false, reason: 'over-budget', markers: occ.length, recordedAnswers: okAnswers, acquirerExecutionId });
        if (o.end >= f.length && t.startsWith(f, o.end - f.length)) { ok = true; break; }
      }
      let state: MarkerState;
      if (ok) { equal++; continue; }
      if (isDelimiter(o.index > 0 ? t[o.index - 1] : undefined)) { bare++; state = 'bare-marker'; } else { mismatches++; state = 'mismatch'; }
      if (locations.length < MAX_LOCATIONS) locations.push({ line, marker: o.marker, state }); else notListed++;
    }
    return fact({ checked: true, reason: 'checked', markers: occ.length, equal, mismatches, bareMarkers: bare, shorthandRefs,
      recordedAnswers: okAnswers, acquirerExecutionId, locations, locationsNotListed: notListed });
  } catch {
    return markedStringQuotesErrorFact();
  }
}

/** The gate's reading of a stored stamp (report-gate-carrier.ts, report gate v2). Exported so the replay and the tests share it. */
export function quoteFactReading(stamp: unknown): { state: 'clean' | 'mismatch' | 'absent'; mismatches: number | null } {
  if (!stamp || typeof stamp !== 'object' || Array.isArray(stamp)) return { state: 'absent', mismatches: null };
  const s = stamp as Record<string, unknown>;
  if (s.version !== MARKED_STRING_QUOTES_VERSION || s.checked !== true || (s.reason !== 'checked' && s.reason !== 'no-markers')
    || typeof s.mismatches !== 'number' || !Number.isInteger(s.mismatches) || s.mismatches < 0) {
    return { state: 'absent', mismatches: typeof s.mismatches === 'number' ? s.mismatches : null };
  }
  return s.mismatches === 0 ? { state: 'clean', mismatches: 0 } : { state: 'mismatch', mismatches: s.mismatches };
}
