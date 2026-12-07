/**
 * AGENT-RELEASES-GATE-BY-EXECUTION (2026-12-08; owner D1–D9; record cline_docs/reviews/agent-releases-gate-by-execution-2026-12-07/).
 *
 * An APPROVAL task is completed by a person. The platform never executes it and never gives it an agent — for EVERY caller
 * (MCP, REST, the GUI stream, both task-ready reactors, the retrigger reactor), on every transport, with no dependence on the
 * agent-run marker. Before this rule an agent run could attach a template to a program's approval gate, execute it, and the
 * engine's terminal persist wrote status COMPLETED (outside the completion core), so the program's legs started with no person
 * having released the gate. Measured before building: 0 of 665 APPROVAL tasks ever had a template, a custom agent or an execution.
 *
 * Where it is enforced (SYNTHESIS.md §3):
 *   b1  createAgentExecution — the first database statement, before the active-execution check, prepare, the row insert and the
 *       OPEN→IN_PROGRESS claim. A plain typed ApiError 400: NEVER a CanNeverRunError (that branch marks the gate FAILED and cones
 *       the whole program — one refused call would freeze it). Writes nothing.
 *   b2  route edges — the stream route refuses before its claim; agent.execute refuses before "agent not configured"; REST execute
 *       maps the code.
 *   b3  terminal persist (belt A) — an execution never writes status on an APPROVAL task (fresh in-tx type).
 *   b4  completion core (belt B) — an agent run never completes an APPROVAL task.
 *   b5  agent.execute dependency check — an APPROVAL upstream counts only when COMPLETED.
 *   b6  attach verbs — agent.assign, agent.configure, task.update (every template spelling) refuse an APPROVAL task.
 * Signal (Protocol 10): a fact and the rule only. No remedy, no "change its type", and never "not found".
 */
import { ApiError, ErrorCode } from '@/lib/errors';

type Log = { warn: (o: Record<string, unknown>, m: string) => void };

export const APPROVAL_TASK_RULE =
  'An APPROVAL task is completed by a person with task.complete; the platform never executes it and never gives it an agent';

/** The typed refusal. `action` names what was refused (e.g. "execute", "assign an agent template to"). */
export function approvalTaskError(taskId: string, action: string): ApiError {
  return new ApiError(ErrorCode.APPROVAL_TASK_NOT_EXECUTABLE,
    `APPROVAL_TASK_NOT_EXECUTABLE: refused to ${action} task ${taskId}: it is an APPROVAL task. ${APPROVAL_TASK_RULE}. Nothing was written.`,
    { taskId, taskType: 'APPROVAL', action, code: 'APPROVAL_TASK_NOT_EXECUTABLE' });
}

/** Logs and throws when `type` is APPROVAL. `agentRun` tags the line `securityEvent` (a person or a reactor gets a plain warn). */
export function refuseIfApproval(type: string | null | undefined, taskId: string,
  ctx: { action: string; agentRun: boolean; source?: string }, log: Log): void {
  if (type !== 'APPROVAL') return;
  log.warn({ ...(ctx.agentRun ? { securityEvent: true } : {}), errorCode: 'APPROVAL_TASK_NOT_EXECUTABLE', taskId,
    action: ctx.action, source: ctx.source }, 'Refused: an APPROVAL task is never executed or given an agent');
  throw approvalTaskError(taskId, ctx.action);
}

/** Reads the task's type and refuses an APPROVAL task. A missing task is left to the caller's own not-found handling. */
export async function refuseApprovalTask(
  client: { task: { findUnique: (a: { where: { id: string }; select: { type: true } }) => Promise<{ type: string | null } | null> } },
  taskId: string, ctx: { action: string; agentRun: boolean; source?: string }, log: Log,
): Promise<void> {
  const row = await client.task.findUnique({ where: { id: taskId }, select: { type: true } });
  refuseIfApproval(row?.type, taskId, ctx, log);
}

/* ── Agent-run gate rules (owner D4, D5; agent runs only — `callingExecutionId`; fails open on the Tier-2 fallback) ──────────────
 * Edge rule: from inside an agent run, a dependency rewrite may not REMOVE an edge to an APPROVAL task that is not COMPLETED, and
 * may not rewrite an APPROVAL task's OWN edges. Otherwise a run could bypass a gate without running it: drop a leg's edge to the
 * gate and the leg starts when its producer finishes (found by 3 of 4 reviewers). Removing an edge to a COMPLETED gate changes
 * nothing. 0 of 3 stored agent dependencyIds calls are refused. A person may still rewrite edges (audited by the handler).
 * Born-COMPLETED: from inside an agent run, task.create may not create an APPROVAL task in any status other than IN_PROGRESS or
 * OPEN (0 of 440 stored agent APPROVAL creates refused). The wider residual — a run creating a leg without the gate edge, or no
 * gate — is PROGRAM-LEG-GATE-EDGE in the register. */

export const APPROVAL_GATE_RULE =
  'From inside an agent run, a dependency on an APPROVAL task that is not completed is never removed, an APPROVAL task\'s own ' +
  'dependencies are never rewritten, and an APPROVAL task is created only IN_PROGRESS or OPEN';

function gateRefusal(action: string, taskId: string, reason: string, detail: string, extra: Record<string, unknown>,
  callingExecutionId: string, log: Log): never {
  log.warn({ securityEvent: true, errorCode: 'AGENT_RUN_APPROVAL_GATE_REFUSED', action, taskId, callingExecutionId, reason, ...extra },
    'Agent-run approval-gate rule refused a write');
  throw new ApiError(ErrorCode.AGENT_RUN_APPROVAL_GATE_REFUSED,
    `AGENT_RUN_APPROVAL_GATE_REFUSED: refused to ${detail}. ${APPROVAL_GATE_RULE}. Nothing was written.`,
    { action, taskId, reason, ...extra, code: 'AGENT_RUN_APPROVAL_GATE_REFUSED' });
}

/** No stored task has anywhere near this many edges; over it the rule refuses rather than judge a partial list. (dependencyIds itself
 *  has no array cap at the MCP schema — that is the caller-side DoS question, not this rule.) */
const EDGE_READ_CAP = 1000;

type EdgeDb = { task: { findUnique: (a: any) => Promise<any> }; taskDependency: { findMany: (a: any) => Promise<any[]> } };

/** task.update dependencyIds from inside an agent run. No-op for humans. `nextDependencyIds` is the full replacement list. */
export async function refuseAgentLoopGateEdgeRewrite(
  client: EdgeDb,
  args: { taskId: string; nextDependencyIds: string[]; callingExecutionId: string | undefined },
  log: Log,
): Promise<void> {
  if (!args.callingExecutionId) return;
  // Fail closed on a read fault, typed and logged without the securityEvent tag (sec-ops build F-1). The edge read is capped
  // (validate:pagination) and an over-cap result refuses as could-not-check: judging a PARTIAL edge list could miss a gate edge.
  let target: any; let current: any[];
  try {
    target = await client.task.findUnique({ where: { id: args.taskId }, select: { type: true } });
    current = await client.taskDependency.findMany({
      where: { taskId: args.taskId },
      select: { dependsOnId: true, dependsOn: { select: { type: true, status: true } } },
      take: EDGE_READ_CAP + 1,
    });
  } catch { current = null as any; }
  if (!current || current.length > EDGE_READ_CAP) {
    log.warn({ errorCode: 'AGENT_RUN_APPROVAL_GATE_REFUSED', action: 'task.update', taskId: args.taskId,
      callingExecutionId: args.callingExecutionId, reason: 'could-not-check' }, 'Agent-run approval-gate rule could not check a write');
    throw new ApiError(ErrorCode.AGENT_RUN_APPROVAL_GATE_REFUSED,
      `AGENT_RUN_APPROVAL_GATE_REFUSED: refused to rewrite the dependencies of task ${args.taskId}: the platform could not read the ` +
      `facts it needs to judge this call, so the call was not judged and is refused; retrying may succeed. ${APPROVAL_GATE_RULE}. Nothing was written.`,
      { action: 'task.update', taskId: args.taskId, reason: 'could-not-check', code: 'AGENT_RUN_APPROVAL_GATE_REFUSED' });
  }
  const next = new Set(args.nextDependencyIds);
  const curIds = current.map((d: any) => d.dependsOnId as string);
  if (target?.type === 'APPROVAL') {
    const same = curIds.length === next.size && curIds.every(id => next.has(id));
    if (!same) gateRefusal('task.update', args.taskId, 'approval-own-edges',
      `rewrite the dependencies of APPROVAL task ${args.taskId}`, {}, args.callingExecutionId, log);
  }
  const removedGates = current.filter((d: any) => !next.has(d.dependsOnId) && d.dependsOn?.type === 'APPROVAL'
    && d.dependsOn?.status !== 'COMPLETED').map((d: any) => d.dependsOnId as string);
  if (removedGates.length) gateRefusal('task.update', args.taskId, 'approval-edge-removal',
    `remove the dependency on APPROVAL task ${removedGates.join(', ')} from task ${args.taskId}`, { gateIds: removedGates },
    args.callingExecutionId, log);
}

/** task.create from inside an agent run: an APPROVAL task only IN_PROGRESS or OPEN (or no status). No-op for humans. */
export function refuseAgentLoopBornCompletedGate(
  args: { type: unknown; status: unknown; callingExecutionId: string | undefined }, log: Log,
): void {
  if (!args.callingExecutionId || args.type !== 'APPROVAL') return;
  if (args.status === undefined || args.status === null || args.status === 'IN_PROGRESS' || args.status === 'OPEN') return;
  gateRefusal('task.create', '(new)', 'approval-born-status', `create an APPROVAL task with status ${String(args.status)}`,
    { status: args.status }, args.callingExecutionId, log);
}
