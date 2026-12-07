/**
 * TASK-BODY-IDS-POV-UNBOUND (2026-12-07; record cline_docs/reviews/task-body-ids-pov-unbound-2026-12-07/PLAN.md).
 *
 * Task writes check access on ONE PoV, then write ids that arrive in the request body. Each of those ids must belong to that same PoV,
 * or a caller with access to any PoV can reach into another tenant's: plant a task in its stage, hang one under its task, or point a
 * dependency at its task (whose title and status then show through the caller's own task).
 *
 * One rule, one guard, called at every task write site (TaskService.createTask / updateTask, POST /api/tasks, the bulk service, and the MCP
 * task.create / task.update handlers):
 *   - phaseId               → a phase of the PoV;
 *   - stageId               → a stage whose phase is in the PoV. When the caller ALSO names a phase (or the stored phase is passed as
 *                             `effectivePhaseId`), the stage must be in that phase; a same-PoV mismatch is a 400 of its own (owner Q2:
 *                             callers that send only a stage let the stage's phase win — see TaskService.updateTask).
 *   - parentTaskId          → a task of the PoV;
 *   - every dependency id   → a task of the PoV.
 * An absent / null / empty value is not checked (clearing is not a cross-tenant act). A mismatch is a typed 404 naming the FIELD, never
 * the foreign id, so another tenant's ids are never confirmed.
 *
 * Measured before building (production, read-only, 2026-12-07): all 4,508 tasks have a PoV, and 0 have a stage, phase, parent or
 * dependency outside it (0 of 4,665 edges), so this refuses nothing that exists.
 */
import type { PrismaClient, Prisma } from '@prisma/client';
import { ApiError, ErrorCode } from '@/lib/errors';

export type TaskRefs = {
  phaseId?: string | null;
  stageId?: string | null;
  parentTaskId?: string | null;
  dependencyIds?: unknown;
  /** When set, the stage must belong to this phase (same-PoV mismatch ⇒ 400 STAGE_NOT_IN_PHASE). Omit to let the stage's phase win. */
  effectivePhaseId?: string | null;
};

/** What the guard resolved: the stage's phase, so a caller can move the task to it (owner Q2, 2026-12-07). */
export type TaskRefsResolved = { stagePhaseId?: string };

export const STAGE_NOT_IN_PHASE = 'STAGE_NOT_IN_PHASE';

type Client = Pick<PrismaClient | Prisma.TransactionClient, 'phase' | 'stage' | 'task'>;

export const TASK_REF_NOT_IN_POV = 'TASK_REF_NOT_IN_POV';

function refuse(field: string): never {
  throw new ApiError(ErrorCode.NOT_FOUND, `${field} not found in this PoV`, { field, code: TASK_REF_NOT_IN_POV });
}

/** True when the write carries any id this guard checks (lets callers skip the reads on a plain field update). */
export function hasTaskRefs(refs: TaskRefs): boolean {
  return !!(refs.phaseId || refs.stageId || refs.parentTaskId || (Array.isArray(refs.dependencyIds) && refs.dependencyIds.length > 0));
}

export async function assertTaskRefsInPov(client: Client, povId: string | null | undefined, refs: TaskRefs): Promise<TaskRefsResolved> {
  if (!hasTaskRefs(refs)) return {};
  const resolved: TaskRefsResolved = {};
  if (!povId) refuse('povId'); // a ref with no PoV to tie it to is never accepted (0 PoV-less tasks exist)

  if (refs.phaseId) {
    const phase = await client.phase.findFirst({ where: { id: refs.phaseId, povId }, select: { id: true } });
    if (!phase) refuse('phaseId');
  }
  if (refs.stageId) {
    const stage = await client.stage.findFirst({ where: { id: refs.stageId, phase: { povId } }, select: { phaseId: true } });
    if (!stage) refuse('stageId');
    resolved.stagePhaseId = stage.phaseId;
    const phaseId = refs.effectivePhaseId ?? refs.phaseId;
    if (phaseId && stage.phaseId !== phaseId) {
      // Same PoV (the PoV check above passed), so this reveals nothing about another tenant: its own message and a 400.
      throw new ApiError(ErrorCode.BAD_REQUEST, "stageId is not in the task's phase", { field: 'stageId', code: STAGE_NOT_IN_PHASE });
    }
  }
  if (refs.parentTaskId) {
    const parent = await client.task.findFirst({ where: { id: refs.parentTaskId, povId }, select: { id: true } });
    if (!parent) refuse('parentTaskId');
  }
  if (Array.isArray(refs.dependencyIds) && refs.dependencyIds.length > 0) {
    if (!refs.dependencyIds.every((id) => typeof id === 'string' && id.length > 0)) refuse('dependencyIds');
    const ids = [...new Set(refs.dependencyIds as string[])];
    const inPov = await client.task.count({ where: { id: { in: ids }, povId } });
    if (inPov !== ids.length) refuse('dependencyIds');
  }
  return resolved;
}
