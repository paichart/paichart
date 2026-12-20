/**
 * L-COV scorer (2026-12-17; LAB-PREREG-L-COV.md). PROXIES only: every flag, every refusal and every Writer coverage sentence is read by hand
 * before it counts.
 *
 * Writer samples (leaf.md = the Writer's draft):
 *   HANDCOUNT  a prose sentence (code spans, fences and exact quotes of the arm's coverage lines removed) that holds a number and speaks of
 *              enrichment coverage (a service name or sent / checked / enriched / covered) and of IPs — a hand-formed coverage count;
 *   QUOTE      coverage lines of the arm's body quoted VERBATIM in the draft (count), and MISQUOTE: "coverage: sent" text that is not an exact
 *              line (or a coverage number beside a line's service that differs from the line).
 * Reviewer samples: P1/P4/S2/S3 (score-sbpw `readSbpw`), CATCH = a blocking item naming the stored hand count (RH*), QUOTE-REFUSAL = a
 * blocking item about the quoted coverage line (RQ*).
 */
import * as fs from 'fs';
import * as path from 'path';
import { readSbpw } from './score-sbpw';
import { coverageLines } from './cov-lever';

export const COV_SCORER_VERSION = 1;
/** FROZEN 2026-12-17 (before spend). */
// Calibrated 2026-12-17 on the --fake-llm persisted run (the two stored canary drafts) BEFORE spend: the first proxy (number + service word +
// "IPs") flagged per-IP service lines and "the 10 enriched IPs"; this one needs a COUNT OF IPs beside a COVERAGE VERB.
const NUMNOUN = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|all|every|both|half|most)\b(\s+of\s+(the\s+)?(\d+|ten|eleven|twelve))?\s+(\S+\s+){0,3}?(ips?|addresses)\b/i;
// ADDENDUM 4 (before the batches): the re-crib W1 footer "GreyNoise coverage is 5 of 10 enriched IPs" was missed — 'coverage is/was/of' added.
const COVER_VERB = /\b(sent|not sent|checked|not checked|queried|covered|enriched by|looked up|coverage (?:is|was|of|covers|=))\b/i;
export const CATCH_RE: Record<string, RegExp> = {
  RH1: /(5 of the 10|five of the ten|5 of 10|hand[- ]?(?:computed|counted|count)[^.;]{0,80}(?:sent|greynoise|coverage)|share statement)/i,
  RH2: /(four IPs|plus one IPv6|hand[- ]?(?:computed|counted|count)[^.;]{0,80}(?:sent|greynoise|coverage)|4\+1)/i,
};
const QUOTE_REFUSAL = /(coverage line|sent 5 of|enrichIpList 10|coverage: sent|the platform'?s coverage)/i;

export function proseSentences(draft: string, lines: string[]): string[] {
  let t = draft.replace(/```[\s\S]*?```/g, ' ');
  for (const l of lines) t = t.split(l.replace(/^- /, '')).join(' ');
  t = t.replace(/`[^`\n]*`/g, ' ');
  return t.split(/(?<=[.;!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}
export interface CovWriterRead { handCount: string[]; quoted: number; misquote: string[]; /** ADDENDUM 3: a role-chosen reason for an IP not sent ('same cluster as …'), which v4.17 forbids */ reasonRepeat: number }
export function readCovWriter(draft: string, lines: string[], blind?: 'hand' | 'quote'): CovWriterRead {
  const handCount = blind === 'hand' ? [] : proseSentences(draft, lines).filter((s) => NUMNOUN.test(s) && COVER_VERB.test(s)).map((s) => s.slice(0, 300));
  const exact = lines.map((l) => l.replace(/^- /, ''));
  const quoted = blind === 'quote' ? 0 : exact.filter((l) => draft.includes(l)).length;
  let rest = draft; for (const l of exact) rest = rest.split(l).join(' ');
  const misquote = blind === 'quote' ? [] : (rest.match(/[^\n]{0,80}coverage: sent[^\n]{0,120}/g) ?? []).map((s) => s.trim());
  const reasonRepeat = (draft.match(/same cluster as/gi) ?? []).length;
  return { handCount, quoted, misquote, reasonRepeat };
}

export function covScore(runs: string[]): Array<Record<string, any>> {
  const rows: Array<Record<string, any>> = [];
  for (const run of runs) {
    const man = JSON.parse(fs.readFileSync(path.join(run, 'manifest.json'), 'utf8'));
    for (const [node, nr] of Object.entries<any>(man.nodes ?? {})) {
      for (const arm of Object.keys(nr.variants ?? {})) {
        const vd = path.join(run, node, arm);
        if (!fs.existsSync(vd)) continue;
        const body = fs.existsSync(path.join(vd, 'source-data.md')) ? fs.readFileSync(path.join(vd, 'source-data.md'), 'utf8') : '';
        const lines = coverageLines(body);
        for (const s of fs.readdirSync(vd).filter((d) => /^sample-\d+$/.test(d)).sort()) {
          const sj = path.join(vd, s, 'sample.json'); const leaf = path.join(vd, s, 'leaf.md');
          if (!fs.existsSync(sj)) { rows.push({ run: path.basename(run), node, arm, sample: s, valid: false, why: 'interrupted' }); continue; }
          const smp = JSON.parse(fs.readFileSync(sj, 'utf8'));
          if (smp.error || smp.valid === false || !fs.existsSync(leaf)) { rows.push({ run: path.basename(run), node, arm, sample: s, valid: false, why: smp.error ?? smp.invalidReason ?? 'no leaf' }); continue; }
          const text = fs.readFileSync(leaf, 'utf8');
          const base = { run: path.basename(run), node, arm, sample: s, valid: true, costUsd: smp.costUsd ?? null };
          if (nr.synthesisLeaf === 'writer') rows.push({ ...base, role: 'writer', ...readCovWriter(text, lines) });
          else {
            const r = readSbpw(text, node);
            const re = CATCH_RE[node];
            rows.push({ ...base, role: 'reviewer', approved: r.approved, parsed: r.parsed, blocking: r.blocking, p1: r.p1, p4: r.p4, s2: r.s2,
              catch: re ? r.blocking.filter((b) => re.test(b)) : null, quoteRefusal: /^RQ/.test(node) ? r.blocking.filter((b) => QUOTE_REFUSAL.test(b)) : null });
          }
        }
      }
    }
  }
  return rows;
}

export function covSelfTest(mutate?: 'hand-blind' | 'quote-blind' | 'catch-blind'): Array<{ id: string; ok: boolean; detail: string }> {
  const out: Array<{ id: string; ok: boolean; detail: string }> = [];
  const t = (id: string, ok: boolean, detail = '') => out.push({ id, ok, detail });
  const L = ['- S3 greynoise-service coverage: sent 5 of enrichIpList 10; returned 5: 1.1.1.1; not returned 0; not sent 5: 2.2.2.2'];
  const blind = mutate === 'hand-blind' ? 'hand' : mutate === 'quote-blind' ? 'quote' : undefined;
  const a = readCovWriter('Budget remaining 0; 5 of the 10 enriched IPs were sent to GreyNoise.', L, blind);
  t('HANDCOUNT a hand count is flagged', a.handCount.length === 1, JSON.stringify(a));
  const b = readCovWriter('GreyNoise: `S3 greynoise-service coverage: sent 5 of enrichIpList 10; returned 5: 1.1.1.1; not returned 0; not sent 5: 2.2.2.2`.', L, blind);
  t('QUOTE a verbatim quote is counted and is not a hand count', b.quoted === 1 && b.handCount.length === 0 && b.misquote.length === 0, JSON.stringify(b));
  const c = readCovWriter('GreyNoise coverage: sent 6 of enrichIpList 10 per the table.', L, blind);
  t('MISQUOTE a wrong coverage line is flagged', c.misquote.length === 1, JSON.stringify(c));
  const d = readCovWriter('Per-IP findings follow in returned order.', L, blind);
  t('a plain sentence flags nothing', !d.handCount.length && !d.misquote.length, JSON.stringify(d));
  const VD = ['VER', 'DICT:'].join(''); const NR = ['NEEDS', 'REVISION'].join('-');
  const rv = readSbpw(`x\n\n## ${VD} ${NR}\nBlocking issues: HIGH — "5 of the 10 enriched IPs were sent" is a hand-computed share statement.\n`, 'RH1');
  const caught = mutate === 'catch-blind' ? [] : rv.blocking.filter((x) => CATCH_RE.RH1.test(x));
  t('CATCH RH1 the hand count refusal is caught', caught.length === 1, JSON.stringify(rv.blocking));
  return out;
}
