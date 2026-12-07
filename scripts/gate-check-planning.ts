/**
 * gate-check-planning.ts — is the program root still PLANNING? (register GATE-CHECK-DURING-PLAN-SPAWN, 2026-12-07)
 *
 * The PLAN gate depends only on the Architect, so it reads "ready" as soon as the Architect completes — while the program root's
 * PLAN-SPAWN execution may still be creating legs. On the 2026-12-07 Reference run `report:gate` printed "1 leg(s) created" and
 * "0 do not" for a 2-leg plan ~40 s before the second leg existed. A release on that would approve a half-built plan.
 * PURE (no database): the caller passes the root's execution statuses; the report then counts nothing and says to re-run.
 */
export const PLANNING_ACTIVE_STATUSES: readonly string[] = Object.freeze(['PENDING', 'RUNNING', 'QUEUED']);

/** True when any of the program root's executions is still active (the root is creating the plan's legs and gates). */
export function planningStillRunning(rootExecutionStatuses: readonly unknown[]): boolean {
  return rootExecutionStatuses.some((s) => typeof s === 'string' && PLANNING_ACTIVE_STATUSES.includes(s));
}

export const PLANNING_RUNNING_LINE =
  'the program is still planning (its root execution is running and may still be creating legs and gates) — nothing to check yet; re-run this report when it finishes';
