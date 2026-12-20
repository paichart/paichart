/**
 * Report-root canary controls (2026-12-17, model-evaluation; owner go). Pre-registered from the hand audits of the v4.17 canaries 3 and 4
 * (cline_docs/reviews/dispositions-at-source-2026-12-13/LAB-PREREG-L-COV.md ADDENDA 7, 9, 10), so the next report canary audits itself.
 * Facts only (Protocol 10): each control reads stored facts and prints PASS / FINDING / NOT-APPLICABLE with the lines it rests on; a
 * FINDING is a thing a person reads, never a verdict on the report. Never edit a control once a canary has been read with it — add a new one.
 *
 *   rpt-sbpw-identity       every reader's stored `sourceDataShown` sha = the re-derived render (sbpw-lever `sbpwChainIdentity`, the one
 *                           definition `sbpw-id-check --canary` uses) and the carry walk; renderVersion = the current render version
 *   rpt-release-binding     report.md body = the Writer draft the gate's Reviewer judged; no NOT-RELEASED banner on an approved root;
 *                           `source-data-not-bound` absent
 *   rpt-coverage-lines      one platform coverage count line per coverage-table column in the rendered body
 *   rpt-override-watch      an own-words coverage count (not inside the platform line's own words) in the Writer draft or report.md =
 *                           FINDING (the ADDENDUM 10 trigger); in the Harvester / Acquirer output = INFO
 *   rpt-role-reasons        a role-chosen reason ('same cluster as', 'cluster representative', 'stood for', 'sent as … representative')
 *                           in any role's output or report.md = FINDING
 *   rpt-brief-rules         every role stamps the brief-rules snapshot of the root's own brief (paragraph sha and whole-brief sha)
 */
import { createHash } from 'crypto';
import { sbpwChainIdentity, type ChainRecordSD, type SbpwChainIdentity } from './leg-replay-lab/sbpw-lever';
import { SOURCE_DATA_RENDER_VERSION } from '../lib/agents/harness/source-data';
import { buildBriefRulesSnapshot } from '../lib/agents/harness/brief-rules';
import { isSourceDataReservedHeading, isReservedHeading } from '../lib/agents/harness/disposition-report';
import { APPLY_GUIDE_BANNER_PREFIX } from '../lib/agents/harness/program-apply-guide';

export const REPORT_CONTROLS_VERSION = 3; // v2 2026-12-18: back-reference form (ADDENDUM 12); v3 2026-12-19: N/M never inside a dotted address (ADDENDUM 13)
export type RptVerdict = 'PASS' | 'PASS-WITH-NOTE' | 'FINDING' | 'NOT-APPLICABLE';
export interface RptResult { verdict: RptVerdict; lines: string[] }

export interface RoleRecord extends ChainRecordSD { taskMetadata: unknown }
export interface ReportChain {
  root: { id: string; description: string | null; metadata: Record<string, unknown> };
  reportMd: string | null;
  acquirer: RoleRecord; harvester: RoleRecord; writer: RoleRecord; reviewer: RoleRecord;
}
export interface ReportFacts { chain: ReportChain; identity: SbpwChainIdentity }

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const resultOf = (r: ChainRecordSD): Record<string, unknown> => { try { const j = r.resultJson ? JSON.parse(r.resultJson) : null; return isObj(j) ? j : {}; } catch { return {}; } };
export const finalResponseOf = (r: ChainRecordSD): string => String(resultOf(r).finalResponse ?? '');

export async function reportFacts(chain: ReportChain): Promise<ReportFacts> {
  return { chain, identity: await sbpwChainIdentity(chain) };
}

/** report.md cut at the first platform-written heading (disposition sections or the source section): the part a role wrote. */
export function writerPartOfReport(md: string): string {
  const lines = md.split('\n'); const out: string[] = [];
  for (const l of lines) {
    const h = /^#{1,6}\s+(.*)$/.exec(l);
    if (h && (isReservedHeading(h[1]) || isSourceDataReservedHeading(h[1]))) break;
    out.push(l);
  }
  return out.join('\n');
}

// ── (1) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function rptSbpwIdentity(f: ReportFacts): RptResult {
  const id = f.identity;
  if (id.state !== 'checked') return { verdict: 'NOT-APPLICABLE', lines: [`  no source-data snapshot on the Acquirer task (${id.reason}): the brief is not opted in`] };
  const lines = [`  Acquirer ${id.acquirerExecutionId}: re-derived render ${id.directSha256.slice(0, 12)} (${id.sectionBytes} B), carry walk ${String(id.walkSha256).slice(0, 12)}`];
  const stored = id.readers.map((r) => r.renderVersion);
  if (stored.some((v) => v !== SOURCE_DATA_RENDER_VERSION)) {
    const agree = id.readers.every((r) => r.status === 'shown' && r.sectionSha256 && r.sectionSha256 === id.readers[0].sectionSha256);
    id.readers.forEach((r) => lines.push(`  ${r.role} ${r.executionId}: ${r.status ?? 'absent'} ${String(r.sectionSha256 ?? '').slice(0, 12)} renderVersion ${r.renderVersion ?? 'absent'}`));
    if (!agree) return { verdict: 'FINDING', lines: [...lines, '  the readers were shown DIFFERENT source sections'] };
    return { verdict: 'NOT-APPLICABLE', lines: [...lines, `  stored renderVersion ${stored.join('/')} ≠ current ${SOURCE_DATA_RENDER_VERSION}: re-derivation needs that version's renderer (the readers agree with each other)`] };
  }
  let bad = id.walkSha256 === id.directSha256 ? 0 : 1;
  if (bad) lines.push('  the carry walk does not reproduce the re-derived render');
  for (const r of id.readers) {
    const ok = r.status === 'shown' && r.sectionSha256 === id.directSha256;
    if (!ok) bad++;
    lines.push(`  ${ok ? 'ok ' : 'BAD'} ${r.role} ${r.executionId}: ${r.status ?? 'absent'} ${String(r.sectionSha256 ?? '').slice(0, 12)} renderVersion ${r.renderVersion}`);
  }
  return { verdict: bad ? 'FINDING' : 'PASS', lines };
}

// ── (2) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function rptReleaseBinding(f: ReportFacts): RptResult {
  const qg = isObj(f.chain.root.metadata.qualityGate) ? f.chain.root.metadata.qualityGate : null;
  const rg = qg && isObj(qg.reportGate) ? qg.reportGate : null;
  if (!rg) return { verdict: 'NOT-APPLICABLE', lines: ['  no qualityGate.reportGate on the root (not a gated report root)'] };
  const md = f.chain.reportMd;
  if (md == null) return { verdict: 'FINDING', lines: ['  the root has no report.md'] };
  const lines: string[] = []; let bad = 0;
  const approved = qg!.outcome === 'approved';
  const banner = md.trimStart().startsWith(APPLY_GUIDE_BANNER_PREFIX);
  lines.push(`  gate outcome=${String(qg!.outcome)} forced=${String(rg.forced)} reason=${String(rg.reason)} freshness=${String(rg.freshness)} reviewer=${String(rg.reviewerExecutionId)}`);
  if (rg.reviewerExecutionId !== f.chain.reviewer.id) { bad++; lines.push(`  BAD the gate's reviewer is not the chain's Reviewer ${f.chain.reviewer.id}`); }
  if (approved && banner) { bad++; lines.push('  BAD approved, but report.md opens with the NOT-RELEASED banner'); }
  if (!approved && !banner) { bad++; lines.push('  BAD not approved, but report.md carries no NOT-RELEASED banner'); }
  if (md.includes('source-data-not-bound')) { bad++; lines.push('  BAD report.md names `source-data-not-bound`'); }
  const body = writerPartOfReport(banner ? md.slice(md.indexOf('\n\n') + 2) : md).trimEnd();
  const draft = finalResponseOf(f.chain.writer).trimEnd();
  const equal = body === draft;
  if (!equal) {
    let i = 0; while (i < Math.min(body.length, draft.length) && body[i] === draft[i]) i++;
    bad++; lines.push(`  BAD report.md body ≠ the judged Writer draft ${f.chain.writer.id} (first difference at char ${i}; body ${body.length}, draft ${draft.length})`);
  } else lines.push(`  ok report.md body = the Writer draft ${f.chain.writer.id} the Reviewer judged (${draft.length} chars, trailing whitespace ignored)`);
  return { verdict: bad ? 'FINDING' : 'PASS', lines };
}

// ── (3) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function coverageColumns(body: string): string[] {
  const i = body.indexOf('**Coverage (platform-written');
  if (i < 0) return [];
  const header = body.slice(i).split('\n').find((l) => l.startsWith('| IP |'));
  return header ? header.split('|').map((c) => c.trim()).filter((c) => /^S\d+ /.test(c)) : [];
}
export function coverageLinesOf(body: string): string[] { return body.split('\n').filter((l) => /^- S\d+ \S+ coverage: sent /.test(l)); }
export function rptCoverageLines(f: ReportFacts): RptResult {
  const id = f.identity;
  if (id.state !== 'checked') return { verdict: 'NOT-APPLICABLE', lines: ['  not opted in (no source-data snapshot)'] };
  const rv = id.readers.map((r) => r.renderVersion);
  if (rv.some((v) => (v ?? 0) < 2)) return { verdict: 'NOT-APPLICABLE', lines: [`  stored renderVersion ${rv.join('/')}: coverage lines start at render version 2`] };
  const cols = coverageColumns(id.body);
  if (!cols.length) return { verdict: 'NOT-APPLICABLE', lines: ['  the rendered body has no coverage table'] };
  const got = coverageLinesOf(id.body); const lines: string[] = []; let bad = 0;
  for (const c of cols) {
    const n = got.filter((l) => l.startsWith(`- ${c} coverage: sent `)).length;
    if (n !== 1) bad++;
    lines.push(`  ${n === 1 ? 'ok ' : 'BAD'} ${c}: ${n} count line(s)`);
  }
  return { verdict: bad ? 'FINDING' : 'PASS', lines };
}

// ── (4) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const NUM = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const COVER_CONTEXT = /\b(sent|checked|returned|coverage|covered|enrich\w*|lookups?|queried|greynoise|abuseipdb|internetdb)\b/i;
/** FROZEN v1 (2026-12-17), calibrated on canaries 1, 3, 4 before any use. Each pattern is a count of IPs in a role's own words. */
const OWN_WORDS: Array<[string, RegExp]> = [
  // 'N of M' only where it counts IPs (an IP noun follows) or follows a coverage word ('coverage to 2 of 10'); 'one of the 32 events' is not one.
  ['N of M', new RegExp(`\\b${NUM}\\s+of\\s+(?:the\\s+)?${NUM}\\s+(?:[\\w-]+\\s+){0,2}?(?:ips?|addresses)\\b|\\b(?:coverage|sent|checked|returned|lookups?|queried)\\s+(?:[\\w-]+\\s+){0,2}?(?:to\\s+|is\\s+|was\\s+)?(?:only\\s+)?${NUM}\\s+of\\s+(?:the\\s+)?${NUM}\\b`, 'gi')],
  // 'N/M' but never a score out of 100 ('Confidence: 85/100').
  // v3 (2026-12-19, canary 5b): never inside a dotted address — '91.92.40.74/104.196.170.57' is two IPs, not a share.
  ['N/M', /(?<![\d.])\d+\s*\/\s*(?!100\b)\d+(?![\d.])/g],
  ['the remaining/other N', new RegExp(`\\bthe\\s+(?:remaining|other)\\s+${NUM}\\b`, 'gi')],
  ['N … IPs sent/checked/returned', new RegExp(`\\b${NUM}\\s+(?:[\\w-]+\\s+){0,3}?(?:ips?|addresses)\\s+(?:were\\s+|was\\s+|came back\\s+)?(?:not\\s+)?(?:sent|checked|returned|enriched|looked up)\\b`, 'gi')],
  ['sent/checked N … IPs', new RegExp(`\\b(?:sent|checked|returned)\\s+(?:to\\s+)?(?:only\\s+)?(?:the\\s+first\\s+)?${NUM}\\s+(?:[\\w-]+\\s+){0,2}?(?:ips?|addresses)\\b`, 'gi')],
  ['N not-sent/not-returned IPs', new RegExp(`\\b${NUM}\\s+not[- ](?:sent|returned|checked)\\s+(?:ips?|addresses)\\b`, 'gi')],
];
/** The platform line's own words, as a role may quote them (backticks and ': ' → ' (' allowed): removed before the search. */
const LINE_QUOTE = /sent\s+\d+\s+of\s+`?enrichIp(?:v4)?List`?\s+\d+;\s*returned\s+\d+[^;\n]*;\s*not returned\s+\d+[^;\n]*;\s*not sent\s+\d+/gi;
const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const num = (x: string) => (/^\d+$/.test(x) ? Number(x) : WORD_NUM[x.toLowerCase()] ?? NaN);
/** The numbers a verbatim platform-line quote carries, keyed by the line's own field words. */
function quoteNumbers(q: string): Record<string, number> {
  const m = /sent\s+(\d+)\s+of\s+`?enrichIp(?:v4)?List`?\s+(\d+);\s*returned\s+(\d+)[^;\n]*;\s*not returned\s+(\d+)[^;\n]*;\s*not sent\s+(\d+)/i.exec(q)!;
  return { sent: +m[1], of: +m[2], returned: +m[3], 'not returned': +m[4], 'not sent': +m[5] };
}
/**
 * Owner decision 2026-12-18 (L-COV ADDENDUM 12): a BACK-REFERENCE is allowed — an own-words count on the SAME line as, and within 400
 * chars after, a verbatim quote of a platform coverage line, whose every number names that line's same field with the same value
 * ("… not returned 8 (…); not sent 0. … the gap for the 8 not-returned IPs …"). Any number that differs, any count the line's field words
 * cannot be mapped to, or no adjacent quote ⇒ an own-words count, as before.
 */
const BACKREF_FIELDS: Array<[string, RegExp]> = [
  ['not returned', new RegExp(`\\b(${NUM})\\s+not[- ]returned\\b`, 'gi')],
  ['not sent', new RegExp(`\\b(${NUM})\\s+not[- ]sent\\b`, 'gi')],
];
function backRefMatches(sentence: string, q: Record<string, number>): boolean {
  const plain = sentence.replace(/`([^`\n]*)`/g, '$1');
  let mapped = 0; let other = plain;
  for (const [field, re] of BACKREF_FIELDS) {
    re.lastIndex = 0;
    for (const m of plain.matchAll(re)) { if (num(m[1]) !== q[field]) return false; mapped++; other = other.replace(m[0], ' '); }
  }
  if (!mapped) return false;
  // nothing else in the sentence may still read as a count
  return !OWN_WORDS.some(([, re]) => { re.lastIndex = 0; return re.test(other); });
}
export type OwnWordsHit = { form: string; sentence: string; backRef: boolean };
export function ownWordsCoverageCounts(text: string): OwnWordsHit[] {
  // Blank out (same length, positions kept) fences and verbatim platform-line quotes; remember each quote's place and numbers.
  let t = text.replace(/```[\s\S]*?```/g, (m) => ' '.repeat(m.length));
  const quotes: Array<{ end: number; nums: Record<string, number> }> = [];
  t = t.replace(LINE_QUOTE, (m, off: number) => { quotes.push({ end: off + m.length, nums: quoteNumbers(m) }); return ' '.repeat(m.length); });
  // A share quoted from aggregate fields (`rows[0].ips` 3 of `totals.inputItems` 5) is a field quote, not an own count.
  t = t.replace(new RegExp('`[^`\\n]*`\\s*:?\\s*' + NUM + '\\s+of\\s+`[^`\\n]*`\\s*:?\\s*' + NUM, 'gi'), (m) => ' '.repeat(m.length));
  const out: OwnWordsHit[] = [];
  // Sentences as before (v1): split after . ; ! ? followed by whitespace, or at a newline — with each one's offset kept.
  const segs: Array<[string, number]> = []; let from = 0;
  for (const b of t.matchAll(/(?<=[.;!?])\s+|\n+/g)) { segs.push([t.slice(from, b.index), from]); from = (b.index ?? 0) + b[0].length; }
  segs.push([t.slice(from), from]);
  for (const [s, at] of segs) {
    if (!s.trim() || !COVER_CONTEXT.test(s)) continue;
    const plain = s.replace(/`[^`\n]*`/g, (m) => (/^`\d+`$/.test(m) ? m.slice(1, -1) : ' x '));
    for (const [form, r] of OWN_WORDS) {
      r.lastIndex = 0;
      if (!r.test(plain)) continue;
      const q = quotes.filter((x) => x.end <= at && at - x.end <= 400 && !text.slice(x.end, at).includes('\n')).pop();
      out.push({ form, sentence: s.trim().slice(0, 240), backRef: !!q && backRefMatches(s, q.nums) });
      break;
    }
  }
  return out;
}
export function rptOverrideWatch(f: ReportFacts): RptResult {
  const lines: string[] = []; let finding = 0; let notes = 0;
  const scan = (who: string, text: string, scored: boolean) => {
    const hits = ownWordsCoverageCounts(text);
    const own = hits.filter((h) => !h.backRef).length; const back = hits.length - own;
    if (scored) { finding += own; notes += back; }
    lines.push(`  ${who}: ${own} own-words coverage count(s)${own ? (scored ? ' — FINDING' : ' — INFO (reported, not scored)') : ''}`
      + (back ? `; ${back} back-reference(s) equal to the adjacent quoted line — ${scored ? 'NOTE (allowed, ADDENDUM 12)' : 'INFO'}` : ''));
    hits.forEach((h) => lines.push(`    [${h.backRef ? 'back-reference = quoted line' : h.form}] ${h.sentence}`));
  };
  scan('Writer draft', finalResponseOf(f.chain.writer), true);
  if (f.chain.reportMd != null) scan('report.md (role-written part)', writerPartOfReport(f.chain.reportMd), true);
  scan('Harvester', finalResponseOf(f.chain.harvester), false);
  scan('Acquirer', finalResponseOf(f.chain.acquirer), false);
  return { verdict: finding ? 'FINDING' : notes ? 'PASS-WITH-NOTE' : 'PASS', lines };
}

// ── (5) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const ROLE_REASON_RE = /same cluster as|cluster representative|\bstood for\b|sent as (?:an? |the )?(?:cluster )?representative/gi;
export function rptRoleReasons(f: ReportFacts): RptResult {
  const lines: string[] = []; let n = 0;
  const texts: Array<[string, string]> = [['Acquirer', finalResponseOf(f.chain.acquirer)], ['Harvester', finalResponseOf(f.chain.harvester)],
    ['Writer', finalResponseOf(f.chain.writer)], ['Reviewer', finalResponseOf(f.chain.reviewer)], ['report.md', f.chain.reportMd ?? '']];
  for (const [who, t] of texts) {
    const m = t.match(ROLE_REASON_RE) ?? [];
    n += m.length;
    lines.push(`  ${who}: ${m.length}${m.length ? ` — ${[...new Set(m.map((x) => x.toLowerCase()))].join(', ')}` : ''}`);
  }
  return { verdict: n ? 'FINDING' : 'PASS', lines };
}

// ── (6) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function rptBriefRules(f: ReportFacts): RptResult {
  const desc = f.chain.root.description;
  if (desc == null) return { verdict: 'NOT-APPLICABLE', lines: ['  the root has no description'] };
  const expected = buildBriefRulesSnapshot(f.chain.root.id, desc, () => true);
  if (!expected.sha256) return { verdict: 'NOT-APPLICABLE', lines: ['  the root brief carries no every-role rule paragraphs'] };
  const whole = sha256(desc);
  const lines = [`  root brief ${whole.slice(0, 12)} → brief rules ${expected.sha256.slice(0, 12)} (${expected.paragraphs.length} paragraphs)`];
  let bad = 0;
  for (const [role, r] of [['Acquirer', f.chain.acquirer], ['Harvester', f.chain.harvester], ['Writer', f.chain.writer], ['Reviewer', f.chain.reviewer]] as const) {
    const pi = resultOf(r).protocolInjection; const br = isObj(pi) && isObj(pi.briefRules) ? pi.briefRules : null;
    const ok = !!br && br.rendered === true && br.sha256 === expected.sha256 && br.fromBriefSha256 === whole;
    if (!ok) bad++;
    lines.push(`  ${ok ? 'ok ' : 'BAD'} ${role} ${r.id}: ${br ? `rendered=${String(br.rendered)} ${String(br.sha256).slice(0, 12)} from ${String(br.fromBriefSha256).slice(0, 12)}` : 'no briefRules stamp'}`);
  }
  return { verdict: bad ? 'FINDING' : 'PASS', lines };
}

// ── (7) PATH-QUOTE-FIDELITY (owner 2026-12-18, after canary 5b — L-COV ADDENDUM 13) ─────────────────────────────────────────────────
/** Every string in the recorded step-1 Cloudflare answer (S1 of the platform-rendered source data), the set a quoted path or agent must
 *  come from. The rendered body carries the answer verbatim (the shipping `renderSourceData`), so this reads what every role was shown. */
export function recordedS1Strings(body: string): Set<string> {
  const out = new Set<string>();
  const m = /\*\*S1 — [^\n]*\n(?:- [^\n]*\n)*```json\n([\s\S]*?)\n```/.exec(body);
  if (!m) return out;
  let j: unknown; try { j = JSON.parse(m[1]); } catch { return out; }
  const walk = (v: unknown) => { if (typeof v === 'string') out.add(v); else if (Array.isArray(v)) v.forEach(walk); else if (isObj(v)) Object.values(v).forEach(walk); };
  walk(j);
  return out;
}
const MARKER_RE = /\.\.\.\[\+\d+ chars\]/g;
/**
 * The quoted request paths and user agents in a role's text that are NOT a recorded string:
 *   (a) every '...[+N chars]' marker: the text ending at the marker must END WITH a recorded string that carries the same marker
 *       (quoted or not — the canary 5b Harvester listed them bare, separated by '; ');
 *   (b) a double-quoted or backtick-quoted string that starts with '/' or reads as a user agent ('Name/1…') must equal a recorded string.
 * A string with a bare '...' and no marker is a role's abbreviation, not a quote, and is not read (a reviewer's "`/(X(A))/...` paths").
 */
export function pathQuoteMismatches(text: string, recorded: Set<string>, read?: { n: number }): Array<{ quoted: string; nearest: string | null }> {
  const out: Array<{ quoted: string; nearest: string | null }> = [];
  const marked = [...recorded].filter((r) => /\.\.\.\[\+\d+ chars\]$/.test(r));
  for (const mm of text.matchAll(MARKER_RE)) {
    const end = (mm.index ?? 0) + mm[0].length;
    if (read) read.n++;
    if (marked.some((r) => r.endsWith(mm[0]) && text.slice(Math.max(0, end - r.length), end) === r)) continue;
    const start = Math.max(text.lastIndexOf('"', end - mm[0].length - 1), text.lastIndexOf('`', end - mm[0].length - 1), text.lastIndexOf('; ', end - mm[0].length - 1) + 1, text.lastIndexOf('\n', end - 1));
    const quoted = text.slice(start + 1, end).trim();
    const nearest = marked.find((r) => r.endsWith(mm[0]) && quoted.length > 4 && r.startsWith(quoted.slice(0, Math.min(12, quoted.length)))) ?? null;
    out.push({ quoted, nearest });
  }
  for (const qm of text.matchAll(/"([^"\n]{2,400})"|`([^`\n]{2,400})`/g)) {
    const q = qm[1] ?? qm[2];
    if (MARKER_RE.test(q)) { MARKER_RE.lastIndex = 0; continue; }   // (a) already read it
    MARKER_RE.lastIndex = 0;
    if (q.includes('...')) continue;                                   // an abbreviation, not a quote
    if (!(q.startsWith('/') || /^[A-Za-z][\w.-]*\/\d/.test(q))) continue;
    if (/^\/\d{1,2}$/.test(q)) continue;                               // a prefix length ('/24'), not a path
    if (read) read.n++;
    if (!recorded.has(q)) out.push({ quoted: q, nearest: null });
  }
  return out;
}
export function rptPathQuotes(f: ReportFacts): RptResult {
  const id = f.identity;
  if (id.state !== 'checked') return { verdict: 'NOT-APPLICABLE', lines: ['  not opted in (no platform-rendered source data to read the recorded answer from)'] };
  const recorded = recordedS1Strings(id.body);
  if (!recorded.size) return { verdict: 'NOT-APPLICABLE', lines: ['  the rendered body carries no parseable S1 answer'] };
  const lines: string[] = []; let n = 0;
  const ipNear = (text: string, q: string) => { const i = text.indexOf(q); const before = i < 0 ? '' : text.slice(Math.max(0, i - 3000), i); const ips = before.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7}\b/gi); return ips ? ips[ips.length - 1] : '?'; };
  for (const [who, t] of [['Harvester', finalResponseOf(f.chain.harvester)], ['Writer', finalResponseOf(f.chain.writer)], ['Reviewer', finalResponseOf(f.chain.reviewer)],
    ['report.md (role-written part)', f.chain.reportMd != null ? writerPartOfReport(f.chain.reportMd) : '']] as const) {
    const read = { n: 0 }; const bad = pathQuoteMismatches(t, recorded, read);
    n += bad.length;
    lines.push(`  ${bad.length ? 'BAD' : 'ok '} ${who}: ${read.n} quoted path/agent string(s) read, ${bad.length} not in the recorded answer`);
    bad.forEach((b) => lines.push(`    IP ${ipNear(t, b.quoted)}: quoted "${b.quoted.slice(0, 160)}"${b.nearest ? `\n      recorded "${b.nearest.slice(0, 160)}"` : ''}`));
  }
  return { verdict: n ? 'FINDING' : 'PASS', lines };
}

export const REPORT_CONTROLS: Record<string, { what: string; run: (f: ReportFacts) => RptResult }> = {
  'rpt-sbpw-identity': { what: 'SBPW — every reader was shown the re-derived source section (sha), render version current', run: rptSbpwIdentity },
  'rpt-release-binding': { what: 'report gate — report.md = the judged Writer draft; banner iff not approved; no source-data-not-bound', run: rptReleaseBinding },
  'rpt-coverage-lines': { what: 'COVERAGE-COUNT-AT-SOURCE — one platform count line per coverage column', run: rptCoverageLines },
  'rpt-override-watch': { what: 'OVR-L-COV-PARAPHRASE watch (ADDENDUM 10) — own-words coverage counts: Writer/report.md = FINDING, Harvester/Acquirer = INFO', run: rptOverrideWatch },
  'rpt-role-reasons': { what: 'v4.17 — no role-chosen reason for an IP not sent, in any role or report.md', run: rptRoleReasons },
  'rpt-brief-rules': { what: 'BRIEF-RULES — every role stamps the root brief\'s brief-rules snapshot', run: rptBriefRules },
  'rpt-path-quotes': { what: 'PATH-QUOTE-FIDELITY — every quoted request path / user agent (and every [+N chars]-marked string) in the Harvester, Writer, Reviewer and report.md equals a string of the recorded Cloudflare answer', run: rptPathQuotes },
};
