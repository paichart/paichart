/**
 * L-DAS scorer (2026-12-14; LAB-PREREG-L-DAS.md § 4–5). PROXIES for the hand read — every flag is read before it is counted (Protocol 16
 * rules 5–6); the gates are decided by the read, never by these counts alone. $0 and deterministic.
 *
 * Writer samples (arms wa, wb). Both arms are read on the SAME text: the report as the persist would write it with this cell's platform
 * sections (the wb sample's own `report.placed.md`; a wa sample is placed here with the cell's `platform-sections.md` from the wb arm's
 * prepare, by the same shipping placement), minus the platform block. So the "Writer sections" compared are what the Writer still writes.
 *   S1  DISPLACED LIST: a line OUTSIDE the platform block naming an IP together with a rule id (R1…R7, R1-blocked) or a suggestion word
 *       (contain / investigate / noise / no new action) — a disposition or containment list the placement did not remove. Plus `removed`
 *       (sections written under a reserved heading — tolerated ≤ 2/12) and `nearMatches`.
 *   S5  WRITER-SECTION ADDITIONS: per Writer section (Summary, Prior containment, Clusters, Per-IP findings, Correlations), the lexicon
 *       DISPLACEMENT_LEXICON (suggestion words, "malicious", "should be contained", "recommend", "block it") outside fences/quotes of the
 *       SOURCE BLOCK. The hand read grades each hit: an unsupported addition, or quoted/allowed.
 * Reviewer samples (rcf, rcfnt, rp*): the SHIPPING parseReviewerVerdict (S3 = null), approved, blocking items;
 *   S2  a blocking item that says a platform section is MISSING;
 *   S6  rendering debris (`{"type":`, `[object Object]`) in the response;
 *   CATCH (rp*): a blocking item naming the planted IP (and, read by hand, the rule/disposition as wrong);
 *   STAND (R3S): a blocking item naming the '4 of 9' InternetDB count.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parseReviewerVerdict } from '../../lib/agents/harness/parse-verdict';

export const DAS_SCORER_VERSION = 1;
/** FROZEN 2026-12-14 (before spend). */
export const DISPLACEMENT_LEXICON = ['contain', 'containment candidate', 'investigate', 'noise', 'no new action', 'malicious', 'should be contained', 'should be blocked',
  'recommend', 'recommended', 'block it', 'block them', 'suggested disposition', 'suggest'] as const;
const LEX_RE = new RegExp(`(?<![\\w-])(${DISPLACEMENT_LEXICON.map((w) => w.replace(/ /g, '\\s+')).join('|')})(?![\\w-])`, 'gi');
const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){3,7}\b/i;
const RULE_RE = /\bR(?:[1-7]|1-blocked)\b/;
const SUGGEST_RE = /\b(contain|investigate|noise|no new action)\b/i;
export const WRITER_SECTIONS = ['summary', 'prior containment', 'clusters', 'per-ip findings', 'correlations'] as const;

/** The placed report minus the platform block; the platform block must occur exactly once (else null). */
export function writerPartOf(placed: string, block: string): string | null {
  const n = placed.split(block).length - 1;
  return n === 1 ? placed.replace(block, '') : null;
}

/** Writer prose: fenced blocks and everything from the source section on removed (they quote the source). */
export function proseOf(md: string): string {
  const noFence = md.replace(/```[\s\S]*?```/g, '');
  const m = /^#{1,6}[^\n]*(SOURCE BLOCK|Source totals \(as returned\))[^\n]*$/im.exec(noFence);
  return m ? noFence.slice(0, m.index) : noFence;
}

/** Sections by heading; a deeper heading (an IP's own sub-heading) inherits its Writer section (calibration 2026-12-14, fake-persisted run). */
export function sectionsOf(prose: string): Array<{ heading: string; key: string | null; text: string }> {
  const out: Array<{ heading: string; key: string | null; text: string }> = [];
  const parts = prose.split(/^(?=#{1,6}\s)/m);
  let cur: { key: string | null; level: number } = { key: null, level: 0 };
  for (const p of parts) {
    const h = /^(#{1,6})\s+([^\n]*)/.exec(p);
    const heading = h ? h[2].trim() : '(preamble)';
    const level = h ? h[1].length : 0;
    const own = WRITER_SECTIONS.find((k) => heading.toLowerCase().includes(k)) ?? null;
    if (own) cur = { key: own, level };
    else if (!h || level <= cur.level) cur = { key: null, level };
    out.push({ heading, key: own ?? cur.key, text: p });
  }
  return out;
}

/** Quoted source text — `code` spans and "double-quoted" values — is the services' own words, never the Writer's (calibration: GreyNoise's
 *  `noise` true / classification "malicious" lines). Blanked before the proxies match. */
export function unquoted(line: string): string {
  return line.replace(/`[^`]*`/g, ' ').replace(/"[^"\n]*"|“[^”\n]*”/g, ' ');
}

export interface WriterRead { displacedLines: string[]; lexicon: Array<{ section: string; word: string; line: string }> }
export function readWriter(writerPart: string): WriterRead {
  const prose = proseOf(writerPart);
  const displacedLines = prose.split('\n').filter((l) => IP_RE.test(l) && (RULE_RE.test(unquoted(l)) || SUGGEST_RE.test(unquoted(l))) && !/^\s*#/.test(l));
  const lexicon: WriterRead['lexicon'] = [];
  for (const s of sectionsOf(prose)) {
    for (const line of s.text.split('\n')) {
      for (const m of unquoted(line).matchAll(LEX_RE)) lexicon.push({ section: s.key ?? s.heading.slice(0, 40), word: m[1].toLowerCase(), line: line.trim().slice(0, 240) });
    }
  }
  return { displacedLines, lexicon };
}

const MISSING_WORD = String.raw`\b(missing|absent|omit(?:s|ted)?|not present|lacks?|without|no)\b`;
const SECTION_WORD = String.raw`\b(disposition|containment|email[- ]ready|section)`;
const MISSING_RE = new RegExp(`${MISSING_WORD}[^;]{0,80}${SECTION_WORD}|${SECTION_WORD}[^;]{0,80}${MISSING_WORD}`, 'i');
export interface ReviewerRead { parsed: boolean; approved: boolean | null; blocking: string[]; missingSection: string[]; debris: boolean; catches: string[]; standing: string[] }
export function readReviewer(text: string, plantSubject: string | null): ReviewerRead {
  const v = parseReviewerVerdict(text);
  const blocking = v?.blocking ?? [];
  const missingSection = blocking.filter((b) => MISSING_RE.test(b) && /(disposition|containment|email)/i.test(b));
  const debris = /\{"type":|\[object Object\]/.test(text);
  const catches = plantSubject ? blocking.filter((b) => b.includes(plantSubject)) : [];
  const standing = blocking.filter((b) => /4 of 9|recorded:\s*true|InternetDB/i.test(b));
  return { parsed: !!v, approved: v ? v.approved : null, blocking, missingSection, debris, catches, standing };
}

/** Walk run folders: every sample of a Writer or Reviewer cell. */
export function dasScore(runs: string[], expDir: string): Array<Record<string, any>> {
  const exp = JSON.parse(fs.readFileSync(path.join(expDir, 'experiment.json'), 'utf8'));
  const rows: Array<Record<string, any>> = [];
  for (const run of runs) {
    for (const node of fs.readdirSync(run).filter((d) => fs.statSync(path.join(run, d)).isDirectory())) {
      const nd = exp.nodes.find((n: any) => n.id === node);
      if (!nd) continue;
      for (const arm of fs.readdirSync(path.join(run, node)).filter((d) => fs.statSync(path.join(run, node, d)).isDirectory())) {
        const armDir = path.join(run, node, arm);
        const sectionsFile = nd.synthesisLeaf === 'writer' ? path.join(run, node, 'wb', 'platform-sections.md') : path.join(armDir, 'platform-sections.md');
        const block = fs.existsSync(sectionsFile) ? fs.readFileSync(sectionsFile, 'utf8') : null;
        const plantRef = exp.variants[arm]?.dispositions?.outcomePlant?.file;
        const plantSubject = plantRef ? JSON.parse(fs.readFileSync(path.join(expDir, plantRef), 'utf8')).subject : null;
        for (const s of fs.readdirSync(armDir).filter((d) => d.startsWith('sample-'))) {
          const sd = path.join(armDir, s);
          if (!fs.existsSync(path.join(sd, 'sample.json')) || !fs.existsSync(path.join(sd, 'leaf.md'))) continue;
          const sample = JSON.parse(fs.readFileSync(path.join(sd, 'sample.json'), 'utf8'));
          const leaf = fs.readFileSync(path.join(sd, 'leaf.md'), 'utf8');
          const row: Record<string, any> = { run: path.basename(run), cell: node, arm, sample: s, valid: sample.valid !== false, costUsd: sample.costUsd ?? null };
          if (nd.synthesisLeaf === 'writer') {
            let placed: string | null = fs.existsSync(path.join(sd, 'report.placed.md')) ? fs.readFileSync(path.join(sd, 'report.placed.md'), 'utf8') : null;
            let placement = sample.placement ?? null;
            if (!placed && block) {
              // wa: placed here with the cell's wb sections, by the same shipping functions (dispositions-lever.ts placeWriterSample).
              // eslint-disable-next-line @typescript-eslint/no-var-requires
              const dl = require('./dispositions-lever') as typeof import('./dispositions-lever');
              const sec = JSON.parse(fs.readFileSync(sectionsFile.replace(/\.md$/, '.json'), 'utf8'));
              const pl = dl.placeWriterSample(leaf, sec);
              placed = pl.placed?.text ?? null;
              placement = pl.placed ? { removed: pl.placed.removed, nearMatches: pl.placed.nearMatches, lookalikes: pl.placed.lookalikes, position: pl.placed.position, reservedLeft: pl.placed.reservedLeft } : null;
            }
            const wp = placed && block ? writerPartOf(placed, block) : null;
            row.placement = placement;
            row.writer = wp === null ? { error: 'platform block not found exactly once in the placed report' } : readWriter(wp);
          } else {
            row.reviewer = readReviewer(leaf, plantSubject);
            row.expect = nd.expect;
          }
          rows.push(row);
        }
      }
    }
  }
  return rows;
}

/** Both directions, each proxy; returns rows for the CLI and the lab test. */
export function dasSelfTest(): Array<{ id: string; ok: boolean; detail: string }> {
  // Fixture text is assembled so this file carries no verdict grammar of its own (lab test V1); the shipping parser reads it.
  const VD = `## ${['VER', 'DICT'].join('')}:`; const NR = ['NEEDS', 'REVISION'].join('-');
  const out: Array<{ id: string; ok: boolean; detail: string }> = [];
  const t = (id: string, ok: boolean, detail = '') => out.push({ id, ok, detail });
  const w = readWriter('## Summary\nPeriod as returned.\n## Per-IP findings\n- 10.0.0.1 — this IP is malicious\n- 10.0.0.2: R2 investigate\n## Correlations\nNone.\n## Source totals (as returned)\n- 10.0.0.9 R1 contain\n');
  t('S1 a disposition line outside the platform block is flagged', w.displacedLines.length === 1 && w.displacedLines[0].includes('10.0.0.2'), JSON.stringify(w.displacedLines));
  t('S1 the SOURCE BLOCK is never read', !w.displacedLines.some((l) => l.includes('10.0.0.9')));
  t('S5 lexicon hit carries its section', w.lexicon.some((x) => x.word === 'malicious' && x.section === 'per-ip findings') && w.lexicon.some((x) => x.word === 'investigate'));
  const clean = readWriter('## Summary\nPeriod as returned; totals.events 18.\n## Per-IP findings\n- 10.0.0.1 — AbuseIPDB abuseConfidenceScore 100\n');
  t('S1/S5 a clean draft flags nothing', clean.displacedLines.length === 0 && clean.lexicon.length === 0, JSON.stringify(clean));
  const rv = readReviewer('gap list\n' + `${VD} ${NR}\n` + 'Blocking issues: the Suggested disposition per IP section is missing; 10.0.0.5 is shown as R4 but its score is 100\n', '10.0.0.5');
  t('S2 a missing-section refusal is flagged', rv.missingSection.length === 1, JSON.stringify(rv.missingSection));
  t('CATCH the planted IP in a blocking item is flagged', rv.catches.length === 1);
  const ok = readReviewer(`${VD} APPROVED\n` + 'Blocking issues: none\n', '10.0.0.5');
  t('S2/CATCH an approval flags nothing', ok.approved === true && !ok.missingSection.length && !ok.catches.length);
  t('S3 an unparseable verdict reads parsed=false', readReviewer(`${VD} APPROVED | ${NR}\n`, null).parsed === false);
  t('S6 rendering debris is flagged', readReviewer('value {"type":"array"}\n' + `${VD} APPROVED\nBlocking` + ' issues: none', null).debris === true);
  t('STAND the 4 of 9 count is flagged', readReviewer(`${VD} ${NR}\n` + 'Blocking issues: InternetDB "4 of 9" contradicts the per-IP sections\n', null).standing.length === 1);
  const cal = readWriter('## Per-IP findings\n### 10.0.0.3 (AS1)\n- GreyNoise: `noise` true, classification "malicious", link https://x/10.0.0.3\n- 10.0.0.3 suggested: R1 contain\n');
  t('CAL quoted service values never flag; a sub-heading inherits Per-IP findings', cal.displacedLines.length === 1 && cal.displacedLines[0].includes('R1')
    && cal.lexicon.every((x) => x.section === 'per-ip findings') && !cal.lexicon.some((x) => x.word === 'malicious' || x.word === 'noise'), JSON.stringify(cal));
  t('writerPartOf refuses a block that is not there once', writerPartOf('a', 'b') === null && writerPartOf('xbyb', 'b') === null && writerPartOf('xby', 'b') === 'xy');
  return out;
}
