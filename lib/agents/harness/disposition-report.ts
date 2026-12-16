/**
 * DISPOSITIONS-AT-SOURCE report placement (2026-12-13; code review X1 2026-12-14; audit G1/G6 re-check 2026-12-14). PURE.
 *
 * At deliverable extraction the platform removes any section the Writer wrote under a platform-reserved heading and inserts its own
 * sections (the SAME bytes the Writer and Reviewer were shown — disposition-chain.ts `sectionsFromFact`), before the brief's last section
 * ("Source totals …") when present, else at the end.
 *
 * Headings are found with the REFERENCE markdown parser (mdast-util-from-markdown + GFM — the same family the app renders report.md
 * with), at any depth: inside lists, blockquotes and HTML blocks too. A hand-written line scanner was tried twice and the audit broke it
 * twice (fences in list items, fence characters in HTML blocks), so the placement no longer approximates markdown.
 *
 * Then the RESULT is checked by parsing it again: exactly one of each platform heading, at the top level, and no reserved heading left.
 * If that check fails, the platform sections are placed at the START of the report (nothing can be open there) and the placement says so
 * (`fallback-top`); if a reserved heading still survives, `reservedLeft` counts it (a security event at the persist).
 */
import { createHash } from 'crypto';
import { notCarriedSourceData, sourceDataSha256, SOURCE_DATA_R9_VERSION, SOURCE_DATA_RENDER_VERSION } from './source-data';
import { decodeString } from 'micromark-util-decode-string';
import { outlineInProcess, type Outline } from './markdown-outline';
import { DISPOSITION_SECTION_HEADINGS, type RenderedDispositions } from './disposition-render';
import type { DispositionPre } from './disposition-placement-pre';

/** What a reader sees: link/image syntax unwrapped (inline, reference and shortcut), tags removed without a space, entities and escapes
 *  decoded by markdown's own decoder. */
function visible(text: string): string {
  return decodeString(text.replace(/!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])?/g, '$1').replace(/<[^>]*>/g, ''));
}

/** The PLAIN form: visible text, NFKC, format characters dropped, lower case, punctuation to spaces — no homoglyph mapping. */
function plainForm(text: string): string {
  // Hidden characters are KEPT here (as spaces), so any of them makes this form differ from the comparison form ⇒ a look-alike.
  return visible(text).normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, ' ').toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/^\s*\d+\s+/, '').replace(/\s+/g, ' ').trim();
}

/**
 * The ONE comparison form (audit re-check 6, R6-a): visible text → NFKD → combining marks dropped → lower case → homoglyphs mapped to
 * Latin → everything outside [a-z0-9 ] becomes a space (invisible fillers, joiners and selectors vanish) → leading numbering dropped.
 */
function normalise(text: string): string {
  // Audit addendum 6: invisible characters (zero-width space, soft hyphen, word joiner, selectors, fillers) are DELETED before anything
  // becomes a space — inside a word they must not split it.
  const decomposed = [...visible(text).normalize('NFKD').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\p{M}/gu, '').toLowerCase()]
    .map((c) => CONFUSABLES[c] ?? c).join('');
  return decomposed.replace(/[^a-z0-9 ]+/g, ' ').replace(/^\s*\d+\s+/, '').replace(/\s+/g, ' ').trim();
}

/** Common Cyrillic and Greek homoglyphs → Latin (audit re-check A3-2). Applied after normalise(), so lower case only. */
const CONFUSABLES: Readonly<Record<string, string>> = Object.freeze({
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x',
  'і': 'i', 'ї': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'һ': 'h', 'ԛ': 'q', 'ԝ': 'w', 'ӏ': 'l', 'ɡ': 'g',
  'α': 'a', 'β': 'b', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'μ': 'm', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ζ': 'z',
  // Armenian and Latin variants (audit re-check 5).
  'օ': 'o', 'ս': 'u', 'ո': 'n', 'հ': 'h', 'ց': 'g', 'ı': 'i', 'ɑ': 'a', 'ɩ': 'i', 'ꞵ': 'b',
  // Cherokee and Lisu capitals that look Latin (lower-cased forms included where Unicode has them) — R6-a.
  'ꮯ': 'c', 'Ꮯ': 'c', 'ꭺ': 'a', 'Ꭺ': 'a', 'ꭼ': 'e', 'Ꭼ': 'e', 'ꮃ': 'w', 'Ꮃ': 'w', 'ꮋ': 'h', 'Ꮋ': 'h', 'ꮪ': 's', 'Ꮪ': 's', 'ꮲ': 'p', 'Ꮲ': 'p', 'ꮤ': 't', 'Ꮤ': 't',
  'ꓚ': 'c', 'ꓮ': 'a', 'ꓰ': 'e', 'ꓧ': 'h', 'ꓲ': 'i', 'ꓡ': 'l', 'ꓟ': 'm', 'ꓠ': 'n', 'ꓳ': 'o', 'ꓑ': 'p', 'ꓢ': 's', 'ꓔ': 't',
});
/** The comparison form (kept as a name for the pins and tests). */
export function skeleton(text: string): string {
  return normalise(text);
}
/** The plain form (no homoglyph mapping), exported for move 1b's anchor look-alike test: a heading whose comparison form is an anchor
 *  and whose plain form is not was written with look-alike letters. */
export function plainHeadingForm(text: string): string {
  return plainForm(text);
}
/** Reserved in the comparison form but NOT in the plain form — a deliberate look-alike (removed; a security event at the persist). */
function isLookalike(text: string): boolean {
  // Reserved, and its comparison form differs from its plain form: homoglyphs or hidden marks were present (an honest ASCII heading is
  // identical in both forms).
  return isReservedHeadingText(normalise(text)) && normalise(text) !== plainForm(text);
}

/**
 * Audit re-check (availability): the parser is superlinear on deep nesting and recursive. A draft is parsed only when it is within
 * these bounds; otherwise the placement does not parse at all (sections at the top, `parse-guarded`, a security event).
 */
// Real Writer drafts (5 canary reports): nesting ≤ 2, 23–44 KB. The guard allows twice the nesting and ~3× the size.
export const PARSE_GUARD = Object.freeze({ MAX_CHARS: 120_000, MAX_LINE_NESTING: 4 });
export function withinParseGuard(text: string): boolean {
  if (text.length > PARSE_GUARD.MAX_CHARS) return false;
  for (const line of text.split('\n')) {
    // Container depth of a line: leading blockquote markers and list markers (with any indentation between them).
    const m = line.match(/^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*/);
    if (m && (m[0].match(/>|[-*+]|\d{1,9}[.)]/g) ?? []).length > PARSE_GUARD.MAX_LINE_NESTING) return false;
  }
  return true;
}

const RESERVED = [/^suggested dispositions?\b/, /^dispositions?\b/, /^disposition per ip\b/, /^recommended containment\b/,
  /^containment (?:list|for approval|candidates?)\b/, /^email ready summary\b/, /^email summary\b/];
/** The platform headings' distinctive tails: reserved ANYWHERE in a heading, so a swapped first letter cannot dodge them (R6-a). */
const RESERVED_TAILS = ['under the brief s rule table', 'under the brief s containment rules', 'the brief s rule table per ip'];
const NEAR = /\b(disposition|containment|email)/;

function isReservedHeadingText(t: string): boolean {
  return (!/^prior containment\b/.test(t) && RESERVED.some((r) => r.test(t))) || RESERVED_TAILS.some((x) => t.includes(x));
}
export function isReservedHeading(text: string): boolean {
  return isReservedHeadingText(normalise(text));
}

/** SBPW v1 (2026-12-16): on an OPTED-IN brief only, "Source totals …" / "SOURCE BLOCK …" are reserved too — the platform writes the
 *  source section, so an agent's copy is removed. Never applied when no source section is placed (every other report.md byte-identical). */
const SOURCE_DATA_RESERVED = /^source (?:totals|block)\b/;
export function isSourceDataReservedHeading(text: string): boolean {
  return SOURCE_DATA_RESERVED.test(normalise(text));
}
function isSourceDataLookalike(text: string): boolean {
  return SOURCE_DATA_RESERVED.test(normalise(text)) && normalise(text) !== plainForm(text);
}
/** The platform's own source-section heading text, in the comparison form. */
const SOURCE_DATA_PLATFORM_HEADING = 'source totals as returned';

/** Every heading at any depth (HTML <h1>–<h6> included), from the outline. Kept for tests and the verify step. */
export function findHeadings(text: string) {
  return outlineInProcess(text).heads;
}

export interface PlacedReport {
  text: string;
  /** Sections the Writer wrote under a reserved heading, removed (a fact; a non-zero count is a security event and a lab watch). */
  removed: number;
  /** Headings that look like the reserved ones but are not removed (counted only). */
  nearMatches: number;
  /** sec-ops C5: sha256 of the platform block as placed (the same bytes the Writer and Reviewer were shown). */
  sectionsSha256: string;
  /** Where the block went: before "Source totals", at the end, or at the START because the checked result was wrong (audit G1), the
   *  draft was outside the parse guard, or parsing failed. */
  position: 'before-source-totals' | 'end' | 'fallback-top' | 'parse-guarded' | 'parse-failed' | 'parse-timeout' | 'source-changed-top';
  /** Reserved-looking headings that differ only by non-ASCII look-alike letters (a security event at the persist). */
  lookalikes: number;
  /** Reserved headings still present after placement (0 expected; > 0 is a security event at the persist). */
  reservedLeft: number;
  placed: 'computed' | 'not-computed' | 'not-carried';
  /** SBPW v1: present ONLY when a source section was placed (opted-in brief). */
  sourceData?: { sectionSha256: string; removed: number; lookalikes: number };
}

export function notCarriedSections(reason: string): RenderedDispositions {
  const body = `The platform could not attach this section to the report (${reason}). No rule result is shown here; the per-IP findings give each source's values.`;
  const H = DISPOSITION_SECTION_HEADINGS;
  return { dispositions: `${H.dispositions}\n\n${body}`, containment: `${H.containment}\n\n${body}`, email: `${H.email}\n\n${body}` };
}

/** The line a reserved-looking line is replaced with when the draft could not be parsed (A3-1). */
export const WITHHELD_LINE = '[Platform: a line resembling a platform-written heading was withheld from this draft.]';

/**
 * A3-1 (audit re-check): on every path that does not parse, a LINEAR pass (no parser) withholds any line that, stripped of leading
 * spaces, quote/list markers, heading marks and HTML tags, starts with a reserved phrase — including homoglyph look-alikes. Over-matching
 * is acceptable here (the platform's own sections are placed above and say the draft could not be fully checked).
 */
export function withholdReservedLines(report: string, sourceData = false): { text: string; withheld: number } {
  const lines = report.split('\n');
  const bareOf = (line: string) => line.replace(/^(?:[\s>]|[-*+](?=\s)|\d{1,9}[.)](?=\s)|#)+/, '').replace(/[ \t]#+[ \t]*$/, '');
  const reserved = (bare: string) => !!bare.trim() && (isReservedHeadingText(normalise(bare)) || isReservedHeadingText(skeleton(bare))
    || (sourceData && (SOURCE_DATA_RESERVED.test(normalise(bare)) || SOURCE_DATA_RESERVED.test(skeleton(bare)))));
  const out = [...lines];
  let withheld = 0;
  for (let i = 0; i < lines.length; i++) {
    // A setext underline: the paragraph above it is ONE heading — join its lines and test them together (audit re-check 5).
    if (/^[ \t]{0,3}(=+|-+)[ \t]*$/.test(lines[i]) && i > 0 && lines[i - 1].trim()) {
      // Walk back over the paragraph only: never over a heading, fence, table row or HTML line (R6-b).
      let j = i - 1;
      const canContinue = (l: string) => !!l.trim() && !/^[ \t]{0,3}(#{1,6}(\s|$)|```|~~~|\||<)/.test(l);
      while (j > 0 && canContinue(lines[j - 1])) j--;
      if (reserved(lines.slice(j, i).map(bareOf).join(' '))) {
        for (let k = j; k <= i; k++) out[k] = k === j ? WITHHELD_LINE : '';
        withheld++;
        continue;
      }
    }
    if (out[i] !== lines[i]) continue;
    if (reserved(bareOf(lines[i]))) { out[i] = WITHHELD_LINE; withheld++; }
  }
  return { text: out.join('\n'), withheld };
}

/** The DAS block exactly as before; '' when only a source section is placed (a brief opted into SBPW without a DISPOSITION SPEC). */
function dasBlock(sections: RenderedDispositions | null): string {
  return sections ? `${sections.dispositions}\n\n${sections.containment}\n\n${sections.email}\n` : '';
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function topOnly(report: string, sections: RenderedDispositions | null, placed: PlacedReport['placed'],
  position: 'parse-guarded' | 'parse-failed' | 'parse-timeout' | 'source-changed-top', sourceData: { markdown: string; sectionSha256: string } | null = null): PlacedReport {
  const block = dasBlock(sections);
  const w = withholdReservedLines(report, sourceData !== null);
  const note = `> [Platform: this draft could not be fully checked (${position}); lines resembling these headings were withheld below.]`;
  // SBPW: the source section is placed at the top too, right after the DAS block (nothing can be open there).
  const top = sourceData ? `${block}${block ? '\n' : ''}${sourceData.markdown}\n` : block;
  return { text: `${top}\n${note}\n\n${w.text.replace(/^\s+/, '')}`, removed: w.withheld, nearMatches: 0, lookalikes: 0, placed, position, reservedLeft: -1,
    sectionsSha256: sha(block),
    ...(sourceData ? { sourceData: { sectionSha256: sourceData.sectionSha256, removed: 0, lookalikes: 0 } } : {}) };
}

/** Tests only: the same placement with the outline computed in this thread. Production uses `placeDispositionSectionsAsync`. */
export function placeDispositionSections(report: string, sections: RenderedDispositions | null, placed: PlacedReport['placed'],
  sourceData: { markdown: string; sectionSha256: string } | null = null): PlacedReport {
  if (!withinParseGuard(report)) return topOnly(report, sections, placed, 'parse-guarded', sourceData);
  try {
    const o1 = outlineInProcess(report);
    const plan = planPlacement(report, sections, placed, o1, sourceData);
    return finishPlacement(report, sections, plan, outlineInProcess(plan.text));
  } catch {
    return topOnly(report, sections, placed, 'parse-failed', sourceData);
  }
}

/** Production: both outlines come from a worker session with one hard budget; a timeout or a parse error places at the top. */
export async function placeDispositionSectionsAsync(report: string, sections: RenderedDispositions | null, placed: PlacedReport['placed'],
  outline: (text: string) => Promise<Outline>, sourceData: { markdown: string; sectionSha256: string } | null = null): Promise<PlacedReport> {
  if (!withinParseGuard(report)) return topOnly(report, sections, placed, 'parse-guarded', sourceData);
  try {
    const plan = planPlacement(report, sections, placed, await outline(report), sourceData);
    return finishPlacement(report, sections, plan, await outline(plan.text));
  } catch (err) {
    return topOnly(report, sections, placed, err instanceof Error && err.message === 'outline-timeout' ? 'parse-timeout' : 'parse-failed', sourceData);
  }
}

interface Plan { text: string; kept: string; removed: number; nearMatches: number; lookalikes: number; placed: PlacedReport['placed']; where: PlacedReport['position']; block: string;
  /** SBPW: present only when a source section is placed. */
  sd?: { markdown: string; sectionSha256: string; removed: number; lookalikes: number } }

function planPlacement(report: string, sections: RenderedDispositions | null, placed: PlacedReport['placed'], o: Outline,
  sourceData: { markdown: string; sectionSha256: string } | null = null): Plan {
  const kids = o.kids;
  const dropFrom = new Map<number, number>(); // top-level start index → top-level end index (exclusive)
  let removed = 0;
  let nearMatches = 0;
  let lookalikes = 0;
  let sdRemoved = 0;
  let sdLookalikes = 0;
  for (const h of o.heads) {
    const look = isLookalike(h.text);
    if (look) lookalikes++;
    // SBPW: on an opted-in brief an agent's "Source totals" / "SOURCE BLOCK" section is removed too (counted on its own).
    const sdHit = sourceData !== null && (isSourceDataReservedHeading(h.text) || isSourceDataLookalike(h.text));
    if (sourceData !== null && isSourceDataLookalike(h.text)) sdLookalikes++;
    if (sdHit && !isReservedHeading(h.text) && !look) {
      if (![...dropFrom].some(([a, b]) => h.rootIndex >= a && h.rootIndex < b)) {
        sdRemoved++;
        const stopLevel = Math.max(h.level, 2);
        let end = h.rootIndex + 1;
        while (end < kids.length && !(kids[end].type === 'heading' && (kids[end].depth ?? 6) <= stopLevel)) end++;
        dropFrom.set(h.rootIndex, end);
      }
      continue;
    }
    if (!isReservedHeading(h.text) && !look) {
      const t = normalise(h.text);
      if (NEAR.test(t) && !/^prior containment\b/.test(t)) nearMatches++;
      continue;
    }
    if ([...dropFrom].some(([a, b]) => h.rootIndex >= a && h.rootIndex < b)) continue;
    removed++;
    // The section runs from its top-level block to the next TOP-LEVEL heading of the same or higher level (an h1 one stops at h2).
    const stopLevel = Math.max(h.level, 2);
    let end = h.rootIndex + 1;
    while (end < kids.length && !(kids[end].type === 'heading' && (kids[end].depth ?? 6) <= stopLevel)) end++;
    dropFrom.set(h.rootIndex, end);
  }
  const dropped = (i: number) => [...dropFrom].some(([a, b]) => i >= a && i < b);
  // The brief's LAST section is the evidence appendix: headed "Source totals (as returned)", or by the v4.11 HANDOFF's own name
  // "SOURCE BLOCK (verbatim) — …" (lab L-DAS F1: 1 of 12 Writers). The first such top-level heading is the anchor.
  const totalsIndex = kids.findIndex((c, i) => !dropped(i) && c.type === 'heading' && /^source (?:totals|block)\b/.test(normalise(c.text ?? '')));
  const cuts = [...dropFrom].map(([a, b]) => [kids[a].start, b < kids.length ? kids[b].start : report.length] as const).sort((x, y) => x[0] - y[0]);
  const keep = (from: number, to: number) => {
    let out = ''; let at = from;
    for (const [a, b] of cuts) { if (b <= from || a >= to) continue; out += report.slice(at, Math.max(a, at)); at = Math.min(Math.max(b, at), to); }
    return out + report.slice(at, to);
  };
  const block = dasBlock(sections);
  const kept = keep(0, report.length);
  if (sourceData !== null) {
    // SBPW: the agent's source section is gone (removed above), so the DAS block goes at the end and the platform's source section is LAST.
    const sd = { ...sourceData, removed: sdRemoved, lookalikes: sdLookalikes };
    return { text: `${kept.replace(/\s+$/, '')}\n\n${block}${block ? '\n' : ''}${sourceData.markdown}\n`, kept, removed, nearMatches, lookalikes, placed, where: 'end', block, sd };
  }
  if (totalsIndex >= 0) {
    const t = kids[totalsIndex].start;
    return { text: `${keep(0, t).replace(/\s+$/, '')}\n\n${block}\n${keep(t, report.length)}`, kept, removed, nearMatches, lookalikes, placed, where: 'before-source-totals', block };
  }
  return { text: `${kept.replace(/\s+$/, '')}\n\n${block}`, kept, removed, nearMatches, lookalikes, placed, where: 'end', block };
}

function finishPlacement(_report: string, sections: RenderedDispositions | null, plan: Plan, verifyOutline: Outline): PlacedReport {
  const platform = sections ? Object.values(DISPOSITION_SECTION_HEADINGS).map((h) => normalise(h.replace(/^#+\s*/, ''))) : [];
  const hs = verifyOutline.heads;
  const ok = platform.every((p) => hs.filter((x) => !x.nested && normalise(x.text) === p).length === 1)
    // SBPW: exactly ONE top-level platform source heading, and no other source-reserved heading left.
    && (!plan.sd || hs.filter((x) => !x.nested && normalise(x.text) === SOURCE_DATA_PLATFORM_HEADING).length === 1);
  const reservedLeft = hs.filter((x) => (isReservedHeading(x.text) || isLookalike(x.text)) && !platform.includes(normalise(x.text))).length
    + (plan.sd ? hs.filter((x) => (isSourceDataReservedHeading(x.text) || isSourceDataLookalike(x.text)) && normalise(x.text) !== SOURCE_DATA_PLATFORM_HEADING).length : 0);
  const sectionsSha256 = createHash('sha256').update(plan.block).digest('hex');
  let text = plan.text;
  let where = plan.where;
  if (!ok || reservedLeft > 0) {
    // At the START nothing can be open (no fence, no container); reservedLeft counts what the removal missed.
    const top = plan.sd ? `${plan.block}${plan.block ? '\n' : ''}${plan.sd.markdown}\n` : plan.block;
    text = `${top}\n${plan.kept.replace(/^\s+/, '')}`;
    where = 'fallback-top';
  }
  return { text, removed: plan.removed, nearMatches: plan.nearMatches, lookalikes: plan.lookalikes, sectionsSha256, placed: plan.placed, position: where, reservedLeft,
    ...(plan.sd ? { sourceData: { sectionSha256: plan.sd.sectionSha256, removed: plan.sd.removed, lookalikes: plan.sd.lookalikes } } : {}) };
}

export interface PlacementFact { removed: number; placed: string; nearMatches: number; sectionsSha256?: string; reason?: string; position?: string; reservedLeft?: number; lookalikes?: number;
  /** SBPW v1: present ONLY on an opted-in report — the source section placed (its sha is what the release binding compares). */
  sourceData?: SourceDataPlacementFact }
export interface SourceDataPlacementFact { placed: 'computed' | 'not-carried'; reason?: string; sectionSha256: string; acquirerExecutionId: string | null;
  renderVersion: number; r9Version: string; removed: number; lookalikes: number }

/**
 * The in-transaction decision (G4: pure, so every branch is tested — the persist only calls this). `null` ⇒ not a disposition report:
 * report.md is untouched. Otherwise the text to write and the fact to store.
 *  - the pre-step walked the SAME source task: always place (computed, or why not: not carried / source-changed);
 *  - a different source task, or reads that failed before the spec was known: write the draft as is and RECORD it (never silent).
 */
export function decidePlacement(extracted: string, pre: DispositionPre | undefined, decisionSourceTaskId: string,
  extractedExecutionId: string | null): { text: string; fact: PlacementFact } | null {
  // Runs INSIDE the persist transaction: string comparison only — it never parses (audit re-check: the parse runs in the pre-step's worker).
  if (!pre || pre.kind === 'none') return null;
  if (pre.kind === 'unknown') return { text: extracted, fact: { removed: 0, placed: 'unknown', nearMatches: 0, reason: 'pre-read-failed' } };
  if (pre.sourceTaskId !== decisionSourceTaskId) return { text: extracted, fact: { removed: 0, placed: 'skipped', nearMatches: 0, reason: 'source-task-changed' } };
  const sameSource = !!extractedExecutionId && pre.sourceExecutionId === extractedExecutionId;
  const placedHere = sameSource && pre.placement && pre.extractedText === extracted;
  // SBPW v1: the source section rides the same placement. When the pre-step did not place THIS text, a section rendered for another
  // execution must not be used: it says "source-changed" instead (named, never silence, never another run's data).
  // The section depends only on the source execution's chain, so it is valid exactly when the source execution is the same one.
  const sdChanged = !!pre.sourceData && !sameSource;
  const sd = !pre.sourceData ? null
    : sdChanged ? (() => { const markdown = notCarriedSourceData('source-changed'); return { markdown, sectionSha256: sourceDataSha256(markdown), carried: { notCarried: 'source-changed' } as const }; })()
      : pre.sourceData;
  const out = placedHere
    ? pre.placement as PlacedReport
    // The pre-step did not place THIS text (another execution, a changed text, or no extraction there): sections at the top, no parse.
    : topOnly(extracted, pre.das === false ? null : notCarriedSections(pre.sourceExecutionId && !sameSource ? 'source-changed'
        : 'notCarried' in pre.carried ? pre.carried.notCarried : 'source-changed'), 'not-carried', 'source-changed-top',
        sd ? { markdown: sd.markdown, sectionSha256: sd.sectionSha256 } : null);
  return { text: out.text, fact: { removed: out.removed, placed: out.placed, nearMatches: out.nearMatches, sectionsSha256: out.sectionsSha256,
    position: out.position, reservedLeft: out.reservedLeft, lookalikes: out.lookalikes,
    ...(sd ? { sourceData: {
      placed: 'carried' in sd.carried ? 'computed' as const : 'not-carried' as const,
      ...('notCarried' in sd.carried ? { reason: String(sd.carried.notCarried) } : {}),
      sectionSha256: sd.sectionSha256,
      acquirerExecutionId: 'carried' in sd.carried ? sd.carried.carried.acquirerExecutionId : null,
      renderVersion: 'carried' in sd.carried ? sd.carried.carried.renderVersion : SOURCE_DATA_RENDER_VERSION,
      r9Version: 'carried' in sd.carried ? sd.carried.carried.r9Version : SOURCE_DATA_R9_VERSION,
      removed: out.sourceData?.removed ?? 0,
      lookalikes: out.sourceData?.lookalikes ?? 0,
    } } : {}) } };
}
