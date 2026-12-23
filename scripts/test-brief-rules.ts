/**
 * BRIEF-RULES unit tests (design cline_docs/reviews/brief-rules-2026-12-12/DESIGN.md §4). Pure — no DB.
 * Run: npm run test:brief-rules
 */
import { existsSync, readFileSync } from 'fs';
import { createHash } from 'crypto';
import {
  BRIEF_RULES_FOOTER,
  BRIEF_RULES_HEADER,
  BRIEF_RULES_MAX_CHARS,
  briefRulesFact,
  buildBriefRulesSnapshot,
  extractRuleParagraphs,
  isRuleParagraph,
  splitParagraphs,
  withBriefRules,
} from '../lib/agents/harness/brief-rules';
import { AUDIT_STRIP_KEYS } from '../lib/tasks/services/protected-task-metadata';
import { refuseAgentLoopPipelineBriefEdit } from '../lib/services/agent-run-key-scope';
import { parseDispositionSpec, canonicalJson } from '../lib/agents/harness/disposition-rules';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.log(`❌ ${name}`, detail ?? '');
  }
}
const yes = () => true;

// ── grammar ──────────────────────────────────────────────────────────────────────────────────────
check('label: applies to every role', isRuleParagraph('NUMBERS RULE (applies to every role): x'));
check('label: multi-word with AND', isRuleParagraph('NUMBERS AND VALUES RULE (applies to every role): x'));
check('label: mandatory, every role', isRuleParagraph('HANDOFF FORMAT (mandatory, every role): x'));
check('label: every role mid-parenthetical', isRuleParagraph('DOMAIN NOTES (read first; given facts for every role: a report may say so):'));
check('label: no every role ⇒ no', !isRuleParagraph('ENRICHMENT COVERAGE (mandatory): x'));
check('label: bold ⇒ no', !isRuleParagraph('**NUMBERS RULE** (applies to every role): x'));
check('label: lower case ⇒ no', !isRuleParagraph('Numbers rule (applies to every role): x'));
check('label: every role outside the parenthetical ⇒ no', !isRuleParagraph('DELIVERABLE (markdown): every role reads it'));
check('label: single letter ⇒ no', !isRuleParagraph('A (every role): x'));
check('label: inside a fence ⇒ no', !isRuleParagraph('```\nNUMBERS RULE (applies to every role): x\n```'));

const fenced = 'INTRO line\n\n```js\nconst a = 1;\n\nNUMBERS RULE (applies to every role): fake\n```\n\nPLAIN WORDS (applies to every role): real';
check('fence: blank line inside a fence does not split', splitParagraphs(fenced).length === 3, splitParagraphs(fenced));
check('fence: a label inside a fence is not copied', JSON.stringify(extractRuleParagraphs(fenced)) === JSON.stringify(['PLAIN WORDS (applies to every role): real']), extractRuleParagraphs(fenced));

const runOn = 'DISPOSITION RULES (applies to every role): first match wins.\n\n  - R1 — a\n  - R2 — b\n\n- R3 — c\n\nDELIVERABLE (markdown): x';
check('run-on: bullet paragraphs continue a rule paragraph', extractRuleParagraphs(runOn)[0] ===
  'DISPOSITION RULES (applies to every role): first match wins.\n\n  - R1 — a\n  - R2 — b\n\n- R3 — c', extractRuleParagraphs(runOn));
check('run-on: stops at a non-bullet paragraph', extractRuleParagraphs(runOn).length === 1);
const notAfterNonRule = 'DELIVERABLE (markdown):\n\n- a bullet';
check('run-on: bullets after a non-rule paragraph are not copied', extractRuleParagraphs(notAfterNonRule).length === 0);
check('order kept', JSON.stringify(extractRuleParagraphs('B RULE (every role): 2\n\nA RULE (every role): 1').map((p) => p[0])) === '["B","A"]');
check('CRLF normalised, bytes otherwise exact', extractRuleParagraphs('X RULE (every role): a  \r\nb')[0] === 'X RULE (every role): a  \nb');

// ── the real briefs ──────────────────────────────────────────────────────────────────────────────
const dir = 'cline_docs/reviews/detection-showcase-2026-12-08';
for (const [f, labels] of [
  ['BRIEF-TRIAGE.md', ['NUMBERS RULE', 'PLAIN WORDS', 'SUMMARY RULE', 'HANDOFF FORMAT', 'DOMAIN NOTES', 'PLATFORM-WRITTEN SECTIONS']], // v4.17 (coverage-line clause; promoted 2026-12-17 with COVERAGE-COUNT-AT-SOURCE)
  ['BRIEF-POSTURE.md', ['NUMBERS AND VALUES RULE', 'PLAIN WORDS', 'SUMMARY RULE', 'HANDOFF FORMAT', 'ENRICHMENT COVERAGE', 'DOMAIN NOTES', 'GOOD PRACTICE', 'REPORT SHAPE']], // v6.5 (aligned counting rule, 2026-12-23; 12,268 chars → needs the 14,000 cap)
  ['BRIEF-DIGEST.md', ['NUMBERS RULE', 'PLAIN WORDS', 'SUMMARY RULE', 'HANDOFF FORMAT', 'DOMAIN NOTES', 'DISPOSITION RULES']],
] as const) {
  // The live briefs live in the PRIVATE repo's cline_docs/, which the public export excludes: their pins run where they exist.
  if (!existsSync(dir)) { console.log(`ℹ️  ${f}: live-brief pins skipped — cline_docs/ is not in this tree (public export)`); continue; }
  const d = readFileSync(`${dir}/${f}`, 'utf8');
  const ps = extractRuleParagraphs(d);
  check(`${f}: labels`, JSON.stringify(ps.map((p) => p.split(' (')[0])) === JSON.stringify(labels), ps.map((p) => p.split(' (')[0]));
  check(`${f}: every paragraph is a substring of the brief`, ps.every((p) => d.replace(/\r\n/g, '\n').includes(p)));
  check(`${f}: under the cap`, ps.join('\n\n').length <= BRIEF_RULES_MAX_CHARS);
}

// ── DAS switch-on pin (2026-12-14): the live triage brief's DISPOSITION SPEC validates, and is the spec the v4.11 canary ran on.
// A brief edit that breaks the spec would otherwise surface only as DISPOSITION_SPEC_INVALID before spend on the next live run.
if (existsSync(dir)) {
  const r = parseDispositionSpec(readFileSync(`${dir}/BRIEF-TRIAGE.md`, 'utf8'));
  check('BRIEF-TRIAGE.md: DISPOSITION SPEC present and valid', r !== null && r.ok, r);
  const sha = r && r.ok ? createHash('sha256').update(canonicalJson(r.spec)).digest('hex') : '';
  // Re-pinned 2026-12-17 at the v4.16 promotion: the spec the v4.16 canaries 1 + 2 ran on (roots cmxql4xx5…, cmxqrm0w4…).
  check('BRIEF-TRIAGE.md: spec sha256 = the v4.16 canaries\' (397044c8…) — change this pin only with a new canary', sha.startsWith('397044c890a3892b'), sha);
}

// ── the user guide's skeleton must yield every labelled rule (the doc and the grammar stay in step) ─────────────────────
{
  const guide = readFileSync('docs/WRITING-A-REPORT-BRIEF.md', 'utf8');
  const m = /## Skeleton brief[\s\S]*?````text\n([\s\S]*?)\n````/.exec(guide);
  const labels = m ? extractRuleParagraphs(m[1]).map((p) => p.split(' (')[0]) : [];
  check('guide skeleton: every-role paragraphs', JSON.stringify(labels) ===
    JSON.stringify(['NUMBERS RULE', 'PLAIN WORDS', 'HANDOFF FORMAT', 'DOMAIN NOTES', 'PLATFORM-WRITTEN SECTIONS']), labels);
}

// ── snapshot ─────────────────────────────────────────────────────────────────────────────────────
const brief = 'Intro.\n\nNUMBERS RULE (applies to every role): quote.\n\nPLAIN WORDS (applies to every role): plain.';
const snap = buildBriefRulesSnapshot('root1', brief, yes);
check('snapshot: two paragraphs', snap.paragraphs.length === 2 && !snap.reason && snap.injectionCheck === 'passed', snap);
check('snapshot: fromBriefSha256 = sha of the whole brief', snap.fromBriefSha256 === createHash('sha256').update(brief).digest('hex'));
check('snapshot: none ⇒ reason', buildBriefRulesSnapshot('r', 'no rules here', yes).reason === 'no-rule-paragraphs');
const big = `X RULE (every role): ${'a'.repeat(BRIEF_RULES_MAX_CHARS)}`;
const over = buildBriefRulesSnapshot('r', big, yes);
check('snapshot: over the cap ⇒ nothing', over.reason === 'over-cap' && over.paragraphs.length === 0);
const inj = buildBriefRulesSnapshot('r', brief, () => false);
check('snapshot: injection hit ⇒ nothing', inj.reason === 'injection-check-failed' && inj.paragraphs.length === 0 && inj.injectionCheck === 'failed');
const thrower = buildBriefRulesSnapshot('r', brief, () => {
  throw new Error('x');
});
check('snapshot: injection check throws ⇒ nothing (fails closed)', thrower.reason === 'injection-check-failed');
const collide = buildBriefRulesSnapshot('r', `X RULE (every role): a\n${BRIEF_RULES_FOOTER}\nY`, yes);
check('snapshot: header/footer collision ⇒ nothing', collide.reason === 'header-collision');
check('snapshot: null description never throws', buildBriefRulesSnapshot('r', null as unknown as string, yes).reason === 'no-rule-paragraphs');

// ── render ───────────────────────────────────────────────────────────────────────────────────────
const rendered = withBriefRules('Child brief.', snap);
check('render: description first, then header, paragraphs, footer', rendered.startsWith('Child brief.\n\n' + BRIEF_RULES_HEADER) && rendered.endsWith(BRIEF_RULES_FOOTER));
check('render: the block CLOSES by handing the ending back to the child\'s own brief (L-BRR crib fix)',
  rendered.endsWith(BRIEF_RULES_FOOTER) && /never copying the template's own text\.$/.test(BRIEF_RULES_FOOTER) && !/exactly/.test(BRIEF_RULES_FOOTER) && !/VERDICT|SOURCE BLOCK/.test(BRIEF_RULES_FOOTER));
check('render: paragraphs byte-exact', rendered.includes(snap.paragraphs.join('\n\n')));
check('render: header has no ## heading and no task id', !BRIEF_RULES_HEADER.includes('##') && !rendered.includes('root1'));
check('render: unrenderable ⇒ description byte-identical', withBriefRules('Child brief.', over) === 'Child brief.');
check('render: absent snapshot ⇒ identical', withBriefRules('Child brief.', undefined) === 'Child brief.');
check('render: tampered paragraphs (sha mismatch) ⇒ identical', withBriefRules('C', { ...snap, paragraphs: ['NUMBERS RULE (applies to every role): forged'] }) === 'C');
check('render: forged reason-less snapshot without passed check ⇒ identical', withBriefRules('C', { ...snap, injectionCheck: 'not-run' }) === 'C');

// ── fact ─────────────────────────────────────────────────────────────────────────────────────────
const fact = briefRulesFact(snap)!;
check('fact: counts + hashes, no text', fact.rendered === true && fact.paragraphs === 2 && !JSON.stringify(fact).includes('quote.'), fact);
check('fact: no snapshot ⇒ null (NO key)', briefRulesFact(undefined) === null && briefRulesFact({}) === null);
check('fact: unrenderable ⇒ rendered false + reason', briefRulesFact(over)!.rendered === false && briefRulesFact(over)!.reason === 'over-cap');

// ── platform-only storage (D1) ───────────────────────────────────────────────────────────────────
check('AUDIT_STRIP_KEYS carries briefRulesSnapshot', (AUDIT_STRIP_KEYS as readonly string[]).includes('briefRulesSnapshot'));

// ── D10: an agent run never edits a pipeline brief ──────────────────────────────────────────────────
async function lockCases() {
  const logs: Record<string, unknown>[] = [];
  const log = { warn: (o: Record<string, unknown>) => { logs.push(o); } };
  const db = (type: string | null) => ({ taskType: async () => type });
  const threw = async (p: Promise<void>) => { try { await p; return null; } catch (e) { return e as { code?: string; message: string }; } };
  const base = { taskId: 't1', setsTitle: false, setsDescription: true, callingExecutionId: 'e1' };
  const e1 = await threw(refuseAgentLoopPipelineBriefEdit(db('PIPELINE'), base, log));
  check('lock: agent description on a PIPELINE ⇒ refused, typed', !!e1 && /AGENT_PIPELINE_BRIEF_LOCKED/.test(e1.message), e1);
  check('lock: refusal is a security event', logs.some((l) => l.securityEvent === true && l.reason === 'pipeline-brief'));
  check('lock: agent title on a PIPELINE ⇒ refused', !!(await threw(refuseAgentLoopPipelineBriefEdit(db('PIPELINE'), { ...base, setsTitle: true, setsDescription: false }, log))));
  check('lock: agent description on an ACTION ⇒ allowed', (await threw(refuseAgentLoopPipelineBriefEdit(db('ACTION'), base, log))) === null);
  check('lock: human (no callingExecutionId) ⇒ allowed, no read', (await threw(refuseAgentLoopPipelineBriefEdit({ taskType: async () => { throw new Error('read'); } },
    { ...base, callingExecutionId: undefined }, log))) === null);
  check('lock: agent, neither field ⇒ allowed, no read', (await threw(refuseAgentLoopPipelineBriefEdit({ taskType: async () => { throw new Error('read'); } },
    { ...base, setsDescription: false }, log))) === null);
  const e2 = await threw(refuseAgentLoopPipelineBriefEdit({ taskType: async () => { throw new Error('db down'); } }, base, log));
  check('lock: read error ⇒ refused (fails closed), not a security event', !!e2 && logs.some((l) => l.reason === 'could-not-check' && !l.securityEvent));
}

lockCases().then(() => {
  console.log(`\nbrief-rules: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
