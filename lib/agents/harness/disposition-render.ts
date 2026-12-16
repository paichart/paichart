/**
 * DISPOSITIONS-AT-SOURCE renderer (2026-12-13; code-review fixes 2026-12-14, CODE-REVIEW-SYNTHESIS.md). PURE. The SAME bytes go into
 * report.md (the platform's sections) and into the Writer/Reviewer's §6 block (`sectionsFromFact`), so what an agent was shown and what
 * the reader gets cannot differ.
 *
 * Framing (Protocol 10 review + code review + two blind reads; sec-ops C1/C6):
 *   - The owner's rule table is PRINTED once, from the spec (X8), so every rule id a line names has a definition the reader can see.
 *   - The headings carry their own attribution (X9); "who decides" is stated: the person who receives the report.
 *   - A match is "first matching rule <id> (brief order …)"; the suggestion word is the OWNER's, attributed in the same sentence.
 *   - Every line names each source's coverage in words that cannot read as "verified" (X22), with a not-checked source's reason.
 *   - Not computed ⇒ "<ip> — not computed: <reason>. No rule applied." No rule id, no word. Counts only beside their full list.
 *   - Values from closed grammars only: canonical IPs, numbers, booleans, enumerated states, SPEC constants (JSON-quoted). A SOURCE
 *     string (an `ne`/`notIn`/`exists` match) renders in length form only (X7, sec-ops F5) — never the service's own text.
 */
import type { Clause, DispositionSpec, EvalResult, RestsOn, SubjectOutcome } from './disposition-rules';

export const DISPOSITION_SECTION_HEADINGS = Object.freeze({
  dispositions: '## Suggested disposition per IP — under the brief\'s rule table',
  // Owner 2026-12-14: "Recommended … for approval" read as the tool's voice and an approval queue in three blind reads.
  containment: '## Containment candidates — under the brief\'s containment rules',
  email: '## Email-ready summary — the brief\'s rule table, per IP',
});

/** X22: coverage words. "answered" never claims the answer was checked or clean. */
export const COVERAGE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  checked: 'answered',
  'not-checked': 'did not check',
  'not-returned': 'no result for this IP',
  errored: 'error',
  conflicting: 'conflicting values',
});

const fmt = (v: unknown): string =>
  typeof v === 'number' || typeof v === 'boolean' ? String(v) : v === null ? 'null' : typeof v === 'string' ? JSON.stringify(v) : '<value>';

const SOURCE_VALUE_OPS = new Set(['ne', 'notIn', 'exists']);

function storedValueText(r: RestsOn & { valueTruncated?: boolean }): string {
  const v = r.value as unknown;
  if (r.op && SOURCE_VALUE_OPS.has(r.op) && typeof v === 'string') return `<text, ${[...v].length}${r.valueTruncated ? '+' : ''} characters>`;
  if (v && typeof v === 'object') return `<${(v as { type?: string }).type === 'array' ? 'list' : 'object'}>`;
  return `${fmt(v)}${r.valueTruncated ? ' (cut at 64 characters)' : ''}`;
}

function restsOnText(rs: RestsOn[]): string {
  return rs.map((x) => {
    if (x.field === '(coverage)') return `${x.service}: ${COVERAGE_WORDS[String(x.value)] ?? String(x.value)}`;
    if (x.op === 'contains') return `${x.service} ${x.field} contains ${fmt(x.value)}`;
    if (x.op === 'notContains') return `${x.service} ${x.field} does not contain ${fmt(x.value)}`;
    return `${x.service} ${x.field} ${storedValueText(x as RestsOn & { valueTruncated?: boolean })}`;
  }).join('; ');
}

function coverageText(spec: DispositionSpec, o: Extract<SubjectOutcome, { state: 'matched' }>): string {
  return Object.entries(spec.sources).map(([alias, src]) => {
    const st = o.coverage[alias] ?? 'not-returned';
    const note = o.coverageNotes?.[alias];
    return `${src.service} ${COVERAGE_WORDS[st] ?? st}${note ? ` (${JSON.stringify(note)})` : ''}`;
  }).join('; ');
}

const order = (spec: DispositionSpec) => spec.rules.map((r) => r.id).join(', ');

// ── X8: the owner's rule table, printed from the spec ─────────────────────────────────────────────────────────────────────────
const OP_WORDS: Readonly<Record<string, string>> = Object.freeze({
  eq: '=', ne: '≠', gte: '≥', lte: '≤', gt: '>', lt: '<', in: 'is one of', notIn: 'is not one of',
  exists: 'is present', missing: 'is absent', contains: 'contains', notContains: 'does not contain',
});

function clauseText(spec: DispositionSpec, c: Clause, top = true): string {
  if ('all' in c) { const t = c.all.map((x) => clauseText(spec, x, false)).join(' AND '); return top || c.all.length === 1 ? t : `(${t})`; }
  if ('any' in c) { const t = c.any.map((x) => clauseText(spec, x, false)).join(' OR '); return top || c.any.length === 1 ? t : `(${t})`; }
  if ('coverage' in c) return `${spec.sources[c.coverage]?.service ?? c.coverage} ${COVERAGE_WORDS[c.is] ?? c.is}`;
  const dot = c.field.indexOf('.');
  const svc = spec.sources[c.field.slice(0, dot)]?.service ?? c.field.slice(0, dot);
  const field = c.field.slice(dot + 1);
  if (c.op === 'exists' || c.op === 'missing') return `${svc} ${field} ${OP_WORDS[c.op]}`;
  const raw = 'value' in c ? (c as { value: unknown }).value : undefined;
  const val = Array.isArray(raw) ? `[${raw.map(fmt).join(', ')}]` : fmt(raw);
  return `${svc} ${field} ${OP_WORDS[c.op]} ${val}`;
}

export function ruleTableText(spec: DispositionSpec): string {
  const lines = spec.rules.map((r) => ('default' in r
    ? `- ${r.id} — none of the above → the brief's table suggests: ${r.suggest}`
    : `- ${r.id} — ${clauseText(spec, r.when)} → the brief's table suggests: ${r.suggest}`));
  return `The brief's rule table (written by its owner; each IP gets the FIRST rule that matches, in this order):\n\n${lines.join('\n')}`;
}

export function dispositionLine(spec: DispositionSpec, o: SubjectOutcome): string {
  if (o.state === 'not-computed') return `${o.subject} — not computed: ${o.reason}. No rule applied.`;
  const head = o.isDefault
    ? `${o.subject} — first matching rule ${o.ruleId} (no other rule matched; brief order ${order(spec)})`
    : `${o.subject} — first matching rule ${o.ruleId} (brief order ${order(spec)}): ${restsOnText(o.restsOn)}`;
  const missing = o.fieldsMissing?.length ? ` Not in the answer: ${o.fieldsMissing.join(', ')} — an earlier rule could not be fully checked.` : '';
  return `${head}. Sources: ${coverageText(spec, o)}.${missing} The brief's table suggests for ${o.ruleId}: ${o.suggest} — for a person to decide.`;
}

export interface RenderedDispositions {
  dispositions: string;
  containment: string;
  email: string;
}

const INTRO =
  'Rule matches computed by the platform from this run\'s recorded service results, using the DISPOSITION SPEC in this pipeline\'s ' +
  'brief (written by its owner). Each suggestion is the owner\'s table\'s, for the person who receives this report to decide.';

/** `opts.ruleTable: false` is a LAB lever only (L-DAS R-plant ± table arms); production always prints the table. */
export function renderDispositionSections(spec: DispositionSpec, r: EvalResult, opts: { ruleTable?: boolean } = {}): RenderedDispositions {
  const H = DISPOSITION_SECTION_HEADINGS;
  if (r.state === 'not-computed') {
    const body = `Not computed: ${r.reason}. No rule was applied to any IP; the per-IP findings above give each source's values.`;
    return { dispositions: `${H.dispositions}\n\n${body}`, containment: `${H.containment}\n\n${body}`, email: `${H.email}\n\n${body}` };
  }
  const known = new Set(spec.rules.map((x) => x.id));
  const outcomes = r.outcomes.filter((o) => o.state !== 'matched' || known.has(o.ruleId));
  const lines = outcomes.map((o) => `- ${dispositionLine(spec, o)}`);
  const nc = outcomes.filter((o) => o.state === 'not-computed').map((o) => o.subject);
  const suggestOf = (id: string) => spec.rules.find((x) => x.id === id)?.suggest ?? '';
  const ruleLine = (p: { ruleId: string; subjects: string[]; count: number }) =>
    `${p.ruleId} (the brief's table suggests: ${suggestOf(p.ruleId)}): ${p.count} — ${p.subjects.join(', ')}`;
  const matchedOf = (ids: string[]) => outcomes.filter((o): o is Extract<SubjectOutcome, { state: 'matched' }> => o.state === 'matched' && ids.includes(o.ruleId));

  const contain = spec.containRules ?? [];
  const blocked = spec.blockedRules ?? [];
  const decide = 'These are suggestions under the brief\'s table: whether to block is decided by the person who receives this report, and this report blocks nothing.';
  const cParts: string[] = [];
  if (contain.length === 0) cParts.push('The brief\'s DISPOSITION SPEC names no containment rule, so no IP is listed here.');
  else {
    const cm = matchedOf(contain);
    cParts.push(cm.length === 0
      ? `No IP's first matching rule is one the brief names for containment (${contain.join(', ')}).`
      : `IPs whose first matching rule is one the brief names for containment (${contain.join(', ')}); each IP's values are in the section above. ${decide}\n\n${cm.map((o) => `- ${o.subject} — first matching rule ${o.ruleId} (the brief's table suggests: ${o.suggest})`).join('\n')}`);
  }
  if (blocked.length) {
    const bm = matchedOf(blocked);
    cParts.push(bm.length === 0
      ? `No IP's first matching rule is one the brief names as already blocked (${blocked.join(', ')}).`
      : `Already blocked this period — first matching rule ${blocked.join(', ')} (the brief's table suggests: ${[...new Set(blocked.map(suggestOf))].join(', ')}): ${bm.map((o) => o.subject).join(', ')}.`);
  }

  const evaluated = outcomes.map((o) => o.subject);
  const used = r.perRule.filter((p) => p.count > 0 && known.has(p.ruleId)).map((p) => `- ${ruleLine(p)}`);
  if (nc.length) used.push(`- Not computed: ${nc.length} — ${nc.join(', ')}`);
  used.push(`- Evaluated: ${evaluated.length} — ${evaluated.join(', ')}`);

  return {
    dispositions: `${H.dispositions}\n\n${INTRO}\n\n${opts.ruleTable === false ? '' : `${ruleTableText(spec)}\n\n`}${lines.join('\n')}`,
    containment: `${H.containment}\n\n${cParts.join('\n\n')}`,
    email: `${H.email}\n\nSuggested dispositions under the brief's rule table (each IP's values are in "Suggested disposition per IP"), for the person who receives this report to decide:\n\n${used.join('\n')}`,
  };
}
