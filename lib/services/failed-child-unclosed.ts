/**
 * SYN-1 platform arm (2026-11-29) — the NINTH non-terminal-family member: a program leg whose SYNTHESIZE ended
 * UNCLOSED (not completed, no `qualityGate` stamp) over a settled child stage that holds a FAILED child.
 *
 * WHY. Base SYNTHESIZE Step 1 (pipeline-orchestrator) says: any child FAILED ⇒ do not synthesize, comment, "Leave your
 * status IN_PROGRESS. Exit." It stamps no gate, so F20 never fires; the persist writes SUCCESS; the leg reads UNSETTLED
 * to its program (child-stage-settled.ts arm 1), program Guard 4 never passes, and nothing re-enters the leg (its own
 * child stage already cascaded). The program hangs. Step 1 was the one arm of the family still on prose.
 *
 * This module is the fact + the comment + the teardown READ. The predicate and the writes live in
 * `runTerminalSuccessTx` (execution-terminal-persist.ts), which decides in-tx. Design and panel:
 * cline_docs/reviews/syn1-platform-arm-2026-11-29/ (SYNTHESIS.md folds 1–17 are binding).
 *
 * NAMES STATE WHAT WAS OBSERVED (fold #1, EF F1): the predicate proves "SYNTHESIZE ended unclosed with a FAILED child",
 * never "synthesis was not attempted" — a run that wrote a deliverable and then ended without a gate matches too.
 *
 * A TASK fact, never a result-json fact: do NOT add `failedChildUnclosed` to `RESULT_JSON_SUMMARY_KEYS` (EF F4). The
 * artifacts are written before the in-tx decision, every sibling keeps its outcome on the task, and the execution row
 * stays SUCCESS (K4/§L) — an execution-level fact would contradict its own row. It IS an `AUDIT_STRIP_KEYS` member:
 * engine-only, a forged copy would counterfeit a terminalization.
 *
 * Dependency-light like mark-forward-cone.ts: TYPE-ONLY `@prisma/client` import, no logger, no `@/lib/prisma`.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import type { FailedChildRow } from './child-stage-settled';

/** The stored metadata key (a series-cut key forever — rank 1). */
export const FAILED_CHILD_UNCLOSED_KEY = 'failedChildUnclosed';
/** The forward-cone `blockedByUpstreamFailure.reasonCode` (series-cut key rank 2). */
export const UPSTREAM_FAILED_CHILD_UNCLOSED = 'UPSTREAM_FAILED_CHILD_UNCLOSED';
/** The log `errorCode` (rank 3 — journald has retention; the stored keys are the cut keys). */
export const FAILED_CHILD_UNCLOSED_TERMINALIZED = 'FAILED_CHILD_UNCLOSED_TERMINALIZED';
/** The cone reasonPhrase — a fact (EF F1: keep it). */
export const FAILED_CHILD_UNCLOSED_CONE_PHRASE = 'stopped at SYNTHESIZE with a FAILED child and no quality-gate stamp';
/** Comment list cap: arrays are uncapped in the fact, capped here (first N + count). */
export const COMMENT_LIST_CAP = 5;

export interface FailedChildUnclosedFact {
  executionId: string;
  childStageId: string;
  at: string;
  /** EVERY FAILED, not-COMPLETED child (the predicate's set), ORDER BY id. Ids only — titles are user text. */
  failedChildTaskIds: string[];
  /** ⊆ failedChildTaskIds: the ones carrying `blockedByUpstreamFailure`, with the named task's state at decision time. */
  casualties: Array<{
    taskId: string;
    failedDependencyTaskId: string | null;
    dependencyStatus: string | null;
    dependencyExecutionStatus: string | null;
  }>;
  /** `markForwardConeBlocked`'s return — the dependents actually marked (the walk ran BEFORE this fact was written). */
  coneTaskIds: string[];
  /** The teardown READ (fold #5). `[]` = the read ran and no service carries this leg's run scope. Never a delete. */
  teardown: { registered: Array<{ id: string; name: string; status: string }> };
}

type RawClient = Pick<PrismaClient | Prisma.TransactionClient, '$queryRaw'>;

/**
 * Services still carrying `configuration.provisionedByRunScope = <leg>` (SF-1 stamps it at registration; a child's
 * registration is scoped to its harness). READ ONLY, inside the persist tx, unguarded (DB follow-up A5): parameterised and
 * with NO cast and NO `jsonb_` call — `configuration` is NOT NULL jsonb and `->>` yields NULL on a non-object, so there is no
 * data-dependent way to throw (only connection/timeout, shared with every in-tx read). NO status filter (DB D1): an
 * INACTIVE/ERROR leftover is still registered. `scripts/test-failed-child-unclosed.ts` pins the SQL shape.
 */
export async function readRunScopedServices(
  client: RawClient,
  legTaskId: string,
): Promise<Array<{ id: string; name: string; status: string }>> {
  return client.$queryRaw<Array<{ id: string; name: string; status: string }>>`
    SELECT id, name, status FROM mcp_tools WHERE configuration->>'provisionedByRunScope' = ${legTaskId} ORDER BY id`;
}

export function buildFailedChildUnclosedFact(args: {
  executionId: string;
  childStageId: string;
  at: string;
  failed: FailedChildRow[];
  coneTaskIds: string[];
  registered: Array<{ id: string; name: string; status: string }>;
}): FailedChildUnclosedFact {
  return {
    executionId: args.executionId,
    childStageId: args.childStageId,
    at: args.at,
    failedChildTaskIds: args.failed.map((f) => f.id),
    casualties: args.failed.filter((f) => f.casualty).map((f) => ({
      taskId: f.id,
      failedDependencyTaskId: f.failedDependencyTaskId,
      dependencyStatus: f.dependencyStatus,
      dependencyExecutionStatus: f.dependencyExecutionStatus,
    })),
    coneTaskIds: args.coneTaskIds,
    teardown: { registered: args.registered.map((r) => ({ id: r.id, name: r.name, status: String(r.status) })) },
  };
}

/** Titles are user-controlled: one line, no backticks, bounded — rendered as plain text beside a backticked id. */
function plainTitle(t: string | null | undefined): string {
  const s = String(t ?? '').replace(/[`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
}

function capped<T>(items: T[], render: (x: T) => string): string {
  const shown = items.slice(0, COMMENT_LIST_CAP).map(render).join('; ');
  return items.length > COMMENT_LIST_CAP ? `${shown}; and ${items.length - COMMENT_LIST_CAP} more` : shown;
}

/**
 * The leg comment, rendered FROM the stored fact (fold #2: the fact is written first, so the two cannot fork). Titles come
 * from the in-tx `listFailedChildren` rows, never from the fact. FACTS only (Protocol 10): what the rows read and what the
 * platform wrote — no cause, no "should", no prediction, and never how a dependency came to read COMPLETED.
 */
export function renderFailedChildUnclosedComment(
  fact: FailedChildUnclosedFact,
  titles: Map<string, string>,
  legTaskId: string,
): string {
  const casualtyIds = new Set(fact.casualties.map((c) => c.taskId));
  const roots = fact.failedChildTaskIds.filter((id) => !casualtyIds.has(id));
  const name = (id: string) => `\`${id}\`${titles.get(id) ? ` — ${plainTitle(titles.get(id))}` : ''}`;
  const n = fact.failedChildTaskIds.length;

  let text =
    `⛔ **SYNTHESIZE ended unclosed with a FAILED child** (\`FAILED_CHILD_UNCLOSED\`).\n\n` +
    `This program leg's SYNTHESIZE run (\`${fact.executionId}\`) ended with: every child in its child stage ` +
    `(\`${fact.childStageId}\`) settled; ${n} child task(s) with \`executionStatus: FAILED\`; no \`qualityGate\` stamp; ` +
    `the task not completed; no child dispatched by this run.\n\n`;

  if (roots.length > 0) {
    text += `FAILED and not marked \`blockedByUpstreamFailure\` (${roots.length}): ${capped(roots, name)}.\n`;
  }
  if (fact.casualties.length > 0) {
    text += `FAILED and marked \`blockedByUpstreamFailure\` (${fact.casualties.length}): ` +
      capped(fact.casualties, (c) =>
        `${name(c.taskId)} (names \`${c.failedDependencyTaskId ?? '?'}\`, which now reads \`status: ${c.dependencyStatus ?? 'not found'}\`` +
        `${c.dependencyExecutionStatus ? `, \`executionStatus: ${c.dependencyExecutionStatus}\`` : ''})`) +
      `.\n`;
  }
  if (roots.length === 0) {
    // Zero-root shape (fold #4 / EF Z2): say what the rows read, never how the named task got there.
    const allCompleted = fact.casualties.every((c) => c.dependencyStatus === 'COMPLETED');
    text += allCompleted
      ? `\nNone of these FAILED children is itself a failure root; each carries \`blockedByUpstreamFailure\`, and the task ` +
        `it names now reads \`status: COMPLETED\`; the forward-cone marks were not removed.\n`
      : `\nNone of these FAILED children is itself a failure root; each carries \`blockedByUpstreamFailure\`; the ` +
        `forward-cone marks were not removed.\n`;
  }

  text += `\nThe platform marked this leg \`executionStatus: FAILED\` and ${fact.coneTaskIds.length} same-stage ` +
    `dependent(s) blocked (\`${UPSTREAM_FAILED_CHILD_UNCLOSED}\`).\n\n`;
  text += fact.teardown.registered.length === 0
    ? `**Teardown (read):** no service carries \`provisionedByRunScope = ${legTaskId}\`.`
    : `**Teardown (read):** still carry \`provisionedByRunScope = ${legTaskId}\`: ` +
      capped(fact.teardown.registered, (r) => `${plainTitle(r.name)} (${r.status})`) + `.`;
  return text;
}
