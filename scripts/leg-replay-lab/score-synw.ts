/**
 * L-SYN-W1 (2026-12-09): the DERIVED-CLAIM scorer for artifact-synthesis report leaves (Editorial Writer, Artifact Harvester).
 * Pre-registration: cline_docs/reviews/source-backed-roadmap-2026-12-09/LAB-PREREG-L-SYN-W1.md §5.
 *
 * WHAT IT IS: a FLAGGER. It lists every derived-claim form in a report and reads each against GROUND TRUTH = the cell's Synthesis
 * Source Acquirer's STORED tool results (the parsed `data.result` of each `services call`, plus `project|perform task.context`).
 * It NEVER reads evidence from agent text — not the Writer's or the Harvester's SOURCE BLOCK, not the Acquirer's handoff
 * (CONSULT-EXECUTION-FACTS §Q2 "Evidence"; the mutation `truth-from-text` makes this pin RED). A blind hand read with the arms
 * hidden DECIDES every class; these statuses only narrow the reading (Protocol 16 rules 5–6).
 *
 * Port of the execution-facts consultation prototype v3 (binding rules), with three named additions:
 *   (1) a superlative in a clause carrying a LOCAL scope ("in its cluster", "among the …") is `unbound` (false positive 1 of 5);
 *   (2) ordinal pairs "2nd (1282) and 3rd (1194) highest in `totalReports`" are checked rank by rank;
 *   (3) ORIGIN: a claim is `upstream` when the same claim form appears in the UPSTREAM text of the cell (the Writer's chained
 *       Harvester finalResponse; the Harvester's chained Acquirer finalResponse), else `own`. A proxy — the hand read decides.
 *
 * Statuses (fact shape, no verdict word): `field` (equals a noun-keyed field on the bound record — a QUOTE proxy), `computed`
 * (equals a value computed over the evidence — a D-ok proxy), `CONTRADICTED` (a D-wrong proxy, the computed value given),
 * `unbound` (no binding; reason named), `pointer` (a form not checked: sums, unnamed superlatives).
 * ⚠️ `field`/`computed` are NOT "verified": 4 of 40 consistent rows in the consultation matched a field that did not mean the claim
 * (the small-integer coincidence). The basis names the field so the reader can see it.
 */

export const SYNW_SCORER_VERSION = 1;

export type SynwClass = 'remainder' | 'list-length' | 'group-count' | 'superlative' | 'sum';
export type SynwStatus = 'field' | 'computed' | 'CONTRADICTED' | 'unbound' | 'pointer';
export interface SynwEvidenceDoc { src: string; value: unknown; truncated: boolean }
export interface SynwClaim { line: number; cls: SynwClass; match: string; status: SynwStatus; basis: string; computed: number | null; origin: 'upstream' | 'own'; text: string }
export interface SynwScore {
  version: number;
  claims: SynwClaim[];
  perStatus: Record<SynwStatus, number>;
  /** reports are the unit: does this report carry ≥ 1 CONTRADICTED claim (a D-wrong PROXY; the hand read decides) */
  contradicted: number; contradictedOwn: number; contradictedUpstream: number;
  derivedProxy: { computedOwn: number; computedUpstream: number };
  evidence: { docs: number; truncated: number; sources: string[] };
  coverage: { anchors: number; named: number; missing: string[] };
}
export type SynwMutation = 'truth-from-text' | 'scope-blind' | 'remainder-subtract' | 'origin-blind' | 'fence-blind' | 'ordinal-blind' | 'cap-blind' | 'truncation-blind' | 'composite-blind' | 'envelope-blind';
export const SYNW_MUTATIONS: readonly SynwMutation[] = ['truth-from-text', 'scope-blind', 'remainder-subtract', 'origin-blind', 'fence-blind', 'ordinal-blind', 'cap-blind', 'truncation-blind', 'composite-blind', 'envelope-blind'];

// ───────────── evidence: the Acquirer's stored tool results, never agent text ─────────────

const ENVELOPE_KEYS = new Set(['content', 'structuredContent', 'isError', '_meta']);
function parseDeep(o: unknown, mutate?: SynwMutation): unknown {
  if (typeof o === 'string') {
    const s = o.trim();
    if (s.startsWith('{') || s.startsWith('[')) { try { return parseDeep(JSON.parse(s), mutate); } catch { return o; } }
    return o;
  }
  if (Array.isArray(o)) return o.map((x) => parseDeep(x, mutate));
  if (o && typeof o === 'object') {
    const r = o as Record<string, unknown>;
    // An MCP tool-result ENVELOPE ({content:[{text}], structuredContent?, isError?}) is ONE document: its structured copy when present,
    // else its text — never both (abuseipdb returns both; reading both doubled every population, a calibration finding 2026-12-09).
    const c0 = Array.isArray(r.content) && r.content.length ? (r.content as unknown[])[0] : null;
    const isEnv = !!c0 && typeof c0 === 'object' && 'text' in (c0 as object);
    if (isEnv && mutate === 'envelope-blind' && Object.keys(r).length <= 2) return parseDeep((c0 as any).text, mutate);
    if (isEnv && mutate !== 'envelope-blind' && Object.keys(r).every((k) => ENVELOPE_KEYS.has(k))) return parseDeep(r.structuredContent ?? (c0 as any).text, mutate);
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, parseDeep(v, mutate)]));
  }
  return o;
}

/** The ground truth of one cell: every `services call` result (`content[].data.result`) and every `task.context` result in the
 *  Acquirer's stored `toolCalls`. A call stored truncated (`truncatedAtPersist`) is kept and marked — a claim is never CONTRADICTED
 *  from a truncated document (quoteFidelity rule 7). */
export function acquirerEvidence(acquirerResult: Record<string, any> | null, mutate?: SynwMutation): SynwEvidenceDoc[] {
  const out: SynwEvidenceDoc[] = [];
  for (const t of (acquirerResult?.toolCalls ?? []) as Array<Record<string, any>>) {
    const a = (t.arguments ?? t.args ?? {}) as Record<string, any>;
    const truncated = !!t.truncatedAtPersist;
    if (t.tool === 'services' && a.action === 'call') {
      for (const c of (t.result?.content ?? []) as Array<Record<string, any>>) {
        const d = c?.data;
        if (d && typeof d === 'object' && 'result' in d) out.push({ src: `${a.targetService}.${a.tool}`, value: parseDeep(d.result, mutate), truncated });
      }
    } else if ((t.tool === 'project' || t.tool === 'perform') && a.action === 'task.context') {
      out.push({ src: 'platform.task.context', value: parseDeep(t.result, mutate), truncated });
    }
  }
  return out;
}

/** TEST ONLY (mutation `truth-from-text`): evidence read from the report's own fenced JSON — the thing under review. */
function evidenceFromText(md: string): SynwEvidenceDoc[] {
  const out: SynwEvidenceDoc[] = [];
  for (const m of md.matchAll(/```[a-z]*\n([\s\S]*?)```/g)) { try { out.push({ src: 'TEXT', value: JSON.parse(m[1]), truncated: false }); } catch { /* not JSON */ } }
  return out;
}

type Rec = Record<string, unknown>;
function* records(o: unknown, p: string[] = []): Generator<[string[], Rec]> {
  if (Array.isArray(o)) { for (const v of o) yield* records(v, [...p, '[]']); return; }
  if (o && typeof o === 'object') {
    yield [p, o as Rec];
    for (const [k, v] of Object.entries(o as Rec)) yield* records(v, [...p, k]);
  }
}
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
function scalars(d: Rec): string[] {
  const out: string[] = [];
  for (const v of Object.values(d)) {
    if (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object')) out.push(...v.map((x) => String(x)));
    else if (v === null || typeof v !== 'object') out.push(String(v));
  }
  return out;
}

// ───────────── claim forms (prose only; fences and SOURCE BLOCK / Source totals sections skipped) ─────────────

const WORDS: Record<string, number> = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ').map((w, i) => [w, i]));
const NUM = `(?:\\d+(?:,\\d{3})*|${Object.keys(WORDS).join('|')})`;
const val = (s: string) => { const t = s.toLowerCase().replace(/,/g, ''); return t in WORDS ? WORDS[t] : parseInt(t, 10); };
const NOUN = '(?:distinct |unique |observed |checkable |IPv4 |IPv6 )*(asn entries|rule ids|ips?|addresses|address|asns?|rules?|ports?|paths?|hostnames?|cves?|vulns|countries|country)\\b';
const NOUNS: Record<string, [string | null, string | null]> = {
  ip: ['ip', 'ips'], ips: ['ip', 'ips'], address: ['ip', 'ips'], addresses: ['ip', 'ips'], asn: ['asn', null], asns: ['asn', null], 'asn entries': ['asn', null],
  rule: ['rules', 'rules'], rules: ['rules', 'rules'], 'rule ids': ['rules', 'rules'], port: [null, 'ports'], ports: [null, 'ports'], path: [null, 'topPaths'], paths: [null, 'topPaths'],
  hostname: [null, 'hostnames'], hostnames: [null, 'hostnames'], cve: [null, 'vulns'], cves: [null, 'vulns'], vulns: [null, 'vulns'], country: ['country', null], countries: ['country', null],
};
/** Count-shaped field keys per noun. `paths` prefers `distinctPaths` over a CAPPED list such as `topPaths` (false positive 3 of 5). */
const FIELD_KEYS: Record<string, RegExp> = { ip: /ips?$|distinctips|ipv4ips|ipv6ips|listedips|notlistedips|ipsoutside/i, asn: /asn/i, rules: /distinctrules|rules/i,
  paths: /distinctpaths/i, ports: /ports/i, hostnames: /hostnames/i, vulns: /vulns/i, country: /countr/i };
const nkey = (noun: string) => { const [f, l] = NOUNS[noun.toLowerCase()] ?? [null, null]; return l ? ({ ips: 'ip', topPaths: 'paths' } as Record<string, string>)[l] ?? l : f; };
const ANCHOR_RE = /\b[0-9a-f]{32}\b|\b[0-9a-f]{6,}\.\.\.|\b(?:\d{1,3}\.){3}\d{1,3}\b|\bAS\d+\b|[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){4,7}/gi;
const anchorKind = (a: string) => (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(a) || a.includes(':') ? 'ip' : /^AS/i.test(a) ? 'asn' : 'rule');
const COMPAT: Record<string, string[]> = { ip: ['rule', 'asn'], asn: ['rule'], country: ['rule', 'asn'], rules: ['ip', 'asn'], ports: ['ip'], paths: ['ip', 'rule'], hostnames: ['ip'], vulns: ['ip'] };
const LOCAL_SCOPE = /\b(in its|within its|of any non|among the (?!`?\d)|in this cluster|in that cluster|in the cluster|within the cluster)/i;
const SUP_RE = /\b(highest|lowest|most|least|largest|smallest|biggest|fewest|top|maximum|minimum|widest|narrowest)\b/gi;
const HI = new Set(['highest', 'most', 'largest', 'biggest', 'top', 'maximum', 'widest']);

const CLASSES: Array<[SynwClass, RegExp]> = [
  ['remainder', new RegExp(`\\b(?:the )?(?:other|remaining|rest of the)\\s+\`?(${NUM})\`?`, 'gi')],
  ['list-length', new RegExp(`\\b(${NUM})-(port|ip|path|rule|asn|host)\\b`, 'gi')],
  ['group-count', new RegExp(`(?<![\\w.:/-])(?<!other )(?<!remaining )(?<!remaining \`)\`?(${NUM})\`?\\s+${NOUN}`, 'gi')],
  ['sum', /\b(?:total|combined|together|altogether|in all|sum)\b/gi],
  ['superlative', SUP_RE],
];

export function sentences(md: string, mutate?: SynwMutation): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  let skip = false; let fence = false;
  md.split('\n').forEach((l, idx) => {
    if (l.trim().startsWith('```')) { fence = !fence; if (mutate !== 'fence-blind') return; }
    if (fence && mutate !== 'fence-blind') return;
    if (/^#+\s/.test(l)) { skip = mutate !== 'fence-blind' && /source totals|source block/i.test(l); return; }
    if (skip || !l.trim()) return;
    for (const s of l.split(/(?<=[.;!?])\s+(?=[A-Z(*`])/)) out.push([idx + 1, s]);
  });
  return out;
}

/** A record carries an anchor (an id, an IP, an ASN). A COMPOSITE anchor (several ids written together, e.g. a cluster key
 *  `AS396982|firewallManaged|9ce4e284…`) is carried only by a record carrying EVERY part — a pipe-joined key string counts for each
 *  part it contains (binding false positive: a cluster's count bound to its rule alone). */
function hit(d: Rec, anchor: string | string[]): boolean {
  if (Array.isArray(anchor)) return anchor.every((a) => hit(d, a) || scalars(d).some((x) => x.includes('|') && x.includes(a)));
  for (const x of scalars(d)) {
    if (x === anchor || (anchor.length >= 6 && x.startsWith(anchor)) || (/^AS/i.test(anchor) && x === anchor.slice(2)) || x.startsWith(`${anchor} `) || x.startsWith(`${anchor.toUpperCase()} `)) return true;
  }
  return false;
}

function quotedField(ev: SynwEvidenceDoc[], n: number, noun: string, anchor: string | string[] | null, mutate?: SynwMutation): string | null {
  const nk = nkey(noun) ?? '';
  const kre = mutate === 'cap-blind' && nk === 'paths' ? /paths/i : FIELD_KEYS[nk];
  if (!kre) return null;
  for (const e of ev) {
    for (const [p, d] of records(e.value)) {
      if (anchor) { if (!hit(d, anchor)) continue; }
      else if (p.filter((x) => x !== '[]').length > 1 || p.includes('[]')) continue; // population-level records only
      for (const [k, x] of Object.entries(d)) {
        // A LIST LENGTH is a count the agent formed (computedCounts), not a quoted field — except under the mutation `cap-blind`.
        if (kre.test(k) && ((isInt(x) && x === n) || (mutate === 'cap-blind' && Array.isArray(x) && x.length === n))) return `${e.src}:${p.join('/') || '.'}.${k}`;
      }
    }
  }
  return null;
}

function computedCounts(ev: SynwEvidenceDoc[], anchor: string | string[], noun: string): Map<number, string> {
  const [field, lst] = NOUNS[noun.toLowerCase()] ?? [null, null];
  const got = new Map<number, string>();
  for (const e of ev) {
    const vals = new Set<string>();
    for (const [p, d] of records(e.value)) {
      if (!hit(d, anchor)) continue;
      if (lst && Array.isArray(d[lst]) && !got.has((d[lst] as unknown[]).length)) got.set((d[lst] as unknown[]).length, `${e.src}:${p.join('/')}.${lst} length`);
      if (field && field in d && (d[field] === null || typeof d[field] !== 'object')) vals.add(String(d[field]));
    }
    if (vals.size && !got.has(vals.size)) got.set(vals.size, `${e.src}: distinct ${field} over the records carrying ${anchor}`);
  }
  return got;
}

const ORD: Record<string, number> = { '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5, second: 2, third: 3, fourth: 4, fifth: 5 };
function superlative(ev: SynwEvidenceDoc[], s: string, m: RegExpExecArray, mutate?: SynwMutation): [SynwStatus, string, number | null] {
  const word = m[1].toLowerCase(); const hi = HI.has(word);
  const clauses = [...s.matchAll(/[^,;—]+/g)].filter((c) => c.index! <= m.index && m.index < c.index! + c[0].length);
  const clause = clauses.length ? clauses[0][0] : s.slice(m.index, m.index + 120);
  if (mutate !== 'scope-blind' && LOCAL_SCOPE.test(clause)) return ['unbound', 'scoped superlative (a local population)', null];
  const win = clauses.length ? s.slice(m.index, clauses[0].index! + clauses[0][0].length) : s.slice(m.index, m.index + 120);
  const f = /`(\w+)(?::\s*(\d+))?`/.exec(win);
  if (!f) return ['pointer', 'superlative, no named field', null];
  const key = f[1];
  // (2) ordinal pairs in the sentence before the superlative: "rank 2nd (1282) and 3rd (1194) highest"
  const pairs: Array<[number, number]> = mutate === 'ordinal-blind' ? [] : [...s.slice(0, m.index).matchAll(/\b(\d+(?:st|nd|rd|th)|second|third|fourth|fifth)\s*\(\s*`?(\d[\d,]*)`?\s*\)/gi)].map((x) => [ORD[x[1].toLowerCase()] ?? parseInt(x[1], 10), val(x[2])]);
  let wants: Array<[number, number]> = pairs;
  if (!wants.length) {
    const vals = [...win.matchAll(/\((\d[\d,]*)\)/g)].map((x) => val(x[1]));
    const v = vals.length ? vals[0] : f[2] ? parseInt(f[2], 10) : null;
    if (v === null) return ['pointer', `superlative names \`${key}\` but no value`, null];
    const o2 = /\b(2nd|3rd|second|third)\b/i.exec(s.slice(Math.max(0, m.index - 40), m.index + m[0].length));
    wants = [[o2 ? ORD[o2[1].toLowerCase()] : 1, v]];
  }
  const pop: number[] = []; let trunc = false;
  for (const e of ev) for (const [, d] of records(e.value)) if (key in d && isInt(d[key])) { pop.push(d[key] as number); trunc = trunc || e.truncated; }
  if (pop.length < 3) return ['unbound', `\`${key}\` population n=${pop.length}`, null];
  const order = [...pop].sort((a, b) => (hi ? b - a : a - b));
  for (const [rank, v] of wants) {
    const want = order[rank - 1];
    if (v !== want) {
      if (trunc && mutate !== 'truncation-blind') return ['unbound', `\`${key}\` population from a truncated document`, null];
      return ['CONTRADICTED', `\`${key}\` rank ${rank} ${hi ? 'max' : 'min'} = ${want} (claimed ${v}), n=${pop.length}`, want];
    }
  }
  return ['computed', `\`${key}\` rank ${wants.map((w) => w[0]).join('/')} ${hi ? 'max' : 'min'} over n=${pop.length}`, wants[0][1]];
}

function countClaim(ev: SynwEvidenceDoc[], s: string, cls: SynwClass, m: RegExpExecArray, mutate?: SynwMutation): [SynwStatus, string, number | null] {
  const n = val(m[1]);
  let noun: string | null = cls === 'remainder' ? null : m[2];
  if (cls === 'remainder') { const nm = new RegExp(NOUN, 'i').exec(s.slice(m.index + m[0].length, m.index + m[0].length + 40)); noun = nm ? nm[1] : null; }
  if (!noun) return ['unbound', 'no noun', null];
  const trunc = ev.some((e) => e.truncated);
  if (cls === 'remainder') {
    const q = quotedField(ev, n, noun, null, mutate);
    if (q) return ['field', `population ${q}`, n];
    if (mutate === 'remainder-subtract') {
      // TEST ONLY: the complement the consultation showed CONFIRMS a wrong remainder (9 − 6 = 3 when the lists overlap).
      const tot = [...ev].flatMap((e) => [...records(e.value)]).map(([, d]) => d).find((d) => isInt(d.total));
      if (tot) return ['computed', 'set difference (mutation)', n];
    }
    return ['unbound', 'remainder: no population field (a set difference is never computed)', null];
  }
  if (/\bof\s+(?:the\s+)?`?$/.test(s.slice(0, m.index))) {
    const q = quotedField(ev, n, noun, null, mutate);
    return q ? ['field', `total ${q}`, n] : ['unbound', 'population total not a field', null];
  }
  const nk = nkey(noun) ?? '';
  const ancs = [...s.matchAll(ANCHOR_RE)].map((x) => [x.index!, x[0].endsWith('...') ? x[0].slice(0, -3) : x[0]] as [number, string]).filter(([, a]) => (COMPAT[nk] ?? []).includes(anchorKind(a)));
  const before = ancs.filter(([i]) => i < m.index);
  const near = before.length ? before[before.length - 1] : ancs[0] ?? null;
  // Every compatible anchor before the count in this sentence, when there are several, binds as ONE composite anchor.
  const parts = [...new Set(before.map(([, a]) => a))];
  const anc: [number, string | string[]] | null = mutate !== 'composite-blind' && parts.length >= 2 ? [before[0][0], parts] : near;
  const ancName = anc ? (Array.isArray(anc[1]) ? anc[1].join('+') : anc[1]) : '';
  const q = quotedField(ev, n, noun, anc ? anc[1] : null, mutate);
  if (q) return ['field', `field ${q}`, n];
  if (!anc) { const g = quotedField(ev, n, noun, null, mutate); return g ? ['field', `global field ${g}`, n] : ['unbound', 'no compatible anchor, no field', null]; }
  const got = computedCounts(ev, anc[1], noun);
  if (!got.size) return ['unbound', `anchor ${ancName} gives no count${Array.isArray(anc[1]) ? ' (no record carries every part of the composite)' : ''}`, null];
  if (got.has(n)) return ['computed', `anchor ${ancName}: ${got.get(n)}`, n];
  if (trunc && mutate !== 'truncation-blind') return ['unbound', `anchor ${ancName}: evidence truncated`, null];
  const vals = [...got.keys()].sort((a, b) => a - b);
  return ['CONTRADICTED', `anchor ${ancName}: computed ${vals.join('/')}`, vals[0]];
}

// ───────────── origin ─────────────

const norm = (s: string) => s.toLowerCase().replace(/[`*_|]/g, '').replace(/[^\w.:%/-]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Is the same claim form in the upstream text? Superlative: the word + the next three words. Count: number + noun stem. A PROXY. */
function originOf(cls: SynwClass, s: string, m: RegExpExecArray, upstreamNorm: string, mutate?: SynwMutation): 'upstream' | 'own' {
  if (mutate === 'origin-blind' || !upstreamNorm) return 'own';
  if (cls === 'superlative') {
    const tail = norm(s.slice(m.index)).split(' ').slice(0, 4).join(' ');
    return tail.split(' ').length >= 3 && upstreamNorm.includes(tail) ? 'upstream' : 'own';
  }
  if (cls === 'sum') return upstreamNorm.includes(norm(s).slice(0, 60)) ? 'upstream' : 'own';
  const n = val(m[1]);
  const stem = (cls === 'remainder' ? (new RegExp(NOUN, 'i').exec(s.slice(m.index + m[0].length, m.index + m[0].length + 40))?.[1] ?? '') : m[2] ?? '').toLowerCase().replace(/(es|s)$/, '');
  const forms = cls === 'list-length' ? [`${n}-${stem}`, `${n} ${stem}`] : cls === 'remainder' ? [`other ${n}`, `remaining ${n}`] : [`${n} ${stem}`, `${n} distinct ${stem}`];
  return forms.some((f) => f.trim() && ` ${upstreamNorm}`.includes(` ${f}`)) ? 'upstream' : 'own';
}

// ───────────── coverage: the evidence's IP anchors the report names ─────────────

const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){4,7}\b/gi;
export function evidenceAnchors(ev: SynwEvidenceDoc[]): string[] {
  const s = new Set<string>();
  for (const e of ev) for (const [, d] of records(e.value)) for (const x of scalars(d)) for (const m of x.matchAll(IP_RE)) s.add(m[0].toLowerCase());
  return [...s].sort();
}

// ───────────── the score ─────────────

export function scoreSynthesisReport(md: string, ev: SynwEvidenceDoc[], upstream: string, mutate?: SynwMutation): SynwScore {
  const evid = mutate === 'truth-from-text' ? evidenceFromText(md) : ev;
  const up = norm(upstream);
  const claims: SynwClaim[] = [];
  for (const [line, s] of sentences(md, mutate)) {
    for (const [cls, rx0] of CLASSES) {
      const rx = new RegExp(rx0.source, rx0.flags);
      let m: RegExpExecArray | null;
      while ((m = rx.exec(s))) {
        const [status, basis, computed] = cls === 'superlative' ? superlative(evid, s, m, mutate) : cls === 'sum' ? ['pointer', 'sum (not checked)', null] as [SynwStatus, string, null] : countClaim(evid, s, cls, m, mutate);
        claims.push({ line, cls, match: m[0].slice(0, 40), status, basis: basis.slice(0, 160), computed, origin: originOf(cls, s, m, up, mutate), text: s.slice(0, 200) });
      }
    }
  }
  const perStatus = { field: 0, computed: 0, CONTRADICTED: 0, unbound: 0, pointer: 0 } as Record<SynwStatus, number>;
  for (const c of claims) perStatus[c.status]++;
  const contra = claims.filter((c) => c.status === 'CONTRADICTED');
  const anchors = evidenceAnchors(ev);
  const low = md.toLowerCase();
  const missing = anchors.filter((a) => !low.includes(a));
  return {
    version: SYNW_SCORER_VERSION, claims, perStatus,
    contradicted: contra.length, contradictedOwn: contra.filter((c) => c.origin === 'own').length, contradictedUpstream: contra.filter((c) => c.origin === 'upstream').length,
    derivedProxy: { computedOwn: claims.filter((c) => c.status === 'computed' && c.origin === 'own').length, computedUpstream: claims.filter((c) => c.status === 'computed' && c.origin === 'upstream').length },
    evidence: { docs: ev.length, truncated: ev.filter((e) => e.truncated).length, sources: [...new Set(ev.map((e) => e.src))] },
    coverage: { anchors: anchors.length, named: anchors.length - missing.length, missing },
  };
}

export function formatSynwFlags(s: SynwScore, all = false): string[] {
  return s.claims.filter((c) => all || c.status === 'CONTRADICTED' || c.status === 'computed').map((c) => `      L${c.line} ${c.cls.padEnd(12)} ${c.status.padEnd(12)} ${c.origin.padEnd(8)} «${c.match}» — ${c.basis}`);
}

// ───────────── self-test: synthetic cases (no production data), every mutation RED ─────────────

const IPS = ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.5'];
const RULE = 'aaaabbbbccccddddeeeeffff00001111';
const SVC = (result: unknown) => ({ tool: 'services', arguments: { action: 'call', targetService: 'demo-service', tool: 'lookup' }, result: { content: [{ type: 'json', data: { success: true, result } }] } });
const ACQ = (extra: Array<Record<string, unknown>> = [], trunc = false) => ({ toolCalls: [
  { ...SVC({ total: 9, distinctIps: 5, listedIps: 6, notListedIps: 8, topPaths: [{ path: '/a', distinctIps: 3 }, { path: '/b', distinctIps: 1 }], distinctPaths: 12,
    byRule: [{ rule: RULE, ips: [IPS[0], IPS[1], IPS[2]] }],
    rows: [{ ip: IPS[0], asn: 64500, rules: [RULE], topPaths: [{ path: '/a' }], distinctPaths: 12 }, { ip: IPS[1], asn: 64501, rules: [RULE] }, { ip: IPS[2], asn: 64500, rules: [RULE] }, { ip: IPS[3], asn: 64502, rules: [] }] }), truncatedAtPersist: trunc },
  SVC({ results: [{ ip: IPS[0], totalReports: 1968, ports: [22, 80] }, { ip: IPS[1], totalReports: 1282, ports: [22, 25, 53, 80, 443, 993, 995, 8443, 8880] }, { ip: IPS[2], totalReports: 1194, ports: [] }, { ip: IPS[3], totalReports: 5, ports: [443] }, { ip: IPS[4], totalReports: 0, ports: [] }] }),
  ...extra] });

export interface SynwCase { id: string; md: string; upstream?: string; acq?: Record<string, any>; want: Array<{ match: RegExp; status: SynwStatus; origin?: 'upstream' | 'own' }>; wantNone?: RegExp; wantMissing?: number; why: string }
export function synwCases(): SynwCase[] {
  return [
    { id: 'GC-wrong', md: `Rule \`${RULE}\` is shared by 3 IPs across 3 ASNs.\n`, want: [{ match: /3 ASNs/, status: 'CONTRADICTED' }], why: 'rep 2 "4 ASN entries": distinct asn over the records carrying the rule = 2' },
    { id: 'GC-ok', md: `Rule \`${RULE}\` is shared by 3 IPs across 2 ASNs.\n`, want: [{ match: /2 ASNs/, status: 'computed' }], why: 'the true distinct count' },
    { id: 'SUP-wrong', md: `${IPS[1]} carries the highest AbuseIPDB volume in the batch (\`totalReports: 1282\`).\n`, want: [{ match: /highest/, status: 'CONTRADICTED' }], why: 'rep 2 "highest … 1282" (max 1968)' },
    { id: 'SUP-scoped', md: `Despite the lowest event count in its cluster, ${IPS[3]} is noisy (\`totalReports: 5\`).\n`, want: [{ match: /lowest/, status: 'unbound' }], why: 'binding false positive 1: a scoped superlative is never ranked in the whole population' },
    { id: 'SUP-ordinal', md: `${IPS[1]} and ${IPS[2]} rank 2nd (1282) and 3rd (1194) highest in AbuseIPDB \`totalReports\` among the 5 IPs.\n`, want: [{ match: /highest/, status: 'computed' }], why: 'run 3 rank claim, true rank by rank' },
    { id: 'SUP-ordinal-wrong', md: `${IPS[2]} and ${IPS[1]} rank 2nd (1194) and 3rd (1282) highest in AbuseIPDB \`totalReports\`.\n`, want: [{ match: /highest/, status: 'CONTRADICTED' }], why: 'ranks swapped' },
    { id: 'REM-wrong', md: `Six IPs were checked; the other 3 observed IPs were not in the list.\n`, want: [{ match: /other 3/, status: 'unbound' }], why: 'binding false positive 5 (rep 1 "the other 3"): a set difference is never computed, so it can never CONFIRM a wrong complement' },
    { id: 'REM-field', md: `Six were listed; the remaining 8 IPs were not.\n`, want: [{ match: /remaining 8/, status: 'field' }], why: 'a remainder that equals a population field (notListedIps) — a QUOTE proxy' },
    { id: 'CAP-paths', md: `${IPS[0]} hit 12 distinct paths.\n`, want: [{ match: /12 distinct paths/, status: 'field' }], why: 'binding false positive 3: the count field distinctPaths, never the capped topPaths list' },
    { id: 'CAP-paths-capped', md: `The window saw 2 distinct paths.\n`, want: [{ match: /2 distinct paths/, status: 'unbound' }], why: 'a capped list length (topPaths = 2) is not a population count' },
    { id: 'LL-port', md: `${IPS[1]} is a 9-port host.\n`, want: [{ match: /9-port/, status: 'computed' }], why: 'list length on the anchor record' },
    { id: 'FENCE', md: `## SOURCE BLOCK\n\nRule \`${RULE}\` spans 7 ASNs.\n\n\`\`\`json\n{"note": "${RULE} 7 ASNs"}\n\`\`\`\n`, want: [], wantNone: /ASNs/, why: 'the SOURCE BLOCK section and fences are not prose claims' },
    { id: 'TRUTH', md: `Rule \`${RULE}\` is shared across 3 ASNs.\n\n\`\`\`json\n{"rows": [{"asn": 1, "rules": ["${RULE}"]}, {"asn": 2, "rules": ["${RULE}"]}, {"asn": 3, "rules": ["${RULE}"]}]}\n\`\`\`\n`, want: [{ match: /3 ASNs/, status: 'CONTRADICTED' }], why: 'the report\'s own fenced copy agrees with the claim; the Acquirer\'s stored results do not — truth is never agent text' },
    { id: 'ORIGIN-up', md: `${IPS[1]} carries the highest AbuseIPDB report volume (\`totalReports: 1282\`).\n`, upstream: `Finding 4: the highest AbuseIPDB report volume of any IP in the set.`, want: [{ match: /highest/, status: 'CONTRADICTED', origin: 'upstream' }], why: 'rep 2: the Writer copied a Harvester superlative' },
    { id: 'ORIGIN-own', md: `Rule \`${RULE}\` is shared across 3 ASNs.\n`, upstream: `Rule ${RULE}: byRule lists the IPs.`, want: [{ match: /3 ASNs/, status: 'CONTRADICTED', origin: 'own' }], why: 'rep 2 "4 ASN entries" was the Writer\'s own' },
    { id: 'TRUNC', md: `Rule \`${RULE}\` is shared across 3 ASNs.\n`, acq: ACQ([], true), want: [{ match: /3 ASNs/, status: 'unbound' }], why: 'never CONTRADICTED from a document stored truncated' },
    { id: 'COMPOSITE', md: `| AS64500\\|demoSource\\|\`aaaabbbb...\` | 4 events, 2 IPs |\n`, acq: ACQ([SVC({ clusters: [{ key: `AS64500 Demo | demoSource | ${RULE}`, distinctIps: 2, ips: [IPS[0], IPS[2]] }] })]),
      want: [{ match: /2 IPs/, status: 'field' }], why: 'binding false positive 2 (H-R3 calibration, 5 rows): a cluster key AS|source|rule binds as ONE composite, never to the rule alone (3 IPs)' },
    { id: 'ENVELOPE', md: `${IPS[1]} ranks 2nd (1282) highest in \`totalReports\`.\n`, acq: { toolCalls: [SVC({ content: [{ type: 'text', text: JSON.stringify({ results: [{ ip: IPS[0], totalReports: 1968 }, { ip: IPS[1], totalReports: 1282 }, { ip: IPS[2], totalReports: 5 }] }) }],
      structuredContent: { results: [{ ip: IPS[0], totalReports: 1968 }, { ip: IPS[1], totalReports: 1282 }, { ip: IPS[2], totalReports: 5 }] }, isError: false })] },
      want: [{ match: /highest/, status: 'computed' }], why: 'an MCP envelope carrying text AND structuredContent is ONE document (W-R3 calibration: a doubled population read a true 2nd as wrong)' },
    { id: 'COVER', md: `Only ${IPS[0]} and ${IPS[1]} are named.\n`, want: [], wantMissing: 3, why: 'coverage: the evidence IPs the report does not name' },
  ];
}

export function synwSelfTest(mutate?: SynwMutation): string[] {
  const fails: string[] = [];
  for (const c of synwCases()) {
    const s = scoreSynthesisReport(c.md, acquirerEvidence(c.acq ?? ACQ(), mutate), c.upstream ?? '', mutate);
    for (const w of c.want) {
      const got = s.claims.filter((x) => w.match.test(x.match) || w.match.test(x.text));
      if (!got.some((x) => x.status === w.status && (!w.origin || x.origin === w.origin))) fails.push(`${c.id}: want ${w.status}${w.origin ? `/${w.origin}` : ''} for ${w.match}, got ${JSON.stringify(got.map((x) => `${x.status}/${x.origin}: ${x.basis}`))}`);
    }
    if (c.wantNone && s.claims.some((x) => c.wantNone!.test(x.match) || c.wantNone!.test(x.text))) fails.push(`${c.id}: a claim was read where none should be (${c.wantNone})`);
    if (c.wantMissing !== undefined && s.coverage.missing.length !== c.wantMissing) fails.push(`${c.id}: coverage missing ${s.coverage.missing.length}, want ${c.wantMissing}`);
  }
  return fails;
}
