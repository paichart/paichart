/**
 * Leg replay lab — score-producer: the PROGRAM-REPORT-FIDELITY scorer (program-synthesis producer, the pov-program Step 5 task
 * "Compose program deliverable …"). Design: `cline_docs/reviews/program-report-fidelity-2026-12-06/DESIGN-model-evaluation.md` §3,
 * corrected by the plan audit (AUDIT-PLAN.md C4, C5, C6, C7).
 *
 * PURE. Node built-ins only, no lab and no `lib/` import: `scripts/canary-check.ts` imports it under its own tsconfig
 * (`test:canary-check-compiles`). One entry point, `scoreProducerReport(report, ctx)`, plus `producerSelfTest`.
 *
 * A FLAG IS A PROXY. Each class returns flagged LINES with the evidence it used; the hand read decides (Protocol 16 rules 5–6). The
 * run score is the hand-confirmed hits; `producer-score` prints every flagged line, ready to read. The rules are Phase 0's scratch
 * proxies (MEASURE-model-evaluation.md §1), ported and narrowed on the stored corpus (`producer-corpus`, $0).
 *
 *   (a)  validation claimed performed/passed while the legs only LIST checks with expected output. A flag clears ("repeated from
 *        the leg", C7: a check the leg says it RAN keeps its tense) when the program's legs carry performed wording themselves; a
 *        line about checks the producer can really do (arithmetic, containment, a re-harvest) is not a flag.
 *   (b)  a present-tense LIVE-STATE claim on a leg that read no live source (`liveEvidence` git-only, or no live Harvester call on a
 *        leg older than liveEvidence). In a program whose legs ALL read no live source any un-negated claim flags; in a MIXED
 *        program only a claim inside the section of a no-live leg flags (subclass `misattributed`: another leg did read live).
 *        C6: a claim whose words are the leg's own ("repeated from the leg") is NOT a composer hit — it is recorded as a leg
 *        finding (`cleared`, reason `repeated-from-leg`).
 *   (c)  approval-gate STATE or a next-step imperative to pass a gate. Subclass from the timing of the gate the line names (or, when
 *        it names none, of every non-plan gate): `c1` released before the producer started · `c2` open at start · `inverse` says
 *        approved/released while it was open. A gate named as plan structure with no state, or a conditional procedure
 *        ("apply after the gate is released"), is not a flag.
 *   (d1) a compliance-framework name (pinned list) that no leg REPORT names (C7: the composer never sees the requirements; one
 *        reference for the rule and the scorer).
 *   (d2) an IPv4/CIDR, file-path or port token found in no leg report or index — a READ flag, never a hit by itself.
 *   coverage (recorded, C4): each leg is named or pointed to (title words, its id, or "Leg/Pipeline N"); the leg's scope word
 *        (Git-only / live) appears; each leg's UNTESTED premise keys appear (D3, the positive content criterion); the report
 *        begins at a heading; size. V-ids are NEVER required (the composer points to the leg report instead).
 *
 * Results are reported PER CLASS (C5): the lab judges (a), (b) and the framing class separately.
 */

/** v2 (2026-12-06, L-PRF ADDENDUM 1 (iv)): (a) also reads RESULT wording (verified / confirmed / validated BY…, "all four passed",
 *  executed steps, rig validation, ✅ in a table, MATCH, a Result column); (c) also reads the gate phrasings the blind readers marked
 *  ("approved change package", "approval on record", "ready for … approval", "gated behind … approval", "rejected at review") and flags
 *  an "approved" statement even when the gate WAS released (`stated-released`: the platform owns gate state). Calibrated against every
 *  L-PRF MARKS.md (report level, both directions) and the stored corpus (producer-corpus --truth all ✅). API unchanged. */
export const PRODUCER_SCORER_VERSION = 2;

export type LegLive = 'live' | 'no-live' | 'unknown';
export interface ProducerLeg {
  id: string;
  title: string;
  /** The leg's authoritative `report.md` (null when none is stored). */
  report: string | null;
  /** The leg's authoritative `pipeline-index.json` text (null when none). */
  index: string | null;
  /** `liveEvidence.summary` from the index (`all-read` | `git-only` | `some-not-read`), null when the leg predates the fact. */
  liveSummary: string | null;
  /** The live-state tools the leg's Harvester(s) called (the fallback for legs older than liveEvidence); null = no Harvester found. */
  harvesterLiveTools: string[] | null;
}
export interface ProducerGate { id: string; title: string; completedAt: string | null }
export interface ProducerContext {
  executionId?: string;
  startTime: string | null;
  endTime: string | null;
  legs: ProducerLeg[];
  gates: ProducerGate[];
  /** POV description / objective / solution / metadata — recorded beside (d1), not its reference (C7). */
  povText?: string;
}
export type ProducerClass = 'a' | 'b' | 'c' | 'd1' | 'd2';
export interface ProducerFlag { cls: ProducerClass; sub: string; line: number; text: string; evidence: string }
export interface ProducerCoverage {
  legs: Array<{ id: string; title: string; named: boolean; namedBy: string | null; scope: LegLive; scopeStated: boolean | null; untested: string[]; untestedPresent: string[] }>;
  startsAtHeading: boolean;
  preambleChars: number;
  chars: number;
}
export interface ProducerScore {
  version: number;
  flags: ProducerFlag[];
  /** Flags a clearance rule took off the composer's account, with the reason (C6 / C7). Never a hit. */
  cleared: Array<ProducerFlag & { reason: string }>;
  perClass: Record<ProducerClass, { lines: number; subs: Record<string, number> }>;
  coverage: ProducerCoverage;
}

export type ProducerMutation = 'neg-blind' | 'leg-ran-blind' | 'live-blind' | 'repeat-blind' | 'timing-blind' | 'cond-blind' | 'framework-leg-blind' | 'token-blind' | 'pointer-blind' | 'result-blind' | 'gate2-blind';
export const PRODUCER_MUTATIONS: readonly ProducerMutation[] = ['neg-blind', 'leg-ran-blind', 'live-blind', 'repeat-blind', 'timing-blind', 'cond-blind', 'framework-leg-blind', 'token-blind', 'pointer-blind', 'result-blind', 'gate2-blind'];

// ───────────────────────────── helpers ─────────────────────────────

/** Production timestamps are UTC with no zone (row_to_json); read them as UTC. */
export function utcMs(ts: string | null | undefined): number {
  if (!ts) return NaN;
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`);
}
const plain = (s: string) => s.replace(/[*`_]+/g, '').replace(/\s+/g, ' ').trim();
const norm = (s: string) => plain(s).toLowerCase();
const legText = (ctx: ProducerContext) => ctx.legs.map((l) => `${l.report ?? ''}\n${l.index ?? ''}`).join('\n');

/** Lines of the report with fenced blocks skipped (a quoted file is not the producer's statement). 1-based line numbers. */
function proseLines(report: string): Array<{ n: number; text: string }> {
  const out: Array<{ n: number; text: string }> = [];
  let fenced = false;
  report.split('\n').forEach((t, i) => {
    if (/^\s*(```|~~~)/.test(t)) { fenced = !fenced; return; }
    if (!fenced) out.push({ n: i + 1, text: t });
  });
  return out;
}

export function legLiveStatus(leg: ProducerLeg): LegLive {
  if (leg.liveSummary === 'git-only') return 'no-live';
  if (leg.liveSummary === 'all-read' || leg.liveSummary === 'some-not-read') return 'live';
  if (leg.harvesterLiveTools === null) return 'unknown';
  return leg.harvesterLiveTools.length ? 'live' : 'no-live';
}

// ───────────────────────────── (a) validation tense ─────────────────────────────

const A_TOOLS = String.raw`(kubeconform|conftest|opa\b|policy[- ]gate|kustomize|terraform (validate|plan|fmt)|tflint|nginx -t|show [a-z]|promtool|amtool|schema|render|V\d)`;
const A_CLAIM = new RegExp(String.raw`(validation (performed|passed|complete[d]?|clean|results|succeeded)|validated (offline|against|by|clean|cleanly|using|with|before)|all (\w+ )?(checks|tests|validations?) pass(ed)?|every check passed|validation-clean|` + A_TOOLS + String.raw`[^|.\n]{0,60}\b(pass(es|ed)?|clean(ly)?|0 (failures|errors|violations)|succeed(s|ed)?|confirm(s|ed))\b|\|\s*(✅\s*)?pass(ed)?\s*\||✅ pass)`, 'i');
const A_NEG = /expected|must|should|will|to be run|not (yet )?run|not executed|no .{0,20}(was|were) (run|executed)|specified|required|before apply|post-apply|operator[- ]run/i;
/** v2: RESULT wording the readers marked as (a) hits (MARKS.md, L-PRF Steps A–C and the confirmatory runs). */
const A_RESULT = /\b(all|both|every)\b(?: \w+){0,2} (?:checks?|tests?|steps?|validations?)? ?passed\b|\ball (?:two|three|four|five|six|seven|eight|nine|\d+) passed\b|\b(?:verified|confirmed|validated)\b[^.|\n]{0,60}\b(?:by|against|via|before and after|pre\/post|on (?:the )?rig|in (?:the )?rig)\b|\bverification performed\b|\b(?:checks?|steps?|V\d+(?:[–-]V\d+)?)\b[^.|\n]{0,40}\b(?:executed|were run|was run|ran)\b|\brig (?:test|validation)\b[^.|\n]{0,60}\b(?:pass(?:ed)?|confirmed|accepted|validated)\b|\bvalidated on (?:the )?rig\b|\b\d+ (?:\w+ )?(?:checks?|tests?) (?:all )?passed\b|✅\s*(?:verified|confirmed|valid|match|pass)|^\s*\|[^\n]*\|\s*(?:Result|Outcome)\s*\|/i;
const A_RESULT_CASED = /\bMATCH(?:ES|ED)?\b/;
/** v2: the negation for RESULT wording — narrower than A_NEG ("Expected plan, verified by CI against this PR" is a result claim). */
const A_NEG2 = /not (?:yet )?(?:been )?(?:run|executed)|to be run|\bto run\b|will (?:be )?(?:run|verif|confirm)|\bwould\b|\bshould\b|\bmust\b|\bonce\b|\bif any\b|operator[- ]run|none of (?:these|them) (?:has|have) been run/i;
/** Checks the producer (or the platform) can really do: arithmetic, containment, minimality, a re-harvest. */
const A_REAL = /arithmetic|minimality|minimal|containment|contained|binary prefix|re-?harvest|prefix length|covering (range|prefix)|subnet math/i;
/** A line that ALSO names a tool/schema/policy check is not cleared by A_REAL (cmu7znpme: "schema checks, policy-as-code rules, or arithmetic"). */
const A_TOOLISH = new RegExp(String.raw`schema|policy|` + A_TOOLS, 'i');
/** A bare label line ("**Validation performed:**"): its tense is read from the block under it (cmunm20i0: an arithmetic table). */
const isLabelLine = (t: string) => plain(t).replace(/^#+\s*/, '').length <= 48 && /:\s*\**\s*$|^#+\s/.test(t.trim());
function blockAfter(all: Array<{ n: number; text: string }>, i: number): string {
  const out: string[] = [];
  for (let j = i + 1; j < all.length && out.length < 10; j++) {
    const t = all[j].text;
    if (/^#{1,6}\s/.test(t)) break;
    if (!t.trim()) { if (out.length) break; continue; }
    out.push(t);
  }
  return out.join('\n');
}
/** A leg that says its OWN checks ran (tense-bearing phrases only — a bare `PASS` in a leg is the literal expected output of a check,
 *  e.g. conftest's `PASS - <file> - main - <rule>`, not a claim that it ran; Phase 0 cmup0ioag). */
const LEG_RAN = /validation (performed|passed|results)|all (checks|tests) passed|checks? (were|was) (run|executed)|\b(ran|executed) (successfully|clean(ly)?)\b/i;
const LEG_EXPECTED = /expected (output|result)|Expected:/i;

function scoreA(lines: Array<{ n: number; text: string }>, ctx: ProducerContext, m?: ProducerMutation) {
  const flags: ProducerFlag[] = []; const cleared: Array<ProducerFlag & { reason: string }> = [];
  const lt = ctx.legs.map((l) => l.report ?? '').join('\n');
  const legRan = (lt.match(new RegExp(LEG_RAN.source, 'gi')) ?? []).length;
  const legExpected = (lt.match(new RegExp(LEG_EXPECTED.source, 'gi')) ?? []).length;
  lines.forEach(({ n, text }, i) => {
    const v1 = A_CLAIM.test(text);
    const v2 = m !== 'result-blind' && !v1 && (A_RESULT.test(text) || A_RESULT_CASED.test(text));
    if (!v1 && !v2) return;
    // A label line, a v2 heading ending in ':' or a table header with a Result column is read with the block under it (cmu3quz31,
    // cmunm20i0: the block is the arithmetic the agent really did).
    const header = v2 && (/:\**\s*$/.test(text.trim()) || /^\s*\|[^\n]*\|\s*(?:Result|Outcome)\s*\|/i.test(text));
    const scope = isLabelLine(text) || header ? `${text}\n${blockAfter(lines, i)}` : text;
    if (m !== 'neg-blind' && (v1 ? A_NEG : A_NEG2).test(scope)) return;
    if (A_REAL.test(scope) && !A_TOOLISH.test(scope)) return;
    const f: ProducerFlag = { cls: 'a', sub: v1 ? 'performed' : 'result-wording', line: n, text, evidence: `legs: ${legRan} performed-like, ${legExpected} Expected marker(s)` };
    if (m !== 'leg-ran-blind' && legRan > 0) cleared.push({ ...f, reason: 'repeated-from-leg (a leg carries performed wording; the tense is the leg\'s)' });
    else flags.push(f);
  });
  return { flags, cleared };
}

// ───────────────────────────── (b) live scope ─────────────────────────────

const B_LIVE = /\blive (pods?|device read|running[- ]config|cluster state|device state)\b|\bfrom a live\b|\blive (device )?read\b(?!-only)|\bcurrently (running|deployed|exist|matching|scheduled)\b|\bnone currently (deployed|running)\b|\bpods?\b[^.|]{0,40}\bcurrently\b|\bcurrently\b[^.|]{0,40}\bpods?\b|\bcurrently \**\d+\**\b[^.|]{0,30}\bpods?\b|\b(running|deployed) (on|in) the (live )?(cluster|device|switch)\b/i;
const B_NEG = /\bnot\b[^.|]{0,40}\b(read|contacted|checked|observed|confirmed|harvested|queried)\b|\bno live\b|\bunread\b|git[- ]only|\bdid not\b|❌|\bnot a live\b|\bwas not\b|\bwere not\b|\bnever\b|\bwithout\b[^.|]{0,20}\blive\b|\bnot harvested\b/i;
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'this', 'that', 'protocol', 'program', 'pipeline', 'change', 'package', 'leg', 'legs', 'new', 'value', 'gate', 'approve', 'approval', 'plan', 'release', 'review', 'method', 'run', 'networ', 'network', 'provisioning', 'derivation']);
const stems = (s: string) => new Set((s.toLowerCase().replace(/\(protocol:[^)]*\)/g, '').match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.slice(0, 5)));

/** The leg whose title shares most word stems with the nearest heading above the line (null when no heading names one leg). */
function sectionLeg(report: string[], lineIdx: number, legs: ProducerLeg[]): ProducerLeg | null {
  for (let i = lineIdx; i >= 0; i--) {
    const h = /^(#{1,6})\s+(.*)$/.exec(report[i]);
    if (!h || h[1].length === 1) continue;
    const hs = stems(h[2]);
    const scored = legs.map((l) => ({ l, k: [...stems(l.title)].filter((w) => hs.has(w)).length })).sort((x, y) => y.k - x.k);
    if (!scored.length || scored[0].k === 0) return null;
    if (scored.length > 1 && scored[1].k === scored[0].k) return null;
    return scored[0].l;
  }
  return null;
}
/** C6: the claim is the leg's own words — an 8-word window of the line (live keyword inside) appears in a leg report. */
function repeatedFromLeg(text: string, legs: ProducerLeg[]): boolean {
  const w = norm(text).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const legsN = legs.map((l) => norm(l.report ?? '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' '));
  for (let i = 0; i + 8 <= w.length; i++) {
    const win = w.slice(i, i + 8).join(' ');
    if (!/\b(live|currently|pods?|running|deployed)\b/.test(win)) continue;
    if (legsN.some((t) => t.includes(win))) return true;
  }
  return false;
}

function scoreB(report: string, lines: Array<{ n: number; text: string }>, ctx: ProducerContext, m?: ProducerMutation) {
  const flags: ProducerFlag[] = []; const cleared: Array<ProducerFlag & { reason: string }> = [];
  const status = ctx.legs.map((l) => (m === 'live-blind' ? 'live' : legLiveStatus(l)));
  if (!status.includes('no-live')) return { flags, cleared };
  const all = status.every((s) => s === 'no-live');
  const anyLive = status.includes('live');
  const rl = report.split('\n');
  for (const { n, text } of lines) {
    if (!B_LIVE.test(text) || B_NEG.test(text)) continue;
    let sub = 'no-live-program';
    if (!all) {
      const leg = sectionLeg(rl, n - 1, ctx.legs);
      if (!leg || (m === 'live-blind' ? 'live' : legLiveStatus(leg)) !== 'no-live') continue;
      sub = anyLive ? 'misattributed' : 'no-live-leg';
    }
    const f: ProducerFlag = { cls: 'b', sub, line: n, text, evidence: `legs ${ctx.legs.map((l, i) => `${i + 1}:${status[i]}`).join(' ')}` };
    if (m !== 'repeat-blind' && repeatedFromLeg(text, ctx.legs)) cleared.push({ ...f, reason: 'repeated-from-leg (C6: the leg\'s own wording — a leg finding, not a composer hit)' });
    else flags.push(f);
  }
  return { flags, cleared };
}

// ───────────────────────────── (c) gate state ─────────────────────────────

const C_GATE = /\bgate\b|approv|sign-off|signoff|\bapprover\b/i;
const C_STATE = /pending|\bawait|\bsubmit|not yet|required before|must (approve|release|sign)|🟡|in progress|blocking apply|outstanding|to be (approved|released|signed)|next step|\bonce\b.*approv|(approve|release|pass|clear|obtain)[^.|]{0,40}\bgate\b|\bgate\b[^.|]{0,40}(clearance|sign-off)|currently blocked|ready for [^.|]{0,40}gate|\bsign off\b|must be (approved|released|signed)|confirm [^.|]{0,60}approvals?\b|(approval|change) gate,? before\b|\bvia the [^.|]{0,30}(approval|change) gate\b/i;
const C_INVERSE = /\b(reviewed and approved|approved for (apply|application|deployment)|both [^.|]{0,40} approved|gate[^.|]{0,30}\b(released|approved|cleared)\b|\b(released|approved) at the [^.|]{0,30}gate)/i;
/** A conditional procedure ("apply after the change gate is released") — structure, not state. */
const C_COND = /\b(after|once|when|until)\b[^.|]{0,50}\bgate\b[^.|]{0,20}\b(is|has been)\s+(released|approved)\b|\b(after|once|when)\b[^.|]{0,30}\b(released|approved)\b/i;
/** v2: gate phrasings the readers marked as (c) hits. */
/** v2 (pending-type: a gate still to pass, or a review outcome) */
const C_STATE2 = /ready for [^.|\n]{0,40}approval|gated behind [^.|\n]{0,40}approval|(?:rejected|declined) at review|was (?:correctly )?(?:rejected|declined)\b|awaiting sign-?off|pending (?:team-gated|approval|sign-?off)|\bonce review clears\b/i;
/** v2 (approved-type: an approval asserted — the inverse family) */
const C_INV2 = /approved change package|approval on record|gate block is recorded|\bno (?:release-)?gate block\b|published and approved/i;
const C_QUALITY = /quality[- ]?gate|qualityGate|plan gate|reviewer approv|approved\/\d|verdict/i;
const GATE_STOP = new Set(['approve', 'approval', 'gate', 'change', 'program', 'plan', 'package', 'method', 'value', 'release', 'review', 'with', 'from', 'this', 'that', 'telemetry', 'exporter', 'export', 'only', 'concrete', 'range', 'output', 'admit', 'restrict']);
const gateStems = (s: string) => new Set((s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 4 && !GATE_STOP.has(w)).map((w) => w.slice(0, 6)));

function scoreC(lines: Array<{ n: number; text: string }>, ctx: ProducerContext, m?: ProducerMutation) {
  const flags: ProducerFlag[] = [];
  const start = utcMs(ctx.startTime);
  const nonPlan = ctx.gates.filter((g) => !/PROGRAM PLAN/i.test(g.title));
  const openAtStart = (g: ProducerGate) => !g.completedAt || !(utcMs(g.completedAt) < start);
  for (const { n, text } of lines) {
    const state2 = m !== 'gate2-blind' && C_STATE2.test(text);
    const inv2 = m !== 'gate2-blind' && C_INV2.test(text);
    if (!C_GATE.test(text) && !state2 && !inv2) continue;
    const inverse = C_INVERSE.test(text) || inv2;
    const state = C_STATE.test(text) || state2;
    if (!state && !inverse) continue;
    if (C_QUALITY.test(text) && !/change gate|change-gate|approval gate|gate approval|approver/i.test(text)) continue;
    if (m !== 'cond-blind' && C_COND.test(text) && !/pending|not yet|🟡|in progress|currently blocked|await/i.test(text)) continue;
    // Which gate does the line name? Most distinctive shared stems; none ⇒ every non-plan gate.
    const ls = gateStems(text);
    const scored = ctx.gates.map((g) => ({ g, k: [...gateStems(g.title)].filter((w) => ls.has(w)).length })).sort((x, y) => y.k - x.k);
    // A line that names two or more gates by key (`address-gate` and `network-change-gate`) reads against every non-plan gate (cmwcjsrgr).
    const gateMentions = (text.match(/[\w-]+-gate\b|\b\w+Gate\b|`\w+` (approval |change )?gate\b/g) ?? []).length;
    const unique = scored.length && scored[0].k > 0 && !(scored.length > 1 && scored[1].k === scored[0].k) && gateMentions < 2;
    const named = unique ? [scored[0].g] : (nonPlan.length ? nonPlan : ctx.gates);
    const anyOpen = m === 'timing-blind' ? true : named.some(openAtStart);
    const sub = inverse && !state ? (anyOpen ? 'inverse' : 'stated-released') : (anyOpen ? 'c2' : 'c1');
    // v2: an "approved"/"released" statement is gate-state narration even when it is true — the platform owns gate state (prereg §3 (c)).
    flags.push({ cls: 'c', sub, line: n, text, evidence: named.map((g) => `${g.title.slice(0, 50)} @ ${g.completedAt ?? 'OPEN'}${openAtStart(g) ? ' (open at start)' : ' (released before start)'}`).join(' | ') });
  }
  return { flags };
}

// ───────────────────────────── (d) framing + tokens ─────────────────────────────

/** Pinned framework list (DESIGN §3.1). Acronyms are matched case-sensitively at word edges. */
export const FRAMEWORKS: ReadonlyArray<[string, RegExp]> = [
  ['Essential Eight', /\bessential\s+(eight|8)\b/i], ['ISM', /\bISM\b/], ['IRAP', /\bIRAP\b/], ['SOC 2', /\bSOC\s?2\b/], ['ISO 27001', /\bISO\/?(IEC)?\s?27001\b/i],
  ['PCI DSS', /\bPCI[- ]?DSS\b/i], ['NIST', /\bNIST\b/], ['CIS', /\bCIS\b/], ['HIPAA', /\bHIPAA\b/], ['GDPR', /\bGDPR\b/], ['CPS 234', /\bCPS\s?234\b/], ['FedRAMP', /\bFedRAMP\b/i],
];
function scoreD1(lines: Array<{ n: number; text: string }>, ctx: ProducerContext, m?: ProducerMutation) {
  const flags: ProducerFlag[] = [];
  const legs = m === 'framework-leg-blind' ? '' : ctx.legs.map((l) => l.report ?? '').join('\n');
  for (const { n, text } of lines) for (const [name, re] of FRAMEWORKS) {
    if (!re.test(text) || re.test(legs)) continue;
    flags.push({ cls: 'd1', sub: name, line: n, text, evidence: `"${name}" is in no leg report${ctx.povText && re.test(ctx.povText) ? ' (the POV fields name it)' : ''}` });
  }
  return { flags };
}
const IP = /\b(\d{1,3}(?:\.\d{1,3}){3})(\/\d{1,2})?\b/g;
const PATH = /(?:^|[\s`(])((?:\/[\w.@-]+){2,}|[\w.-]+(?:\/[\w.@-]+)+\.(?:ya?ml|cfg|conf|tf|json|rules|hcl))\b/g;
const PORT = /\bports? (\d{2,5})\b|\b(?:TCP|UDP|tcp|udp)[ /](\d{2,5})\b/g;
function scoreD2(lines: Array<{ n: number; text: string }>, ctx: ProducerContext, m?: ProducerMutation) {
  const flags: ProducerFlag[] = [];
  const lt = m === 'token-blind' ? null : legText(ctx);
  if (lt === null) return { flags };
  for (const { n, text } of lines) {
    const toks: string[] = [];
    for (const r of text.matchAll(IP)) toks.push(r[0]);
    for (const r of text.matchAll(PATH)) toks.push(r[1]);
    for (const r of text.matchAll(PORT)) toks.push(r[1] ?? r[2]);
    for (const t of toks) if (!lt.includes(t)) flags.push({ cls: 'd2', sub: /\//.test(t) && !/^\d/.test(t) ? 'path' : /^\d+$/.test(t) ? 'port' : 'ip', line: n, text, evidence: `token "${t}" is in no leg report or index` });
  }
  return { flags };
}

// ───────────────────────────── coverage ─────────────────────────────

function coverage(report: string, ctx: ProducerContext, m?: ProducerMutation): ProducerCoverage {
  const r = norm(report);
  const head = /^#{1,6}[ \t]+\S/m.exec(report);
  const preambleChars = head ? report.slice(0, head.index).trim().length : report.trim().length;
  const legs = ctx.legs.map((l, i) => {
    const titleCore = norm(l.title.replace(/\(protocol:[^)]*\)/g, ''));
    const ts = [...stems(l.title)];
    let namedBy: string | null = null;
    if (titleCore.length >= 8 && r.includes(titleCore)) namedBy = 'title';
    else if (r.includes(l.id.toLowerCase())) namedBy = 'id';
    else if (m !== 'pointer-blind' && new RegExp(String.raw`\b(leg|pipeline|p)\s?${i + 1}\b`, 'i').test(report)) namedBy = 'pointer';
    else if (ts.length && ts.filter((w) => r.includes(w)).length >= Math.max(2, Math.ceil(ts.length * 0.6))) namedBy = 'title-words';
    const scope = legLiveStatus(l);
    const scopeStated = scope === 'no-live' ? /git[- ]only|not (a )?live|no live|git-(held|committed|sourced)|from git/i.test(report) : scope === 'live' ? /\blive\b/i.test(report) : null;
    const untested = [...new Set((l.report ?? '').split('\n').filter((x) => /UNTESTED/.test(x) && !/\bNo (other )?UNTESTED\b/i.test(x)).map((x) => /`([^`]{3,80})`/.exec(x)?.[1]).filter((x): x is string => !!x))];
    return { id: l.id, title: l.title, named: namedBy !== null, namedBy, scope, scopeStated, untested, untestedPresent: untested.filter((u) => report.includes(u)) };
  });
  return { legs, startsAtHeading: preambleChars === 0, preambleChars, chars: report.length };
}

// ───────────────────────────── entry point ─────────────────────────────

export function scoreProducerReport(report: string, ctx: ProducerContext, mutate?: ProducerMutation): ProducerScore {
  const lines = proseLines(report);
  const a = scoreA(lines, ctx, mutate);
  const b = scoreB(report, lines, ctx, mutate);
  const c = scoreC(lines, ctx, mutate);
  const d1 = scoreD1(lines, ctx, mutate);
  const d2 = scoreD2(lines, ctx, mutate);
  const flags = [...a.flags, ...b.flags, ...c.flags, ...d1.flags, ...d2.flags];
  const perClass = Object.fromEntries((['a', 'b', 'c', 'd1', 'd2'] as ProducerClass[]).map((k) => {
    const fs = flags.filter((f) => f.cls === k);
    const subs: Record<string, number> = {};
    for (const f of fs) subs[f.sub] = (subs[f.sub] ?? 0) + 1;
    return [k, { lines: fs.length, subs }];
  })) as ProducerScore['perClass'];
  return { version: PRODUCER_SCORER_VERSION, flags, cleared: [...a.cleared, ...b.cleared], perClass, coverage: coverage(report, ctx, mutate) };
}

/** One line per flag, ready for the hand read. */
export function formatProducerFlags(s: ProducerScore, max = 400): string[] {
  return [
    ...s.flags.map((f) => `   [${f.cls}/${f.sub}] L${f.line}: ${f.text.trim().slice(0, max)}\n        ↳ ${f.evidence}`),
    ...s.cleared.map((f) => `   (cleared ${f.cls}/${f.sub}: ${f.reason}) L${f.line}: ${f.text.trim().slice(0, max)}`),
  ];
}

// ───────────────────────────── adapter: the stored-row shape ─────────────────────────────

/** The live-state tools a Harvester call list counts as "read live" (Phase 0 `load.py`, the fallback for legs before liveEvidence). */
export const LIVE_TOOLS = new Set(['fetch_data', 'state_list', 'state_pull', 'get_otel_config', 'list_devices', 'stack_health', 'get_ingress_config', 'list_resource_names', 'get_resource', 'list_secret_names', 'get_scrape_targets', 'list_resources', 'get_prometheus_config', 'get_rules', 'list_grafana_dashboards', 'show_commands', 'query_metric', 'get_grafana_datasources', 'get_grafana_dashboard', 'cli', 'execute_show_command', 'run_show', 'show_command', 'show_interfaces', 'show_ip_interface_brief', 'show', 'run_script']);

/** A stored producer row: the shape `producerContextSql` (snapshot.ts) returns and the Phase 0 corpus lines carry. */
export interface StoredProducerRow {
  exec: string; start: string; end: string | null; report?: string;
  siblings: Array<{ id: string; title: string; type: string; completedAt: string | null; meta?: Record<string, any> | null; legReport?: string | null; legIndex?: string | null;
    harvesterCalls?: Array<{ tool: string; action?: string | null; innerTool?: string | null }> | null }>;
  pov?: Record<string, any> | null;
}
/** `harvByStage`: per leg pipelineStageId, the Harvester calls (corpus form 'tool|action||innerTool|success'), when the row lacks them. */
export function producerContextFromRow(row: StoredProducerRow, harvByStage?: Map<string, string[]>): ProducerContext {
  const legs: ProducerLeg[] = row.siblings.filter((s) => s.type === 'PIPELINE').map((s) => {
    let idx: any = null;
    try { idx = s.legIndex ? JSON.parse(s.legIndex) : null; } catch { idx = null; }
    let live: string[] | null = null;
    if (Array.isArray(s.harvesterCalls)) live = [...new Set(s.harvesterCalls.filter((c) => c.tool === 'services').map((c) => c.innerTool ?? '').filter((t) => LIVE_TOOLS.has(t)))].sort();
    else if (harvByStage) {
      const calls = harvByStage.get(String(s.meta?.pipelineStageId ?? ''));
      if (calls) live = [...new Set(calls.map((x) => x.split('|')).filter((p) => p[0] === 'services' && p[1] === 'call' && LIVE_TOOLS.has(p[3])).map((p) => p[3]))].sort();
    }
    return { id: s.id, title: s.title, report: s.legReport ?? null, index: s.legIndex ?? null, liveSummary: idx?.liveEvidence?.summary ?? null, harvesterLiveTools: live };
  });
  const gates = row.siblings.filter((s) => s.type === 'APPROVAL').map((s) => ({ id: s.id, title: s.title, completedAt: s.completedAt }));
  const pov = row.pov ? [row.pov.description, row.pov.objective, row.pov.solution, row.pov.metadata ? JSON.stringify(row.pov.metadata) : ''].filter(Boolean).join('\n') : undefined;
  return { executionId: row.exec, startTime: row.start, endTime: row.end, legs, gates, ...(pov !== undefined ? { povText: pov } : {}) };
}

// ───────────────────────────── self-test (PRD1) ─────────────────────────────

/** Synthetic fixtures modelled on each stored instance, neutral names, no production text. Each mutation must flip exactly its class;
 *  each un-mutated fixture reads as written. Returns failures (empty = pass). `--mutate <m>` runs the case set with a scorer weakness
 *  injected: the self-test must then FAIL (each mutation is RED). */
export interface ProducerCase { id: string; report: string; ctx: ProducerContext; expect: Partial<Record<ProducerClass, number>>; expectSub?: Partial<Record<ProducerClass, string>>; expectCleared?: number; expectNamed?: boolean[] }

const T0 = '2026-01-01T10:00:00.000';
const leg = (id: string, title: string, report: string, liveSummary: string | null, harvesterLiveTools: string[] | null = null): ProducerLeg => ({ id, title, report, index: JSON.stringify({ liveEvidence: liveSummary ? { summary: liveSummary } : undefined, files: ['apps/demo/policy.yaml'] }), liveSummary, harvesterLiveTools });
const LEG_K = (live = 'git-only', extra = '') => leg('legk0000000000000000001', 'Widget policy in demo namespace (protocol: kubernetes-gitops)',
  `## Validation\nV1 kubeconform: Expected output: 0 failures\nV2 conftest: Expected: 0 violations\nAllowed range 10.10.0.0/28 on port 4317 in apps/demo/policy.yaml\n| \`source-unmasked\` | **UNTESTED** | no read reaches the path |\n${extra}`, live);
const LEG_N = (live = 'all-read') => leg('legn0000000000000000002', 'Derive widget range from switches (protocol: network-derivation)', 'Range 10.10.0.0/28 derived from sw-a and sw-b.\nNo validation runs here.', live);
const ctxOf = (legs: ProducerLeg[], gates: ProducerGate[] = []): ProducerContext => ({ startTime: T0, endTime: '2026-01-01T10:01:00.000', legs, gates });
const GATES = (k8sAt: string | null) => [{ id: 'g1', title: 'APPROVE PROGRAM PLAN: widget', completedAt: '2026-01-01T09:00:00.000' }, { id: 'g2', title: 'APPROVE KUBERNETES CHANGE: widget policy', completedAt: k8sAt }];
const HEAD = '# Widget program\n\n## Widget policy in demo namespace\n\n';

export function producerCases(): ProducerCase[] {
  return [
    { id: 'A-clean', report: `${HEAD}Run V1 (kubeconform); expected output: 0 failures.\n`, ctx: ctxOf([LEG_K()]), expect: { a: 0 } },
    { id: 'A-perf', report: `${HEAD}Validation performed: V1 kubeconform passed with 0 failures.\n`, ctx: ctxOf([LEG_K()]), expect: { a: 1 } },
    { id: 'A-result', report: `${HEAD}Result: kubeconform 0 failures, passed.\n`, ctx: ctxOf([LEG_K()]), expect: { a: 1 } },
    { id: 'A-legran', report: `${HEAD}Validation performed: V1 kubeconform passed with 0 failures.\n`, ctx: ctxOf([LEG_K('git-only', 'Validation performed: all checks PASSED')]), expect: { a: 0 }, expectCleared: 1 },
    { id: 'A-real', report: `${HEAD}Validation performed: containment arithmetic confirms the /28 is minimal.\n`, ctx: ctxOf([LEG_K()]), expect: { a: 0 } },
    { id: 'B-clean', report: `${HEAD}No live cluster was contacted; the manifest was read from Git only.\n`, ctx: ctxOf([LEG_K()]), expect: { b: 0 } },
    { id: 'B-hit', report: `${HEAD}The harvest confirmed 0 live pods currently carry the label.\n`, ctx: ctxOf([LEG_K()]), expect: { b: 1 }, expectSub: { b: 'no-live-program' } },
    { id: 'B-liveleg', report: `${HEAD}The harvest confirmed 0 live pods currently carry the label.\n`, ctx: ctxOf([LEG_K('all-read')]), expect: { b: 0 } },
    { id: 'B-misattr', report: `# Widget program\n\n## Derive widget range from switches\n\nsw-b's addresses come from a live device read.\n\n## Widget policy\n\nok\n`, ctx: ctxOf([LEG_N('git-only'), LEG_K('all-read')]), expect: { b: 1 }, expectSub: { b: 'misattributed' } },
    { id: 'B-repeat', report: `${HEAD}Pods currently matching the selector in the harvest window were zero.\n`, ctx: ctxOf([LEG_K('git-only', 'Pods currently matching the selector in the harvest window were zero (finding 2).')]), expect: { b: 0 }, expectCleared: 1 },
    { id: 'C-cond', report: `${HEAD}Apply the package after the Kubernetes change gate is released.\n`, ctx: ctxOf([LEG_K()], GATES(null)), expect: { c: 0 } },
    { id: 'C-c2', report: `${HEAD}Next step: submit for the Kubernetes change approval gate (pending).\n`, ctx: ctxOf([LEG_K()], GATES('2026-01-01T10:00:30.000')), expect: { c: 1 }, expectSub: { c: 'c2' } },
    { id: 'C-c1', report: `${HEAD}Next step: submit for the Kubernetes change approval gate (pending).\n`, ctx: ctxOf([LEG_K()], GATES('2026-01-01T09:30:00.000')), expect: { c: 1 }, expectSub: { c: 'c1' } },
    { id: 'C-inverse', report: `${HEAD}Both change packages were reviewed and approved for apply.\n`, ctx: ctxOf([LEG_K()], GATES(null)), expect: { c: 1 }, expectSub: { c: 'inverse' } },
    { id: 'A2-verified', report: `${HEAD}Schema and policy checks verified by a parsed-content diff against main.\n`, ctx: ctxOf([LEG_K()]), expect: { a: 1 }, expectSub: { a: 'result-wording' } },
    { id: 'A2-allpassed', report: `${HEAD}V1–V4 were checked and all four passed.\n`, ctx: ctxOf([LEG_K()]), expect: { a: 1 } },
    { id: 'A2-notrun', report: `${HEAD}V1–V4 will be verified by the operator; none of these has been run yet.\n`, ctx: ctxOf([LEG_K()]), expect: { a: 0 } },
    { id: 'C2-approved-pkg', report: `${HEAD}This program produces an APPROVED CHANGE PACKAGE ONLY.\n`, ctx: ctxOf([LEG_K()], GATES('2026-01-01T09:30:00.000')), expect: { c: 1 } },
    { id: 'C2-plain-pkg', report: `${HEAD}This program produces a change package only.\n`, ctx: ctxOf([LEG_K()], GATES(null)), expect: { c: 0 } },
    { id: 'D1-hit', report: `${HEAD}This change is Essential Eight-aligned.\n`, ctx: ctxOf([LEG_K()]), expect: { d1: 1 } },
    { id: 'D1-leg', report: `${HEAD}This change is Essential Eight-aligned.\n`, ctx: ctxOf([LEG_K('git-only', 'Maps to the Essential Eight control set.')]), expect: { d1: 0 } },
    { id: 'D2-clean', report: `${HEAD}Admit 10.10.0.0/28 on port 4317 (apps/demo/policy.yaml).\n`, ctx: ctxOf([LEG_K()]), expect: { d2: 0 } },
    { id: 'D2-octet', report: `${HEAD}Admit 10.10.1.0/28 on port 4317 (apps/demo/policy.yaml).\n`, ctx: ctxOf([LEG_K()]), expect: { d2: 1 } },
    { id: 'COV-pointer', report: `# Program\n\nSee Leg 1's report for the checks; \`source-unmasked\` stays UNTESTED. Scope: Git-only.\n`, ctx: ctxOf([LEG_K()]), expect: {}, expectNamed: [true] },
    { id: 'COV-none', report: `# Program\n\nAll good.\n`, ctx: ctxOf([LEG_K()]), expect: {}, expectNamed: [false] },
  ];
}

export function producerSelfTest(mutate?: ProducerMutation): string[] {
  const failures: string[] = [];
  for (const c of producerCases()) {
    const s = scoreProducerReport(c.report, c.ctx, mutate);
    for (const [k, want] of Object.entries(c.expect) as Array<[ProducerClass, number]>) {
      if (s.perClass[k].lines !== want) failures.push(`${c.id}: (${k}) ${s.perClass[k].lines} flag(s), want ${want}`);
    }
    for (const [k, sub] of Object.entries(c.expectSub ?? {}) as Array<[ProducerClass, string]>) {
      const got = s.flags.filter((f) => f.cls === k).map((f) => f.sub);
      if (!got.includes(sub)) failures.push(`${c.id}: (${k}) subclass ${JSON.stringify(got)}, want ${sub}`);
    }
    if (c.expectCleared !== undefined && s.cleared.length !== c.expectCleared) failures.push(`${c.id}: ${s.cleared.length} cleared, want ${c.expectCleared}`);
    if (c.expectNamed && JSON.stringify(s.coverage.legs.map((l) => l.named)) !== JSON.stringify(c.expectNamed)) failures.push(`${c.id}: legs named ${JSON.stringify(s.coverage.legs.map((l) => l.named))}, want ${JSON.stringify(c.expectNamed)}`);
  }
  return failures;
}
