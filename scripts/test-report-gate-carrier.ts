#!/usr/bin/env ts-node
/**
 * report-gate-carrier unit tests — REPORT-GATE-STAMP-UNCHECKED (P0, 2026-12-14).
 * Record: cline_docs/reviews/revision-round-2026-12-14/SYNTHESIS.md § P0.
 *
 * The rule under test: an `approved` on an artifact-synthesis PIPELINE root stands ONLY over a fresh, parser-read APPROVED reviewer
 * verdict; every other state forces `needs-revision` with a named reason (unparseable included — audit A3). Blocking stamps are
 * never changed. The carrier is the only writer of `qualityGate.reportGate`. CI-safe: mocks only, no DB. The stub throws on any
 * read it does not model, so a test cannot pass by a read silently returning nothing.
 */
import { applyReportGateCarrier, isReportGateTask, reportReleaseBinding, closedOutcome, REPORT_GATE_PROTOCOLS } from '../lib/agents/harness/report-gate-carrier';
import { ARTIFACT_SYNTHESIS_PROTOCOL } from '../lib/agents/harness/report-measures';
import { authoritativeReadStub, type StubExecution } from './fixtures/authoritative-read-stub';
import * as fs from 'fs';
import * as path from 'path';
import { computeMarkedStringQuotes } from '../lib/agents/harness/marked-string-quotes';
import { EMBEDDED_SERVER, recordedServiceAnswers } from '../lib/agents/harness/raw-tool-witness';

let passed = 0, failed = 0;
async function test(desc: string, fn: () => Promise<void>) {
  try { await fn(); console.log(`✅ ${desc}`); passed++; }
  catch (e) { console.log(`❌ ${desc}\n   ${e instanceof Error ? e.message : e}`); failed++; }
}
function assert(c: boolean, m: string) { if (!c) throw new Error(m); }

const STAGE = 'stage-child';
const T_ROOT = new Date(1_699_999_999_000);
const ROOT = { id: 'root-1', type: 'PIPELINE', title: 'Edge triage (protocol: artifact-synthesis)', povId: 'pov-1', createdAt: T_ROOT,
  metadata: { protocol: 'artifact-synthesis-protocol', pipelineStageId: STAGE } };
const APPROVED = 'Review body.\n\n## VERDICT: APPROVED\nBlocking issues: none\nRationale: fine.\n\nConfidence: 90';
const REFUSED = 'Review body.\n\n## VERDICT: NEEDS-REVISION\nBlocking issues:\n- line 4 states a count with no field\nRationale: x\n\nConfidence: 88';
const T0 = 1_700_000_000_000;
/** v2 (PATH-QUOTE-FIDELITY): a judged Writer draft's clean markedStringQuotes stamp — what every approved fixture below needs. */
const MSQ = (o: Record<string, unknown> = {}) => ({ version: 1, checked: true, reason: 'checked', markers: 4, equal: 4, mismatches: 0, bareMarkers: 0,
  shorthandRefs: 0, recordedAnswers: 10, acquirerExecutionId: 'a-1', locations: [], ...o });
const CLEAN_WRITER = { finalResponse: 'draft', markedStringQuotes: MSQ() };
const logs: Array<{ level: string; msg: string; data: Record<string, unknown> }> = [];
const logger = {
  warn: (data: Record<string, unknown>, msg: string) => { logs.push({ level: 'warn', msg, data }); },
  info: (data: Record<string, unknown>, msg: string) => { logs.push({ level: 'info', msg, data }); },
};

/** A report stage: writer (ACTION) + reviewer (REVIEWER template). The reviewer execution records which writer execution it judged. */
function stage(opts: {
  reviewerText?: string | null; reviewerJudged?: string; writerExecs?: StubExecution[]; noReviewer?: boolean; noReviewerExec?: boolean;
  reviewerContext?: Record<string, unknown>; throwOnTask?: boolean;
  decoy?: boolean; otherRootNamesStage?: boolean; childPov?: string; childAt?: Date; secondWriter?: boolean;
}) {
  const writerExecs = opts.writerExecs ?? [{ id: 'w-1', taskId: 'writer', createdAt: new Date(T0), result: CLEAN_WRITER }];
  const reviewerExecs: StubExecution[] = opts.noReviewer || opts.noReviewerExec ? [] : [{
    id: 'r-1', taskId: 'reviewer', createdAt: new Date(T0 + 1000),
    result: opts.reviewerText === null ? { agentRole: 'publication_reviewer' } : { agentRole: 'publication_reviewer', finalResponse: opts.reviewerText ?? APPROVED },
    context: opts.reviewerContext ?? { chainedPredecessors: { status: 'chained', ids: { writer: opts.reviewerJudged ?? 'w-1' } } },
  }];
  const at = opts.childAt ?? new Date(T0); const pov = opts.childPov ?? 'pov-1';
  const children = [
    { id: 'writer', type: 'ACTION', agentRole: 'editorial_writer', povId: pov, createdAt: at, agentTemplate: { templateType: 'DOCUMENTER' } },
    ...(opts.noReviewer ? [] : [{ id: 'reviewer', type: 'ACTION', agentRole: 'publication_reviewer', povId: 'pov-1', createdAt: new Date(T0), agentTemplate: { templateType: 'REVIEWER' } }]),
    ...(opts.secondWriter ? [{ id: 'writer-2', type: 'ACTION', agentRole: 'editorial_writer', povId: 'pov-1', createdAt: new Date(T0), agentTemplate: { templateType: 'DOCUMENTER' } }] : []),
    ...(opts.decoy ? [{ id: 'decoy', type: 'ACTION', agentRole: 'publication_reviewer', povId: 'pov-1', createdAt: new Date(T0 + 5000), agentTemplate: { templateType: 'REVIEWER' } }] : []),
  ];
  return {
    task: {
      findMany: async (args: { where?: Record<string, any> }) => {
        if (opts.throwOnTask) throw new Error('db down');
        const w = args?.where ?? {};
        if (w.metadata) { // C2(b): which OTHER tasks name this stage
          if (w.metadata.equals !== STAGE || JSON.stringify(w.metadata.path) !== '["pipelineStageId"]') throw new Error(`unexpected ${JSON.stringify(w)}`);
          return opts.otherRootNamesStage ? [{ id: 'old-root' }] : [];
        }
        if (w.stageId !== STAGE) throw new Error(`unexpected stage ${JSON.stringify(w)}`);
        return children;
      },
    },
    ...authoritativeReadStub([...writerExecs, ...reviewerExecs]),
  };
}

async function run(outcome: string, db: any, task: any = ROOT, extra: Record<string, unknown> = {}) {
  const pendingMerge: Record<string, any> = { qualityGate: { outcome, reviewerScore: 80 }, ...extra };
  const res = await applyReportGateCarrier(db, task, pendingMerge, logger);
  return { qg: pendingMerge.qualityGate as Record<string, any>, res };
}

(async () => {
  console.log('🔒 report-gate-carrier — the P0 report gate\n');

  await test('RG-1 approved + fresh APPROVED verdict ⇒ stands; stamp records the check, not forced', async () => {
    const { qg, res } = await run('approved', stage({}));
    assert(qg.outcome === 'approved', `outcome ${qg.outcome}`);
    assert(res.applied && !res.forced, 'applied, not forced');
    assert(qg.reportGate.forced === false && qg.reportGate.reason === null, JSON.stringify(qg.reportGate));
    assert(qg.reportGate.reviewerExecutionId === 'r-1' && qg.reportGate.freshness === 'same' && qg.reportGate.reviewerApproved === true, JSON.stringify(qg.reportGate));
  });

  await test('RG-2 approved + NEEDS-REVISION verdict ⇒ FORCED needs-revision (verdict-not-approved)', async () => {
    const { qg } = await run('approved', stage({ reviewerText: REFUSED }));
    assert(qg.outcome === 'needs-revision', `outcome ${qg.outcome}`);
    assert(qg.reportGate.forced === true && qg.reportGate.reason === 'verdict-not-approved' && qg.reportGate.agentOutcome === 'approved', JSON.stringify(qg.reportGate));
  });

  await test('RG-3 approved + UNPARSEABLE verdict ⇒ FORCED (audit A3: never flag-only)', async () => {
    const { qg } = await run('approved', stage({ reviewerText: 'The draft looks APPROVED to me, ship it.' }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'verdict-unparseable', JSON.stringify(qg));
  });

  await test('RG-4 approved + reviewer result with NO finalResponse ⇒ FORCED reviewer-no-execution (the shared R8 floor never selects an empty execution)', async () => {
    const { qg } = await run('approved', stage({ reviewerText: null }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'reviewer-no-execution', JSON.stringify(qg.reportGate));
  });

  await test('RG-5 approved + STALE verdict (it judged w-1, the writer is now w-2) ⇒ FORCED verdict-stale, even though it reads APPROVED', async () => {
    const db = stage({ writerExecs: [
      { id: 'w-1', taskId: 'writer', createdAt: new Date(T0), result: { finalResponse: 'old' } },
      { id: 'w-2', taskId: 'writer', createdAt: new Date(T0 + 500), result: { finalResponse: 'new' } },
    ], reviewerJudged: 'w-1' });
    const { qg } = await run('approved', db);
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'verdict-stale' && qg.reportGate.reviewerApproved === true, JSON.stringify(qg.reportGate));
  });

  await test('RG-6 approved + freshness UNKNOWN (no chained record) ⇒ FORCED verdict-freshness-unknown', async () => {
    const { qg } = await run('approved', stage({ reviewerContext: {} }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'verdict-freshness-unknown', JSON.stringify(qg.reportGate));
  });

  await test('RG-7 approved + no reviewer child ⇒ FORCED reviewer-absent', async () => {
    const { qg } = await run('approved', stage({ noReviewer: true }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'reviewer-absent', JSON.stringify(qg.reportGate));
  });

  await test('RG-8 approved + reviewer child with no authoritative execution ⇒ FORCED reviewer-no-execution', async () => {
    const { qg } = await run('approved', stage({ noReviewerExec: true }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'reviewer-no-execution', JSON.stringify(qg.reportGate));
  });

  await test('RG-9 approved + database error ⇒ FORCED could-not-check; never throws; logs the error NAME only', async () => {
    logs.length = 0;
    const { qg } = await run('approved', stage({ throwOnTask: true }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'could-not-check', JSON.stringify(qg.reportGate));
    const l = logs.find((x) => x.msg.includes('reading the reviewer verdict failed'));
    assert(!!l && l.data.errorName === 'Error' && !JSON.stringify(l.data).includes('db down'), 'error message must not be logged');
  });

  await test('RG-10 approved + the write re-points pipelineStageId ⇒ FORCED stage-rebind (the stored stage is the evidence)', async () => {
    const { qg } = await run('approved', stage({}), ROOT, { pipelineStageId: 'some-other-stage' });
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'stage-rebind', JSON.stringify(qg.reportGate));
  });

  await test('RG-11 approved on a root with no stored child stage ⇒ FORCED no-child-stage', async () => {
    const t = { ...ROOT, metadata: { protocol: 'artifact-synthesis-protocol' } };
    const { qg } = await run('approved', stage({}), t);
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'no-child-stage', JSON.stringify(qg.reportGate));
  });

  await test('RG-12 needs-revision stamp is NEVER changed — even over a fresh APPROVED verdict (recorded as a fact)', async () => {
    const { qg, res } = await run('needs-revision', stage({}));
    assert(qg.outcome === 'needs-revision' && !res.forced, 'blocking stamps stand');
    assert(qg.reportGate.agreement === 'stamp-blocks-approved-verdict' && qg.reportGate.forced === false, JSON.stringify(qg.reportGate));
  });

  await test('RG-13 escalated stamp is never changed; a stale verdict is recorded as the reason', async () => {
    const db = stage({ writerExecs: [
      { id: 'w-1', taskId: 'writer', createdAt: new Date(T0), result: { finalResponse: 'old' } },
      { id: 'w-2', taskId: 'writer', createdAt: new Date(T0 + 500), result: { finalResponse: 'new' } },
    ], reviewerJudged: 'w-1' });
    const { qg } = await run('escalated', db);
    assert(qg.outcome === 'escalated' && qg.reportGate.forced === false && qg.reportGate.reason === 'verdict-stale', JSON.stringify(qg.reportGate));
  });

  await test('RG-14 an inbound qualityGate.reportGate is DELETED and replaced (platform-only key), and the deletion is logged', async () => {
    logs.length = 0;
    const pendingMerge: Record<string, any> = { qualityGate: { outcome: 'approved', reportGate: { forced: false, reason: null, version: 1 } } };
    await applyReportGateCarrier(stage({ reviewerText: REFUSED }) as any, ROOT, pendingMerge, logger);
    assert(pendingMerge.qualityGate.reportGate.forced === true, 'the planted stamp must not survive');
    assert(logs.some((l) => l.msg.includes('inbound qualityGate.reportGate was deleted')), 'deletion logged');
  });

  await test('RG-15 an inbound reportGate is deleted even on a NON-report task (no other read happens)', async () => {
    const pendingMerge: Record<string, any> = { qualityGate: { outcome: 'approved', reportGate: { forced: false } } };
    const t = { id: 'leg', type: 'PIPELINE', title: 'x (protocol: network-provisioning)', metadata: { protocol: 'network-provisioning-protocol', pipelineStageId: STAGE } };
    const res = await applyReportGateCarrier({} as any, t, pendingMerge, logger);
    assert(!res.applied && !('reportGate' in pendingMerge.qualityGate) && pendingMerge.qualityGate.outcome === 'approved', JSON.stringify(pendingMerge));
  });

  await test('RG-16 change legs, programs and non-PIPELINE tasks are untouched (no read: an empty db would throw)', async () => {
    const cases = [
      { id: 'a', type: 'PIPELINE', title: 'x', metadata: { protocol: 'kubernetes-gitops-protocol', pipelineStageId: STAGE } },
      { id: 'b', type: 'PIPELINE', title: 'x', metadata: { protocol: 'pov-program-protocol', pipelineStageId: STAGE } },
      { id: 'c', type: 'ACTION', title: 'x (protocol: artifact-synthesis)', metadata: { protocol: 'artifact-synthesis-protocol' } },
      { id: 'd', type: 'PIPELINE', title: 'x', metadata: { protocol: null, pipelineStageId: STAGE } },
    ];
    for (const t of cases) {
      const pendingMerge: Record<string, any> = { qualityGate: { outcome: 'approved' } };
      const res = await applyReportGateCarrier({} as any, t, pendingMerge, logger);
      assert(!res.applied && pendingMerge.qualityGate.outcome === 'approved' && !('reportGate' in pendingMerge.qualityGate), `case ${t.id}`);
    }
  });

  await test('RG-17 (C1) a write with no outcome FORCES needs-revision on a report root (a later write can never erase a forced stamp)', async () => {
    const pendingMerge: Record<string, any> = { qualityGate: { reviewerScore: 50, notes: 'x' } };
    const res = await applyReportGateCarrier({} as any, ROOT, pendingMerge, logger);
    assert(res.forced && pendingMerge.qualityGate.outcome === 'needs-revision' && pendingMerge.qualityGate.reportGate.reason === 'outcome-absent'
      && pendingMerge.qualityGate.notes === 'x', JSON.stringify(pendingMerge));
  });

  await test('RG-17b (C1) qualityGate null / false / 0 / a string / an array — each forced to an object with needs-revision', async () => {
    for (const [v, want] of [[null, 'outcome-absent'], [false, 'outcome-unrecognised'], [0, 'outcome-unrecognised'],
      ['approved', 'outcome-unrecognised'], [['approved'], 'outcome-unrecognised']] as const) {
      const pendingMerge: Record<string, any> = { qualityGate: v };
      const res = await applyReportGateCarrier({} as any, ROOT, pendingMerge, logger);
      assert(res.forced && pendingMerge.qualityGate && pendingMerge.qualityGate.outcome === 'needs-revision'
        && pendingMerge.qualityGate.reportGate.reason === want, `value ${JSON.stringify(v)} → ${JSON.stringify(pendingMerge)}`);
    }
  });

  await test('RG-17c (C1) unrecognised outcome words ("APPROVED", "approved ", "released") force; the stamp carries a closed word only (C4)', async () => {
    for (const v of ['APPROVED', 'approved ', 'released']) {
      const pendingMerge: Record<string, any> = { qualityGate: { outcome: v } };
      await applyReportGateCarrier({} as any, ROOT, pendingMerge, logger);
      const rg = pendingMerge.qualityGate.reportGate;
      assert(pendingMerge.qualityGate.outcome === 'needs-revision' && rg.reason === 'outcome-unrecognised' && rg.agentOutcome === 'other'
        && rg.agentOutcomeChars === v.length && !Object.values(rg).includes(v), JSON.stringify(rg));
    }
  });

  await test('RG-17d off report roots, a non-object or outcome-less qualityGate is left exactly as written', async () => {
    const t = { id: 'leg', type: 'PIPELINE', title: 'x', metadata: { protocol: 'network-provisioning-protocol' } };
    const pendingMerge: Record<string, any> = { qualityGate: null };
    const res = await applyReportGateCarrier({} as any, t, pendingMerge, logger);
    assert(!res.applied && pendingMerge.qualityGate === null, JSON.stringify(pendingMerge));
  });

  await test('RG-20 (C2a) a DECOY second reviewer-typed child makes the stage ambiguous: approved FORCED reviewer-ambiguous', async () => {
    const { qg } = await run('approved', stage({ decoy: true }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'reviewer-ambiguous', JSON.stringify(qg.reportGate));
  });

  await test('RG-21 (C2b) the stored stage is named by ANOTHER task (a two-step re-point to an older run): FORCED stage-not-of-run', async () => {
    const { qg } = await run('approved', stage({ otherRootNamesStage: true }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'stage-not-of-run', JSON.stringify(qg.reportGate));
  });

  await test('RG-22 (C2c) a stage child in ANOTHER POV, or created before the root: FORCED stage-not-of-run', async () => {
    const a = await run('approved', stage({ childPov: 'pov-2' }));
    const b = await run('approved', stage({ childAt: new Date(T_ROOT.getTime() - 1) }));
    assert(a.qg.reportGate.reason === 'stage-not-of-run' && b.qg.reportGate.reason === 'stage-not-of-run', JSON.stringify([a.qg.reportGate, b.qg.reportGate]));
  });

  await test('RG-23 (C2c) a root whose POV or creation time is unknown cannot prove the stage is its own: FORCED could-not-check', async () => {
    const { qg } = await run('approved', stage({}), { ...ROOT, povId: null });
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'could-not-check', JSON.stringify(qg.reportGate));
  });

  await test('RG-24 (C5) a chained record with ZERO predecessors is not fresh: FORCED verdict-freshness-unknown', async () => {
    const { qg } = await run('approved', stage({ reviewerContext: { chainedPredecessors: { status: 'chained', ids: {} } } }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'verdict-freshness-unknown', JSON.stringify(qg.reportGate));
  });

  await test('RG-25 (C3) release binding: bound when the CURRENT reviewer execution judged the released source execution; unbound otherwise', async () => {
    const execs: StubExecution[] = [
      { id: 'w-1', taskId: 'writer', createdAt: new Date(T0), result: { finalResponse: 'draft' } },
      { id: 'r-1', taskId: 'reviewer', createdAt: new Date(T0 + 1000), result: { finalResponse: APPROVED },
        context: { chainedPredecessors: { status: 'chained', ids: { writer: 'w-1' } } } },
    ];
    const db: any = authoritativeReadStub(execs);
    const findUnique = db.agentExecution.findUnique;
    db.agentExecution.findUnique = async (a: any) => { const r = await findUnique({ where: a.where }); return r ? { ...r, taskId: r.taskId } : null; };
    // SBPW lane 2: the binding reads the released Writer task's metadata (opt-in) — a non-opted Writer, so these outcomes are unchanged.
    db.task = { ...(db.task ?? {}), findUnique: async () => ({ metadata: {} }), findMany: async () => [] };
    const gate = { outcome: 'approved', reportGate: { reviewerExecutionId: 'r-1' } };
    assert(await reportReleaseBinding(db, ROOT, gate, { taskId: 'writer', executionId: 'w-1' }) === null, 'bound');
    assert(await reportReleaseBinding(db, ROOT, gate, { taskId: 'writer', executionId: 'w-2' }) === 'deliverable-not-reviewed', 'other execution');
    assert(await reportReleaseBinding(db, ROOT, gate, { taskId: 'harvester', executionId: 'h-1' }) === 'deliverable-not-reviewed', 'other task');
    assert(await reportReleaseBinding(db, ROOT, { outcome: 'approved' }, { taskId: 'writer', executionId: 'w-1' }) === 'no-gate-reviewer', 'no stamp');
    assert(await reportReleaseBinding(db, ROOT, { outcome: 'approved', reportGate: { reviewerExecutionId: 'gone' } }, { taskId: 'writer', executionId: 'w-1' }) === 'could-not-check', 'missing row');
    const boom = { agentExecution: { findUnique: async () => { throw new Error('x'); }, findMany: async () => [] }, agentArtifact: { findFirst: async () => null },
      task: { findUnique: async () => null, findMany: async () => [] } };
    assert(await reportReleaseBinding(boom, ROOT, gate, { taskId: 'writer', executionId: 'w-1' }) === 'could-not-check', 'throw ⇒ banner');
    assert(await reportReleaseBinding(db, ROOT, { outcome: 'needs-revision' }, { taskId: 'writer', executionId: 'w-9' }) === null, 'a blocking outcome already gets its banner');
    const leg = { type: 'PIPELINE', metadata: { protocol: 'network-provisioning-protocol' } };
    assert(await reportReleaseBinding(db, leg, { outcome: 'approved' }, { taskId: 'x', executionId: null }) === null, 'change legs untouched');
  });

  await test('RG-25b (N2) a NEWER reviewer execution replaced the stamped one ⇒ deliverable-not-reviewed', async () => {
    const db: any = authoritativeReadStub([
      { id: 'w-1', taskId: 'writer', createdAt: new Date(T0), result: { finalResponse: 'draft' } },
      { id: 'r-1', taskId: 'reviewer', createdAt: new Date(T0 + 1000), result: { finalResponse: APPROVED }, context: { chainedPredecessors: { status: 'chained', ids: { writer: 'w-1' } } } },
      { id: 'r-2', taskId: 'reviewer', createdAt: new Date(T0 + 2000), result: { finalResponse: REFUSED }, context: { chainedPredecessors: { status: 'chained', ids: { writer: 'w-1' } } } },
    ]);
    const gate = { outcome: 'approved', reportGate: { reviewerExecutionId: 'r-1' } };
    assert(await reportReleaseBinding(db, ROOT, gate, { taskId: 'writer', executionId: 'w-1' }) === 'deliverable-not-reviewed', 'superseded reviewer');
  });

  await test('RG-27 (R1) a stage with 51 children is never judged from a window: FORCED stage-too-large; 50 children are judged', async () => {
    const big = (n: number) => {
      const db: any = stage({});
      const base = db.task.findMany;
      db.task.findMany = async (a: any) => {
        if (a.where.metadata) return base(a);
        const kids = await base(a);
        const pad = Array.from({ length: n - kids.length }, (_, i) => ({ id: `pad-${i}`, type: 'ACTION', agentRole: 'data_analyst', povId: 'pov-1', createdAt: new Date(T0), agentTemplate: { templateType: 'ANALYST' } }));
        return [...kids, ...pad].slice(0, a.take);
      };
      return db;
    };
    const a = await run('approved', big(51));
    const b = await run('approved', big(50));
    assert(a.qg.outcome === 'needs-revision' && a.qg.reportGate.reason === 'stage-too-large', JSON.stringify(a.qg.reportGate));
    assert(b.qg.outcome === 'approved' && b.qg.reportGate.reason === null, JSON.stringify(b.qg.reportGate));
  });

  await test('RG-26 (C4/C6) closed outcome words; ONE protocol constant shared with the report measures', async () => {
    assert(closedOutcome('approved').word === 'approved' && closedOutcome(undefined).word === 'absent' && closedOutcome('x y').word === 'other', 'closed');
    assert(REPORT_GATE_PROTOCOLS.length === 1 && REPORT_GATE_PROTOCOLS[0] === ARTIFACT_SYNTHESIS_PROTOCOL, 'one constant');
  });

  await test('RG-14b the planted-reportGate deletion is logged as a security event', async () => {
    logs.length = 0;
    const pendingMerge: Record<string, any> = { qualityGate: { outcome: 'approved', reportGate: { forced: false } } };
    await applyReportGateCarrier(stage({}) as any, ROOT, pendingMerge, logger);
    assert(logs.some((l) => l.msg.includes('inbound qualityGate.reportGate was deleted') && l.data.securityEvent === true), 'securityEvent');
  });

  await test('RG-18 the protocol is read from the STAMP: a title token alone does not apply when a stamp says otherwise', async () => {
    assert(!isReportGateTask({ type: 'PIPELINE', title: 'x (protocol: artifact-synthesis)', metadata: { protocol: 'network-provisioning-protocol' } }), 'stamp wins');
    assert(isReportGateTask({ type: 'PIPELINE', title: 'x (protocol: artifact-synthesis)', metadata: {} }), 'unstamped falls back to the title token');
  });

  await test('RG-19 the NEWEST authoritative reviewer execution decides (an older refusing run is ignored)', async () => {
    const db: any = stage({});
    // an older refusing reviewer run on the same task, judged the same writer — the selector takes the newest SUCCESS
    const older: StubExecution = { id: 'r-0', taskId: 'reviewer', createdAt: new Date(T0 + 100), result: { agentRole: 'publication_reviewer', finalResponse: REFUSED },
      context: { chainedPredecessors: { status: 'chained', ids: { writer: 'w-1' } } } };
    const db2 = { ...db, ...authoritativeReadStub([
      { id: 'w-1', taskId: 'writer', createdAt: new Date(T0), result: CLEAN_WRITER }, older,
      { id: 'r-1', taskId: 'reviewer', createdAt: new Date(T0 + 1000), result: { agentRole: 'publication_reviewer', finalResponse: APPROVED },
        context: { chainedPredecessors: { status: 'chained', ids: { writer: 'w-1' } } } },
    ]) };
    const { qg } = await run('approved', db2);
    assert(qg.outcome === 'approved' && qg.reportGate.reviewerExecutionId === 'r-1', JSON.stringify(qg.reportGate));
  });

  // ── REPORT GATE v2 — condition 8, PATH-QUOTE-FIDELITY (2026-12-19; DESIGN-v0 §2) ─────────────────────────────────────────────────
  const w1 = (result: Record<string, unknown> | null): StubExecution[] => [{ id: 'w-1', taskId: 'writer', createdAt: new Date(T0), result }];

  await test('RG-28 v2: approved over a judged Writer with 0 mismatches STANDS; the stamp is version 2 and records quoteMismatches 0', async () => {
    const { qg } = await run('approved', stage({}));
    assert(qg.outcome === 'approved' && qg.reportGate.version === 2 && qg.reportGate.quoteMismatches === 0 && qg.reportGate.reason === null, JSON.stringify(qg.reportGate));
  });

  await test('RG-29 v2: the judged Writer has 2 mismatches (canary 5b shape) ⇒ FORCED needs-revision, quote-not-as-returned, quoteMismatches 2', async () => {
    const { qg, res } = await run('approved', stage({ writerExecs: w1({ finalResponse: 'draft', markedStringQuotes: MSQ({ equal: 2, mismatches: 2 }) }) }));
    assert(qg.outcome === 'needs-revision' && res.forced && qg.reportGate.reason === 'quote-not-as-returned' && qg.reportGate.quoteMismatches === 2
      && qg.reportGate.reviewerApproved === true, JSON.stringify(qg.reportGate));
  });

  await test('RG-30 v2 (owner Q6): the judged Writer has NO stamp (a run in flight across the deploy) ⇒ FORCED quote-fact-absent', async () => {
    const { qg } = await run('approved', stage({ writerExecs: w1({ finalResponse: 'draft' }) }));
    assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'quote-fact-absent' && qg.reportGate.quoteMismatches === null, JSON.stringify(qg.reportGate));
  });

  await test('RG-31 v2: a stamp that could not check (chain-unreadable / over-budget / no-recorded-answers / enrichment-error) fails CLOSED', async () => {
    for (const reason of ['chain-unreadable', 'over-budget', 'no-recorded-answers', 'enrichment-error']) {
      const { qg } = await run('approved', stage({ writerExecs: w1({ finalResponse: 'draft', markedStringQuotes: MSQ({ checked: false, reason, mismatches: null }) }) }));
      assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'quote-fact-absent', `${reason}: ${JSON.stringify(qg.reportGate)}`);
    }
  });

  await test('RG-32 v2: malformed / forged stamps fail closed (wrong version, checked:true with reason not checked, non-integer or negative count, non-object)', async () => {
    for (const bad of [MSQ({ version: 99 }), MSQ({ reason: 'checked-ok' }), MSQ({ mismatches: 0.5 }), MSQ({ mismatches: -1 }), MSQ({ mismatches: '0' }), 'clean', [MSQ()], null]) {
      const { qg } = await run('approved', stage({ writerExecs: w1({ finalResponse: 'draft', markedStringQuotes: bad }) }));
      assert(qg.outcome === 'needs-revision' && qg.reportGate.reason === 'quote-fact-absent', `${JSON.stringify(bad)}: ${JSON.stringify(qg.reportGate)}`);
    }
  });

  await test('RG-33 v2: no-markers stands; bare markers and shorthand references are COUNTED, never binding (owner Q2, Q3)', async () => {
    const a = await run('approved', stage({ writerExecs: w1({ finalResponse: 'draft', markedStringQuotes: MSQ({ reason: 'no-markers', markers: 0, equal: 0 }) }) }));
    const b = await run('approved', stage({ writerExecs: w1({ finalResponse: 'draft', markedStringQuotes: MSQ({ markers: 5, equal: 2, bareMarkers: 3, shorthandRefs: 7 }) }) }));
    assert(a.qg.outcome === 'approved' && b.qg.outcome === 'approved' && b.qg.reportGate.quoteMismatches === 0, JSON.stringify([a.qg.reportGate, b.qg.reportGate]));
  });

  await test('RG-34 v2: needs-revision / escalated are NEVER changed and never read condition 8 (no quoteMismatches key)', async () => {
    const bad = w1({ finalResponse: 'draft', markedStringQuotes: MSQ({ mismatches: 3 }) });
    const a = await run('needs-revision', stage({ writerExecs: bad }));
    const b = await run('escalated', stage({ writerExecs: bad }));
    assert(a.qg.outcome === 'needs-revision' && a.qg.reportGate.forced === false && a.qg.reportGate.agreement === 'stamp-blocks-approved-verdict'
      && !('quoteMismatches' in a.qg.reportGate), JSON.stringify(a.qg.reportGate));
    assert(b.qg.outcome === 'escalated' && b.qg.reportGate.forced === false && !('quoteMismatches' in b.qg.reportGate), JSON.stringify(b.qg.reportGate));
  });

  await test('RG-35 v2: an earlier condition still decides first (a REFUSED verdict stays verdict-not-approved; condition 8 is not read)', async () => {
    const { qg } = await run('approved', stage({ reviewerText: REFUSED, writerExecs: w1({ finalResponse: 'draft' }) }));
    assert(qg.reportGate.reason === 'verdict-not-approved' && !('quoteMismatches' in qg.reportGate), JSON.stringify(qg.reportGate));
  });

  await test('RG-36 v2: only the JUDGED Writer counts — a second Writer task the reviewer did not chain is ignored; two judged Writers ⇒ absent', async () => {
    const execs: StubExecution[] = [...w1(CLEAN_WRITER),
      { id: 'w2-1', taskId: 'writer-2', createdAt: new Date(T0), result: { finalResponse: 'x', markedStringQuotes: MSQ({ mismatches: 9 }) } }];
    const a = await run('approved', stage({ secondWriter: true, writerExecs: execs }));
    assert(a.qg.outcome === 'approved' && a.qg.reportGate.quoteMismatches === 0, `unjudged writer ignored: ${JSON.stringify(a.qg.reportGate)}`);
    const b = await run('approved', stage({ secondWriter: true, writerExecs: execs,
      reviewerContext: { chainedPredecessors: { status: 'chained', ids: { writer: 'w-1', 'writer-2': 'w2-1' } } } }));
    assert(b.qg.outcome === 'needs-revision' && b.qg.reportGate.reason === 'quote-fact-absent', `two judged: ${JSON.stringify(b.qg.reportGate)}`);
  });

  await test('RG-37 v2: the judged Writer result.json missing or unparseable ⇒ quote-fact-absent; a read error ⇒ could-not-check', async () => {
    const db: any = stage({});
    const ff = db.agentArtifact.findFirst;
    // Only condition 8's read (name: 'result.json' exactly) is altered — the freshness check's own reads of w-1 stay real.
    db.agentArtifact.findFirst = async (a: any) => (a.where.executionId === 'w-1' && a.where.name === 'result.json' ? { content: '{not json' } : ff(a));
    const a = await run('approved', db);
    assert(a.qg.reportGate.reason === 'quote-fact-absent', JSON.stringify(a.qg.reportGate));
    const db2: any = stage({});
    const ff2 = db2.agentArtifact.findFirst;
    db2.agentArtifact.findFirst = async (x: any) => { if (x.where.executionId === 'w-1' && x.where.name === 'result.json') throw new Error('db down'); return ff2(x); };
    const b = await run('approved', db2);
    assert(b.qg.outcome === 'needs-revision' && b.qg.reportGate.reason === 'could-not-check', JSON.stringify(b.qg.reportGate));
  });

  await test('RG-38 v2 stored cases (fact → gate): canary 5b Writer (2 mismatches) ⇒ FORCED quote-not-as-returned; canaries 3 and 4 (0) ⇒ approved unchanged', async () => {
    const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/marked-string-quotes/stored-cases.json'), 'utf8')) as
      { cases: Array<{ label: string; returned: string[]; texts: Record<string, string> }> };
    const outcome: Record<string, string> = {};
    for (const c of fx.cases.filter((x) => ['canary-5b', 'canary-3', 'canary-4'].includes(x.label))) {
      const answers = recordedServiceAnswers([{ tool: 'services', server: EMBEDDED_SERVER, success: true, arguments: { action: 'call' },
        result: { content: [{ type: 'data', data: { success: true, targetService: 's', tool: 't', result: { content: [{ type: 'text', text: JSON.stringify({ v: c.returned }) }] } } }] } }]);
      const fact = computeMarkedStringQuotes(c.texts.editorial_writer, { ok: true, answers, acquirerExecutionId: 'a-1' });
      const { qg } = await run('approved', stage({ writerExecs: w1({ finalResponse: 'draft', markedStringQuotes: fact }) }));
      outcome[c.label] = `${qg.outcome}/${qg.reportGate.reason}/${qg.reportGate.quoteMismatches}`;
    }
    assert(outcome['canary-5b'] === 'needs-revision/quote-not-as-returned/2' && outcome['canary-3'] === 'approved/null/0' && outcome['canary-4'] === 'approved/null/0',
      JSON.stringify(outcome));
  });

  console.log(`\nreport-gate-carrier: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
