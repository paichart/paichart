/**
 * RUN-KEYS-OWN-TASK (2026-12-07, owner D1–D5, O1a, O5; record cline_docs/reviews/run-keys-own-task-2026-12-07/).
 *
 * An AGENT RUN acts under its launcher's identity, so before this change it could write any task that user can write. This
 * module narrows what a run may do (it never widens anything), and only for calls from an agent's tool loop: the server-set
 * `callingExecutionId`, which is never read from client input (`lib/services/mcp/mcpService.ts`).
 *
 *   task.update  — a platform run key (`PLATFORM_RUN_KEYS`) only on the run's OWN task. One exception: the two keys a harness
 *                  writes on children it created (`CHILD_WRITABLE_RUN_KEYS`), only on a task in that harness's child stage.
 *                  "Child stage" = the calling PIPELINE task's `metadata.pipelineStageId` equals the target's stage — the
 *                  FORWARD link `harnessOwnedTaskIds` (child-stage-settled.ts) walks. Never the stage back-pointer: any
 *                  task.update can rebind it, and a link an agent can rebind may widen a REFUSAL, never an ALLOWANCE.
 *               — a `status` only on the run's own task (O1a: presence is refused, any value — COMPLETED would release an
 *                  APPROVAL gate through the completion core; BLOCKED/CANCELLED would stop someone else's task).
 *   task.complete — only the run's own task.
 * A refusal rejects the WHOLE call before any write: typed 400 `AGENT_RUN_KEY_NOT_OWN_TASK` + a pino warn tagged `securityEvent: true`
 * (except `could-not-check`, a read fault, which is logged untagged).
 * Refusal texts state the RULE only — never a remedy and never the ownership field (O5: naming it would hand a caller residual R1).
 * The reason code goes in the error details and the log.
 *
 * Measured before building (production, read-only, every stored agent tool call 2026-09-10 → 2026-12-07; MEASURE.sql and
 * MEASURE-ADDENDUM.md): 2,211 agent task.update calls carried run keys — 1,645 on the caller's own task; all 566 cross-task
 * ones were `suppressDefaultReportMd` (562) or `cannotRun` (4) on a child in the caller's own child stage. 0 agent task.update
 * calls set `status`. 640 of 640 agent task.complete calls were own-task. 0 of these are refused.
 *
 * Human MCP callers (no `callingExecutionId`) are untouched by the rule above: the MCP path is the documented run-key repair channel
 * (protected-task-metadata.ts), and run keys stay writable on it (pin P4 in scripts/test-platform-run-keys.ts), except the two release
 * flags below.
 *
 * RELEASE-FLAGS-NOT-BY-HAND (2026-12-28; cline_docs/reviews/itsm-change-package-2026-12-28/PLAN.md §4): the opposite direction. A call
 * from OUTSIDE an agent run may not write `programReleasable` or `qualityGate` (`HAND_REFUSED_RUN_KEYS`) on any task: typed 400
 * `RELEASE_FLAG_NOT_SET_BY_HAND`, nothing written. Presence is refused, any value, so clearing one is refused too. Any task type, so no
 * read is needed and a later type change opens nothing. An agent call that lost its `callingExecutionId` (the Tier-2 HTTP fallback) looks
 * like a person here and is refused: a first stamp is then missing (the safe direction), but a WORSE result cannot replace an older,
 * better stamp that way (register: TIER2-AGENT-FAIL-CLOSED). NOT closed: a person who can write
 * the project can still start or steer an agent run that writes them.
 *
 * Fails closed WHEN IT RUNS: an unknown calling execution, or a read error, refuses. Detection itself relies on the server-set
 * `callingExecutionId` reaching the handler; the Tier-2 HTTP fallback drops it (register: TIER2-AGENT-FAIL-CLOSED).
 *
 * Known residuals (register): R1 — `pipelineStageId` stays writable on the caller's OWN task, so a run can point it at another
 * stage in a POV its launcher can write and then write the two child keys there; closed only when STAGEID-WRITE-RULES also
 * refuses a first write naming a stage that has an owner or children, or lies outside the task's POV. A child left in an OLD
 * stage after a sanctioned re-CREATE can no longer be disposed of by the run (a person can). A harness that runs Step 5a before
 * recording its stage is refused and, per Step 5a, exits (0 of 562 observed). The values of the two child keys are not
 * constrained (a run may clear `cannotRun` on its own child — within ownership).
 */
import type { PrismaClient } from '@prisma/client';
import { ApiError, ErrorCode } from '@/lib/errors';
import { PLATFORM_RUN_KEYS, CHILD_WRITABLE_RUN_KEYS, HAND_REFUSED_RUN_KEYS } from '@/lib/tasks/services/protected-task-metadata';

type Log = { warn: (o: Record<string, unknown>, m: string) => void };

/** The two reads this module makes. Build it from a Prisma client with `runKeyScopeDb` (type-checked); tests pass a stub. */
export interface RunKeyScopeDb {
  callingTask(executionId: string): Promise<{ taskId: string; type: string | null; metadata: unknown } | null>;
  taskStageId(taskId: string): Promise<string | null>;
}

/** The Prisma-backed reader (the select shapes are checked by the compiler here, not cast away at the call site). */
export function runKeyScopeDb(client: Pick<PrismaClient, 'agentExecution' | 'task'>): RunKeyScopeDb {
  return {
    async callingTask(executionId) {
      const row = await client.agentExecution.findUnique({
        where: { id: executionId },
        select: { taskId: true, task: { select: { type: true, metadata: true } } },
      });
      return row ? { taskId: row.taskId, type: row.task?.type ?? null, metadata: row.task?.metadata ?? null } : null;
    },
    async taskStageId(taskId) {
      const row = await client.task.findUnique({ where: { id: taskId }, select: { stageId: true } });
      return row?.stageId ?? null;
    },
  };
}

/** The run keys present (own top-level keys) in an inbound metadata object. Not an object ⇒ none. */
export function runKeysIn(metadata: unknown): string[] {
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) return [];
  return (PLATFORM_RUN_KEYS as readonly string[]).filter(k => Object.prototype.hasOwnProperty.call(metadata, k));
}

export type RunKeyScopeReason =
  | 'calling-execution-unknown'
  | 'could-not-check'
  | 'not-own-task'
  | 'status-not-own-task'
  | 'key-not-child-writable'
  | 'not-a-child-of-this-run';

export type RunKeyScopeFacts = {
  callingTaskId: string | null;          // null ⇒ the calling execution is unknown
  targetTaskId: string;
  /** The calling task's child stage: its `metadata.pipelineStageId` when it is a PIPELINE task, else null (forward link). */
  callingOwnedStageId: string | null;
  targetStageId: string | null;
  runKeys: string[];
  /** True when the call carries a `status` (the resolved value, after the `updates.status` fold). */
  setsStatus?: boolean;
};

/**
 * Pure decision. Returns null when the call is allowed, else the facts of the refusal.
 *  - no run keys and no status ⇒ allowed;   unknown calling execution ⇒ refused;   own task ⇒ allowed;
 *  - another task: a status ⇒ refused; else allowed only when EVERY run key is child-writable AND the target sits in the
 *    calling task's child stage.
 */
export function runKeyScopeViolation(f: RunKeyScopeFacts): null | { reason: RunKeyScopeReason; keys: string[] } {
  if (f.runKeys.length === 0 && !f.setsStatus) return null;
  if (!f.callingTaskId) return { reason: 'calling-execution-unknown', keys: f.runKeys };
  if (f.targetTaskId === f.callingTaskId) return null;
  if (f.setsStatus) return { reason: 'status-not-own-task', keys: f.runKeys };
  const notChildWritable = f.runKeys.filter(k => !(CHILD_WRITABLE_RUN_KEYS as readonly string[]).includes(k));
  if (notChildWritable.length > 0) return { reason: 'key-not-child-writable', keys: notChildWritable };
  if (!f.callingOwnedStageId || f.targetStageId !== f.callingOwnedStageId) return { reason: 'not-a-child-of-this-run', keys: f.runKeys };
  return null;
}

/** The rule, stated once (O5: the rule only — no remedy, no ownership field). Pinned: no text names `pipelineStageId`, and
 *  none says "not found" (that phrase re-routes the error through smart error recovery, which drops the code). */
export const RUN_KEY_SCOPE_RULE =
  'From inside an agent run you may set a task status, complete a task, or write platform run keys only on your own task; ' +
  'the one exception is suppressDefaultReportMd and cannotRun on a child task your own run created';

export const REASON_TEXT: Record<RunKeyScopeReason, string> = {
  'calling-execution-unknown': 'the agent run making this call has no stored execution record',
  'could-not-check': 'the platform could not read the facts it needs to judge this call (a database read failed), so the call was not judged and is refused; retrying may succeed',
  'not-own-task': 'the target is not your own task',
  'status-not-own-task': 'the target is not your own task',
  'key-not-child-writable': 'the target is not your own task',
  'not-a-child-of-this-run': 'the target is not your own task or a child task your run created',
};

function refuse(action: string, taskId: string, callingExecutionId: string, callingTaskId: string | null,
                v: { reason: RunKeyScopeReason; keys: string[] }, log: Log): never {
  // `securityEvent` marks an integrity violation; a read fault (could-not-check) is an infrastructure condition and must not look like
  // an attack wave during an outage (sec-ops re-read). Same errorCode either way.
  const securityEvent = v.reason !== 'could-not-check';
  log.warn({ ...(securityEvent ? { securityEvent: true } : {}), errorCode: 'AGENT_RUN_KEY_NOT_OWN_TASK', action, taskId, callingExecutionId,
             callingTaskId, reason: v.reason, keys: v.keys },
    securityEvent ? 'Agent-run write outside its own task refused' : 'Agent-run write refused: its scope could not be checked');
  const what = action === 'task.complete' ? 'complete task' :
    v.reason === 'status-not-own-task' ? 'set the status of task' :
    v.keys.length ? `write ${v.keys.join(', ')} on task` : 'update task';
  throw new ApiError(ErrorCode.AGENT_RUN_KEY_NOT_OWN_TASK,
    `AGENT_RUN_KEY_NOT_OWN_TASK: refused to ${what} ${taskId}: ${REASON_TEXT[v.reason]}. ${RUN_KEY_SCOPE_RULE}. ` +
    `Your own task is ${callingTaskId ?? '(unknown)'}. Nothing was written.`,
    { action, taskId, callingTaskId, reason: v.reason, keys: v.keys, code: 'AGENT_RUN_KEY_NOT_OWN_TASK' });
}

/** Reads the calling task; a read error becomes a typed `could-not-check` refusal (fail closed, with the security log line). */
async function callingTaskOf(db: RunKeyScopeDb, action: string, taskId: string, callingExecutionId: string, log: Log):
  Promise<{ taskId: string | null; ownedStageId: string | null }> {
  let row: Awaited<ReturnType<RunKeyScopeDb['callingTask']>>;
  try { row = await db.callingTask(callingExecutionId); }
  catch { refuse(action, taskId, callingExecutionId, null, { reason: 'could-not-check', keys: [] }, log); }
  const stage = row?.type === 'PIPELINE' ? (row.metadata as Record<string, unknown> | null)?.pipelineStageId : null;
  return { taskId: row?.taskId ?? null, ownedStageId: typeof stage === 'string' && stage ? stage : null };
}

/** task.update: refuse a run-key or status write from inside an agent run outside the run's own scope. No-op for humans. */
export async function refuseAgentLoopForeignRunKeys(
  db: RunKeyScopeDb,
  args: { taskId: string; metadata: unknown; status?: unknown; callingExecutionId: string | undefined },
  log: Log,
): Promise<void> {
  if (!args.callingExecutionId) return;            // a human caller — allowed, and no query
  const runKeys = runKeysIn(args.metadata);
  const setsStatus = args.status !== undefined;
  if (runKeys.length === 0 && !setsStatus) return; // nothing to scope — no query
  const calling = await callingTaskOf(db, 'task.update', args.taskId, args.callingExecutionId, log);
  let targetStageId: string | null = null;
  if (calling.taskId && calling.taskId !== args.taskId && !setsStatus && calling.ownedStageId) {
    try { targetStageId = await db.taskStageId(args.taskId); }
    catch { refuse('task.update', args.taskId, args.callingExecutionId, calling.taskId, { reason: 'could-not-check', keys: runKeys }, log); }
  }
  const v = runKeyScopeViolation({ callingTaskId: calling.taskId, targetTaskId: args.taskId,
    callingOwnedStageId: calling.ownedStageId, targetStageId, runKeys, setsStatus });
  if (v) refuse('task.update', args.taskId, args.callingExecutionId, calling.taskId, v, log);
}

/** The text a caller sees. States the rule and the one sanctioned act; pinned: no "not found" (it re-routes smart error recovery). */
export const RELEASE_FLAG_RULE =
  'programReleasable and qualityGate record what a pipeline run and its reviewer decided, so only an agent run writes them. ' +
  'To record that a released program should not be used, set metadata.runDisposition ({ state, reason, at }) on it; for a new result, launch a new run. ' +
  'Metadata is merged, so send only the keys you are changing';

/** task.update: refuse a release flag written from OUTSIDE an agent run. No-op for agent runs (their own rule is above). No query. */
export function refuseReleaseFlagsByHand(
  args: { taskId: string; metadata: unknown; nestedMetadata?: unknown; callingExecutionId: string | undefined; userId?: string },
  log: Log,
): void {
  if (args.callingExecutionId) return;
  // Both channels are read: when a call sends both, the handler writes only the top-level one, and a flag in the other must still be
  // refused, not dropped silently.
  const sent = new Set([...runKeysIn(args.metadata), ...runKeysIn(args.nestedMetadata)]);
  const present = HAND_REFUSED_RUN_KEYS.filter(k => sent.has(k));
  if (present.length === 0) return;
  log.warn({ securityEvent: true, errorCode: 'RELEASE_FLAG_NOT_SET_BY_HAND', action: 'task.update', taskId: args.taskId,
             userId: args.userId, keys: present }, 'Release flag written outside an agent run refused');
  throw new ApiError(ErrorCode.RELEASE_FLAG_NOT_SET_BY_HAND,
    `RELEASE_FLAG_NOT_SET_BY_HAND: refused to write ${present.join(', ')} on task ${args.taskId}. ${RELEASE_FLAG_RULE}. Nothing was written.`,
    { action: 'task.update', taskId: args.taskId, keys: present, code: 'RELEASE_FLAG_NOT_SET_BY_HAND' });
}

/** task.complete: from inside an agent run, only the run's own task may be completed. No-op for humans. */
export async function refuseAgentLoopForeignComplete(
  db: RunKeyScopeDb,
  args: { taskId: string; callingExecutionId: string | undefined },
  log: Log,
): Promise<void> {
  if (!args.callingExecutionId) return;
  const callingTaskId = (await callingTaskOf(db, 'task.complete', args.taskId, args.callingExecutionId, log)).taskId;
  if (callingTaskId === args.taskId) return;
  refuse('task.complete', args.taskId, args.callingExecutionId, callingTaskId,
         { reason: callingTaskId ? 'not-own-task' : 'calling-execution-unknown', keys: [] }, log);
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * AGENT-RELEASES-GATE-BY-EXECUTION (a) (2026-12-08, owner D1/D4; SYNTHESIS.md §3): the agent VERBS, agent runs only.
 * agent.assign, agent.configure, agent.execute, and task.update carrying an agent template or `dependencyIds`, may target only the
 * run's own task or a child in its own child stage — the same forward link as above (no fourth derivation). Measured: 0 of 2,292
 * stored assign/execute calls and 0 of 3 dependencyIds calls are refused (judged at call time, REVIEW-pipeline-harness F5).
 * This closes reaching ANOTHER task through the engine. It does NOT carry the approval gate: 659 of 665 gates sit in the program
 * root's own child stage, which this rule allows — the type rule (approval-task-rule.ts) carries the gate.
 * Fails open on the Tier-2 fallback (no marker): TIER2-AGENT-FAIL-CLOSED.
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export const AGENT_RUN_TARGET_RULE =
  'From inside an agent run you may assign, configure or execute an agent, or rewrite dependencies, only on your own task ' +
  'or a child task your own run created';

/** Pure decision: own task, or a target in the calling task's child stage. */
export function agentRunTargetAllowed(f: { callingTaskId: string | null; targetTaskId: string;
  callingOwnedStageId: string | null; targetStageId: string | null }): boolean {
  if (!f.callingTaskId) return false;
  if (f.targetTaskId === f.callingTaskId) return true;
  return !!f.callingOwnedStageId && f.targetStageId === f.callingOwnedStageId;
}

/** Refuses an agent verb from inside an agent run on a task that is not the run's own task or own child. No-op for humans. */
export async function refuseAgentLoopForeignTarget(
  db: RunKeyScopeDb,
  args: { action: string; taskId: string; callingExecutionId: string | undefined },
  log: Log,
): Promise<void> {
  if (!args.callingExecutionId) return;
  let callingTaskId: string | null = null; let ownedStageId: string | null = null; let targetStageId: string | null = null;
  let reason = 'not-own-task-or-child';
  try {
    const row = await db.callingTask(args.callingExecutionId);
    callingTaskId = row?.taskId ?? null;
    const stage = row?.type === 'PIPELINE' ? (row.metadata as Record<string, unknown> | null)?.pipelineStageId : null;
    ownedStageId = typeof stage === 'string' && stage ? stage : null;
    if (callingTaskId && callingTaskId !== args.taskId && ownedStageId) targetStageId = await db.taskStageId(args.taskId);
    if (agentRunTargetAllowed({ callingTaskId, targetTaskId: args.taskId, callingOwnedStageId: ownedStageId, targetStageId })) return;
    if (!callingTaskId) reason = 'calling-execution-unknown';
  } catch { reason = 'could-not-check'; }
  const securityEvent = reason !== 'could-not-check';
  log.warn({ ...(securityEvent ? { securityEvent: true } : {}), errorCode: 'AGENT_RUN_TARGET_NOT_OWN_TASK', action: args.action,
    taskId: args.taskId, callingExecutionId: args.callingExecutionId, callingTaskId, reason },
    securityEvent ? 'Agent-run verb outside its own task refused' : 'Agent-run verb refused: its scope could not be checked');
  const why = reason === 'could-not-check'
    ? REASON_TEXT['could-not-check']
    : reason === 'calling-execution-unknown' ? REASON_TEXT['calling-execution-unknown']
    : 'the target is not your own task or a child task your run created';
  throw new ApiError(ErrorCode.AGENT_RUN_TARGET_NOT_OWN_TASK,
    `AGENT_RUN_TARGET_NOT_OWN_TASK: refused to ${args.action} on task ${args.taskId}: ${why}. ${AGENT_RUN_TARGET_RULE}. ` +
    `Your own task is ${callingTaskId ?? '(unknown)'}. Nothing was written.`,
    { action: args.action, taskId: args.taskId, callingTaskId, reason, code: 'AGENT_RUN_TARGET_NOT_OWN_TASK' });
}

/**
 * BRIEF-RULES D10 (2026-12-12; design cline_docs/reviews/brief-rules-2026-12-12/DESIGN.md, sec-ops C2): from inside an agent run, a
 * PIPELINE task's `title` and `description` are never changed — any PIPELINE task, the run's own included. The platform copies a
 * report pipeline's every-role brief paragraphs into every child's prompt as written by the run's owner; an agent that could edit the
 * brief could put its own "rules" there. Measured before building (production, read-only, 2026-12-12): of 2,320 stored agent
 * task.update calls, 0 set a title or description on any task. Human callers (no `callingExecutionId`) are untouched.
 * Fails closed WHEN IT RUNS (a read error refuses). The Tier-2 HTTP fallback drops `callingExecutionId` (register TIER2-AGENT-FAIL-CLOSED).
 */
export const PIPELINE_BRIEF_LOCK_RULE =
  "From inside an agent run you may not change a pipeline task's title or description; they are the run owner's brief";

export async function refuseAgentLoopPipelineBriefEdit(
  db: { taskType(taskId: string): Promise<string | null> },
  args: { taskId: string; setsTitle: boolean; setsDescription: boolean; callingExecutionId: string | undefined },
  log: Log,
): Promise<void> {
  const callingExecutionId = args.callingExecutionId; // the server-set id, handed down by the router (never client input)
  if (!callingExecutionId) return;                  // a human caller — allowed, and no query
  if (!args.setsTitle && !args.setsDescription) return;
  const fields = [args.setsTitle ? 'title' : null, args.setsDescription ? 'description' : null].filter(Boolean) as string[];
  let type: string | null;
  try { type = await db.taskType(args.taskId); }
  catch {
    log.warn({ errorCode: 'AGENT_PIPELINE_BRIEF_LOCKED', taskId: args.taskId, callingExecutionId,
      reason: 'could-not-check', fields }, 'Agent-run brief edit refused: its target could not be checked');
    throw new ApiError(ErrorCode.AGENT_PIPELINE_BRIEF_LOCKED,
      `AGENT_PIPELINE_BRIEF_LOCKED: refused to change the ${fields.join(' and ')} of task ${args.taskId}: the platform could not read ` +
      `the task's type, so the call was not judged and is refused; retrying may succeed. ${PIPELINE_BRIEF_LOCK_RULE}. Nothing was written.`,
      { taskId: args.taskId, reason: 'could-not-check', fields, code: 'AGENT_PIPELINE_BRIEF_LOCKED' });
  }
  if (type !== 'PIPELINE') return;
  log.warn({ securityEvent: true, errorCode: 'AGENT_PIPELINE_BRIEF_LOCKED', taskId: args.taskId, callingExecutionId,
    reason: 'pipeline-brief', fields }, 'Agent-run edit of a pipeline brief refused');
  throw new ApiError(ErrorCode.AGENT_PIPELINE_BRIEF_LOCKED,
    `AGENT_PIPELINE_BRIEF_LOCKED: refused to change the ${fields.join(' and ')} of pipeline task ${args.taskId}. ` +
    `${PIPELINE_BRIEF_LOCK_RULE}. Nothing was written.`,
    { taskId: args.taskId, reason: 'pipeline-brief', fields, code: 'AGENT_PIPELINE_BRIEF_LOCKED' });
}

/** The Prisma-backed reader for the brief lock. */
export function pipelineBriefLockDb(client: Pick<PrismaClient, 'task'>) {
  return {
    async taskType(taskId: string) {
      const row = await client.task.findUnique({ where: { id: taskId }, select: { type: true } });
      return row?.type ?? null;
    },
  };
}
