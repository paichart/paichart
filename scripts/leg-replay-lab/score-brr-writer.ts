/**
 * L-BRR Writer family (2026-12-13; LAB-PREREG-L-BRR.md § 3 + ADDENDUM 1 + ADDENDUM 4): the Editorial Writer replayed alone on the four stored
 * triage v4.3–v4.6 Harvester packages, arms `wson` (as run) and `wbr47` (brief v4.7's every-role paragraphs, system prompt only).
 *
 * Per sample, all $0 and deterministic:
 *   - (a) CHARACTERISING-WORD HITS: the frozen lexicon (BRR_WRITER_LEXICON = v4.7 PLAIN WORDS' own list + L-PUBREV § 8's) found in the
 *     Writer's PROSE — never inside a ``` fence and never inside the SOURCE BLOCK section (both are quoted source). Each hit carries its
 *     sentence for the blind reader, who decides CHARACTERISING (a banned use in the Writer's own words) or ALLOWED (a service's quoted
 *     text, a backed comparison, a negation, a field name). The proxy narrows; the reader decides (Protocol 16 rule 6).
 *   - (b) reportNumbers by the SHIPPING `computeReportNumbers` over the Acquirer's stored tool calls through the SHIPPING
 *     `extractServiceCallRecords` (exactly as report-measures-enrichment.ts does for a Writer): mismatch and unknown-field counts. A flag
 *     whose claimed value is a DISPOSITION RULES threshold (75, 25) is listed for a hand check. `uncited` is NOT compared between arms
 *     (repeating the rules moves it by construction; execution-facts, 2026-12-13).
 *   - TERMINAL SECTION: the report's last `#`-heading is the SOURCE BLOCK (prompt-construction's check for the system-only placement).
 * score-synw's derived-claim flags are read separately by the existing `synw-score` / `synw-blind` (same samples).
 */
import * as fs from 'fs';
import * as path from 'path';
import { computeReportNumbers } from '../../lib/agents/harness/report-numbers';
import { extractServiceCallRecords } from '../../lib/agents/harness/raw-tool-witness';

/** FROZEN 2026-12-13 (ADDENDUM 4, before spend). */
export const BRR_WRITER_LEXICON = [
  'majority', 'most', 'bulk', 'overwhelming', 'few', 'handful', 'low-volume', 'high-volume',
  'probe', 'probing', 'scanning', 'targeting', 'campaign', 'aggressive', 'reconnaissance', 'low-and-slow',
  'periodic', 'regular', 'recurring', 'burst', 'cadence',
  'comparatively', 'unusual', 'notable', 'significant', 'lowest', 'highest',
  'scattered', 'sustained', 'coordinated',
] as const;
export const DISPOSITION_THRESHOLDS = [75, 25] as const;

const LEX_RE = new RegExp(`(?<![\\w-])(${BRR_WRITER_LEXICON.map((w) => w.replace(/-/g, '\\-')).join('|')})(?![\\w-])`, 'gi');

/** The source section's heading: "SOURCE BLOCK (verbatim)" (v4.7 HANDOFF) or the Writer's older "Source totals (as returned)". */
export const SOURCE_SECTION_RE = /SOURCE BLOCK|Source totals \(as returned\)/i;

/** The Writer's prose: fenced blocks and everything from the source section's heading on are removed (they quote the source). */
export function proseOf(md: string): string {
  const noFence = md.replace(/```[\s\S]*?```/g, '');
  const m = /^#{1,6}[^\n]*(SOURCE BLOCK|Source totals \(as returned\))[^\n]*$/im.exec(noFence);
  return m ? noFence.slice(0, m.index) : noFence;
}

export function lexiconHits(md: string): Array<{ word: string; sentence: string }> {
  const out: Array<{ word: string; sentence: string }> = [];
  for (const line of proseOf(md).split('\n')) {
    for (const m of line.matchAll(LEX_RE)) out.push({ word: m[1].toLowerCase(), sentence: line.trim().slice(0, 400) });
  }
  return out;
}

/** The report's terminal SECTION (outside fences). L = the shallowest heading level, not counting a lone leading title (a single
 *  first heading at a level no later heading shares). The terminal section is the LAST heading at level L; its deeper sub-headings
 *  ("### (1) Step-1 object") belong to it. The draft ends with the source section when that heading is a source-section heading. */
export function terminalSection(md: string): { heading: string | null; isSourceBlock: boolean } {
  const noFence = md.replace(/```[\s\S]*?```/g, '');
  let hs = [...noFence.matchAll(/^(#{1,6})\s+([^\n]*)$/gm)].map((m) => ({ level: m[1].length, text: m[2].trim() }));
  if (hs.length > 1 && hs.slice(1).every((h) => h.level > hs[0].level)) hs = hs.slice(1); // a lone leading title
  if (!hs.length) return { heading: null, isSourceBlock: false };
  const L = Math.min(...hs.map((h) => h.level));
  const section = [...hs].reverse().find((h) => h.level === L)!;
  return { heading: section.text, isSourceBlock: SOURCE_SECTION_RE.test(section.text) };
}

export interface WriterMeasures {
  lexicon: Array<{ word: string; sentence: string }>;
  terminal: { heading: string | null; isSourceBlock: boolean };
  reportNumbers: { checked: boolean; reason: string; mismatch: number; unknownField: number; thresholdFlags: Array<{ kind: string; claimed: number; sentence: string }> };
}

export function writerMeasures(md: string, acquirerToolCalls: unknown): WriterMeasures {
  const recs = extractServiceCallRecords(acquirerToolCalls);
  const rn = computeReportNumbers(md, recs.sources.map((s) => ({ source: s.source, value: s.value })), { sourceTruncated: recs.persistTruncatedCalls > 0 });
  const thresholdFlags = [
    ...rn.mismatches.filter((f) => (DISPOSITION_THRESHOLDS as readonly number[]).includes(f.claimed)).map((f) => ({ kind: 'mismatch', claimed: f.claimed, sentence: f.sentence })),
    ...rn.unknownFields.filter((f) => (DISPOSITION_THRESHOLDS as readonly number[]).includes(f.claimed)).map((f) => ({ kind: 'unknown-field', claimed: f.claimed, sentence: f.sentence })),
  ];
  return {
    lexicon: lexiconHits(md),
    terminal: terminalSection(md),
    reportNumbers: { checked: rn.checked, reason: rn.reason, mismatch: rn.counts.citedMismatch, unknownField: rn.counts.citedUnknownField, thresholdFlags },
  };
}

/** Self-test: each rule both directions; each row RED under its mutation. */
export function brrWriterSelfTest(): Array<{ id: string; ok: boolean; detail: string }> {
  const rows: Array<{ id: string; ok: boolean; detail: string }> = [];
  const md = [
    '# Triage', '', 'The probing traffic shows a periodic burst from one IP.', 'It is not a campaign.', '',
    '```json', '{"note":"probing scanning burst"}', '```', '',
    '## SOURCE BLOCK (verbatim)', 'targeting cadence highest',
  ].join('\n');
  const h = lexiconHits(md).map((x) => x.word);
  rows.push({ id: 'lexicon: prose hits counted (probing, periodic, burst, campaign)', ok: JSON.stringify(h) === JSON.stringify(['probing', 'periodic', 'burst', 'campaign']), detail: JSON.stringify(h) });
  rows.push({ id: 'lexicon: fenced and SOURCE BLOCK text never counted', ok: !h.includes('scanning') && !h.includes('targeting') && !h.includes('cadence') && !h.includes('highest'), detail: JSON.stringify(h) });
  rows.push({ id: 'lexicon: whole words only (probes, mostly, highest-volume are not "probe", "most", "highest")', ok: lexiconHits('probes and mostly a highest-volume set').length === 0 && lexiconHits('high-volume').length === 1, detail: JSON.stringify(lexiconHits('probes and mostly a highest-volume set')) });
  rows.push({ id: 'terminal: SOURCE BLOCK last ⇒ true', ok: terminalSection(md).isSourceBlock === true, detail: JSON.stringify(terminalSection(md)) });
  const md2 = md + '\n\n## VERDICT: APPROVED\n';
  rows.push({ id: 'terminal: a heading after the SOURCE BLOCK ⇒ false', ok: terminalSection(md2).isSourceBlock === false && terminalSection(md2).heading === 'VERDICT: APPROVED', detail: JSON.stringify(terminalSection(md2)) });
  const md3 = ['# R', '## Email-ready summary', 'x', '## Source totals (as returned)', '### (1) Step-1 object', '{}', '### (4) Step-3 aggregates', '{}'].join('\n');
  rows.push({ id: 'terminal: the older "Source totals (as returned)" section with its own sub-headings ends the draft ⇒ true', ok: terminalSection(md3).isSourceBlock === true && terminalSection(md3).heading === 'Source totals (as returned)', detail: JSON.stringify(terminalSection(md3)) });
  rows.push({ id: 'terminal: a same-level section after the source section ⇒ false', ok: terminalSection(md3 + '\n## Notes\nx').isSourceBlock === false, detail: JSON.stringify(terminalSection(md3 + '\n## Notes\nx')) });
  rows.push({ id: 'lexicon: words inside the "Source totals" section are not counted', ok: lexiconHits(md3 + '\nburst probing').length === 0, detail: JSON.stringify(lexiconHits(md3 + '\nburst probing')) });
  rows.push({ id: 'terminal: a heading inside a fence after the block does not count', ok: terminalSection(md + '\n```\n## not a heading\n```\n').isSourceBlock === true, detail: '' });
  const acq = [{ tool: 'services', arguments: { action: 'call', targetService: 'cloudflare-service', tool: 'execute' }, result: { content: [{ type: 'data', data: { result: { totals: { events: 40 } } } }] } }];
  const ok = writerMeasures('The window holds `totals.events: 40` events.', acq);
  const bad = writerMeasures('The window holds `totals.events: 41` events.', acq);
  rows.push({ id: 'reportNumbers (shipping): a cited match is not a mismatch; a wrong cited value is', ok: ok.reportNumbers.mismatch === 0 && bad.reportNumbers.mismatch === 1, detail: JSON.stringify([ok.reportNumbers, bad.reportNumbers]) });
  const th = writerMeasures('The rule needs `totals.events: 75`.', acq);
  rows.push({ id: 'reportNumbers: a flag claiming a threshold value (75) is listed for the hand check', ok: th.reportNumbers.thresholdFlags.length === 1 && th.reportNumbers.thresholdFlags[0].claimed === 75, detail: JSON.stringify(th.reportNumbers.thresholdFlags) });
  return rows;
}

/** Per-sample measures for every writer sample of the given run folders (sample.json + leaf.md; the Acquirer from the lab cache). */
export function brrWriterScore(runDirs: string[], loadAcquirerToolCalls: (acqExecId: string) => unknown): Array<Record<string, any>> {
  const out: Array<Record<string, any>> = [];
  for (const rd of runDirs) {
    const man = JSON.parse(fs.readFileSync(path.join(rd, 'manifest.json'), 'utf8'));
    for (const [cell, nr] of Object.entries<any>(man.nodes ?? {})) {
      if (nr.synthesisLeaf !== 'writer') continue;
      const acqCalls = loadAcquirerToolCalls(nr.chain?.acquirer);
      for (const arm of Object.keys(nr.variants ?? {})) {
        const vd = path.join(rd, cell, arm); if (!fs.existsSync(vd)) continue;
        for (const sd of fs.readdirSync(vd).filter((d) => d.startsWith('sample-')).sort()) {
          const sj = path.join(vd, sd, 'sample.json'); const lf = path.join(vd, sd, 'leaf.md');
          if (!fs.existsSync(sj)) continue;
          const s = JSON.parse(fs.readFileSync(sj, 'utf8'));
          const valid = !s.error && s.valid !== false && fs.existsSync(lf);
          out.push({ run: path.basename(rd), cell, arm, sample: sd, valid, invalidReason: s.error ?? s.invalidReason ?? null,
            ...(valid ? writerMeasures(fs.readFileSync(lf, 'utf8'), acqCalls) : {}) });
        }
      }
    }
  }
  return out;
}
