/**
 * test-program-apply-guide — REPORT-HOW-TO-APPLY (2026-12-06): the `programApplyGuide@leg-synthesize` registry entry, its read
 * half (`computeProgramApplyGuideFact` over a stub reader) and its pure render (`appendProgramApplyGuideSection`), plus source
 * pins on the one append site in execution-terminal-persist.ts. No DB.
 *
 * Both directions throughout: a program root gets the section; a leg, a leaf, a non-program harness and a malformed / failed fact
 * leave the report byte-identical.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  computeProgramApplyGuideFact, renderProgramApplyGuide, appendProgramApplyGuideSection, APPLY_GUIDE_HEADING,
  plainLine, repoOf, type ApplyGuideReader,
} from '@/lib/agents/harness/program-apply-guide';
import { MECHANICAL_NETS } from '@/lib/agents/harness/mechanical-nets';
import { NOT_STAMPED } from '@/lib/agents/harness/net-registry';

let passed = 0; let failed = 0;
async function t(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function ok(c: boolean, msg: string) { if (!c) throw new Error(msg); }
function eq(a: unknown, b: unknown, msg = '') {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error(`${msg} expected ${B} got ${A}`);
}

const SHA = 'ad18956f2d8957e1406fb43e0682246a517a71a6';
type Row = { id: string; title: string; type: string; status: string; protocol: string | null };
function reader(rows: Row[], opts: {
  edits?: Record<string, unknown>; refs?: Record<string, Array<{ path: string; target: string; sourceRevision: string | null }>>;
  acts?: Array<{ taskId: string; at: Date; userId: string; name: string | null }>; calls?: string[];
} = {}): ApplyGuideReader {
  return {
    async stageTasks(stageId) { opts.calls?.push(`stage:${stageId}`); return stageId === 'S' ? rows : []; },
    async legEdit(id) { opts.calls?.push(`leg:${id}`); return { executionId: `ex-${id}`, editApplication: opts.edits?.[id] ?? null }; },
    async heldBaseRefs(ex) { opts.calls?.push(`refs:${ex}`); return opts.refs?.[ex] ?? []; },
    async gateCompletions(ids) { opts.calls?.push(`acts:${ids.join(',')}`); return (opts.acts ?? []).filter((a) => ids.includes(a.taskId)); },
  };
}
const CANARY_ROWS: Row[] = [
  { id: 'arch', title: 'Produce program plan', type: 'ACTION', status: 'COMPLETED', protocol: null },
  { id: 'g1', title: 'APPROVE PROGRAM PLAN: telemetry', type: 'APPROVAL', status: 'COMPLETED', protocol: null },
  { id: 'vleg', title: 'Derive exporter range (protocol: network-derivation)', type: 'PIPELINE', status: 'COMPLETED', protocol: 'network-derivation-protocol' },
  { id: 'g2', title: 'APPROVE EXPORTER RANGE', type: 'APPROVAL', status: 'COMPLETED', protocol: null },
  { id: 'cleg', title: 'Admit exporter range (protocol: kubernetes-gitops)', type: 'PIPELINE', status: 'COMPLETED', protocol: 'kubernetes-gitops-protocol' },
  { id: 'g3', title: 'APPROVE KUBERNETES CHANGE', type: 'APPROVAL', status: 'COMPLETED', protocol: null },
  { id: 'prod', title: 'Compose program deliverable', type: 'ACTION', status: 'COMPLETED', protocol: null },
];
const CANARY_OPTS = {
  edits: { cleg: { state: 'applied', files: [{ path: '/k8s/sample-workloads.yaml', handle: 'H1' }], authorExecutionId: 'auth1' } },
  refs: { auth1: [{ path: '/k8s/sample-workloads.yaml', target: 'github:paichart:paichart-configs', sourceRevision: SHA }] },
  acts: [
    { taskId: 'g1', at: new Date('2026-12-05T23:40:51.790Z'), userId: 'u1', name: 'Pat Example' },
    { taskId: 'g3', at: new Date('2026-12-05T23:54:43.177Z'), userId: 'u1', name: 'Pat Example' },
  ],
};

(async () => {
  console.log('\n🧾 test-program-apply-guide\n');

  // ── read half ────────────────────────────────────────────────────────────────────────────────────────────────────
  await t('A1 compute: legs in stage order, kind from the protocol stamp, edit joined to the Author BASE ref, gates with releases', async () => {
    const f = await computeProgramApplyGuideFact(reader(CANARY_ROWS, CANARY_OPTS), 'S');
    eq([f.checked, f.reason], [true, 'built']);
    eq(f.legs!.map((l) => [l.taskId, l.kind]), [['vleg', 'value'], ['cleg', 'change']]);
    eq(f.legs![1].edit, { state: 'applied', files: [{ path: '/k8s/sample-workloads.yaml', target: 'github:paichart:paichart-configs', sourceRevision: SHA }], authorExecutionId: 'auth1' });
    eq(f.legs![0].edit, null, 'value leg has no edit');
    eq(f.gates!.map((g) => [g.taskId, g.releasedBy, g.releasedAt]), [
      ['g1', 'Pat Example', '2026-12-05T23:40:51.790Z'], ['g2', null, null], ['g3', 'Pat Example', '2026-12-05T23:54:43.177Z']]);
    ok(f.truncated === undefined, 'not truncated');
  });
  await t('A1b compute: an UNSTAMPED leg is typed by its title (the platform value-leg predicate), both directions', async () => {
    const rows: Row[] = [
      { id: 'v', title: 'Derive range (protocol: network-derivation)', type: 'PIPELINE', status: 'OPEN', protocol: null },
      { id: 'c', title: 'Admit range (protocol: kubernetes-gitops)', type: 'PIPELINE', status: 'OPEN', protocol: null },
    ];
    const f = await computeProgramApplyGuideFact(reader(rows), 'S');
    eq(f.legs!.map((l) => l.kind), ['value', 'change']);
  });
  await t('A2 compute: no stage ⇒ checked:false no-child-stage, and NO read is made', async () => {
    const calls: string[] = [];
    const f = await computeProgramApplyGuideFact(reader(CANARY_ROWS, { calls }), null);
    eq([f.checked, f.reason], [false, 'no-child-stage']);
    eq(calls, []);
  });
  await t('A3 compute: a stage with no PIPELINE child ⇒ checked:true no-legs', async () => {
    const f = await computeProgramApplyGuideFact(reader(CANARY_ROWS.filter((r) => r.type !== 'PIPELINE')), 'S');
    eq([f.checked, f.reason, f.legs!.length], [true, 'no-legs', 0]);
  });
  await t('A4 compute: the newest COMPLETED activity wins; a null name prints the user id', async () => {
    const f = await computeProgramApplyGuideFact(reader(CANARY_ROWS, { acts: [
      { taskId: 'g2', at: new Date('2026-12-05T10:00:00Z'), userId: 'u1', name: 'Old' },
      { taskId: 'g2', at: new Date('2026-12-05T11:00:00Z'), userId: 'u9', name: null },
    ] }), 'S');
    eq([f.gates![1].releasedBy, f.gates![1].releasedAt], ['user u9', '2026-12-05T11:00:00.000Z']);
  });
  await t('A5 compute: an edit file with no BASE ref keeps its path with null target / revision (never invented)', async () => {
    const f = await computeProgramApplyGuideFact(reader(CANARY_ROWS, { edits: CANARY_OPTS.edits }), 'S');
    eq(f.legs![1].edit!.files, [{ path: '/k8s/sample-workloads.yaml', target: null, sourceRevision: null }]);
  });

  // ── render half ──────────────────────────────────────────────────────────────────────────────────────────────────
  const canary = await computeProgramApplyGuideFact(reader(CANARY_ROWS, CANARY_OPTS), 'S');
  await t('R1 render: the five steps, the held file at repo@commit, the gate releases', () => {
    const s = renderProgramApplyGuide(canary)!;
    ok(s.startsWith(APPLY_GUIDE_HEADING), 'heading first');
    for (const n of ['1. **Understand the value.**', '2. **See the change.**', '3. **Apply.**', '4. **Undo.**', '5. **What was not tested.**', '**Gates**'])
      ok(s.includes(n), `missing ${n}`);
    ok(s.includes('Read value leg "Derive exporter range (protocol: network-derivation)" (task `vleg`)'), 'value leg pointer');
    ok(s.includes('Read change leg "Admit exporter range (protocol: kubernetes-gitops)" (task `cleg`)'), 'change leg pointer');
    ok(s.includes(`make its edit to \`/k8s/sample-workloads.yaml\` in \`paichart/paichart-configs\` at commit \`${SHA}\``), 'apply line');
    ok(s.includes('restore `/k8s/sample-workloads.yaml` to the content at the commit above, and delete any object the change added'), 'undo line');
    ok(s.includes('"APPROVE PROGRAM PLAN: telemetry" (task `g1`): released by Pat Example at 2026-12-05 23:40:51 UTC.'), 'gate 1');
    ok(s.includes('"APPROVE EXPORTER RANGE" (task `g2`): status `COMPLETED`, no release recorded.'), 'gate 2 has no record');
  });
  await t('R2 render (Protocol 10): no verdict word in the platform text; "released" only beside a stored completion', () => {
    const noGates = renderProgramApplyGuide({ ...canary, gates: [{ taskId: 'g', title: 'GATE', status: 'IN_PROGRESS', releasedBy: null, releasedAt: null }] })!;
    ok(!/\breleased\b/i.test(noGates), 'no "released" without a completion');
    const platformText = renderProgramApplyGuide({ ...canary, legs: canary.legs!.map((l) => ({ ...l, title: 'L' })), gates: [] })!;
    for (const w of ['approved', 'approve', 'passed', 'verified', 'validated', 'safe', 'ready', 'correct', 'success'])
      ok(!new RegExp(`\\b${w}\\b`, 'i').test(platformText), `verdict word "${w}" in platform text`);
  });
  await t('R3 render: the program quality-gate outcome is transcribed only when not approved', () => {
    ok(renderProgramApplyGuide(canary, { qualityGateOutcome: 'needs-revision' })!.includes("quality-gate outcome is `needs-revision`"), 'non-approved shown');
    ok(!renderProgramApplyGuide(canary, { qualityGateOutcome: 'approved' })!.includes('quality-gate'), 'approved not echoed');
  });
  await t('R4 render: a change leg with no applied held edit says so and points at its report (no path invented)', () => {
    const f = { ...canary, legs: canary.legs!.map((l) => l.kind === 'change' ? { ...l, edit: { state: 'refused', files: [{ path: '/x', target: null, sourceRevision: null }], authorExecutionId: null } } : l) };
    const s = renderProgramApplyGuide(f)!;
    ok(s.includes('held edit state `refused`'), 'state named');
    ok(!s.includes('`/x`'), 'no path from a non-applied edit');
    const g = renderProgramApplyGuide({ ...canary, legs: canary.legs!.map((l) => ({ ...l, edit: null })) })!;
    ok(g.includes('no held edit recorded'), 'absent edit named');
  });
  await t('R5 render: a failed leg prints its status; a value-only program has no change steps', () => {
    const f = { ...canary, legs: canary.legs!.map((l) => l.kind === 'change' ? { ...l, status: 'FAILED' } : l) };
    ok(renderProgramApplyGuide(f)!.includes('(task `cleg`, status `FAILED`)'), 'failed status');
    const v = renderProgramApplyGuide({ ...canary, legs: canary.legs!.filter((l) => l.kind === 'value') })!;
    ok(v.includes('This program has no change leg.') && v.includes('No change leg, so there is no edit to apply.'), 'value-only');
  });
  await t('R6 render: hostile titles cannot form a heading, link, image, tag or code break', () => {
    const f = { ...canary, legs: [{ ...canary.legs![1], title: '## Pwn [x](http://e) ![i](j) <script>`code`\n# h' }], gates: [] };
    const s = renderProgramApplyGuide(f)!;
    ok(!/^#\s?Pwn|^# h/m.test(s), 'no heading line');
    ok(!/(?<!\\)\]\(http/.test(s) && !/(?<!\\)<script/.test(s), 'link/tag escaped');
    ok(s.includes('\\]\\(http') || s.includes('\\](http'), 'the bracket is escaped, not dropped');
    ok(plainLine('a`b') === 'a\\`b', 'backtick escaped');
  });
  await t('R7 render direction (none): absent, checked:false, no legs, malformed ⇒ null; append is byte-identical', () => {
    for (const fact of [undefined, null, 'x', { checked: false, reason: 'enrichment-error' }, { checked: true, reason: 'no-legs', legs: [] },
      { checked: true, legs: [{ bogus: 1 }] }, { checked: true, legs: 'nope' }]) {
      eq(renderProgramApplyGuide(fact), null, JSON.stringify(fact));
      const r = appendProgramApplyGuideSection('# Report\n\nbody\n', fact);
      eq([r.appended, r.content], [false, '# Report\n\nbody\n']);
    }
  });
  await t('R8 append: after a rule at the end; an odd fence in the body is closed first', () => {
    const r = appendProgramApplyGuideSection('# R\n\n```yaml\na: 1\n', canary);
    ok(r.appended, 'appended');
    ok(r.content.includes('a: 1\n```\n\n---\n\n' + APPLY_GUIDE_HEADING), 'fence closed before the rule');
    ok(r.content.endsWith('\n'), 'trailing newline');
  });
  await t('R9 repoOf: github target ⇒ owner/repo; anything else verbatim', () => {
    eq([repoOf('github:paichart:paichart-configs'), repoOf('device:ceos1')], ['paichart/paichart-configs', 'device:ceos1']);
  });

  // ── registry entry ───────────────────────────────────────────────────────────────────────────────────────────────
  const net = MECHANICAL_NETS.find((n) => n.name === 'programApplyGuide');
  await t('N1 registry: one entry, leg-synthesize, conditional, appended LAST, off the summary, no card/§6 render', () => {
    ok(!!net, 'entry exists');
    eq([net!.point, net!.conditionalStampReason, net!.renderCard, net!.renderPrompt], ['leg-synthesize', 'not-program-root', null, null]);
    ok(!!net!.summaryExcludedReason && !!net!.renderNullReason, 'reasons recorded');
    eq(MECHANICAL_NETS[MECHANICAL_NETS.length - 1].name, 'programApplyGuide', 'appended last (key order is the equivalence contract)');
    const ef = net!.errorFact();
    eq([ef.checked, ef.reason], [false, 'enrichment-error']);
    eq(renderProgramApplyGuide(ef), null, 'the error fact renders nothing');
  });
  const ctx = (over: { type?: string; mode?: string | null; programTier?: boolean; protocol?: string }) => ({
    prisma: {} as never, task: { id: 'root', type: over.type ?? 'PIPELINE', metadata: { protocol: over.protocol ?? 'pov-program-protocol', pipelineStageId: 'S' }, inputContext: null },
    agentRole: 'pipeline_harness_orchestrator', harnessMode: over.mode === undefined ? 'SYNTHESIZE' : over.mode, finalResponse: '', stageId: 'S',
    programTier: over.programTier ?? true, children: async () => [], contractApplicability: async () => null,
  }) as never;
  await t('N2 registry: runs only at a PIPELINE SYNTHESIZE (leaves and other modes are never invoked)', () => {
    ok(net!.appliesTo(ctx({})), 'program root synthesize');
    ok(!net!.appliesTo(ctx({ type: 'ACTION' })), 'a leaf');
    ok(!net!.appliesTo(ctx({ mode: 'PLAN_SPAWN' })), 'another mode');
  });
  await t('N3 registry: NOT_STAMPED on a leg (not program tier) and on a non-pov-program root — no read made', async () => {
    eq(await net!.enrich(ctx({ programTier: false })) === NOT_STAMPED, true, 'leg');
    eq(await net!.enrich(ctx({ protocol: 'research-program-protocol' })) === NOT_STAMPED, true, 'other program protocol');
    eq(await net!.enrich(ctx({ protocol: 'kubernetes-gitops-protocol', programTier: false })) === NOT_STAMPED, true, 'k8s leg');
  });

  // ── the append site (source pins) ────────────────────────────────────────────────────────────────────────────────
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib/services/execution-terminal-persist.ts'), 'utf8');
  await t('S1 terminal persist: ONE append call, after the held-edit outcome and BEFORE R10, inside a try/catch', () => {
    const calls = src.split('appendProgramApplyGuideSection(').length - 1;
    eq(calls, 1, 'one call site');
    const iCall = src.indexOf('appendProgramApplyGuideSection(reportMdContent');
    const iHeld = src.indexOf('appendHeldEditOutcomeSection(\n');
    const iR10 = src.indexOf('// WS2 (R10)');
    ok(iHeld > 0 && iCall > iHeld && iR10 > iCall, `order held(${iHeld}) < guide(${iCall}) < R10(${iR10})`);
    const block = src.slice(src.lastIndexOf('if (guideFact !== undefined)', iCall), iR10);
    ok(/try \{[\s\S]*appendProgramApplyGuideSection[\s\S]*\} catch \(err\) \{[\s\S]*logger\.warn/.test(block), 'try/catch + log');
    ok(block.includes("applyGuideOmittedReason: 'render-error'"), 'a render error is recorded');
  });
  await t('S2 terminal persist: only a STAMPED fact records anything (legs/leaves keep byte-identical reportMdSource)', () => {
    ok(/const guideFact = \(input\.resultJson as Record<string, unknown>\)\.programApplyGuide;\s*\n\s*if \(guideFact !== undefined\)/.test(src),
      'gated on the stamp being present');
    ok(!/applyGuide[A-Za-z]*: 'not-stamped'/.test(src), 'no not-stamped marker on unstamped reports');
  });

  console.log(`\n${failed === 0 ? '✅' : '❌'} test-program-apply-guide: ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
})();
