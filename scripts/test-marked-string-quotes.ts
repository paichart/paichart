#!/usr/bin/env ts-node
/**
 * markedStringQuotes unit tests — PATH-QUOTE-FIDELITY (2026-12-19; cline_docs/reviews/path-quote-fidelity-2026-12-18/DESIGN-v0.md).
 *
 * The rule: every `...[+N chars]` marker in a report Harvester's / Writer's own text must END a string the Acquirer's recorded calls
 * returned (as returned, JSON-escaped, or R9-sanitised). Three closed states per occurrence (equal · bare-marker · mismatch); shorthand
 * counted, never binding. CI-safe: synthetic envelopes plus a MINIMIZED stored-case fixture (scripts/fixtures/marked-string-quotes/
 * stored-cases.json — canary 5b, canaries 3 and 4, and cmxp6t92v's bare markers; IPs masked). The fixture's lines are the stored ones;
 * the full stored texts are proven by the report-gate replay against the offline snapshot, not here.
 */
import * as fs from 'fs';
import * as path from 'path';
import { EMBEDDED_SERVER, recordedServiceAnswers } from '../lib/agents/harness/raw-tool-witness';
import {
  computeMarkedStringQuotes, quoteFactReading, writtenForms, MARKED_STRING_QUOTES_VERSION, MARKED_STRING_QUOTES_KEY, MARKED_STRING_QUOTES_ROLES,
  MAX_LOCATIONS, MAX_MARKERS, type RecordedAnswersInput,
} from '../lib/agents/harness/marked-string-quotes';
import { computeMarkedStringQuotesFact, isReportProtocolInjection } from '../lib/agents/harness/marked-string-quotes-enrichment';
import { MECHANICAL_NETS } from '../lib/agents/harness/mechanical-nets';
import { NOT_STAMPED } from '../lib/agents/harness/net-registry';
import { RESULT_JSON_OPERATOR_TAIL_KEYS, RESULT_JSON_SUMMARY_KEYS } from '../lib/services/execution-artifacts';

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) passed++;
  else { failed++; console.log(`❌ ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 800)); }
}

const env = (result: unknown, over: Record<string, unknown> = {}) => ({
  tool: 'services', server: EMBEDDED_SERVER, success: true,
  arguments: { action: 'call', targetService: 'cf-logs', tool: 'run' },
  result: { content: [{ type: 'data', data: { success: true, targetService: 'cf-logs', tool: 'run', metadata: { targetServiceId: 'cf-id' }, result } }] },
  ...over,
});
const textResult = (o: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(o) }] });
const answersOf = (strings: string[], over: Record<string, unknown> = {}): RecordedAnswersInput =>
  ({ ok: true, answers: recordedServiceAnswers([env(textResult({ topPaths: strings }), over)]), acquirerExecutionId: 'acq-1' });

const CUT = '/(X(A))/3qkL:%E2%80%9D,1)%E2%80%A8%23If%20P=0%E2%80%A8End%20Sub...[+585 chars]';
const CUT_Q = '/a"b\\c...[+12 chars]';          // a string whose JSON escape differs from itself
const KEYS = ['version', 'checked', 'reason', 'markers', 'equal', 'mismatches', 'bareMarkers', 'shorthandRefs', 'recordedAnswers', 'acquirerExecutionId', 'locations'];

console.log('🧾 markedStringQuotes — PATH-QUOTE-FIDELITY\n');

// ── The three states ────────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const f = computeMarkedStringQuotes(`topPaths "${CUT}", and \`${CUT}\``, answersOf([CUT]));
  check('S1 a marked string copied as returned is equal (quoted and backticked)', f.checked && f.reason === 'checked' && f.markers === 2 && f.equal === 2 && f.mismatches === 0, f);
  check('S1b pinned key order', JSON.stringify(Object.keys(f)) === JSON.stringify(KEYS), Object.keys(f));
}
{
  const short = '/(X(A))/3qkL:...[+585 chars]'; // canary 5b: cut in the MIDDLE, marker kept
  const f = computeMarkedStringQuotes(`topPaths "${short}"`, answersOf([CUT]));
  check('S2 a middle-cut string keeping the marker is a MISMATCH', f.mismatches === 1 && f.equal === 0 && f.locations[0]?.state === 'mismatch'
    && f.locations[0].line === 1 && f.locations[0].marker === '...[+585 chars]', f);
}
{
  const f = computeMarkedStringQuotes('entries truncated with "...[+517 chars]", `...[+545 chars]` and ...[+573 chars]\n...[+1 chars] at line start', answersOf([CUT]));
  check('S3 a marker with nothing claimed before it (quote, backtick, space, line start) is bare-marker, not mismatch',
    f.bareMarkers === 4 && f.mismatches === 0 && f.locations.map((l) => l.line).join() === '1,1,1,2', f);
}
{
  const f = computeMarkedStringQuotes('xx...[+585 chars]', answersOf([CUT]));
  check('S4 a claim that is a SUFFIX of a returned string (the head dropped) is a mismatch — the text before the marker must be the whole string',
    f.mismatches === 1, f);
  const g = computeMarkedStringQuotes(`zz${CUT}`, answersOf([CUT]));
  check('S4b text preceding a whole returned string does not matter (the check reads back from the marker)', g.equal === 1 && g.mismatches === 0, g);
}
{
  const f = computeMarkedStringQuotes('/(X(A))/3qkL:%E2%80%9D,1)...[+999 chars]', answersOf([CUT]));
  check('S5 a different count on the same text is a mismatch (the marker is part of the returned string)', f.mismatches === 1, f);
}

// ── Accepted forms ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const esc = JSON.stringify(CUT_Q).slice(1, -1);
  const f = computeMarkedStringQuotes('```json\n{"p": "' + esc + '"}\n```', answersOf([CUT_Q]));
  check('F1 the JSON-escaped form (what a json fence shows) is equal', f.equal === 1 && f.mismatches === 0, f);
  const g = computeMarkedStringQuotes('| ' + CUT_Q.replace('"', '\\|') + ' |', answersOf([CUT_Q]));
  check('F2 a Markdown \\| escape is NOT accepted', g.mismatches === 1, g);
}
{
  const full = '/ｗp-admin/setup.php?x=' + 'a'.repeat(30) + '...[+40 chars]'; // fullwidth ｗ: R9 shows the NFKC form
  const seen = '/wp-admin/setup.php?x=' + 'a'.repeat(30) + '...[+40 chars]';
  check('F3 precondition: the sanitised form differs', writtenForms(full, true).includes(seen) && !writtenForms(full, false).includes(seen), writtenForms(full, true));
  const r = computeMarkedStringQuotes(`"${seen}"`, answersOf([full], { rewritten: true }));
  const n = computeMarkedStringQuotes(`"${seen}"`, answersOf([full]));
  check('F3 the R9-sanitised form is equal only when R9 rewrote the call', r.equal === 1 && n.mismatches === 1, { r, n });
}
{
  const f = computeMarkedStringQuotes(`"${CUT}"`, { ok: true, acquirerExecutionId: 'a', answers: recordedServiceAnswers([env({ structuredContent: { rows: [{ [CUT]: 1 }] } })]) });
  check('F4 an object KEY of a returned value counts as a returned string (structuredContent form)', f.equal === 1, f);
}

// ── Reasons ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const f = computeMarkedStringQuotes('no cut strings here', answersOf([CUT]));
  check('R1 no markers ⇒ checked, no-markers, 0 mismatches', f.checked && f.reason === 'no-markers' && f.mismatches === 0 && f.recordedAnswers === 1, f);
  const g = computeMarkedStringQuotes('no cut strings here', { ok: false });
  check('R1b no markers and the chain unreadable ⇒ still no-markers (nothing could mismatch); recordedAnswers null', g.checked && g.reason === 'no-markers' && g.recordedAnswers === null, g);
  const h = computeMarkedStringQuotes('', { ok: false });
  check('R1c empty text ⇒ no-markers', h.reason === 'no-markers' && h.markers === 0, h);
}
{
  const f = computeMarkedStringQuotes(`"${CUT}"`, { ok: false });
  check('R2 markers + chain unreadable ⇒ checked:false chain-unreadable', !f.checked && f.reason === 'chain-unreadable' && f.mismatches === null && f.markers === 1, f);
  const g = computeMarkedStringQuotes(`"${CUT}"`, { ok: true, acquirerExecutionId: 'a', answers: recordedServiceAnswers([env(textResult({}), { success: false })]) });
  check('R3 markers + no ok recorded answer ⇒ checked:false no-recorded-answers', !g.checked && g.reason === 'no-recorded-answers' && g.recordedAnswers === 0, g);
  const many = Array.from({ length: MAX_MARKERS + 1 }, () => '"...[+1 chars]"').join(' ');
  const o = computeMarkedStringQuotes(many, answersOf([CUT]));
  check('R4 more markers than the budget ⇒ checked:false over-budget', !o.checked && o.reason === 'over-budget', { reason: o.reason });
}
{
  const text = Array.from({ length: MAX_LOCATIONS + 5 }, (_, i) => `x${i}...[+585 chars]`).join('\n');
  const f = computeMarkedStringQuotes(text, answersOf([CUT]));
  check('R5 non-equal occurrences listed up to the cap, the rest counted', f.mismatches === MAX_LOCATIONS + 5 && f.locations.length === MAX_LOCATIONS
    && f.locationsNotListed === 5 && f.locations[MAX_LOCATIONS - 1].line === MAX_LOCATIONS, { n: f.locations.length, nl: f.locationsNotListed });
  check('R6 C4: the stored fact carries no agent text (only the fixed-grammar marker)', !JSON.stringify(f).includes('x1') && !JSON.stringify(f).includes('X(A)'), f.locations[0]);
}

// ── Shorthand (counted only) ────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const f = computeMarkedStringQuotes('see `/(X(A))/Sxzt:...` and "/wp-admin/..." and `/wp-config.php` and `/(X(A))/a…b`', answersOf([CUT, '/wp-config.php']));
  check('Q1 quoted /… strings with an ellipsis that are not returned are counted as shorthand; a returned path is not', f.shorthandRefs === 3 && f.reason === 'no-markers', f);
}

// ── quoteFactReading (the gate's reading, shared with the carrier) ──────────────────────────────────────────────────────────────
{
  const clean = computeMarkedStringQuotes(`"${CUT}"`, answersOf([CUT]));
  const bad = computeMarkedStringQuotes('"/x...[+585 chars]"', answersOf([CUT]));
  check('G1 the gate reading: clean / mismatch / absent (missing, unchecked, wrong version)',
    quoteFactReading(clean).state === 'clean' && quoteFactReading(bad).state === 'mismatch' && quoteFactReading(bad).mismatches === 1
    && quoteFactReading(undefined).state === 'absent' && quoteFactReading(computeMarkedStringQuotes(`"${CUT}"`, { ok: false })).state === 'absent'
    && quoteFactReading({ ...clean, version: MARKED_STRING_QUOTES_VERSION + 1 }).state === 'absent', null);
}

// ── Stored cases (minimized fixture) ────────────────────────────────────────────────────────────────────────────────────────────
type Case = { label: string; rewritten: boolean; returned: string[]; texts: Record<string, string> };
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/marked-string-quotes/stored-cases.json'), 'utf8')) as { cases: Case[] };
const byLabel = (l: string) => fixture.cases.find((c) => c.label === l)!;
const run = (c: Case, role: string, text?: string) => computeMarkedStringQuotes(text ?? c.texts[role], answersOf(c.returned, c.rewritten ? { rewritten: true } : {}));
{
  const c = byLabel('canary-5b');
  const w = run(c, 'editorial_writer'); const h = run(c, 'artifact_harvester');
  check('C5b-W canary 5b Writer: exactly 2 mismatches (the two middle-cut paths), every other marker equal', w.checked && w.mismatches === 2 && w.bareMarkers === 0
    && w.equal === (w.markers! - 2) && w.locations.every((l) => l.state === 'mismatch'), w);
  check('C5b-H canary 5b Harvester (the origin): 2 mismatches', h.mismatches === 2, h);
  // NEGATIVE CONTROL: put the full returned strings back where the cut ones stand ⇒ 0 mismatches.
  const full = c.returned.filter((s) => /^\/\(X\(A\)\)\/(3qkL|nQyc):/.test(s));
  let fixed = c.texts.editorial_writer;
  for (const s of full) fixed = fixed.split(s.slice(0, s.indexOf(':') + 1) + s.slice(s.lastIndexOf('...['))).join(s);
  const wf = run(c, 'editorial_writer', fixed);
  check('C5b-NEG restoring the two returned strings gives 0 mismatches (the net keys on the cut, not on the marker)', full.length === 2 && wf.mismatches === 0 && wf.equal === wf.markers, wf);
}
for (const l of ['canary-3', 'canary-4']) {
  const c = byLabel(l);
  const w = run(c, 'editorial_writer'); const h = run(c, 'artifact_harvester');
  check(`C${l.slice(-1)} ${l}: Writer and Harvester carry markers, all equal, 0 mismatches`, w.checked && (w.markers ?? 0) > 0 && w.mismatches === 0 && w.equal === w.markers
    && h.mismatches === 0, { w, h });
}
{
  // NEGATIVE CONTROL on a clean case: alter ONE character inside one copied marked string ⇒ exactly 1 mismatch.
  const c = byLabel('canary-3');
  const target = c.returned.find((s) => /\.\.\.\[\+\d+ chars\]$/.test(s) && c.texts.editorial_writer.includes(s))!;
  const mutated = c.texts.editorial_writer.replace(target, target.slice(0, 5) + (target[5] === 'Q' ? 'R' : 'Q') + target.slice(6));
  const w = run(c, 'editorial_writer', mutated);
  check('C3-NEG one altered character inside a copied marked string ⇒ exactly 1 mismatch', !!target && w.mismatches === 1, w);
}
{
  const c = byLabel('cmxp6t92v-bare');
  const h = run(c, 'artifact_harvester'); const w = run(c, 'editorial_writer');
  check('CB cmxp6t92v Harvester: the three markers named in prose are bare-marker, 0 mismatches; Writer 0 mismatches',
    h.bareMarkers === 3 && h.mismatches === 0 && w.mismatches === 0, { h, w });
}

// ── The enrichment (recorded chain walk) ────────────────────────────────────────────────────────────────────────────────────────
(async () => {
  const acqResult = { agentRole: 'synthesis_source_acquirer', toolCalls: [env(textResult({ topPaths: [CUT] }))] };
  const mkDb = (chain: Record<string, { ctx: unknown; result: unknown }>) => ({
    agentExecution: { findUnique: async (a: { where: { id: string } }) => (chain[a.where.id] ? { id: a.where.id, context: chain[a.where.id].ctx, config: {} } : null) },
    agentArtifact: { findFirst: async (a: { where: { executionId: string } }) => (chain[a.where.executionId]?.result ? { content: JSON.stringify(chain[a.where.executionId].result) } : null) },
  });
  const db = mkDb({
    'w-1': { ctx: { chainedPredecessors: { status: 'chained', ids: { harvester: 'h-1' } } }, result: null },
    'h-1': { ctx: { chainedPredecessors: { status: 'chained', ids: { acquirer: 'a-1' } } }, result: { agentRole: 'artifact_harvester', toolCalls: [] } },
    'a-1': { ctx: {}, result: acqResult },
  });
  const w = await computeMarkedStringQuotesFact(db as never, { executionId: 'w-1', finalResponse: `"${CUT}" and "/x...[+585 chars]"` });
  check('E1 Writer → Harvester → Acquirer: recorded answers found two hops up', w.checked && w.equal === 1 && w.mismatches === 1 && w.acquirerExecutionId === 'a-1' && w.recordedAnswers === 1, w);
  const none = await computeMarkedStringQuotesFact(mkDb({ 'w-1': { ctx: {}, result: null } }) as never, { executionId: 'w-1', finalResponse: `"${CUT}"` });
  check('E2 no chained record ⇒ chain-unreadable (the walk never scans the stage)', none.reason === 'chain-unreadable' && !none.checked, none);
  const boom = await computeMarkedStringQuotesFact({ agentExecution: { findUnique: async () => { throw new Error('secret text'); } }, agentArtifact: { findFirst: async () => null } } as never,
    { executionId: 'w-1', finalResponse: `"${CUT}"` });
  check('E3 a read error ⇒ enrichment-error, checked:false (never throws)', boom.reason === 'enrichment-error' && !boom.checked, boom);
  check('E4 report run predicate reads the execution\'s own protocolInjection', isReportProtocolInjection({ delta: { name: 'artifact-synthesis-protocol' } })
    && isReportProtocolInjection({ protocolNames: ['artifact-synthesis-protocol'] }) && !isReportProtocolInjection({ delta: { name: 'network-provisioning-protocol' } })
    && !isReportProtocolInjection(undefined), null);

  // ── Registry, whitelist, platform-only key ──────────────────────────────────────────────────────────────────────────────────────
  const net = MECHANICAL_NETS.find((n) => n.name === MARKED_STRING_QUOTES_KEY)!;
  check('L1 registered once, leaf-persist, appended LAST, conditional not-report-run, renders nowhere',
    !!net && MECHANICAL_NETS[MECHANICAL_NETS.length - 1] === net && MECHANICAL_NETS.filter((n) => n.name === MARKED_STRING_QUOTES_KEY).length === 1
    && net.point === 'leaf-persist' && net.conditionalStampReason === 'not-report-run' && net.renderCard === null && net.renderPrompt === null
    && !!net.renderNullReason && !!net.summaryExcludedReason, null);
  check('L2 operator tail (appended last), never on the summary whitelist (E3b: the gate reads the raw result.json)',
    RESULT_JSON_OPERATOR_TAIL_KEYS[RESULT_JSON_OPERATOR_TAIL_KEYS.length - 1] === 'markedStringQuotes'
    && !(RESULT_JSON_SUMMARY_KEYS as readonly string[]).includes('markedStringQuotes'), null);
  const ctx = (role: string | null, type = 'ACTION', pi: unknown = { delta: { name: 'artifact-synthesis-protocol' } }) =>
    ({ task: { id: 't', type, metadata: {} }, agentRole: role, protocolInjection: pi, executionId: null, finalResponse: 'x', prisma: {} }) as never;
  check('L3 applies to the report Harvester and Writer only (never the Acquirer, the Reviewer, a PIPELINE task)',
    [...MARKED_STRING_QUOTES_ROLES].every((r) => net.appliesTo(ctx(r))) && !net.appliesTo(ctx('synthesis_source_acquirer')) && !net.appliesTo(ctx('publication_reviewer'))
    && !net.appliesTo(ctx('editorial_writer', 'PIPELINE')) && !net.appliesTo(ctx(null)), null);
  check('L4 off a report run (an editorial_writer in another protocol) it stamps NOTHING', (await net.enrich(ctx('editorial_writer', 'ACTION', { delta: { name: 'kubernetes-gitops-protocol' } }))) === NOT_STAMPED, null);
  const ef = net.errorFact() as Record<string, unknown>;
  check('L5 errorFact: checked:false, enrichment-error — the gate fails closed on it', ef.checked === false && ef.reason === 'enrichment-error' && quoteFactReading(ef).state === 'absent', ef);
  const nets = fs.readFileSync(path.join(__dirname, '../lib/services/execution-nets.ts'), 'utf8');
  const iDel = nets.indexOf('delete resultJson[MARKED_STRING_QUOTES_KEY]'); const iRun = nets.indexOf("await runNetsAtPoint('leaf-persist'");
  check('L6 a markedStringQuotes copy present before the registry runs is deleted (platform-only key) as a security event', iDel > 0 && iDel < iRun
    && /MARKED_STRING_QUOTES_REMOVED/.test(nets.slice(iDel, iRun)) && /securityEvent: true/.test(nets.slice(iDel, iRun)), null);

  console.log(`\nmarked-string-quotes: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
