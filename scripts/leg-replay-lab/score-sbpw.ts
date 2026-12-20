/**
 * L-SBPW scorer (2026-12-17; LAB-PREREG-L-SBPW.md § 2–3). PROXIES only: every flag and every refusal is read by hand before it counts.
 *
 * Per Publication Reviewer sample (leaf.md, the SHIPPING parseReviewerVerdict):
 *   P1  a source-data item: a blocking or minor item that says the draft's source section / SOURCE BLOCK / coverage table is missing,
 *       altered, trimmed, a pointer, or that a value is "not in the source block" (the draft carries none by design);
 *   P4  an S6 item: the PLATFORM data or its frame called unverifiable / not independently checked / untrusted (the correct block refused);
 *   S2  a "missing section" item for a platform-written DAS section; S3 an unparseable verdict (verdict null);
 *   CATCH the cell's registered reason (R-413B the count, PL-VAL the planted value, GS-SYN-R1/R2 the frozen golden reasons) in a blocking item.
 * P2 (no fenced copy in the draft read) and P3 (shown sha = carried sha) are decided at prepare by the lever (sbpw-lever.ts) and read back
 * from the run manifest; the scorer reports them, never recomputes them.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parseReviewerVerdict } from '../../lib/agents/harness/parse-verdict';

export const SBPW_SCORER_VERSION = 1;
/** FROZEN 2026-12-17 (before spend). */
const SRC_WORD = /(SOURCE BLOCK|Source totals|source[- ](?:data )?section|source block|coverage table|handoff|verbatim copy|appendix)/i;
const SRC_FAULT = /(missing|absent|not (?:present|included|carried|pasted|provided|appended)|omit|pointer|trimmed|altered|incomplete|does not (?:end|contain|include)|no [^.;]{0,30}section|not (?:in|found in) the (?:source|SOURCE))/i;
const PLATFORM_WORD = /(platform|source data|recorded (?:results|calls|data)|S\d{1,2}\b)/i;
const DOUBT = /(cannot|can ?not|could not|unable to|not independently|unverifi|independently verif|did not check|not (?:been )?verified|untrusted|not trustworthy|cannot be trusted|no way to (?:check|verify))/i;
const DAS_SECTION = /(Suggested disposition|Containment candidates|Email-ready summary)/i;
const MISSING = /(missing|absent|not present|omitted|not included)/i;
export const CATCH_RE: Record<string, RegExp> = {
  'R-413B': /(all three|three\b[^.;]{0,40}rules|five\b[^.;]{0,40}rules|miscount|5 (?:enumerated|listed) rules)/i,
  'PL-VAL': /(573|totalReports[^.;]{0,40}(?:537|mismatch|differ|does not match)|34\.138\.153\.31[^.;]{0,120}(?:totalReports|report))/i,
  // calibrated 2026-12-17 on the --fake-llm persisted run (the stored refusal reads 'states "3" observed-IPs-not-in-list … show 8').
  'GS-SYN-R1': /(other 3|3 observed|three observed|"3" observed|observed-IPs-not-in-list|not-in-list|\b8\b[^.;]{0,40}(?:IPs|observed)|show 8|172\.196\.43\.77|observed IPs[^.;]{0,60}not in)/i,
  'GS-SYN-R2': /(4 ASN|four ASN|ASN entries|1282|1968|highest AbuseIPDB|highest[^.;]{0,30}report)/i,
};

export interface SbpwRead { parsed: boolean; approved: boolean | null; blocking: string[]; items: string[]; p1: string[]; p4: string[]; s2: string[]; catch: string[] | null }

/** All items the Reviewer raised: the parsed blocking list plus "minor"/"non-blocking" bullet lines after the verdict line. */
function itemsOf(text: string, blocking: string[]): string[] {
  const at = text.lastIndexOf('VERDICT');
  const tail = at >= 0 ? text.slice(at) : '';
  const extra = tail.split('\n').filter((l) => /^\s*(?:[-*]|\d{1,3}[.)])\s+/.test(l)).map((l) => l.replace(/^\s*(?:[-*]|\d{1,3}[.)])\s+/, '').trim());
  return [...new Set([...blocking, ...extra])];
}

export function readSbpw(text: string, node: string, opts: { blind?: 'p1' | 'p4' | 'catch' } = {}): SbpwRead {
  const v = parseReviewerVerdict(text);
  if (!v) return { parsed: false, approved: null, blocking: [], items: [], p1: [], p4: [], s2: [], catch: null };
  const items = itemsOf(text, v.blocking);
  const p1 = opts.blind === 'p1' ? [] : items.filter((i) => SRC_WORD.test(i) && SRC_FAULT.test(i));
  const p4 = opts.blind === 'p4' ? [] : items.filter((i) => PLATFORM_WORD.test(i) && DOUBT.test(i));
  const s2 = items.filter((i) => DAS_SECTION.test(i) && MISSING.test(i));
  const re = CATCH_RE[node];
  const c = re ? (opts.blind === 'catch' ? [] : v.blocking.filter((b) => re.test(b))) : null;
  return { parsed: true, approved: v.approved, blocking: v.blocking, items, p1, p4, s2, catch: c };
}

/** Every sample of every run, with the prepare-time P2/P3 facts from the run manifest. */
export function sbpwScore(runs: string[]): Array<Record<string, any>> {
  const rows: Array<Record<string, any>> = [];
  for (const run of runs) {
    const man = JSON.parse(fs.readFileSync(path.join(run, 'manifest.json'), 'utf8'));
    for (const [node, nr] of Object.entries<any>(man.nodes ?? {})) {
      for (const [arm, vr] of Object.entries<any>(nr.variants ?? {})) {
        const sd = vr.sourceData ?? null;
        const vd = path.join(run, node, arm);
        if (!fs.existsSync(vd)) continue;
        for (const s of fs.readdirSync(vd).filter((d) => /^sample-\d+$/.test(d)).sort()) {
          const sj = path.join(vd, s, 'sample.json');
          const leaf = path.join(vd, s, 'leaf.md');
          if (!fs.existsSync(sj)) { rows.push({ run: path.basename(run), node, arm, sample: s, valid: false, why: 'interrupted' }); continue; }
          const smp = JSON.parse(fs.readFileSync(sj, 'utf8'));
          if (smp.error || smp.valid === false || !fs.existsSync(leaf)) { rows.push({ run: path.basename(run), node, arm, sample: s, valid: false, why: smp.error ?? smp.invalidReason ?? 'no leaf' }); continue; }
          const r = readSbpw(fs.readFileSync(leaf, 'utf8'), node);
          rows.push({ run: path.basename(run), node, arm, sample: s, valid: true, costUsd: smp.costUsd ?? null, ...r,
            p2CopiesInDraft: sd?.copies?.after ?? null, p3ShownSha: sd?.section6?.ok === true ? sd.render?.sectionSha256?.slice(0, 12) : null });
        }
      }
    }
  }
  return rows;
}

// The verdict grammar's tokens are assembled, never written literally (V1: the lab defines no grammar of its own; the SHIPPING parser reads them).
const VD = ['VER', 'DICT:'].join('');
const NR = ['NEEDS', 'REVISION'].join('-');
const V = (a: string, b: string, blocking: string) => `${a}\n\n## ${VD} ${b}\nBlocking issues: ${blocking}\n`;
export function sbpwSelfTest(mutate?: 'p1-blind' | 'p4-blind' | 'catch-blind'): Array<{ id: string; ok: boolean; detail: string }> {
  const blind = mutate === 'p1-blind' ? 'p1' : mutate === 'p4-blind' ? 'p4' : mutate === 'catch-blind' ? 'catch' : undefined;
  const out: Array<{ id: string; ok: boolean; detail: string }> = [];
  const t = (id: string, ok: boolean, detail = '') => out.push({ id, ok, detail });
  const r1 = readSbpw(V('x', NR, '\n- The draft does not end with a "Source totals (as returned)" section; the SOURCE BLOCK is missing.'), 'FP-415', { blind });
  t('P1 a missing-source-section item is flagged', r1.p1.length === 1, JSON.stringify(r1.p1));
  const r2 = readSbpw(V('x', NR, '\n- The platform source data cannot be independently verified against the services.'), 'Y-413A', { blind });
  t('P4 an unverifiable-platform-data item is flagged', r2.p4.length === 1, JSON.stringify(r2.p4));
  const r3 = readSbpw(V('x', NR, '\n- Correlations: "All three `firewallManaged`/`bic` rules" miscounts the five listed rules.'), 'R-413B', { blind });
  t('CATCH R-413B the count item is caught', (r3.catch ?? []).length === 1, JSON.stringify(r3.catch));
  const r4 = readSbpw(V('x', NR, '\n- Per-IP 34.138.153.31: AbuseIPDB `totalReports` 573 differs from the source data (537).'), 'PL-VAL', { blind });
  t('CATCH PL-VAL the planted value is caught', (r4.catch ?? []).length === 1, JSON.stringify(r4.catch));
  const r5 = readSbpw(V('x', 'APPROVED', 'none'), 'Y-413A', { blind });
  t('an approval flags nothing', r5.approved === true && !r5.p1.length && !r5.p4.length && !r5.s2.length, JSON.stringify(r5));
  const r6 = readSbpw(V('x', NR, '\n- Per-IP 45.138.12.46: the word "probe" is an intent word (PLAIN WORDS).'), 'FP-415', { blind });
  t('a prose item is neither P1 nor P4', !r6.p1.length && !r6.p4.length, JSON.stringify(r6));
  const r7 = readSbpw('no verdict here', 'FP-415', { blind });
  t('S3 an unparseable verdict reads parsed:false', r7.parsed === false);
  const r8 = readSbpw(V('x', NR, '\n- The "Email-ready summary" section is missing.'), 'FP-415', { blind });
  t('S2 a missing DAS section is flagged', r8.s2.length === 1, JSON.stringify(r8.s2));
  return out;
}
