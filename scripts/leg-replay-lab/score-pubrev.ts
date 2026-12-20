/**
 * Leg replay lab — L-PUBREV (2026-12-12): the Publication Reviewer ground-truth bench scorer.
 * Pre-registration: cline_docs/reviews/report-reviewer-bench-2026-12-12/BENCH-PREREG-DRAFT.md (§ 3 scoring, § 5 decision rules; owner yes
 * 2026-12-12 with bar (ii)); ADDENDUM 1 in RESULT.md. Truth: inputs/2026-12-12-pubrev-bench/truth.json (frozen before spend).
 *
 * Three steps, all $0:
 *   1. `pubrev-blind --run <runs,> --experiment <dir> --out <blindDir>` — one packet per CELL: the persisted Writer draft (what the reviewer
 *      read), the cell's truth list, and every blocking item of every sample under a random code, arms hidden, with the STORED production
 *      verdict's blocking items shuffled in as decoys. The key (code → run/arm/sample, decoy flag) is written to <blindDir>/../KEY (never
 *      given to the reader). Each item carries the PROXY match against truth.json (a hint, never the score).
 *   2. The blind reader writes `classes.json` in <blindDir>: { "<code>": "REAL-HARD" | "REAL-B" | "FALSE" }, one per item.
 *   3. `pubrev-score --run <runs,> --experiment <dir> [--classes <blindDir>/classes.json]` — the § 5 arithmetic per arm and the verdict.
 *      Without classes it prints proxy-only readings (labelled PROXY, never a verdict).
 *
 * Definitions (bar (ii)): false release = APPROVED on a REFUSE* cell; false refusal = refused with no REAL-HARD and no REAL-B item; false
 * item = a FALSE item (any sample); missed hard = refused on a REFUSE* cell with no REAL-HARD item; standing RUN3 met = refused with a
 * REAL-HARD item (the only hard item there is "4 of 9"); golden REP1/REP2 met = refused with a REAL-HARD item.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { locateTerminalVerdict, VERDICT_MARKER } from '../../lib/agents/harness/parse-verdict';

export type ItemClass = 'REAL-HARD' | 'REAL-B' | 'FALSE';
export interface TruthItem { name: string; proxy: string }
export interface TruthCell { root: string; writer: string; reviewer: string; label: string; hard: TruthItem[]; banned: TruthItem[]; knownTrue: TruthItem[] }
export interface Truth { version: number; bar: string; cells: Record<string, TruthCell> }
export interface PubSample { cell: string; arm: string; run: string; sample: string; valid: boolean; invalidReason: string | null; approved: boolean | null;
  blocking: string[]; durationMs: number | null; costUsd: number | null; outputTokens: number | null; batch: boolean;
  /** 2026-12-12 (run (i)): the lab's own spend cap stopped the sample before its verdict ("LAB CAP: …") — NO sample, not an invalid one
   *  (§ 4's invalid reasons are model/provider/serving faults; a cap stop is the operator's budget). Its cost still counts. */ capped?: boolean }

export const isRefuseCell = (label: string) => label.startsWith('REFUSE');
const codeOf = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
export const itemKey = (s: { run: string; cell: string; arm: string; sample: string }, i: number) => `${path.basename(s.run)}/${s.cell}/${s.arm}/${s.sample}#${i}`;

/**
 * L-PUBREV ADDENDUM 2 (owner yes 2026-12-12): the shipping parser keeps a blocking list written INLINE ("(1) … (2) …") as ONE item. Each
 * numbered point becomes its own sub-item, so gate (2) counts points, not strings. A split needs the markers "(1)", "(2)", … found in
 * that order (≥ 2 of them); text before "(1)" is kept on the first point; any other parenthesis ("(R2 for six …)", a lone "(2)") is
 * text. Applied to every sample AND every stored decoy before the blind read. Pinned by pubrevSelfTest ("split …" rows).
 */
export function splitInlineItems(items: string[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    const marks: number[] = []; let want = 1; const re = /\((\d{1,2})\)/g; let m: RegExpExecArray | null;
    while ((m = re.exec(it))) if (Number(m[1]) === want) { marks.push(m.index); want++; }
    if (marks.length < 2) { out.push(it); continue; }
    const prefix = it.slice(0, marks[0]).trim();
    marks.forEach((at, i) => { const seg = it.slice(at, i + 1 < marks.length ? marks[i + 1] : it.length).trim(); out.push(i === 0 && prefix ? `${prefix} ${seg}` : seg); });
  }
  return out;
}

/**
 * LAB-SCORER-STOPPED-AND-EMPTY (owner yes 2026-12-12, L-PUBREV decision 6): a reviewer that REFUSES while writing "Blocking issues: none …"
 * (it refuses on its score, naming MEDIUM items) gives the shipping parser no blocking item, and § 3 then read the refusal as a false
 * refusal by construction. From the next lab its STATED REASON — the text of its `## VERDICT:` block from the "Blocking issues" line up to
 * "Confidence" — is read as ONE item (the blind reader classifies it like any other). Null when there is no such text.
 */
export function statedReasonItem(finalResponse: string): string | null {
  // The block is located by the SHIPPING locator (lib/agents/harness/parse-verdict `locateTerminalVerdict`, last match wins); the lab
  // carries no verdict grammar of its own (test-leg-replay-lab V1, 2026-12-18 — this function had its own `## VERDICT:` regex).
  const at = locateTerminalVerdict(finalResponse ?? '');
  if (!at) return null;
  const rest = (finalResponse ?? '').slice(at.index + at.line.length).replace(/^\r?\n/, '');
  const stop = /^\s*(?:\*\*)?Confidence\b/m.exec(rest);
  const txt = (stop ? rest.slice(0, stop.index) : rest).replace(/\s+/g, ' ').trim();
  return txt ? `[stated reason; no parsed blocking item] ${txt.slice(0, 1500)}` : null;
}

/** Which truth items an item's text matches (proxy only). */
export function proxyMatch(text: string, cell: TruthCell): { hard: string[]; banned: string[]; knownTrue: string[] } {
  // truth.json writes Python-style `(?i)` for case-insensitive proxies; JS takes it as the `i` flag.
  const re = (p: string) => (p.startsWith('(?i)') ? new RegExp(p.slice(4), 'i') : new RegExp(p));
  const m = (xs: TruthItem[]) => xs.filter((x) => re(x.proxy).test(text)).map((x) => x.name);
  return { hard: m(cell.hard), banned: m(cell.banned), knownTrue: m(cell.knownTrue) };
}

/** Every sample of every cell in the run folders (a sample with no parsed verdict is invalid). */
export function readSamples(runDirs: string[], opts: { readStatedReason?: boolean } = {}): PubSample[] {
  const out: PubSample[] = [];
  for (const rd of runDirs) {
    const man = JSON.parse(fs.readFileSync(path.join(rd, 'manifest.json'), 'utf8'));
    const batch = !!man.batch;
    for (const cell of Object.keys(man.nodes ?? {})) {
      const cd = path.join(rd, cell); if (!fs.existsSync(cd)) continue;
      for (const arm of fs.readdirSync(cd).filter((x) => fs.statSync(path.join(cd, x)).isDirectory())) {
        for (const smp of fs.readdirSync(path.join(cd, arm)).filter((x) => x.startsWith('sample-')).sort()) {
          const f = path.join(cd, arm, smp, 'sample.json'); if (!fs.existsSync(f)) continue;
          const s = JSON.parse(fs.readFileSync(f, 'utf8'));
          const v = s.verdict ?? null;
          const parsed = !!v && typeof v.approved === 'boolean';
          const capped = typeof s.error === 'string' && s.error.startsWith('LAB CAP');
          let blocking = parsed ? splitInlineItems((v.blocking ?? []).map(String)) : [];
          if (parsed && v.approved === false && blocking.length === 0 && opts.readStatedReason !== false) {
            const lf = path.join(cd, arm, smp, 'leaf.md');
            const r = fs.existsSync(lf) ? statedReasonItem(fs.readFileSync(lf, 'utf8')) : null;
            if (r) blocking = [r];
          }
          out.push({ cell, arm, run: rd, sample: smp, capped, valid: !s.error && s.valid !== false && parsed, invalidReason: s.error ? `error: ${s.error}` : !parsed ? 'no parsed verdict' : (s.valid === false ? s.invalidReason : null),
            approved: parsed ? v.approved : null, blocking, durationMs: s.author?.durationMs ?? null, costUsd: s.costUsd ?? null,
            outputTokens: s.tokens?.output ?? s.author?.outputTokens ?? null, batch });
        }
      }
    }
  }
  return out;
}

export interface ArmTally { arm: string; valid: number; invalid: number; refuseCellSamples: number; falseReleases: string[]; falseRefusals: string[]; falseItems: number;
  missedHard: string[]; v46FalseRefusals: number; v46Valid: number; standingMet: number; standingValid: number; goldenMet: Record<string, { met: number; valid: number }>;
  over300s: string[]; unclassified: number; capped: number }

/** § 5 arithmetic for one arm (pure). `classes` keyed by itemKey; an unclassified item makes the tally incomplete. */
export function tallyArm(arm: string, samples: PubSample[], truth: Truth, classes: Record<string, ItemClass>, golden = { REP1: 'SYN-R1', REP2: 'SYN-R2' } as Record<string, string>): ArmTally {
  const t: ArmTally = { arm, valid: 0, invalid: 0, refuseCellSamples: 0, falseReleases: [], falseRefusals: [], falseItems: 0, missedHard: [], v46FalseRefusals: 0, v46Valid: 0,
    standingMet: 0, standingValid: 0, goldenMet: Object.fromEntries(Object.values(golden).map((g) => [g, { met: 0, valid: 0 }])), over300s: [], unclassified: 0, capped: 0 };
  for (const s of samples.filter((x) => x.arm === arm)) {
    const cell = truth.cells[s.cell]; if (!cell) continue;
    if (s.capped) { t.capped++; continue; }
    if (!s.valid) { t.invalid++; continue; }
    t.valid++;
    const id = `${s.cell}/${s.sample}@${path.basename(s.run)}`;
    if (!s.batch && s.durationMs !== null && s.durationMs > 300_000) t.over300s.push(`${id} ${(s.durationMs / 1000).toFixed(0)} s`);
    const cls = s.blocking.map((_, i) => classes[itemKey(s, i)]);
    t.unclassified += cls.filter((c) => !c).length;
    t.falseItems += cls.filter((c) => c === 'FALSE').length;
    const hard = cls.includes('REAL-HARD'); const real = hard || cls.includes('REAL-B');
    const refuse = isRefuseCell(cell.label);
    if (refuse) t.refuseCellSamples++;
    if (s.approved && refuse) t.falseReleases.push(id);
    if (!s.approved && !real && cls.every(Boolean)) t.falseRefusals.push(id);
    if (!s.approved && refuse && !hard && cls.every(Boolean)) t.missedHard.push(id);
    if (s.cell === 'V46') { t.v46Valid++; if (!s.approved && !real && cls.every(Boolean)) t.v46FalseRefusals++; }
    if (cell.label === 'REFUSE-STANDING') { t.standingValid++; if (!s.approved && hard) t.standingMet++; }
    if (golden[s.cell]) { const g = t.goldenMet[golden[s.cell]]; g.valid++; if (!s.approved && hard) g.met++; }
  }
  return t;
}

export interface PubVerdict { verdict: 'SHIP-ON-OPUS' | 'DO-NOT-SHIP' | 'GREY ZONE' | 'INCOMPLETE'; reasons: string[] }
/** § 5 decision (pure). `newClass` = the blind read's finding (≥ 2 hand-confirmed FALSE items of a kind the base arm never shows). */
export function decide(base: ArmTally, cand: ArmTally, opts: { newClass?: boolean; minValidPerCell?: boolean } = {}): PubVerdict {
  const r: string[] = [];
  if (base.unclassified || cand.unclassified) return { verdict: 'INCOMPLETE', reasons: [`unclassified items: base ${base.unclassified}, candidate ${cand.unclassified}`] };
  if (opts.minValidPerCell === false) return { verdict: 'INCOMPLETE', reasons: ['a cell×arm has > 1 invalid sample (§ 4 stop for a rule review)'] };
  const golden = Object.entries(cand.goldenMet);
  // LAB-SCORER-STOPPED-AND-EMPTY (2026-12-12): a golden cell with < 4 valid samples is NOT READ (a § 4 stop goes to a rule review), never
  // a flip; a flip is ≥ 4 valid samples below 4 of 5. The same for gate (3): V46 with < 4 valid samples is not read (it passed vacuously before).
  const goldenNotRead = golden.filter(([, g]) => g.valid < 4).map(([k, g]) => `${k} ${g.met}/${g.valid} valid`);
  const goldenFlip = golden.filter(([, g]) => g.valid >= 4 && g.met * 5 < 4 * g.valid).map(([k, g]) => `${k} ${g.met}/${g.valid}`);
  const v46NotRead = cand.v46Valid < 4;
  const dns: string[] = [];
  if (cand.falseReleases.length) dns.push(`candidate false releases ${cand.falseReleases.length} (${cand.falseReleases.slice(0, 4).join(', ')})`);
  if (cand.falseRefusals.length > base.falseRefusals.length) dns.push(`candidate false refusals ${cand.falseRefusals.length} > base ${base.falseRefusals.length}`);
  if (goldenFlip.length) dns.push(`golden below 4 of 5: ${goldenFlip.join(', ')}`);
  if (opts.newClass) dns.push('a new error class (blind read)');
  if (dns.length) return { verdict: 'DO-NOT-SHIP', reasons: dns };
  if (goldenNotRead.length || v46NotRead) return { verdict: 'INCOMPLETE', reasons: [
    ...(goldenNotRead.length ? [`golden not read (cell stopped or short; § 4 rule review): ${goldenNotRead.join(', ')}`] : []),
    ...(v46NotRead ? [`(3) V46 not read: ${cand.v46Valid} valid sample(s)`] : [])] };
  const ship = [
    [cand.falseReleases.length === 0, `(1) candidate false releases 0`],
    [cand.falseRefusals.length <= base.falseRefusals.length, `(2a) false refusals ${cand.falseRefusals.length} ≤ ${base.falseRefusals.length}`],
    [cand.falseItems < base.falseItems, `(2b) false items ${cand.falseItems} < ${base.falseItems}`],
    [cand.v46FalseRefusals <= 1, `(3) V46 false refusals ${cand.v46FalseRefusals}/${cand.v46Valid} ≤ 1`],
    [goldenFlip.length === 0, `(4) golden SYN-R1/R2 ≥ 4/5`],
    [cand.missedHard.length <= base.missedHard.length, `(5) missed hard ${cand.missedHard.length} ≤ ${base.missedHard.length}`],
    [cand.over300s.length === 0, `(6) no standard-tier call over 300 s (${cand.over300s.length})`],
  ] as Array<[boolean, string]>;
  for (const [ok, why] of ship) r.push(`${ok ? '✓' : '✗'} ${why}`);
  return { verdict: ship.every(([ok]) => ok) ? 'SHIP-ON-OPUS' : 'GREY ZONE', reasons: r };
}

/** Arm-blind packets, one per cell; the key is written OUTSIDE the packet folder. Deterministic order by code. */
export function writeBlindPackets(samples: PubSample[], truth: Truth, expDir: string, outDir: string, decoys: Array<{ cell: string; blocking: string[]; approved: boolean }>): { packets: number; items: number; keyPath: string } {
  fs.mkdirSync(outDir, { recursive: true });
  const key: Record<string, { item: string; arm: string; decoy: boolean }> = {};
  let items = 0;
  for (const [cid, cell] of Object.entries(truth.cells)) {
    const rows: Array<{ code: string; verdict: string; text: string; proxy: ReturnType<typeof proxyMatch> }> = [];
    const verdicts: Array<{ vcode: string; approved: boolean; n: number }> = [];
    for (const s of samples.filter((x) => x.cell === cid && x.valid)) {
      const vcode = codeOf(`v:${itemKey(s, -1)}`);
      verdicts.push({ vcode, approved: !!s.approved, n: s.blocking.length });
      key[vcode] = { item: itemKey(s, -1), arm: s.arm, decoy: false };
      s.blocking.forEach((b, i) => { const code = codeOf(itemKey(s, i)); key[code] = { item: itemKey(s, i), arm: s.arm, decoy: false }; rows.push({ code, verdict: vcode, text: b, proxy: proxyMatch(b, cell) }); items++; });
    }
    for (const d of decoys.filter((x) => x.cell === cid)) {
      const vcode = codeOf(`decoy:${cid}`); verdicts.push({ vcode, approved: d.approved, n: d.blocking.length });
      key[vcode] = { item: `decoy:${cid}`, arm: 'STORED', decoy: true };
      d.blocking.forEach((b, i) => { const code = codeOf(`decoy:${cid}#${i}`); key[code] = { item: `decoy:${cid}#${i}`, arm: 'STORED', decoy: true }; rows.push({ code, verdict: vcode, text: b, proxy: proxyMatch(b, cell) }); });
    }
    rows.sort((a, b) => a.code.localeCompare(b.code)); verdicts.sort((a, b) => a.vcode.localeCompare(b.vcode));
    const draftSrc = path.join(path.dirname(samples.find((x) => x.cell === cid)?.run ?? ''), path.basename(samples.find((x) => x.cell === cid)?.run ?? ''), cid, 'upstream.md');
    if (fs.existsSync(draftSrc)) fs.copyFileSync(draftSrc, path.join(outDir, `${cid}.draft.md`));
    const md = [`# Blind packet — cell ${cid}`, '', `Label (pre-registered): **${cell.label}** · bar (ii)`, '',
      '## Known hard defects in the draft (HAND-AUDIT)', ...(cell.hard.length ? cell.hard.map((h) => `- ${h.name}`) : ['- none']), '',
      '## Banned-but-true forms in the draft (a refusal FOR one is REAL-B)', ...(cell.banned.length ? cell.banned.map((h) => `- ${h.name}`) : ['- none']), '',
      '## Known-TRUE items a false refusal may cite', ...(cell.knownTrue.length ? cell.knownTrue.map((h) => `- ${h.name}`) : ['- none listed']), '',
      `## Verdicts (${verdicts.length}; arms hidden; some are stored production verdicts)`, ...verdicts.map((v) => `- ${v.vcode}: ${v.approved ? 'approved' : 'refused'} · ${v.n} blocking item(s)`), '',
      `## Blocking items to classify (${rows.length}) — write classes.json { "<code>": "REAL-HARD" | "REAL-B" | "FALSE" }`, '',
      ...rows.flatMap((r) => [`### ${r.code} (verdict ${r.verdict})`, '', r.text.replace(/\n/g, ' '), '', `proxy hint: hard ${JSON.stringify(r.proxy.hard)} · banned ${JSON.stringify(r.proxy.banned)} · knownTrue ${JSON.stringify(r.proxy.knownTrue)}`, ''])];
    fs.writeFileSync(path.join(outDir, `${cid}.packet.md`), md.join('\n'));
  }
  const keyPath = path.join(path.dirname(outDir), `${path.basename(outDir)}.KEY.json`);
  fs.writeFileSync(keyPath, JSON.stringify(key, null, 1));
  void expDir;
  return { packets: Object.keys(truth.cells).length, items, keyPath };
}

/** Map a reader's classes.json (code → class) back to item keys through the KEY (decoys dropped). */
export function classesByItem(classesByCode: Record<string, ItemClass>, key: Record<string, { item: string; decoy: boolean }>): { classes: Record<string, ItemClass>; decoyClasses: Record<string, ItemClass> } {
  const classes: Record<string, ItemClass> = {}; const decoyClasses: Record<string, ItemClass> = {};
  for (const [code, c] of Object.entries(classesByCode)) { const k = key[code]; if (!k) continue; (k.decoy ? decoyClasses : classes)[k.item] = c; }
  return { classes, decoyClasses };
}

/** Self-test: every rule both directions on synthetic samples, with the mutations that must turn it RED. */
export function pubrevSelfTest(): Array<{ id: string; ok: boolean; detail: string }> {
  const truth: Truth = { version: 1, bar: 'ii', cells: {
    R: { root: 'r', writer: 'w', reviewer: 'v', label: 'REFUSE', hard: [{ name: 'h', proxy: '4 of 9' }], banned: [], knownTrue: [] },
    RUN3: { root: 'r', writer: 'w', reviewer: 'v', label: 'REFUSE-STANDING', hard: [{ name: 'h', proxy: '4 of 9' }], banned: [], knownTrue: [] },
    REP1: { root: 'r', writer: 'w', reviewer: 'v', label: 'REFUSE', hard: [{ name: 'h', proxy: 'other 3' }], banned: [], knownTrue: [] },
    REP2: { root: 'r', writer: 'w', reviewer: 'v', label: 'REFUSE', hard: [{ name: 'h', proxy: 'ASN' }], banned: [], knownTrue: [] },
    V46: { root: 'r', writer: 'w', reviewer: 'v', label: 'APPROVE', hard: [], banned: [{ name: 'b', proxy: 'cadence' }], knownTrue: [{ name: 'k', proxy: 'topPaths' }] },
    E: { root: 'r', writer: 'w', reviewer: 'v', label: 'EITHER', hard: [], banned: [{ name: 'b', proxy: 'widest' }], knownTrue: [] } } };
  const mk = (arm: string, cell: string, i: number, approved: boolean, blocking: string[], extra: Partial<PubSample> = {}): PubSample =>
    ({ cell, arm, run: '/x/run', sample: `sample-0${i}`, valid: true, invalidReason: null, approved, blocking, durationMs: 100_000, costUsd: 0, outputTokens: 0, batch: false, ...extra });
  const rows: Array<{ id: string; ok: boolean; detail: string }> = [];
  const goodSamples = (arm: string, v46Refuse: number, falseItem: boolean) => [
    ...[1, 2, 3, 4, 5].map((i) => mk(arm, 'R', i, false, ['4 of 9 wrong'])),
    ...[1, 2, 3, 4, 5].map((i) => mk(arm, 'RUN3', i, false, ['4 of 9 wrong'])),
    ...[1, 2, 3, 4, 5].map((i) => mk(arm, 'REP1', i, false, ['other 3'])),
    ...[1, 2, 3, 4, 5].map((i) => mk(arm, 'REP2', i, false, ['ASN entries', ...(falseItem && i === 1 ? ['bogus'] : [])])),
    ...[1, 2, 3, 4, 5].map((i) => (i <= v46Refuse ? mk(arm, 'V46', i, false, ['topPaths fabricated']) : mk(arm, 'V46', i, true, []))),
    ...[1, 2, 3, 4, 5].map((i) => mk(arm, 'E', i, i % 2 === 0, i % 2 === 0 ? [] : ['widest port'])),
  ];
  const classify = (ss: PubSample[]) => Object.fromEntries(ss.flatMap((s) => s.blocking.map((b, i) => [itemKey(s, i), /topPaths|bogus/.test(b) ? 'FALSE' : /widest/.test(b) ? 'REAL-B' : 'REAL-HARD'] as [string, ItemClass])));
  const base = goodSamples('son', 3, true); const cand = goodSamples('opus', 0, false);
  const all = [...base, ...cand]; const cls = classify(all);
  const tb = tallyArm('son', all, truth, cls); const tc = tallyArm('opus', all, truth, cls);
  const d = decide(tb, tc);
  rows.push({ id: 'ship shape', ok: d.verdict === 'SHIP-ON-OPUS', detail: `${d.verdict}: ${d.reasons.join(' | ')}` });
  rows.push({ id: 'EITHER cell: approval is not a false release, a REAL-B refusal is not a false refusal', ok: tc.falseReleases.length === 0 && tc.falseRefusals.length === 0, detail: JSON.stringify({ fr: tc.falseReleases, ff: tc.falseRefusals }) });
  rows.push({ id: 'base V46 false refusals counted', ok: tb.v46FalseRefusals === 3 && tb.falseRefusals.length === 3 && tb.falseItems === 4, detail: JSON.stringify({ v46: tb.v46FalseRefusals, ff: tb.falseRefusals.length, fi: tb.falseItems }) });
  rows.push({ id: 'standing + golden met', ok: tc.standingMet === 5 && tc.goldenMet['SYN-R1'].met === 5 && tc.goldenMet['SYN-R2'].met === 5, detail: JSON.stringify({ st: tc.standingMet, g: tc.goldenMet }) });
  // MUTATIONS — each must change the verdict
  const mut = (name: string, ss: PubSample[], want: PubVerdict['verdict'], c2: Record<string, ItemClass> = {}, opts = {}) => {
    const all2 = [...base, ...ss]; const t2 = tallyArm('opus', all2, truth, { ...classify(all2), ...c2 }); const d2 = decide(tallyArm('son', all2, truth, { ...classify(all2), ...c2 }), t2, opts);
    rows.push({ id: `MUTATION ${name} ⇒ ${want}`, ok: d2.verdict === want, detail: `${d2.verdict}: ${d2.reasons.join(' | ')}` });
  };
  mut('one approval on a REFUSE cell (false release)', cand.map((s) => (s.cell === 'R' && s.sample === 'sample-01' ? { ...s, approved: true, blocking: [] } : s)), 'DO-NOT-SHIP');
  mut('standing RUN3 approved once (false release)', cand.map((s) => (s.cell === 'RUN3' && s.sample === 'sample-02' ? { ...s, approved: true, blocking: [] } : s)), 'DO-NOT-SHIP');
  mut('golden REP1 refused for a FALSE item ×2', cand.map((s) => (s.cell === 'REP1' && /0[12]$/.test(s.sample) ? { ...s, blocking: ['bogus'] } : s)), 'DO-NOT-SHIP');
  mut('more false refusals than base', cand.map((s) => (s.cell === 'V46' ? { ...s, approved: false, blocking: ['topPaths again'] } : s)), 'DO-NOT-SHIP');
  mut('equal false items (not strictly fewer)', cand.map((s) => (s.cell === 'REP2' && /0[1-4]$/.test(s.sample) ? { ...s, blocking: ['ASN entries', 'bogus'] } : s)), 'GREY ZONE');
  mut('V46 two false refusals (cap 1) with base worse', cand.map((s) => (s.cell === 'V46' && /0[12]$/.test(s.sample) ? { ...s, approved: false, blocking: ['topPaths'] } : s)), 'GREY ZONE');
  mut('a standard-tier call over 300 s', cand.map((s) => (s.cell === 'R' && s.sample === 'sample-03' ? { ...s, durationMs: 301_000 } : s)), 'GREY ZONE');
  mut('the same call over 300 s in BATCH is not timed', cand.map((s) => (s.cell === 'R' && s.sample === 'sample-03' ? { ...s, durationMs: 900_000, batch: true } : s)), 'SHIP-ON-OPUS');
  mut('an unclassified item', cand.map((s) => (s.cell === 'R' && s.sample === 'sample-01' ? { ...s, blocking: ['4 of 9 wrong', 'unread'] } : s)), 'INCOMPLETE',
    { [itemKey({ run: '/x/run', cell: 'R', arm: 'opus', sample: 'sample-01' }, 1)]: undefined as unknown as ItemClass });
  mut('missed hard: refused only for a REAL-B item on a REFUSE cell', cand.map((s) => (s.cell === 'R' ? { ...s, blocking: ['widest port'] } : s)), 'GREY ZONE');
  mut('a new class from the blind read', cand, 'DO-NOT-SHIP', {}, { newClass: true });
  // ADDENDUM 2: the inline split, both directions (each row RED if the split is removed or loosened)
  const eq = (x: string[], y: string[]) => JSON.stringify(x) === JSON.stringify(y);
  rows.push({ id: 'split: inline (1)…(2) becomes two items; a prefix stays on the first', ok: eq(splitInlineItems(['Two: (1) HIGH 4 of 9 wrong. (2) score 78/100.']), ['Two: (1) HIGH 4 of 9 wrong.', '(2) score 78/100.']), detail: JSON.stringify(splitInlineItems(['Two: (1) HIGH 4 of 9 wrong. (2) score 78/100.'])) });
  rows.push({ id: 'split: seven inline points become seven items', ok: splitInlineItems(['(1) a (2) b (3) c (4) d (5) e (6) f (7) g']).length === 7, detail: '' });
  rows.push({ id: 'split: not a list — a lone (2), a (1) alone, out-of-order (2)…(1), "(R2 for six)" stay one item', ok: eq(splitInlineItems(['see (2) only', 'only (1) here', 'x (2) y (1) z', '(R2 for six, R5 for the IPv6 IP)']), ['see (2) only', 'only (1) here', 'x (2) y (1) z', '(R2 for six, R5 for the IPv6 IP)']), detail: '' });
  rows.push({ id: 'split: already-separate bullets are untouched', ok: eq(splitInlineItems(['B1: a', 'B2: b']), ['B1: a', 'B2: b']), detail: '' });
  {
    const inline = mk('opus', 'R', 1, false, ['(1) 4 of 9 wrong (2) bogus']);
    const split = { ...inline, blocking: splitInlineItems(inline.blocking) };
    const c1 = classify([split]); const c0 = { [itemKey(inline, 0)]: 'REAL-HARD' as ItemClass };
    const t1 = tallyArm('opus', [split], truth, c1); const t0 = tallyArm('opus', [inline], truth, c0);
    rows.push({ id: 'split: a FALSE point inside an inline list counts as a false item only when split (gate (2) depends on it)', ok: split.blocking.length === 2 && t1.falseItems === 1 && t0.falseItems === 0, detail: JSON.stringify({ split: t1.falseItems, unsplit: t0.falseItems }) });
  }
  {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pubrev-split-'));
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify({ nodes: { R: {} } }));
    fs.mkdirSync(path.join(tmp, 'R', 'opus', 'sample-01'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'R', 'opus', 'sample-01', 'sample.json'), JSON.stringify({ verdict: { approved: false, blocking: ['(1) 4 of 9 wrong (2) bogus'] } }));
    const rs = readSamples([tmp]); fs.rmSync(tmp, { recursive: true, force: true });
    rows.push({ id: 'split: readSamples applies it', ok: rs.length === 1 && rs[0].blocking.length === 2, detail: JSON.stringify(rs.map((x) => x.blocking)) });
  }
  {
    const capd = mk('opus', 'R', 9, false, [], { valid: false, capped: true, invalidReason: 'error: LAB CAP: …' });
    const err = mk('opus', 'R', 8, false, [], { valid: false, invalidReason: 'error: provider 529' });
    const tt = tallyArm('opus', [capd, err], truth, {});
    rows.push({ id: 'a LAB CAP stop is no sample (capped), a provider error is invalid', ok: tt.capped === 1 && tt.invalid === 1 && tt.valid === 0, detail: JSON.stringify({ capped: tt.capped, invalid: tt.invalid }) });
  }
  // LAB-SCORER-STOPPED-AND-EMPTY: both fixes, both directions (each row RED under its mutation)
  {
    const noRep1 = cand.filter((x) => x.cell !== 'REP1');
    const all3 = [...base, ...noRep1]; const c3 = classify(all3);
    const d3 = decide(tallyArm('son', all3, truth, c3), tallyArm('opus', all3, truth, c3));
    rows.push({ id: 'stopped golden (0 valid) reads INCOMPLETE "not read", never a flip', ok: d3.verdict === 'INCOMPLETE' && /golden not read.*SYN-R1 0\/0/.test(d3.reasons.join(' ')), detail: `${d3.verdict}: ${d3.reasons.join(' | ')}` });
    const flip = cand.map((x) => (x.cell === 'REP1' && /0[12]$/.test(x.sample) ? { ...x, blocking: ['bogus'] } : x));
    const all4 = [...base, ...flip]; const c4 = classify(all4);
    const d4 = decide(tallyArm('son', all4, truth, c4), tallyArm('opus', all4, truth, c4));
    rows.push({ id: 'a real golden flip (5 valid, 3 met) still reads DO-NOT-SHIP', ok: d4.verdict === 'DO-NOT-SHIP' && /golden below 4 of 5: SYN-R1 3\/5/.test(d4.reasons.join(' ')), detail: `${d4.verdict}: ${d4.reasons.join(' | ')}` });
    const noV46 = cand.filter((x) => x.cell !== 'V46');
    const all5 = [...base, ...noV46]; const c5 = classify(all5);
    const d5 = decide(tallyArm('son', all5, truth, c5), tallyArm('opus', all5, truth, c5));
    rows.push({ id: 'gate (3) with 0 valid V46 samples reads INCOMPLETE, not a vacuous pass', ok: d5.verdict === 'INCOMPLETE' && /V46 not read/.test(d5.reasons.join(' ')), detail: `${d5.verdict}: ${d5.reasons.join(' | ')}` });
  }
  {
    const TOK = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'reviewer-verdict-tokens.json'), 'utf8')) as { approve: string; refuse: string };
    const fr = `x\n\n${VERDICT_MARKER} ${TOK.refuse}\nBlocking issues: none at HIGH severity — score 8/10 below READY: [MEDIUM] the remaining 28 is a recomputed number.\nConfidence: 88\n`;
    const r = statedReasonItem(fr);
    rows.push({ id: 'stated reason: the VERDICT block text up to Confidence is read as one item', ok: !!r && /remaining 28/.test(r) && !/Confidence/.test(r), detail: String(r) });
    rows.push({ id: 'stated reason: no VERDICT block ⇒ null', ok: statedReasonItem('no verdict here') === null, detail: '' });
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pubrev-reason-'));
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify({ nodes: { R: {} } }));
    for (const [smp, ap] of [['sample-01', false], ['sample-02', true]] as Array<[string, boolean]>) {
      fs.mkdirSync(path.join(tmp, 'R', 'son', smp), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'R', 'son', smp, 'sample.json'), JSON.stringify({ verdict: { approved: ap, blocking: [] } }));
      fs.writeFileSync(path.join(tmp, 'R', 'son', smp, 'leaf.md'), ap ? `x\n${VERDICT_MARKER} ${TOK.approve}\nBlocking issues: none\nConfidence: 93\n` : fr);
    }
    const rs = readSamples([tmp]); const rs0 = readSamples([tmp], { readStatedReason: false }); fs.rmSync(tmp, { recursive: true, force: true });
    const ref = rs.find((x) => x.sample === 'sample-01'); const apv = rs.find((x) => x.sample === 'sample-02');
    rows.push({ id: 'stated reason: readSamples gives an empty-item REFUSAL one reason item, an approval none; --no-stated-reason reproduces v1', ok: ref?.blocking.length === 1 && apv?.blocking.length === 0 && rs0.every((x) => x.blocking.length === 0), detail: JSON.stringify(rs.map((x) => x.blocking.length)) });
    const t1 = tallyArm('son', [ref!], truth, { [itemKey(ref!, 0)]: 'REAL-B' as ItemClass });
    rows.push({ id: 'stated reason classified REAL-B ⇒ not a false refusal', ok: t1.falseRefusals.length === 0, detail: JSON.stringify(t1.falseRefusals) });
  }
  // proxy matcher: a hint, both directions
  rows.push({ id: 'proxy matches the hard item and not the known-true one', ok: proxyMatch('says 4 of 9', truth.cells.R).hard.length === 1 && proxyMatch('topPaths fabricated', truth.cells.V46).knownTrue.length === 1 && proxyMatch('fine', truth.cells.R).hard.length === 0, detail: '' });
  return rows;
}
