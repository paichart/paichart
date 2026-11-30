/**
 * SYNTHESIZE dead-end behavioural proof (dev DB, no LLM).
 *   npx ts-node -r tsconfig-paths/register --transpile-only scripts/test-synthesize-dead-end-behavioral.ts
 *
 * Drives the REAL chokepoint — `runTerminalSuccessTx` — rather than asserting on source text, so it
 * proves the predicate FIRES rather than that the code contains a disjunction. Every case builds its
 * fixtures inside a transaction that is then ROLLED BACK, so the suite leaves nothing behind and
 * needs no cleanup path (a cleanup path that silently no-ops is its own failure mode).
 *
 * Specimen: prod cmu0yl664006kyx0e3olnguqe (2026-09-14) — a program SYNTHESIZE whose continuation
 * LLM call died on an undici body timeout, persisted SUCCESS with an empty deliverable, never called
 * task.complete, and hung IN_PROGRESS forever because every child had already cascaded.
 *
 * @see cline_docs/reviews/synthesize-empty-turn-hang-2026-09-14/CONTAINMENT-SPEC.md
 */
import { PrismaClient, Prisma } from '@prisma/client';
import { runTerminalSuccessTx, type TerminalSuccessInput } from '@/lib/services/execution-terminal-persist';

const prisma = new PrismaClient();
let passed = 0, failed = 0;
const assert = (c: boolean, m: string) => { if (c) { passed++; console.log(`  ✅ ${m}`); } else { failed++; console.error(`  ❌ ${m}`); } };

const POV_ID = process.env.TEST_POV_ID;
const silentLogger = { info: () => {}, warn: () => {}, error: () => {} } as any;

class Rollback extends Error {}

/** Build a PIPELINE task + its execution, run the terminal tx, hand back the resulting row. */
async function drive(opts: {
  stageName: string;
  pipelineStageIdPresent: boolean;
  synthesizeDeadEnd: boolean;
  harnessNoOutput: boolean;
  finalText: string;
  /** RWF A3: build a REAL child stage (pipelineStageId points at it) with these children. */
  children?: Array<{ status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED'; executionStatus?: 'FAILED' | 'SUCCESS';
    exec?: { status: string; source?: string; parentIsThisRun?: boolean; parentIsPriorRun?: boolean };
    /** SYN-1: an older terminal execution row on this child (e.g. the FAILED attempt a later SUCCESS replaced). */
    olderExec?: { status: string };
    /** SYN-1: a frozen-cone casualty — `blockedByUpstreamFailure.failedDependencyTaskId` = the child at this index. */
    casualtyOf?: number;
    title?: string }>;
  /** RWF A3: a child OUTSIDE the harness's child stage, dispatched by this run (must not count). */
  outOfStageDispatch?: boolean;
  truncationStalled?: boolean;
  /** Bug Class 87: create a PIPELINE root whose `pipelineStageId` is the leg's stage, so the leg is harness-owned. */
  owned?: boolean;
  /** Extra keys on the leg's metadata (e.g. a qualityGate). */
  legMeta?: Record<string, unknown>;
  /** A same-stage OPEN ACTION task that depends on the leg (Node C) — its row is returned as `nodeC`. */
  nodeC?: boolean;
  /** SYN-1: the run's resolved mode is SYNTHESIZE (default true — the resultJson below says SYNTHESIZE). */
  resolvedSynthesize?: boolean;
  /** SYN-1: the leg's own task status (default IN_PROGRESS). */
  legStatus?: 'IN_PROGRESS' | 'COMPLETED';
  /** SYN-1: services registered under this leg's run scope (`configuration.provisionedByRunScope = <leg>`). */
  provisioned?: Array<{ status: 'ACTIVE' | 'INACTIVE' | 'ERROR' }>;
}): Promise<{ executionStatus: string | null; status: string; metadata: any; legId?: string; childIds?: string[];
  nodeC?: { id: string; executionStatus: string | null; metadata: any } | null; comments?: string[];
  provisioned?: Array<{ name: string; status: string }> } | null> {
  let out: any = null;
  try {
    await prisma.$transaction(async (tx) => {
      const phase = await tx.phase.findFirst({ where: { povId: POV_ID! }, select: { id: true } });
      if (!phase) throw new Error('no phase on TEST_POV_ID');
      const anyUser = await tx.user.findFirst({ select: { id: true } });
      if (!anyUser) throw new Error('no user in dev DB');
      const userId = anyUser.id;
      const stage = await tx.stage.create({ data: { name: opts.stageName, phaseId: phase.id, order: 999 } });
      const childStage = opts.children
        ? await tx.stage.create({ data: { name: 'Pipeline: SDE child stage', phaseId: phase.id, order: 998 } })
        : null;
      const task = await tx.task.create({
        data: {
          title: 'SDE behavioural fixture', type: 'PIPELINE', status: opts.legStatus ?? 'IN_PROGRESS',
          povId: POV_ID!, stageId: stage.id,
          metadata: {
            ...(opts.pipelineStageIdPresent
              ? { pipelineStageId: childStage ? childStage.id : 'stage-fixture-id', keepMe: 'preserved' }
              : {}),
            ...(opts.legMeta ?? {}),
          } as any,
        },
        select: { id: true, type: true, metadata: true, povId: true, title: true },
      });
      if (opts.owned) {
        const rootStage = await tx.stage.create({ data: { name: 'SDE root home', phaseId: phase.id, order: 997 } });
        await tx.task.create({ data: { title: 'SDE program root', type: 'PIPELINE', status: 'IN_PROGRESS',
          povId: POV_ID!, stageId: rootStage.id, metadata: { pipelineStageId: stage.id } } });
      }
      const nodeC = opts.nodeC
        ? await tx.task.create({ data: { title: 'SDE Node C', type: 'ACTION', status: 'OPEN', povId: POV_ID!, stageId: stage.id } })
        : null;
      if (nodeC) await tx.taskDependency.create({ data: { taskId: nodeC.id, dependsOnId: task.id } });
      const exec = await tx.agentExecution.create({
        data: { taskId: task.id, status: 'RUNNING', config: {}, context: {}, logs: [], startTime: new Date() },
        select: { id: true },
      });
      // SYN-1 S14: a PRIOR harness execution of the same leg (the re-execute exit that dispatched a child earlier).
      const prior = (opts.children ?? []).some((c) => c.exec?.parentIsPriorRun)
        ? await tx.agentExecution.create({ data: { taskId: task.id, status: 'SUCCESS', config: {}, context: {}, logs: [],
            createdAt: new Date(Date.now() - 60_000) }, select: { id: true } })
        : null;
      const triggered = (source: string, parentIsThisRun: boolean, parentIsPriorRun = false) =>
        ({ triggeredBy: { id: userId, source,
          ...(parentIsThisRun ? { parentExecutionId: exec.id } : parentIsPriorRun ? { parentExecutionId: prior!.id } : {}) } });
      const childIds: string[] = [];
      for (const [i, c] of (opts.children ?? []).entries()) {
        const child = await tx.task.create({ data: { title: c.title ?? `SDE child ${i}`, type: 'ACTION', status: c.status,
          executionStatus: c.executionStatus ?? null, povId: POV_ID!, stageId: childStage!.id,
          ...(c.casualtyOf !== undefined ? { metadata: { blockedByUpstreamFailure: {
            failedDependencyTaskId: childIds[c.casualtyOf], reasonCode: 'AGENT_STAMPED_CANNOT_RUN', at: new Date().toISOString() } } } : {}) } });
        childIds.push(child.id);
        if (c.olderExec) {
          await tx.agentExecution.create({ data: { taskId: child.id, status: c.olderExec.status, config: {}, logs: [], context: {},
            createdAt: new Date(Date.now() - 120_000) } });
        }
        if (c.exec) {
          await tx.agentExecution.create({ data: { taskId: child.id, status: c.exec.status, config: {}, logs: [],
            context: triggered(c.exec.source ?? 'mcp-direct', !!c.exec.parentIsThisRun, !!c.exec.parentIsPriorRun) } });
        }
      }
      const tag = `sde-${task.id}`;
      for (const [i, p] of (opts.provisioned ?? []).entries()) {
        await tx.mCPTool.create({ data: { name: `${tag}-svc-${i}`, version: '1.0.0', capabilities: {}, credentials: {}, permissions: {},
          status: p.status, configuration: { provisionedByRunScope: task.id, endpoint: 'http://127.0.0.1:1/mcp' } } });
      }
      if (opts.outOfStageDispatch) {
        const elsewhere = await tx.task.create({ data: { title: 'SDE out-of-stage child', type: 'ACTION',
          status: 'COMPLETED', povId: POV_ID!, stageId: stage.id } });
        await tx.agentExecution.create({ data: { taskId: elsewhere.id, status: 'SUCCESS', config: {}, logs: [],
          context: triggered('mcp-direct', true) } });
      }

      const now = new Date();
      const input: TerminalSuccessInput = {
        executionId: exec.id, task, finalText: opts.finalText,
        resultJson: { resolvedMode: 'SYNTHESIZE', finalResponse: opts.finalText },
        logs: [], endTime: now, executionCreatedAt: now, executionStartTime: now,
        usage: undefined, servingModel: null, supersededById: null,
        truncationStalled: opts.truncationStalled ?? false,
        harnessNoOutput: opts.harnessNoOutput,
        synthesizeDeadEnd: opts.synthesizeDeadEnd,
        resolvedSynthesize: opts.resolvedSynthesize ?? true,
        agentRole: 'pipeline_harness_orchestrator', confidenceScore: null,
        toolCallsTotal: 1, toolCallsSucceeded: 1, toolCallsFailed: 0,
        commentUserId: userId, prune: false, fireReactors: false,
        logger: silentLogger,
      };

      await runTerminalSuccessTx(tx, input);
      out = await tx.task.findUnique({
        where: { id: task.id }, select: { executionStatus: true, status: true, metadata: true },
      });
      if (nodeC) out.nodeC = await tx.task.findUnique({ where: { id: nodeC.id }, select: { id: true, executionStatus: true, metadata: true } });
      out.legId = task.id;
      out.childIds = childIds;
      out.comments = (await tx.comment.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' }, select: { text: true } })).map((c) => c.text);
      out.provisioned = await tx.mCPTool.findMany({ where: { name: { startsWith: tag } }, orderBy: { name: 'asc' }, select: { name: true, status: true } });
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return out;
}

async function main() {
  if (!POV_ID) { console.log('⏭️  SKIPPED: TEST_POV_ID not set — NOTHING WAS VERIFIED'); console.log('   To run:  set -a; source .env; set +a'); process.exit(0); }
  console.log('🧪 SYNTHESIZE dead-end — behavioural (real terminal tx, rolled back)\n');

  console.log('SDE-1: the specimen shape — SYNTHESIZE, empty deliverable, LINK PRESENT, children spent');
  const a = await drive({ stageName: 'Program: fixture', pipelineStageIdPresent: true, synthesizeDeadEnd: true, harnessNoOutput: true, finalText: '' });
  assert(a?.executionStatus === 'FAILED', 'terminalized FAILED (without this it hangs IN_PROGRESS forever)');
  assert(!!(a?.metadata as any)?.harnessNoOutput, 'metadata.harnessNoOutput stamped for forensics');

  console.log('\nSDE-2: REGRESSION PIN — the CREATE shape this widening loosens must stay alive');
  const b = await drive({ stageName: 'Program: fixture', pipelineStageIdPresent: true, synthesizeDeadEnd: false, harnessNoOutput: true, finalText: '' });
  assert(b?.executionStatus !== 'FAILED', 'an empty-but-LINKED non-SYNTHESIZE run is NOT terminalized (children may still cascade)');

  console.log('\nSDE-3: the original CREATE dead-end (absent link) still fires — no regression');
  const c = await drive({ stageName: 'Program: fixture', pipelineStageIdPresent: false, synthesizeDeadEnd: false, harnessNoOutput: true, finalText: '' });
  assert(c?.executionStatus === 'FAILED', 'absent-link dead end still terminalized (the 2026-07-17 behaviour)');

  console.log('\nSDE-4: a healthy SYNTHESIZE with real output is untouched');
  const d = await drive({ stageName: 'Program: fixture', pipelineStageIdPresent: true, synthesizeDeadEnd: false, harnessNoOutput: false, finalText: '# Deliverable\n\nreal content' });
  assert(d?.executionStatus !== 'FAILED', 'a run that produced a deliverable is never terminalized');

  // ── RWF A3 (2026-09-26): the premise "SYNTHESIZE ⇒ nothing in flight" is now CHECKED ──────────────
  const dead = { stageName: 'Program: fixture', pipelineStageIdPresent: true, synthesizeDeadEnd: true, harnessNoOutput: true, finalText: '' };

  console.log('\nSDE-5 (A3): a child re-run still in flight → NOT terminalized, deadEndExempt child-unsettled');
  const e = await drive({ ...dead, children: [{ status: 'COMPLETED', exec: { status: 'RUNNING', parentIsThisRun: true } }] });
  assert(e?.executionStatus !== 'FAILED', 'an empty SYNTHESIZE with a child in flight must NOT be FAILED (+ cone)');
  assert((e?.metadata as any)?.deadEndExempt?.reason === 'child-dispatched-this-run' || (e?.metadata as any)?.deadEndExempt?.reason === 'child-unsettled',
    `deadEndExempt stamped (got ${JSON.stringify((e?.metadata as any)?.deadEndExempt)})`);

  console.log('\nSDE-6 (A3, the A.1b hole): the child this run dispatched ALREADY settled → still NOT terminalized');
  const f = await drive({ ...dead, children: [{ status: 'COMPLETED', exec: { status: 'SUCCESS', parentIsThisRun: true } }] });
  assert(f?.executionStatus !== 'FAILED', 'a wakeup is owed (it died at Guard 6) — the self-check delivers it; FAILED here is the E3 defect');
  assert((f?.metadata as any)?.deadEndExempt?.reason === 'child-dispatched-this-run', 'reason names the dispatch');
  assert((f?.metadata as any)?.keepMe === 'preserved' && typeof (f?.metadata as any)?.pipelineStageId === 'string',
    'the atomic merge kept the existing metadata (no lost update)');

  console.log('\nSDE-7 (A3): PLAN-SPAWN shape — fresh OPEN children → NOT terminalized (they ARE future events)');
  const g = await drive({ ...dead, children: [{ status: 'OPEN' }, { status: 'OPEN' }] });
  assert(g?.executionStatus !== 'FAILED', 'an empty PLAN-SPAWN is not a dead end');
  assert((g?.metadata as any)?.deadEndExempt?.reason === 'child-unsettled', 'reason names the unsettled stage');

  console.log('\nSDE-8 (A3 control): every child settled, nothing dispatched this run → STILL terminalized');
  const h = await drive({ ...dead, children: [{ status: 'COMPLETED', exec: { status: 'SUCCESS', parentIsThisRun: false } }] });
  assert(h?.executionStatus === 'FAILED', 'the genuine dead end still fires (no over-exemption)');
  assert(!(h?.metadata as any)?.deadEndExempt, 'no exemption stamped on a genuine dead end');

  console.log('\nSDE-9 (A3): a dispatch OUTSIDE the harness\'s own child stage does not exempt');
  const i = await drive({ ...dead, children: [{ status: 'COMPLETED' }], outOfStageDispatch: true });
  assert(i?.executionStatus === 'FAILED', 'an out-of-stage dispatch must not hold a dead end open (it would hang)');

  console.log('\nSDE-10 (A3): a REACTOR-sourced row naming this execution as parent is not a dispatch');
  const j = await drive({ ...dead, children: [{ status: 'COMPLETED', exec: { status: 'SUCCESS', source: 'reactor-pipeline-retrigger', parentIsThisRun: true } }] });
  assert(j?.executionStatus === 'FAILED', 'only mcp-direct dispatches count');

  console.log('\nSDE-11 (A3): R4 truncation stall with a child in flight → NOT terminalized');
  const k = await drive({ ...dead, synthesizeDeadEnd: false, harnessNoOutput: false, truncationStalled: true,
    children: [{ status: 'IN_PROGRESS', executionStatus: 'FAILED', exec: { status: 'PENDING', parentIsThisRun: true } }] });
  assert(k?.executionStatus !== 'FAILED', 'R4 must not FAIL a leg whose re-run is in flight');
  assert(!!(k?.metadata as any)?.deadEndExempt, 'R4 decline stamped too');

  // ── Bug Class 87 (2026-11-29, SYN-1 fold #17): a program LEG is harness-owned, never "in a Program: stage" ──
  const escalated = { qualityGate: { outcome: 'escalated', reviewerScore: 0 } };
  console.log('\nS16 (BC87): a program ROOT in a person-named "Program: …" stage, escalated, children settled → NOT completed by F20');
  const s16 = await drive({ stageName: 'Program: person-named', pipelineStageIdPresent: true, synthesizeDeadEnd: false,
    harnessNoOutput: false, finalText: '# Program\n\nescalated', legMeta: escalated, children: [{ status: 'COMPLETED' }] });
  assert(s16?.status === 'IN_PROGRESS', `a root stays IN_PROGRESS (the program park) — got ${s16?.status}`);
  console.log('\nS17 (BC87): a harness-owned LEG in a stage NOT named "Program: …", escalated, children settled → F20 completes it');
  const s17 = await drive({ stageName: 'Leg home (not a Program stage)', owned: true, pipelineStageIdPresent: true,
    synthesizeDeadEnd: false, harnessNoOutput: false, finalText: '# Leg\n\nescalated', legMeta: escalated, children: [{ status: 'COMPLETED' }] });
  assert(s17?.status === 'COMPLETED', `the name is no longer read — got ${s17?.status}`);
  console.log('\nS17-cone (BC87): the same unnamed-stage leg at a SYNTHESIZE dead end → its Node C is cone-marked');
  const s17c = await drive({ ...dead, stageName: 'Leg home (not a Program stage)', owned: true, nodeC: true, children: [{ status: 'COMPLETED' }] });
  assert(s17c?.executionStatus === 'FAILED' && s17c?.nodeC?.executionStatus === 'FAILED', `leg ${s17c?.executionStatus}, Node C ${s17c?.nodeC?.executionStatus}`);
  console.log('\nS16-cone (BC87): an unowned task in a "Program: …" stage at a dead end → leg FAILED, NO cone (leg-mark only)');
  const s16c = await drive({ ...dead, nodeC: true, children: [{ status: 'COMPLETED' }] });
  assert(s16c?.executionStatus === 'FAILED' && s16c?.nodeC?.executionStatus !== 'FAILED', `leg ${s16c?.executionStatus}, Node C ${s16c?.nodeC?.executionStatus}`);

  // ── SYN-1 FAILED_CHILD_UNCLOSED (2026-11-29) — the ninth non-terminal-family member, behavioural ───────────────
  // A program LEG (harness-owned — Bug Class 87) whose SYNTHESIZE ended unclosed (no task.complete, no qualityGate) over a
  // SETTLED child stage with a FAILED child, nothing dispatched this run. Design: cline_docs/reviews/syn1-platform-arm-2026-11-29/.
  const leg = { stageName: 'Leg home (fixture)', owned: true, pipelineStageIdPresent: true, synthesizeDeadEnd: false,
    harnessNoOutput: false, finalText: 'A child FAILED; synthesis not attempted. Leaving status IN_PROGRESS.' };
  const FAILED_CHILD = { status: 'IN_PROGRESS' as const, executionStatus: 'FAILED' as const, title: 'SDE Author' };
  const fcu = (r: any) => r?.metadata?.failedChildUnclosed;
  const coneCode = (r: any) => r?.nodeC?.metadata?.blockedByUpstreamFailure?.reasonCode;

  console.log('\nS1 (SYN-1): program leg, SYNTHESIZE, 1 COMPLETED + 1 FAILED child, no gate, Node C → FAILED + fact + cone + one comment');
  const s1 = await drive({ ...leg, nodeC: true, children: [{ status: 'COMPLETED', executionStatus: 'SUCCESS' }, FAILED_CHILD] });
  assert(s1?.executionStatus === 'FAILED' && s1?.status === 'IN_PROGRESS', `leg ${s1?.status}/${s1?.executionStatus} (want IN_PROGRESS/FAILED)`);
  assert(JSON.stringify(fcu(s1)?.failedChildTaskIds) === JSON.stringify([s1!.childIds![1]]), `fact names the FAILED child: ${JSON.stringify(fcu(s1))}`);
  assert(fcu(s1)?.childStageId === s1?.metadata?.pipelineStageId && typeof fcu(s1)?.executionId === 'string', 'fact carries childStageId + executionId');
  assert(s1?.nodeC?.executionStatus === 'FAILED' && coneCode(s1) === 'UPSTREAM_FAILED_CHILD_UNCLOSED', `Node C ${s1?.nodeC?.executionStatus} / ${coneCode(s1)}`);
  assert(JSON.stringify(fcu(s1)?.coneTaskIds) === JSON.stringify([s1!.nodeC!.id]), 'coneTaskIds = the walk\'s return');
  assert(s1?.comments?.length === 1 && s1.comments[0].startsWith('⛔ **SYNTHESIZE ended unclosed with a FAILED child**'), `one leg comment: ${s1?.comments?.length}`);
  assert(s1!.comments![0].includes('SDE Author') && s1!.comments![0].includes('1 same-stage dependent(s) blocked'), 'comment names the child (in-tx title) and the cone count');
  assert(s1!.comments![0].includes(`**Teardown (read):** no service carries \`provisionedByRunScope = ${s1!.legId}\`.`), 'teardown read line (empty)');

  console.log('\nS2 (SYN-1): the same shape on a STANDALONE pipeline (not harness-owned) → untouched (Step 1\'s park stays)');
  const s2 = await drive({ ...leg, owned: false, stageName: 'Pipeline: standalone', nodeC: true, children: [FAILED_CHILD] });
  assert(s2?.executionStatus === 'SUCCESS' && !fcu(s2) && s2?.comments?.length === 0 && s2?.nodeC?.executionStatus !== 'FAILED', 'standalone untouched');

  console.log('\nS3 (SYN-1): gate escalated → F20 COMPLETES (unchanged); arm silent');
  const s3 = await drive({ ...leg, legMeta: { qualityGate: { outcome: 'escalated', reviewerScore: 0 } }, children: [FAILED_CHILD] });
  assert(s3?.status === 'COMPLETED' && !fcu(s3), `F20 wins: ${s3?.status}, fact ${!!fcu(s3)}`);

  console.log('\nS4 (SYN-1): gate needs-revision, not completed → arm silent (any outcome declines; stale-gate shape is MI-13\'s)');
  const s4 = await drive({ ...leg, legMeta: { qualityGate: { outcome: 'needs-revision', reviewerScore: 55 } }, children: [FAILED_CHILD] });
  assert(s4?.executionStatus === 'SUCCESS' && !fcu(s4), 'needs-revision declines');

  console.log('\nS5 (SYN-1): a child FAILED then re-run to SUCCESS (task COMPLETED, old FAILED row) → arm silent (the column decides)');
  const s5 = await drive({ ...leg, children: [{ status: 'COMPLETED', executionStatus: 'SUCCESS', olderExec: { status: 'FAILED' }, exec: { status: 'SUCCESS' } }] });
  assert(s5?.executionStatus === 'SUCCESS' && !fcu(s5), 'a recovered child is not counted');

  console.log('\nS5b (SYN-1, zero-root): root re-run to COMPLETED, its casualty still FAILED → FIRES with 0 roots; comment says what the rows read');
  const s5b = await drive({ ...leg, children: [{ status: 'COMPLETED', executionStatus: 'SUCCESS', title: 'SDE root' },
    { status: 'OPEN', executionStatus: 'FAILED', casualtyOf: 0, title: 'SDE Reviewer' }] });
  assert(s5b?.executionStatus === 'FAILED', `zero-root fire: ${s5b?.executionStatus}`);
  const c5b = fcu(s5b)?.casualties ?? [];
  assert(JSON.stringify(fcu(s5b)?.failedChildTaskIds) === JSON.stringify([s5b!.childIds![1]]) && c5b.length === 1 &&
    c5b[0].failedDependencyTaskId === s5b!.childIds![0] && c5b[0].dependencyStatus === 'COMPLETED' && c5b[0].dependencyExecutionStatus === 'SUCCESS',
    `casualty + named task state: ${JSON.stringify(c5b)}`);
  assert(s5b!.comments![0].includes('None of these FAILED children is itself a failure root; each carries `blockedByUpstreamFailure`, and the task it names now reads `status: COMPLETED`; the forward-cone marks were not removed.'),
    'fold #4 zero-root sentence');

  console.log('\nS5c (SYN-1, mixed): a FAILED root + its casualty + a casualty of a COMPLETED root → roots and casualties grouped per row');
  const s5c = await drive({ ...leg, children: [FAILED_CHILD, { status: 'OPEN', executionStatus: 'FAILED', casualtyOf: 0, title: 'SDE Reviewer A' },
    { status: 'COMPLETED', executionStatus: 'SUCCESS', title: 'SDE other root' }, { status: 'OPEN', executionStatus: 'FAILED', casualtyOf: 2, title: 'SDE Reviewer B' }] });
  const m = fcu(s5c);
  assert(s5c?.executionStatus === 'FAILED' && m?.failedChildTaskIds?.length === 3 && m?.casualties?.length === 2, `mixed: ${JSON.stringify(m)}`);
  assert(!s5c!.comments![0].includes('None of these') && s5c!.comments![0].includes('not marked `blockedByUpstreamFailure` (1)') &&
    s5c!.comments![0].includes('marked `blockedByUpstreamFailure` (2)'), 'mixed rendering');

  console.log('\nS6 (SYN-1): the PENDING window — a FAILED child being re-run (IN_PROGRESS + FAILED + a PENDING row) → arm silent (unsettled)');
  const s6 = await drive({ ...leg, children: [{ ...FAILED_CHILD, exec: { status: 'PENDING' } }] });
  assert(s6?.executionStatus === 'SUCCESS' && !fcu(s6), 'listFailedChildren counts it; only the unsettled read stops the arm');

  console.log('\nS7 (SYN-1): a re-run dispatched by THIS execution and settled FAILED → arm silent (dispatch decline, m3)');
  const s7 = await drive({ ...leg, children: [{ ...FAILED_CHILD, exec: { status: 'FAILED', parentIsThisRun: true } }] });
  assert(s7?.executionStatus === 'SUCCESS' && !fcu(s7), 'the self-check owes this leg a wakeup');

  console.log('\nS8 (SYN-1): resolvedMode not SYNTHESIZE → arm silent');
  const s8 = await drive({ ...leg, resolvedSynthesize: false, children: [FAILED_CHILD] });
  assert(s8?.executionStatus === 'SUCCESS' && !fcu(s8), 'ORCHESTRATE/CREATE never matches');

  console.log('\nS9 (SYN-1): the leg is already COMPLETED → arm silent');
  const s9 = await drive({ ...leg, legStatus: 'COMPLETED', children: [FAILED_CHILD] });
  assert(s9?.executionStatus === 'SUCCESS' && !fcu(s9), 'no FAILED onto COMPLETED (O4)');

  console.log('\nS10 (SYN-1): FAILED root + FAILED casualty → root listed as not marked, casualty as marked (names the root, its state)');
  const s10 = await drive({ ...leg, children: [FAILED_CHILD, { status: 'OPEN', executionStatus: 'FAILED', casualtyOf: 0, title: 'SDE Reviewer' }] });
  assert(s10!.comments![0].includes(`\`${s10!.childIds![0]}\` — SDE Author`) &&
    s10!.comments![0].includes(`names \`${s10!.childIds![0]}\`, which now reads \`status: IN_PROGRESS\`, \`executionStatus: FAILED\``), 'S10 grouping');

  console.log('\nS11 (SYN-1): truncation stall + FAILED child → R4 wins (truncationStall, R4 cone code); arm silent');
  const s11 = await drive({ ...leg, truncationStalled: true, nodeC: true, children: [FAILED_CHILD] });
  assert(!!s11?.metadata?.truncationStall && !fcu(s11) && coneCode(s11) === 'UPSTREAM_TRUNCATION_STALL', `R4 wins: ${coneCode(s11)}`);

  console.log('\nS12 (SYN-1): a service still registered under the leg\'s run scope → reported as a READ with its status; row untouched');
  const s12 = await drive({ ...leg, provisioned: [{ status: 'INACTIVE' }], children: [FAILED_CHILD] });
  assert(s12?.executionStatus === 'FAILED' && fcu(s12)?.teardown?.registered?.[0]?.status === 'INACTIVE', `teardown fact: ${JSON.stringify(fcu(s12)?.teardown)}`);
  assert(s12!.comments![0].includes(`**Teardown (read):** still carry \`provisionedByRunScope = ${s12!.legId}\`: ${s12!.provisioned![0].name} (INACTIVE).`), 'teardown line');
  assert(s12?.provisioned?.length === 1 && s12.provisioned[0].status === 'INACTIVE', 'report only — the row is not deleted or changed (Q-O2)');

  console.log('\nS13 (SYN-1): empty deliverable (HNO SYNTHESIZE dead end) + FAILED child → HNO wins; arm silent');
  const s13 = await drive({ ...leg, harnessNoOutput: true, synthesizeDeadEnd: true, finalText: '', nodeC: true, children: [FAILED_CHILD] });
  assert(!!s13?.metadata?.harnessNoOutput && !fcu(s13) && coneCode(s13) === 'UPSTREAM_HARNESS_NO_OUTPUT', `HNO wins: ${coneCode(s13)}`);

  console.log('\nS14 (SYN-1): a re-run dispatched by a PRIOR harness execution, settled FAILED → the arm FIRES (keyed on the id, not on absence)');
  const s14 = await drive({ ...leg, children: [{ ...FAILED_CHILD, exec: { status: 'FAILED', parentIsPriorRun: true } }] });
  assert(s14?.executionStatus === 'FAILED' && !!fcu(s14), 'the most common real route into the arm');

  console.log('\nS15 (SYN-1): the || merge keeps every pre-existing key beside the new one (mock half: legFailureMetaMerge null — test:terminal-persist-shape)');
  assert(s1?.metadata?.keepMe === 'preserved' && typeof s1?.metadata?.pipelineStageId === 'string' && !!fcu(s1), 'keys preserved');
  assert(!s1?.metadata?.truncationStall && !s1?.metadata?.harnessNoOutput && !s1?.metadata?.deadEndExempt, 'no sibling key written');

  console.log('\nS16 (SYN-1 + BC87): a program ROOT in a person-named "Program: …" stage, FAILED child, no gate, settled → arm silent, root unchanged');
  const s16a = await drive({ ...leg, owned: false, stageName: 'Program: person-named', nodeC: true, children: [FAILED_CHILD] });
  assert(s16a?.executionStatus === 'SUCCESS' && s16a?.status === 'IN_PROGRESS' && !fcu(s16a) && s16a?.comments?.length === 0, 'root untouched');

  console.log('\nS17 (SYN-1 + BC87): a harness-owned leg in a stage NOT named "Program: …" → the arm fires');
  const s17a = await drive({ ...leg, stageName: 'Not a program-named stage', children: [FAILED_CHILD] });
  assert(s17a?.executionStatus === 'FAILED' && !!fcu(s17a), 'the name is not read');

  console.log(`\n${'='.repeat(45)}\nResults: ${passed} passed, ${failed} failed\n${'='.repeat(45)}`);
  await prisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
