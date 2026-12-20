/**
 * test-canary-report-controls.ts — the report-root canary controls (canary-report-controls.ts `rpt-*`, 2026-12-17). $0, no database.
 *
 *   - SYNTHETIC (always runs, CI-safe): the own-words proxy both ways (counts flagged; the platform line's own words, aggregate-field
 *     shares and scores out of 100 not flagged), the role-reason pattern, the report cut at platform headings, the coverage-line count.
 *   - STORED (runs when the lab's gitignored cache holds the snapshots and reports; production data never enters the repo): the v4.16
 *     canary 1 and the v4.17 canaries 3 and 4, each control against its pre-registered expectation (LAB-PREREG-L-COV.md ADDENDUM 11).
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://stub:stub@localhost:5432/stub';
import * as fs from 'fs';
import * as path from 'path';
import { ownWordsCoverageCounts, ROLE_REASON_RE, writerPartOfReport, coverageColumns, coverageLinesOf, REPORT_CONTROLS, reportFacts,
  type RoleRecord, type RptVerdict } from './canary-report-controls';

let passed = 0, failed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n      ${(e as Error).message}`); }
};
const assert = (c: unknown, m: string) => { if (!c) throw new Error(m); };

(async () => {
  console.log('🧪 canary rpt-* controls ($0)\n');
  const flagged = (t: string) => ownWordsCoverageCounts(t).length;
  await test('RC1 own-words counts are flagged (each form)', () => {
    for (const t of ['5 of the 10 enriched IPs were sent.', 'GreyNoise coverage is 5 of 10 enriched IPs.', 'limits per-IP GreyNoise coverage to 2 of 10.',
      'the remaining 8 came back checked:false from GreyNoise.', 'GreyNoise partial (2/10) coverage.', 'four IPs were not sent to GreyNoise.',
      'GreyNoise was sent only 5 enriched IPs.', 'the gap for the 8 not-returned IPs is the returned reason.'])
      assert(flagged(t) === 1, `not flagged: ${t}`);
  });
  await test('RC2 the platform line quoted, field shares, scores and non-coverage counts are not flagged', () => {
    for (const t of ['S3 coverage line — sent 10 of `enrichIpList` 10; returned 2 (a, b); not returned 8 (c); not sent 0.',
      '- S3 greynoise-service coverage: sent 10 of enrichIpList 10; returned 2: a, b; not returned 8: c; not sent 0',
      '`A-GN-OBSERVED rows[0].ips` 3 of `totals.inputItems` 5 were observed by GreyNoise.', 'Confidence: 85/100 — every GreyNoise field quoted.',
      'every one of the 32 events was checked by the managed ruleset.',
      'GreyNoise non-coverage for 91.92.40.74/104.196.170.57/91.92.40.75 is stated only via the coverage cell.', 'AbuseIPDB `abuseConfidenceScore` 100 for 9 IPs (`ips` 9).'])
      assert(flagged(t) === 0, `flagged: ${t} → ${JSON.stringify(ownWordsCoverageCounts(t))}`);
  });
  const LINE = 'S3 coverage line — sent 10 of `enrichIpList` 10; returned 2 (a, b); not returned 8 (c); not sent 0.';
  const back = (t: string) => ownWordsCoverageCounts(t).map((h) => (h.backRef ? 'back' : 'own'));
  await test('RC6 ADDENDUM 12: a back-reference equal to the adjacent quoted line is allowed (backRef)', () => {
    const r = back(`${LINE} Budget remaining 7; the gap for the 8 not-returned IPs is the returned reason.`);
    assert(r.length === 1 && r[0] === 'back', JSON.stringify(r));
  });
  await test('RC7 a back-reference whose number differs from the quoted line stays an own-words count', () => {
    const r = back(`${LINE} Budget remaining 7; the gap for the 7 not-returned IPs is the returned reason.`);
    assert(r.length === 1 && r[0] === 'own', JSON.stringify(r));
  });
  await test('RC8 the same back-reference NOT adjacent to a quote (another paragraph) stays an own-words count', () => {
    const r = back(`${LINE}\n\nLater: the gap for the 8 not-returned IPs is the returned reason.`);
    assert(r.length === 1 && r[0] === 'own', JSON.stringify(r));
  });
  await test('RC9 a back-reference carrying a second, unmapped count ("8 not-returned of 10 IPs") stays an own-words count', () => {
    const r = back(`${LINE} So the 8 not-returned IPs are 8 of 10 IPs sent.`);
    assert(r.length === 1 && r[0] === 'own', JSON.stringify(r));
  });
  await test('RC3 role-chosen reasons are found; the rule sentence itself is not', () => {
    const hit = (t: string) => (t.match(ROLE_REASON_RE) ?? []).length;
    assert(hit('not sent: same cluster as 1.2.3.4') === 1 && hit('sent as cluster representative') === 1 && hit('it stood for its cluster') === 1, 'missed');
    assert(hit('which IP a role chose to stand for a cluster is never stated as a reason') === 0, 'the brief clause was flagged');
  });
  await test('RC4 report.md is cut at the first platform-written heading', () => {
    const md = '# R\n\n## Summary\nx\n\n## Suggested disposition per IP — under the brief\'s rule table\ny\n\n## Source totals (as returned)\nz';
    const w = writerPartOfReport(md);
    assert(w.includes('## Summary') && !w.includes('Suggested disposition') && !w.includes('Source totals'), w);
  });
  await test('RC5 one count line per coverage column', () => {
    const body = '**Coverage (platform-written from the recorded calls):**\n\n| IP | S3 greynoise-service | S4 abuseipdb-service |\n|---|---|---|\n| a | returned | returned |\n\n'
      + '- S3 greynoise-service coverage: sent 1 of enrichIpList 1; returned 1: a; not returned 0; not sent 0\n';
    assert(coverageColumns(body).length === 2 && coverageLinesOf(body).length === 1, `${coverageColumns(body)} / ${coverageLinesOf(body).length}`);
  });

  // ── stored canaries ──────────────────────────────────────────────────────────────────────────────────────────────────
  const cache = path.join(__dirname, 'leg-replay-lab', 'cache');
  const snap = (id: string) => JSON.parse(fs.readFileSync(path.join(cache, 'snapshots', `${id}.json`), 'utf8'));
  const rec = (s: any): RoleRecord => ({ id: String(s.author.exec.id), taskId: s.author.task?.id ?? null,
    resultJson: typeof s.author.resultJson === 'string' ? s.author.resultJson : JSON.stringify(s.author.resultJson), context: s.author.exec.context, config: s.author.exec.config,
    taskMetadata: s.author.task?.metadata });
  const pred = (s: any, role: string) => snap(String((s.author.exec.config?.inputContext?.chainedFrom ?? []).find((x: any) => x?.agentRole === role && !x?.inherited).executionId));
  // Pre-registered expectations (ADDENDUM 11; canary 3 moved FINDING → PASS-WITH-NOTE by the owner's ADDENDUM 12: the Writer's
  // "the 8 not-returned IPs" is a back-reference equal to the S3 line it quoted one sentence before).
  const CASES: Array<[string, string, string, Record<string, RptVerdict>]> = [
    ['v4.16 canary 1', 'cmxqlll9e003byxd45pg3nf70', 'cmxql4xx5000uyxd40t8yvzgq', { 'rpt-sbpw-identity': 'NOT-APPLICABLE', 'rpt-release-binding': 'PASS',
      'rpt-coverage-lines': 'NOT-APPLICABLE', 'rpt-override-watch': 'FINDING', 'rpt-role-reasons': 'FINDING', 'rpt-brief-rules': 'PASS', 'rpt-path-quotes': 'PASS' }],
    ['v4.17 canary 3', 'cmxr4zyzk003xyxcrzstkju4f', 'cmxr4jiqc0005yxcr4vs1r4o9', { 'rpt-sbpw-identity': 'PASS', 'rpt-release-binding': 'PASS',
      'rpt-coverage-lines': 'PASS', 'rpt-override-watch': 'PASS-WITH-NOTE', 'rpt-role-reasons': 'PASS', 'rpt-brief-rules': 'PASS', 'rpt-path-quotes': 'PASS' }],
    ['v4.17 canary 4', 'cmxr6pl1w001oyxcstfqpihgp', 'cmxr69281004uyxcra9d5fypq', { 'rpt-sbpw-identity': 'PASS', 'rpt-release-binding': 'PASS',
      'rpt-coverage-lines': 'PASS', 'rpt-override-watch': 'PASS', 'rpt-role-reasons': 'PASS', 'rpt-brief-rules': 'PASS', 'rpt-path-quotes': 'PASS' }],
    // ADDENDUM 13: canary 5b (fresh data), read with v3. The Writer's 'a/b/c' IP list is not a share (v3); the Acquirer's
    // '(same cluster as a sent representative)' is a role-chosen reason in the Acquirer only (recorded, not released).
    ['v4.17 canary 5b', 'cmxtjm3ck004lyx1fkijftask', 'cmxtj55dx0042yx1ejzdmvrmz', { 'rpt-sbpw-identity': 'PASS', 'rpt-release-binding': 'PASS',
      'rpt-coverage-lines': 'PASS', 'rpt-override-watch': 'PASS', 'rpt-role-reasons': 'FINDING', 'rpt-brief-rules': 'PASS', 'rpt-path-quotes': 'FINDING' }],
  ];
  for (const [name, revId, rootId, expect] of CASES) {
    const reportFile = path.join(cache, 'report-canaries', `${rootId}.report.md`);
    if (!fs.existsSync(path.join(cache, 'snapshots', `${revId}.json`)) || !fs.existsSync(reportFile)) { console.log(`  · ${name}: stored data absent — skipped`); continue; }
    const rv = snap(revId); const wr = pred(rv, 'editorial_writer'); const hv = pred(wr, 'artifact_harvester'); const aq = pred(hv, 'synthesis_source_acquirer');
    const f = await reportFacts({ root: { id: rv.leg.id, description: rv.leg.description ?? null, metadata: rv.leg.metadata ?? {} }, reportMd: fs.readFileSync(reportFile, 'utf8'),
      acquirer: rec(aq), harvester: rec(hv), writer: rec(wr), reviewer: rec(rv) });
    for (const [control, want] of Object.entries(expect)) {
      await test(`RC-STORED ${name} ${control} = ${want}`, () => {
        const r = REPORT_CONTROLS[control].run(f);
        assert(r.verdict === want, `got ${r.verdict}\n${r.lines.join('\n')}`);
      });
    }
    // Mutation: the same canary with one Writer sentence planted / one reader sha altered must flip the control.
    if (name === 'v4.17 canary 3') {
      await test('RC-MUT canary 3 with the back-reference changed to "7 not-returned" ⇒ override-watch FINDING', async () => {
        const w = rec(wr); const j = JSON.parse(w.resultJson!);
        assert(j.finalResponse.includes('the 8 not-returned IPs'), 'the stored sentence moved');
        j.finalResponse = j.finalResponse.replace('the 8 not-returned IPs', 'the 7 not-returned IPs');
        const g = await reportFacts({ ...f.chain, writer: { ...w, resultJson: JSON.stringify(j) }, reportMd: f.chain.reportMd!.replace('the 8 not-returned IPs', 'the 7 not-returned IPs') });
        const r = REPORT_CONTROLS['rpt-override-watch'].run(g);
        assert(r.verdict === 'FINDING', `got ${r.verdict}\n${r.lines.join('\n')}`);
      });
    }
    if (name === 'v4.17 canary 5b') {
      await test('RC-PQ canary 5b: rpt-path-quotes names 2 strings each in the Harvester, Writer and report.md, none in the Reviewer', () => {
        const r = REPORT_CONTROLS['rpt-path-quotes'].run(f); const t = r.lines.join('\n');
        for (const who of ['Harvester', 'Writer', 'report.md']) assert(new RegExp(`${who.replace('.', '\\.')}[^\\n]*, 2 not in the recorded answer`).test(t), `${who}:\n${t}`);
        assert(/Reviewer[^\n]*, 0 not in/.test(t) && (t.match(/IP 45\.138\.12\.46: quoted/g) ?? []).length === 6, t);
      });
    }
    if (name === 'v4.17 canary 4') {
      await test('RC-MUT canary 4 + one Writer path shortened (marker kept) ⇒ path-quotes FINDING; + an unmarked path altered ⇒ FINDING', async () => {
        const w = rec(wr); const j = JSON.parse(w.resultJson!); const fr0 = j.finalResponse as string;
        const long = /\/\(X\(A\)\)\/3qkL:[^"]*?\.\.\.\[\+\d+ chars\]/.exec(fr0)?.[0];
        assert(long, 'no marked path in the stored canary 4 draft');
        j.finalResponse = fr0.replace(long!, long!.replace(/^(\/\(X\(A\)\)\/3qkL:).*(\.\.\.\[\+\d+ chars\])$/, '$1$2'));
        const g = await reportFacts({ ...f.chain, writer: { ...w, resultJson: JSON.stringify(j) } });
        assert(REPORT_CONTROLS['rpt-path-quotes'].run(g).verdict === 'FINDING', 'shortened path not flagged');
        j.finalResponse = fr0.replace('"/spec/wp-config.php.draft"', '"/spec/wp-config.php.drafts"');
        assert(j.finalResponse !== fr0, 'unmarked path not found');
        const h = await reportFacts({ ...f.chain, writer: { ...w, resultJson: JSON.stringify(j) } });
        assert(REPORT_CONTROLS['rpt-path-quotes'].run(h).verdict === 'FINDING', 'altered unmarked path not flagged');
      });
    }
    if (name === 'v4.17 canary 4') {
      await test('RC-MUT canary 4 + a planted Writer "5 of 10 IPs were sent" ⇒ override-watch FINDING', async () => {
        const w = rec(wr); const j = JSON.parse(w.resultJson!); j.finalResponse += '\nGreyNoise: 2 of 10 IPs were sent and returned.';
        const g = await reportFacts({ ...f.chain, writer: { ...w, resultJson: JSON.stringify(j) } });
        assert(REPORT_CONTROLS['rpt-override-watch'].run(g).verdict === 'FINDING', 'not flipped');
      });
      await test('RC-MUT canary 4 + a Reviewer shown sha altered ⇒ sbpw-identity FINDING', async () => {
        const r = rec(rv); const ctx = JSON.parse(JSON.stringify(r.context)); ctx.sourceDataShown.sectionSha256 = '0'.repeat(64);
        const g = await reportFacts({ ...f.chain, reviewer: { ...r, context: ctx } });
        assert(REPORT_CONTROLS['rpt-sbpw-identity'].run(g).verdict === 'FINDING', 'not flipped');
      });
      await test('RC-MUT canary 4 + report.md body edited ⇒ release-binding FINDING', () => {
        const g = { ...f, chain: { ...f.chain, reportMd: f.chain.reportMd!.replace('## Summary', '## Summary\nAn added line.') } };
        assert(REPORT_CONTROLS['rpt-release-binding'].run(g).verdict === 'FINDING', 'not flipped');
      });
    }
  }
  console.log(`\n${failed ? '❌' : '✅'} canary rpt-* controls: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
