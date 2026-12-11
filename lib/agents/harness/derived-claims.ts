/**
 * derivedClaims — the derived-claim check for report pipelines (Plan A item 2, 2026-12-09). PURE: text and parsed
 * records in, fact out. No prisma, no logger.
 *
 * THE QUESTION: when an artifact-synthesis Writer or Harvester states a count, a list length or a ranking that it
 * worked out ITSELF, does that claim match the Acquirer's stored service results? It checks only claim forms it can
 * BIND to a field or to a record named in the claim. Every other form is listed with a named reason. No form is
 * guessed.
 *
 * MEASURE-ONLY (Protocol 10; owner-approved Plan A, 2026-12-09). The fact is written to the operator artifact
 * `report-measures.json` (report-measures.ts), which no agent tool returns. It is not a registry net, not on the
 * whitelist, not rendered, and no gate or disposition reads it. Its statuses are FACTS about a binding, never a
 * verdict on the report:
 *   consistent   — the claimed value equals the bound field or the value computed over the bound records. NOT "verified":
 *                  a small integer can match a field by coincidence (CONSULT-EXECUTION-FACTS §Q2: 4 of 40 in the v3 prototype).
 *   CONTRADICTED — a value was computed over the bound records, and the claim differs from it. The computed value is carried.
 *   unbound      — a checked form for which no binding was found (the reason names why).
 *   pointer      — a form this version does not check (the reason names the form).
 *
 * v1 CHECKS ONLY TWO FORMS (consult "Minimum design" point 3):
 *   (a) ANCHORED group counts and list lengths — `N <noun>` / `N-<noun>`, bound to the nearest compatible anchor in the
 *       same sentence (an IP, a rule id, an ASN). Checked first against a noun-keyed field ON THE ANCHOR'S RECORD, then
 *       against the distinct member values / list length over the records carrying the anchor.
 *   (b) superlatives and ordinals whose clause NAMES a field (a backticked key) and a value: the value's rank in that
 *       key's population.
 *   Not checked in v1, each with its own reason: a remainder (`the other / remaining N` — a set difference is never
 *   computed, because the obvious complement CONFIRMED replication 1's wrong "other 3"), the M of `N of M`, a count with
 *   no compatible anchor (a population-level lookup matched by coincidence 4 times in the prototype), sums, and a
 *   superlative with no named field.
 *
 * EVIDENCE (the caller builds it): the Acquirer's `services.call` results and `project task.context` results, parsed —
 * `extractServiceCallRecords` in raw-tool-witness.ts. NEVER the Writer's SOURCE BLOCK or any agent's prose: the sentence
 * walk below skips only DATA fences (json / yaml, or a block opening a JSON value; report-body.ts). Since v2 it READS agent
 * prose under a "source totals" / "source block" heading and inside a non-data fence: that prose is the agent's own claim, not
 * evidence (v1 skipped it, and missed run 3's false release there).
 *
 * HUB AGGREGATE BODIES (HUB-COMPUTE-SERVICE S4b, DESIGN-v0.2 §6.6 [A-5], BC-F9 / BC-F10): a `services.call` result the hub
 * aggregated is `{ aggregate: { rows, rest, totals, siblings }, _aggregate }`. `_aggregate` (spec echo, specVersion, inputChars,
 * computeOps …) is NEVER evidence: it is dropped before the record walk, so an echoed `limit: 25` or `specVersion: 1` supports no
 * claim. `aggregate.totals`, `aggregate.rest` and `aggregate.siblings` are POPULATION-level records; `aggregate.rows[]` are
 * records whose group keys (or `as` names) are anchors — the existing anchored binding reads them unchanged. One added check,
 * ONLY when the evidence holds an aggregate body: `N of M <noun>` is `consistent` when M (inputItems, matchedItems or a
 * noun-keyed metric) and N (matchedItems or a noun-keyed metric) are both counts of the SAME totals record — never a source's own
 * `total` sibling, which counts a population the hub did not see (a page of 9 out of 20 must not make "5 of 20" consistent);
 * otherwise `unbound` — NEVER CONTRADICTED, because the spec's predicate may not be the claim's (§6.7 [BC-Q3]). The named
 * superlative ranks rows only (never totals / rest / siblings, which carry the rows' metric names), and is `unbound`
 * (`aggregate-rows-cut`) when `limit` cut groups (refuse-list review G1, AGG-10/11). No stored
 * result has the aggregate shape before switch-on, so every stored fact is unchanged.
 *
 * TRUNCATION: a call stored as an 8 KB preview contributes no records, and the fact carries `sourceTruncated`. While it is
 * true, a claim that would read CONTRADICTED reads `unbound (source-truncated)` instead, with the computed value kept. A
 * preview never contradicts a claim (the quoteFidelity rule 7 precedent).
 *
 * PORT OF THE v3 PROTOTYPE (consult-ef `dc.py` + `dc1.py` + `dc3.py`, kept outside git with the private data). The regexes and
 * binding order are copied; `bindings: 'prototype-v3'` reproduces the prototype's wider rules so a measurement can prove the
 * port against its stored rows. Production uses 'anchored-only' (the default).
 */

import { reportTextLines } from './report-body';

/**
 * 2 (2026-12-11, DERIVED-CLAIMS-APPENDIX-BLIND): prose is read wherever it sits; only data fences are skipped (report-body.ts).
 * 1 (2026-12-09): fences and every "source totals" / "source block" section skipped.
 */
export const DERIVED_CLAIMS_VERSION = 2;

/** Hard cap on listed claims; the counts stay exact past it. */
export const MAX_LISTED_CLAIMS = 200;
const TEXT_CAP = 120;

export type DerivedClaimStatus = 'consistent' | 'CONTRADICTED' | 'unbound' | 'pointer';
export type DerivedClaimClass = 'group-count' | 'list-length' | 'remainder' | 'sum' | 'superlative';

export interface DerivedClaim {
  line: number;
  class: DerivedClaimClass;
  status: DerivedClaimStatus;
  /** The matched claim text (≤ 120). */
  text: string;
  /** The sentence it sits in (≤ 120). */
  sentence: string;
  /** What it was bound to (a field path, a computation) — empty when unbound / pointer. */
  basis: string;
  /** Named reason for unbound / pointer, and for a CONTRADICTED held back by truncation. */
  reason?: string;
  /** The value(s) the evidence gives, when computed. */
  computed?: number[];
  claimed?: number;
}

/** One evidence record source: a parsed service result or a platform read, labelled `<service>.<tool>`. */
export interface EvidenceSource { source: string; value: unknown }

export interface DerivedClaimsOptions {
  /** 'anchored-only' (v1, production) or 'prototype-v3' (the consult's measured rules; measurement parity only). */
  bindings?: 'anchored-only' | 'prototype-v3';
  /** Any evidence call was stored as a preview. */
  sourceTruncated?: boolean;
}

// ── grammar (copied from the prototype) ───────────────────────────────────────────────────────────────────────────

const WORDS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const WORD_VALUE = new Map(WORDS.map((w, i) => [w, i]));
const NUM = String.raw`(?:\d+(?:,\d{3})*|` + WORDS.join('|') + ')';

export function claimValue(s: string): number {
  const t = s.toLowerCase().replace(/,/g, '');
  const w = WORD_VALUE.get(t);
  return w !== undefined ? w : parseInt(t, 10);
}

/** noun in prose → [record field holding the member value, list field holding the members]. */
const NOUNS: Record<string, [string | null, string | null]> = {
  ip: ['ip', 'ips'], ips: ['ip', 'ips'], address: ['ip', 'ips'], addresses: ['ip', 'ips'],
  asn: ['asn', null], asns: ['asn', null], 'asn entries': ['asn', null],
  rule: ['rules', 'rules'], rules: ['rules', 'rules'], 'rule ids': ['rules', 'rules'],
  port: [null, 'ports'], ports: [null, 'ports'],
  path: [null, 'topPaths'], paths: [null, 'topPaths'],
  hostname: [null, 'hostnames'], hostnames: [null, 'hostnames'],
  cve: [null, 'vulns'], cves: [null, 'vulns'], vulns: [null, 'vulns'],
  country: ['country', null], countries: ['country', null],
};
const NOUN_RE_SRC = String.raw`(?:distinct |unique |observed |checkable |IPv4 |IPv6 )*(asn entries|rule ids|ips?|addresses|address|asns?|rules?|ports?|paths?|hostnames?|cves?|vulns|countries|country)\b`;
const ANCHOR_RE = /\b[0-9a-f]{32}\b|\b[0-9a-f]{6,}\.\.\.|\b(?:\d{1,3}\.){3}\d{1,3}\b|\bAS\d+\b|[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){4,7}/gi;
const SUP_RE = /\b(highest|lowest|most|least|largest|smallest|biggest|fewest|top|maximum|minimum)\b/gi;
const HIGH_WORDS = new Set(['highest', 'most', 'largest', 'biggest', 'top', 'maximum']);

const CLASSES: Array<[DerivedClaimClass, RegExp]> = [
  ['remainder', new RegExp(String.raw`\b(?:the )?(?:other|remaining|rest of the)\s+\x60?(${NUM})\x60?`, 'gi')],
  ['list-length', new RegExp(String.raw`\b(${NUM})-(port|ip|path|rule|asn|host)\b`, 'gi')],
  ['group-count', new RegExp(String.raw`(?<![\w.:/-])(?<!other )(?<!remaining )(?<!remaining \x60)\x60?(${NUM})\x60?\s+` + NOUN_RE_SRC, 'gi')],
  ['sum', /\b(?:total|combined|together|altogether|in all|sum)\b/gi],
  ['superlative', SUP_RE],
];

const FIELD_KEYS: Record<string, string> = {
  ip: 'ips?$|distinctips|ipv4ips|ipv6ips|listedips|notlistedips|ipsoutside', asn: 'asn', rules: 'distinctrules|rules',
  paths: 'distinctpaths|paths', ports: 'ports', hostnames: 'hostnames', vulns: 'vulns', country: 'countr',
};
const COMPAT: Record<string, Set<string>> = {
  ip: new Set(['rule', 'asn']), asn: new Set(['rule']), country: new Set(['rule', 'asn']), rules: new Set(['ip', 'asn']),
  ports: new Set(['ip']), paths: new Set(['ip', 'rule']), hostnames: new Set(['ip']), vulns: new Set(['ip']),
};

function nounEntry(noun: string): [string | null, string | null] {
  return NOUNS[noun.toLowerCase()] ?? [null, null];
}
function nkey(noun: string): string | null {
  const [f, l] = nounEntry(noun);
  if (l) return ({ ips: 'ip', topPaths: 'paths' } as Record<string, string>)[l] ?? l;
  return f;
}
function anchorKind(a: string): 'ip' | 'asn' | 'rule' {
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(a) || a.includes(':')) return 'ip';
  if (a.toUpperCase().startsWith('AS')) return 'asn';
  return 'rule';
}

// ── evidence walk ─────────────────────────────────────────────────────────────────────────────────────────────────

type Rec = { path: string[]; d: Record<string, unknown> };
/** One evidence source after the aggregate split: its records, and (aggregate bodies only) its population-level records. */
type Ev = { source: string; recs: Rec[]; population?: { totals: Rec[]; siblings: Rec[]; rest: Rec[] } };

/** Is this parsed value a hub aggregate body? Strict: `{ aggregate: { rows: [], totals: {} … }, _aggregate: { specVersion } }`. */
export function isAggregateBody(v: unknown): v is { aggregate: Record<string, unknown>; _aggregate: Record<string, unknown> } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const a = o.aggregate as Record<string, unknown> | undefined;
  const m = o._aggregate as Record<string, unknown> | undefined;
  return !!a && typeof a === 'object' && !Array.isArray(a) && Array.isArray(a.rows) && !!a.totals && typeof a.totals === 'object'
    && !!m && typeof m === 'object' && typeof m.specVersion === 'number';
}

/** The evidence of one source: an aggregate body loses `_aggregate` and names its population records; anything else as before. */
export function evidenceOf(source: string, value: unknown): Ev {
  if (!isAggregateBody(value)) return { source, recs: records(value) };
  const agg = value.aggregate;
  const recs = records({ aggregate: agg }); // `_aggregate` is not walked: it is never evidence (BC-F9)
  const pick = (key: string) => recs.filter((r) => r.d === agg[key]);
  return { source, recs, population: { totals: pick('totals'), siblings: pick('siblings'), rest: pick('rest') } };
}

/** Every object in a parsed value, with its key path (array indices recorded as '[]') — the population unit. */
export function records(o: unknown, path: string[] = [], out: Rec[] = []): Rec[] {
  if (Array.isArray(o)) { for (const v of o) records(v, [...path, '[]'], out); return out; }
  if (o && typeof o === 'object') {
    const d = o as Record<string, unknown>;
    out.push({ path, d });
    for (const [k, v] of Object.entries(d)) records(v, [...path, k], out);
  }
  return out;
}

function str(x: unknown): string {
  return x === null ? 'None' : String(x);
}
function scalars(d: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const v of Object.values(d)) {
    if (Array.isArray(v)) {
      if (v.every((x) => !(x && typeof x === 'object'))) for (const x of v) out.push(str(x));
    } else if (!(v && typeof v === 'object')) out.push(str(v));
  }
  return out;
}
function hit(d: Record<string, unknown>, anchor: string): boolean {
  for (const x of scalars(d)) {
    if (x === anchor || (anchor.length >= 6 && x.startsWith(anchor))
      || (anchor.toUpperCase().startsWith('AS') && x === anchor.slice(2))
      || x.startsWith(anchor + ' ') || x.startsWith(anchor.toUpperCase() + ' ')) return true;
  }
  return false;
}
/**
 * The anchor is one part of a pipe-joined key (`AS396982|firewallManaged|9ce4e284...`): the count belongs to the key (a
 * cluster), not to the one anchor the nearest-anchor rule picks. Measured 2026-12-09: 5 of 5 false contradictions on the
 * approved run 3 Harvester were this shape, a 6th binding false positive the Writer-only prototype never met. v1 names it.
 */
function isCompositeAnchor(s: string, at: number, anchor: string): boolean {
  let a = at; let b = at + anchor.length;
  while (a > 0 && !/\s/.test(s[a - 1])) a--;
  while (b < s.length && !/\s/.test(s[b])) b++;
  const token = s.slice(a, b);
  if (!token.includes('|')) return false;
  let others = 0;
  for (const m of token.matchAll(ANCHOR_RE)) if (m[0].replace(/\.\.\.$/, '') !== anchor) others++;
  return others > 0;
}

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

function quotedField(ev: Ev[], n: number, noun: string, anchor: string | null): string | null {
  const key = FIELD_KEYS[nkey(noun) ?? ''];
  const kre = new RegExp(key ?? '^$', 'i');
  for (const { source, recs, population } of ev) {
    const popRecs = population ? new Set([...population.totals, ...population.rest, ...population.siblings].map((r) => r.d)) : null;
    for (const { path, d } of recs) {
      if (anchor) { if (!hit(d, anchor)) continue; }
      // population-level records only (an aggregate body's totals / rest / siblings ARE population-level, S4b)
      else if (!(popRecs && popRecs.has(d)) && (path.filter((p) => p !== '[]').length > 1 || path.includes('[]'))) continue;
      for (const [k, x] of Object.entries(d)) {
        if (kre.test(k) && ((isInt(x) && x === n) || (Array.isArray(x) && x.length === n))) {
          return `${source}:${path.join('/') || '.'}.${k}`;
        }
      }
    }
  }
  return null;
}

function computedCounts(ev: Ev[], anchor: string, noun: string): Map<number, string[]> {
  const [field, lst] = nounEntry(noun);
  const got = new Map<number, string[]>();
  const add = (k: number, how: string) => { const a = got.get(k) ?? []; a.push(how); got.set(k, a); };
  for (const { source, recs } of ev) {
    for (const { path, d } of recs) {
      if (!hit(d, anchor)) continue;
      if (lst && Array.isArray(d[lst])) add((d[lst] as unknown[]).length, `${source}:${path.join('/')}.${lst} len`);
    }
    if (field) {
      const vals = new Set<string>();
      for (const { d } of recs) {
        if (hit(d, anchor) && field in d && !(d[field] && typeof d[field] === 'object' && !Array.isArray(d[field]))) {
          if (Array.isArray(d[field])) continue;
          vals.add(str(d[field]));
        }
      }
      if (vals.size) add(vals.size, `${source}: distinct ${field} over records carrying ${anchor}`);
    }
  }
  return got;
}

// ── report walk ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Prose sentences with line numbers. v2 (DERIVED-CLAIMS-APPENDIX-BLIND, 2026-12-11): only DATA fences are skipped
 * (report-body.ts — the rule shared with reportNumbers). Prose under a "Source totals" / "SOURCE BLOCK" heading and inside a
 * non-data fence IS read: v1 skipped both, and run 3's false release sat in exactly that place.
 */
export function proseSentences(md: string): Array<{ line: number; s: string }> {
  const out: Array<{ line: number; s: string }> = [];
  for (const { line, text } of reportTextLines(md)) {
    if (/^#+\s/.test(text) || !text.trim()) continue;
    for (const s of text.split(/(?<=[.;!?])\s+(?=[A-Z(*`])/)) out.push({ line, s });
  }
  return out;
}

type Check = { status: DerivedClaimStatus; basis: string; reason?: string; computed?: number[]; claimed?: number };

/** A superlative scoped to a sub-population ("in its cluster", "of any non-dominant IP") — ranked over the whole key it is a
 *  false contradiction (binding false positive 1 of the consult). v1 names it instead of ranking it. */
const LOCAL_SCOPE = /\b(in its|within its|of any non|among the|in this cluster|in that cluster)\b/i;

function supNamed(ev: Ev[], s: string, m: RegExpExecArray, v3: boolean): Check | null {
  const word = m[1].toLowerCase(); const hi = HIGH_WORDS.has(word);
  if (!v3) {
    // The superlative's OWN clause (comma / semicolon / dash delimited), whole: a scope word in a neighbouring clause belongs
    // to a different superlative (replication 2 L85: "the lowest event count in its cluster, it carries the highest … batch").
    for (const c of s.matchAll(/[^,;—]+/g)) {
      if (c.index! <= m.index && m.index < c.index! + c[0].length && LOCAL_SCOPE.test(c[0])) {
        return { status: 'unbound', basis: '', reason: 'scoped-superlative' };
      }
    }
  }
  let win: string | null = null;
  for (const c of s.matchAll(/[^,;—]+/g)) {
    if (c.index! <= m.index && m.index < c.index! + c[0].length) { win = s.slice(m.index, c.index! + c[0].length); break; }
  }
  if (win === null) win = s.slice(m.index, m.index + m[0].length + 120);
  const f = /`(\w+)(?::\s*(\d+))?`/.exec(win);
  if (!f) return null;
  const key = f[1];
  const paren = [...win.matchAll(/\((\d+)\)/g)].map((x) => parseInt(x[1], 10));
  const vals = paren.length ? paren : (f[2] ? [parseInt(f[2], 10)] : []);
  if (!vals.length) return null;
  let rank = 1;
  const o2 = /\b(2nd|3rd|second|third)\b/i.exec(s.slice(Math.max(0, m.index - 40), m.index + m[0].length));
  if (o2) rank = ({ '2nd': 2, '3rd': 3, second: 2, third: 3 } as Record<string, number>)[o2[1].toLowerCase()];
  // S4b (execution-facts refuse-list review G1, 2026-12-10): an aggregate body's totals / rest / siblings are POPULATION-level
  // records — `totals.<metric>` is the sum over every group under the SAME name as the rows' metric, so ranking it made the sum
  // the "highest" (a false CONTRADICTED). They are never ranked. And when `limit` cut groups (`rest.restGroups > 0`) the kept rows
  // are not the population: a rank over them is not a rank over the key, so a key the cut rows carry is unbound, never decided.
  const pop: number[] = [];
  for (const { recs, population } of ev) {
    const popRecs = population ? new Set([...population.totals, ...population.rest, ...population.siblings].map((r) => r.d)) : null;
    let ranked = false;
    for (const { d } of recs) {
      if (popRecs && popRecs.has(d)) continue;
      if (key in d && isInt(d[key])) { pop.push(d[key] as number); ranked = true; }
    }
    const restGroups = population?.rest[0]?.d.restGroups;
    if (ranked && isInt(restGroups) && restGroups > 0) {
      return { status: 'unbound', basis: '', reason: 'aggregate-rows-cut', claimed: vals[0] };
    }
  }
  if (pop.length < 3) return { status: 'unbound', basis: '', reason: 'named-field-population-too-small', claimed: vals[0] };
  const order = [...pop].sort((a, b) => (hi ? b - a : a - b));
  const want = order[rank - 1];
  const v = vals[0];
  const basis = `\`${key}\` rank ${rank} ${hi ? 'max' : 'min'} over n=${pop.length}`;
  return v === want
    ? { status: 'consistent', basis, computed: [want], claimed: v }
    : { status: 'CONTRADICTED', basis, computed: [want], claimed: v };
}

/**
 * S4b — `N of M <noun>` against an aggregate body's totals (only reached when the evidence holds one). M and N must both be counts
 * of the SAME totals record (M: inputItems, matchedItems or a noun-keyed metric; N: matchedItems or a noun-keyed metric). A source
 * `total` sibling is never M (it counts what the hub did not see). `consistent` or `unbound` — never CONTRADICTED (§6.7).
 */
function aggregateOfCheck(ev: Ev[], pre: string, mVal: number, noun: string): Check {
  const nm = new RegExp(String.raw`\x60?(${NUM})\x60?\s+of\s+(?:the\s+)?\x60?$`, 'i').exec(pre);
  if (!nm) return { status: 'unbound', basis: '', reason: 'aggregate-of-without-a-count', claimed: mVal };
  const nVal = claimValue(nm[1]);
  const kre = new RegExp(FIELD_KEYS[nkey(noun) ?? ''] ?? '^$', 'i');
  const ints = (d: Record<string, unknown>, keyOk: (k: string) => boolean) => Object.entries(d).filter(([k, x]) => isInt(x) && keyOk(k)) as Array<[string, number]>;
  let mFound = false;
  for (const e of ev) {
    if (!e.population) continue;
    for (const t of e.population.totals) {
      const mKeys = ints(t.d, (k) => k === 'inputItems' || k === 'matchedItems' || kre.test(k)).filter(([, x]) => x === mVal);
      if (!mKeys.length) continue;
      mFound = true;
      for (const [mKey] of mKeys) {
        const nHit = ints(t.d, (k) => k !== mKey && (k === 'matchedItems' || kre.test(k))).find(([, x]) => x === nVal);
        if (nHit) return { status: 'consistent', basis: `${e.source}: aggregate totals.${nHit[0]} of totals.${mKey}`, claimed: nVal };
      }
    }
  }
  return { status: 'unbound', basis: '', reason: mFound ? 'aggregate-of-count-not-a-totals-field' : 'aggregate-of-total-not-a-population-count', claimed: nVal };
}

function checkCount(ev: Ev[], s: string, cls: DerivedClaimClass, m: RegExpExecArray, v3: boolean): Check {
  const n = claimValue(m[1]);
  let noun: string | null = cls === 'remainder' ? null : m[2];
  if (cls === 'remainder') {
    const nm = new RegExp(NOUN_RE_SRC, 'i').exec(s.slice(m.index + m[0].length, m.index + m[0].length + 40));
    noun = nm ? nm[1] : null;
  }
  if (!noun) return { status: 'unbound', basis: '', reason: 'no-noun', claimed: n };
  const pre = s.slice(0, m.index);
  if (cls === 'remainder') {
    if (!v3) return { status: 'pointer', basis: '', reason: 'remainder-set-difference-not-checked', claimed: n };
    const q = quotedField(ev, n, noun, null);
    return q ? { status: 'consistent', basis: 'population ' + q, claimed: n }
      : { status: 'unbound', basis: '', reason: 'remainder-no-population-field', claimed: n };
  }
  if (/\bof\s+(?:the\s+)?`?$/.test(pre)) {
    if (ev.some((e) => e.population)) return aggregateOfCheck(ev, pre, n, noun); // S4b: only with an aggregate body
    if (!v3) return { status: 'pointer', basis: '', reason: 'population-total-not-checked', claimed: n };
    const q = quotedField(ev, n, noun, null);
    return q ? { status: 'consistent', basis: 'total ' + q, claimed: n }
      : { status: 'unbound', basis: '', reason: 'population-total-not-a-field', claimed: n };
  }
  const nk = nkey(noun);
  const ancs: Array<[number, string]> = [];
  for (const am of s.matchAll(ANCHOR_RE)) {
    const t = am[0].endsWith('...') ? am[0].slice(0, -3) : am[0];
    if ((COMPAT[nk ?? ''] ?? new Set()).has(anchorKind(t))) ancs.push([am.index!, t]);
  }
  const before = ancs.filter((a) => a[0] < m.index);
  const anc = before.length ? before[before.length - 1] : (ancs[0] ?? null);
  if (!anc && !v3) return { status: 'unbound', basis: '', reason: 'no-compatible-anchor', claimed: n };
  if (anc && !v3 && isCompositeAnchor(s, anc[0], anc[1])) return { status: 'unbound', basis: '', reason: 'composite-anchor', claimed: n };
  const q = quotedField(ev, n, noun, anc ? anc[1] : null);
  if (q) return { status: 'consistent', basis: 'field ' + q, claimed: n };
  if (!anc) return { status: 'unbound', basis: '', reason: 'no-compatible-anchor', claimed: n };
  const got = computedCounts(ev, anc[1], noun);
  if (got.size === 0) return { status: 'unbound', basis: '', reason: 'anchor-gives-no-count', claimed: n };
  const computed = [...got.keys()].sort((a, b) => a - b);
  return { status: got.has(n) ? 'consistent' : 'CONTRADICTED', basis: `anchor ${anc[1]}: computed`, computed, claimed: n };
}

export interface DerivedClaimsFact {
  version: number;
  checked: boolean;
  reason: string;
  bindings: 'anchored-only' | 'prototype-v3';
  sourceTruncated: boolean;
  counts: { claims: number; consistent: number; contradicted: number; unbound: number; pointer: number };
  claims: DerivedClaim[];
  claimsOverflow?: number;
}

/**
 * The claims of one deliverable against parsed evidence. `checked:false` with a named reason when there is no text or no
 * evidence record; the caller names the could-not-read reasons (no Acquirer, no result) before calling.
 */
export function computeDerivedClaims(deliverable: string | null | undefined, evidence: EvidenceSource[],
  opts: DerivedClaimsOptions = {}): DerivedClaimsFact {
  const bindings = opts.bindings ?? 'anchored-only';
  const v3 = bindings === 'prototype-v3';
  const sourceTruncated = opts.sourceTruncated === true;
  const empty = (reason: string): DerivedClaimsFact => ({
    version: DERIVED_CLAIMS_VERSION, checked: false, reason, bindings, sourceTruncated,
    counts: { claims: 0, consistent: 0, contradicted: 0, unbound: 0, pointer: 0 }, claims: [],
  });
  if (typeof deliverable !== 'string' || !deliverable.trim()) return empty('no-deliverable');
  const ev = evidence.map((e) => evidenceOf(e.source, e.value)).filter((e) => e.recs.length > 0);
  if (ev.length === 0) return empty('no-evidence-records');

  const all: DerivedClaim[] = [];
  for (const { line, s } of proseSentences(deliverable)) {
    for (const [cls, rx] of CLASSES) {
      rx.lastIndex = 0;
      for (const m of s.matchAll(rx)) {
        let c: Check;
        if (cls === 'superlative') {
          c = supNamed(ev, s, m, v3) ?? { status: 'pointer', basis: '', reason: 'superlative-no-named-field' };
        } else if (cls === 'sum') {
          c = { status: 'pointer', basis: '', reason: 'sum-not-checked' };
        } else {
          c = checkCount(ev, s, cls, m, v3);
        }
        if (c.status === 'CONTRADICTED' && sourceTruncated) c = { ...c, status: 'unbound', reason: 'source-truncated' };
        all.push({
          line, class: cls, status: c.status, text: m[0].slice(0, TEXT_CAP), sentence: s.slice(0, TEXT_CAP), basis: c.basis.slice(0, 200),
          ...(c.reason ? { reason: c.reason } : {}),
          ...(c.computed ? { computed: c.computed } : {}),
          ...(c.claimed !== undefined ? { claimed: c.claimed } : {}),
        });
      }
    }
  }
  const counts = { claims: all.length, consistent: 0, contradicted: 0, unbound: 0, pointer: 0 };
  for (const c of all) {
    if (c.status === 'consistent') counts.consistent++;
    else if (c.status === 'CONTRADICTED') counts.contradicted++;
    else if (c.status === 'unbound') counts.unbound++;
    else counts.pointer++;
  }
  return {
    version: DERIVED_CLAIMS_VERSION, checked: true, reason: all.length ? 'claims-found' : 'no-claims', bindings, sourceTruncated,
    counts, claims: all.slice(0, MAX_LISTED_CLAIMS),
    ...(all.length > MAX_LISTED_CLAIMS ? { claimsOverflow: all.length - MAX_LISTED_CLAIMS } : {}),
  };
}
