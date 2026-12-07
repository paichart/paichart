/**
 * Task Creation Handler for MCP Tasks Action API
 *
 * Handles comprehensive task creation with:
 * - POV team structure auto-inheritance
 * - Smart phase/stage resolution
 * - Duplicate prevention (within stage and across POV)
 * - Intelligent ordering (explicit, relative, position-based)
 * - Activity logging
 *
 * @class TaskCreateHandler
 * @description Comprehensive task creation handler that auto-inherits POV team structure,
 *   intelligently resolves phases and stages, prevents duplicates, and manages task ordering.
 *
 *   Key Features:
 *   - Auto-inherits teamId and assigneeId from POV when not provided
 *   - Smart phase resolution: Planning phase → First phase → Error
 *   - Comprehensive stage resolution via resolveStageForTask utility
 *   - Duplicate detection within stage and across POV
 *   - Flexible ordering: explicit order, relative (after/before), position (first/last/middle)
 *   - POV access validation via validatePOVAccess
 *   - Activity logging with fallback to POV owner for MCP users
 *
 * @param {Object} parameters - Task creation parameters
 * @param {string} parameters.title - Task title (REQUIRED)
 * @param {string} parameters.povId - POV ID for task association (REQUIRED - prevents orphaned tasks)
 * @param {string} [parameters.description] - Task description
 * @param {string} [parameters.assigneeId] - User ID to assign task to (auto-inherited from POV owner if not provided)
 * @param {string} [parameters.teamId] - Team ID (auto-inherited from POV team if not provided)
 * @param {string} [parameters.phaseId] - Phase ID for task association (resolved if not provided)
 * @param {string} [parameters.phaseName] - Phase name for lookup (used if phaseId not provided)
 * @param {string} [parameters.stageId] - Stage ID (direct stage association)
 * @param {string} [parameters.stageName] - Stage name for lookup (used for stage resolution)
 * @param {string} [parameters.priority] - Task priority (HIGH/MEDIUM/LOW, defaults to MEDIUM)
 * @param {string} [parameters.type] - Task type (defaults to ACTION)
 * @param {string} [parameters.dueDate] - Due date in ISO format
 * @param {number} [parameters.order] - Explicit task order (multiplied by 1000)
 * @param {string} [parameters.afterTask] - Reference task title to position after
 * @param {string} [parameters.beforeTask] - Reference task title to position before
 * @param {string} [parameters.position] - Position-based ordering (first/last/middle)
 * @param {string} [parameters.parentTask] - Parent task ID for hierarchical tasks
 * @param {TokenPayload} user - Authenticated user token payload
 * @param {string} user.userId - User ID from JWT token
 * @param {string} actionId - Unique action ID for tracking and logging
 *
 * @returns {Promise<Object>} Task creation result
 * @returns {string} returns.actionId - Action tracking ID
 * @returns {string} returns.action - Action type (task.create)
 * @returns {string} returns.status - Completion status (completed)
 * @returns {Object} returns.result - Creation result
 * @returns {Object} returns.result.task - Created task object with relations
 * @returns {string} returns.result.task.id - Task ID (CUID)
 * @returns {string} returns.result.task.title - Task title
 * @returns {string} returns.result.task.description - Task description
 * @returns {string} returns.result.task.priority - Task priority
 * @returns {string} returns.result.task.status - Task status (OPEN)
 * @returns {number} returns.result.task.order - Task order number
 * @returns {Object} returns.result.task.stage - Associated stage information
 * @returns {Object} returns.result.task.phase - Associated phase information
 * @returns {Object} returns.result.task.pov - Associated POV information
 * @returns {Object} returns.result.task.assignee - Assigned user information (if assigned)
 * @returns {Object} returns.result.task.team - Associated team information (if assigned)
 * @returns {string} returns.result.message - Success message
 * @returns {boolean} returns.result.created - True if task was newly created, false if duplicate found
 *
 * @throws {Error} If title parameter is missing
 * @throws {Error} If povId parameter is missing (prevents orphaned tasks)
 * @throws {Error} If POV access validation fails (via validatePOVAccess)
 * @throws {Error} If stage resolution fails (no valid stage found)
 * @throws {Error} If phase resolution fails (no valid phase found)
 * @throws {Error} If reference task for relative ordering is not found
 *
 * @example
 * // Create task with minimal parameters (auto-inherits from POV)
 * const result = await handleTaskCreate({
 *   title: 'Setup Infrastructure',
 *   povId: 'cm123abc'
 * }, user, 'action-456');
 * // Result: Task created in Planning phase (if exists), assigned to POV owner
 *
 * @example
 * // Create task with explicit phase and stage
 * const result = await handleTaskCreate({
 *   title: 'Implementation Task',
 *   description: 'Complete the feature implementation',
 *   povId: 'cm123abc',
 *   phaseName: 'Development',
 *   stageName: 'In Progress',
 *   priority: 'HIGH',
 *   assigneeId: 'user789',
 *   dueDate: '2025-12-31T23:59:59Z'
 * }, user, 'action-789');
 *
 * @example
 * // Create task with relative ordering
 * const result = await handleTaskCreate({
 *   title: 'Follow-up Task',
 *   povId: 'cm123abc',
 *   stageName: 'Backlog',
 *   afterTask: 'Setup Infrastructure',
 *   priority: 'MEDIUM'
 * }, user, 'action-101');
 *
 * @example
 * // Create task at specific position
 * const result = await handleTaskCreate({
 *   title: 'Urgent Fix',
 *   povId: 'cm123abc',
 *   stageName: 'In Progress',
 *   position: 'first',
 *   priority: 'HIGH'
 * }, user, 'action-202');
 *
 * @performance Optimized with parallel queries (Dec 2025 Phase 3)
 *   - Phase lookups: 2 queries → 1 Promise.all (50% faster)
 *   - Duplicate checks: 2 queries → 1 Promise.all (50% faster)
 *
 * @security
 *   - POV access validation via validatePOVAccess
 *   - Prevents orphaned tasks (povId required)
 *   - Activity logging with user validation
 *
 * @version 1.0.0
 * @since 2025-12-18
 * @created 2025-12-18 - Extracted during facade extraction sprint
 */

import { TokenPayload } from '@/lib/types/auth';
import { assertTaskRefsInPov } from '@/lib/tasks/helpers/task-refs-in-pov';
import { prisma } from '@/lib/prisma';
import { validatePOVAccess } from '@/lib/auth/validate-pov-access';
import { getNextTaskOrder } from '@/lib/mcp/tasks/action/utilities/order-utils';
import { resolveStageForTask } from '@/lib/mcp/tasks/action/utilities/stage-resolver';
import { assertPersisted } from '@/lib/mcp/tasks/action/utilities/durability';
import { resolveUserByNameOrEmail, assertAssigneeInPovTeam } from '@/lib/mcp/tasks/action/utilities/assignee-resolver';
import { TaskPriority, TaskStatus, Prisma } from '@prisma/client';
import { logTaskCreated } from '@/lib/tasks/services/taskActivityService';
import type { ActivityMetadata } from '@/lib/types/activity';
import { mcpLogger } from '@/lib/logger';
import { refuseAgentLoopBornCompletedGate } from '@/lib/services/approval-task-rule';
import { checkDependencyCycle, GraphLimits } from '@/lib/utils/graph';
import { resolveCreateContract, resolveAbsentLegContract, canonicalContractSha, operatorEventOnce, type InterfaceContractSourceFact, type AbsentLegDecision } from '@/lib/agents/harness/plan-spawn-carry';
import { interfaceContractKeySeen } from '@/lib/mcp/tasks/action/utilities/contract-key-seen';
import { scopeTeamLookup, scopeTaskIdLookup } from '@/lib/pov/auth/pov-access-filter';

export async function handleTaskCreate(
  parameters: any,
  user: TokenPayload,
  actionId: string,
  /** Server-side only (the router, agent-loop calls): the calling execution + the RAW parameters (Q2 leg-contract heal). */
  routeOpts?: { callingExecutionId?: string; rawParameters?: unknown; unappliedTopLevelKeys?: string[] }
) {
  const {
    title, description, assigneeId, teamId, povId, phaseId, phaseName, priority, status, type, dueDate, stageId, stageName, parentTask,
    order, afterTask, beforeTask, position, dependencyIds, interfaceContract,
    assignee, assignee_name, assigneeName
  } = parameters;
  // Person assignee by name/email (2026-09-25). assigneeId wins when both are given (task.assign parity).
  const assigneeNameParam: string | undefined = assignee ?? assignee_name ?? assigneeName;

  // 🔒 BUG-005 defence-in-depth, alias map REMOVED 2026-07-25.
  //
  // The local PRIORITY_ALIASES table was a SECOND copy of the alias mapping. It existed because
  // normalization used to be transport-dependent — which is exactly the drift that let task.update
  // 400 on an alias task.create accepted. Aliases are now normalized once, at the router boundary
  // (tasks-action-router.ts, applySemanticMapping before safeParse), and this handler has exactly
  // ONE caller: that router. So by the time we get here the value is already canonical, and a
  // second table could only ever diverge from the first.
  //
  // The VALIDITY check stays: it is cheap, and it fails loudly if the value reaching the handler
  // is ever NOT canonical — which is precisely the signal that the chokepoint was bypassed. The
  // error deliberately points at the normalizer rather than re-listing aliases, so a reader is
  // sent to the single source instead of being tempted to re-add a local map.
  const VALID_PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;

  let finalPriority: TaskPriority = TaskPriority.MEDIUM;
  if (priority) {
    const upperPriority = String(priority).toUpperCase();
    if (VALID_PRIORITIES.includes(upperPriority as typeof VALID_PRIORITIES[number])) {
      finalPriority = upperPriority as TaskPriority;
    } else {
      throw new Error(
        `Invalid priority: "${priority}".\n\n` +
        `Valid values: ${VALID_PRIORITIES.join(', ')}\n\n` +
        `Aliases (URGENT/CRITICAL/NORMAL/MINOR/TRIVIAL) are normalized at the MCP router boundary ` +
        `before this handler runs — reaching this error with an alias means that normalization was ` +
        `bypassed (see parameter-normalizer-discovery.md, enum-alias section).\n\n` +
        `Example: { priority: "HIGH" }`
      );
    }
  }

  // 🔧 BUG-002 FIX: Validate and normalize status enum (was hardcoded to OPEN)
  const VALID_STATUSES = ['OPEN', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED'] as const;
  const STATUS_ALIASES: Record<string, string> = {
    'TODO': 'OPEN',
    'PENDING': 'IN_PROGRESS',
    'DOING': 'IN_PROGRESS',
    'WORKING': 'IN_PROGRESS',
    'DONE': 'COMPLETED',
    'FINISHED': 'COMPLETED',
    'CLOSED': 'COMPLETED'
  };

  let finalStatus: TaskStatus = TaskStatus.OPEN;
  if (status) {
    const upperStatus = String(status).toUpperCase();
    if (STATUS_ALIASES[upperStatus]) {
      finalStatus = STATUS_ALIASES[upperStatus] as TaskStatus;
      mcpLogger.info({ from: status, to: finalStatus }, 'Normalized status alias');
    } else if (VALID_STATUSES.includes(upperStatus as typeof VALID_STATUSES[number])) {
      finalStatus = upperStatus as TaskStatus;
    } else {
      throw new Error(
        `Invalid status: "${status}".\n\n` +
        `Valid values: ${VALID_STATUSES.join(', ')}\n` +
        `Aliases: TODO→OPEN, PENDING→IN_PROGRESS, DONE→COMPLETED\n\n` +
        `Example: { status: "IN_PROGRESS" }`
      );
    }
  }

  // Completion-path unification P1-C2 (MT3): a PIPELINE task created already-COMPLETED
  // bypasses the 4-point anti-fabrication invariant entirely — creation is invisible to a
  // transition guard. Reject at the source. D1 (Steve, 2026-07-24): born-COMPLETED for OTHER
  // types stays accepted-and-documented (legit backfill of already-done work; nothing depends
  // on a task at birth, and later dep-rewrites fire maybeQueueIfDepFree).
  if (finalStatus === 'COMPLETED' && type === 'PIPELINE') {
    throw new Error(
      `PIPELINE tasks cannot be created already COMPLETED (anti-fabrication invariant). ` +
      `Create the harness task OPEN/IN_PROGRESS and let it complete through the pipeline lifecycle.`
    );
  }

  // AGENT-RELEASES-GATE-BY-EXECUTION D5 (2026-12-08): from inside an agent run, an APPROVAL task is born only IN_PROGRESS or OPEN —
  // a run may not create a gate that is already released. On the NORMALISED status (DONE/FINISHED/CLOSED → COMPLETED). Humans
  // unchanged (owner D1 2026-07-24: born-COMPLETED backfill stays accepted). 0 of 440 stored agent APPROVAL creates refused.
  refuseAgentLoopBornCompletedGate({ type: typeof type === 'string' ? type.toUpperCase() : type, status: finalStatus,
    callingExecutionId: routeOpts?.callingExecutionId }, mcpLogger);

  // CRITICAL FIX: Strict validation to prevent orphaned tasks
  if (!title) {
    mcpLogger.warn({ povId, actionId }, 'Task create missing title');
    throw new Error('Title is required for task creation. Please provide a title parameter.');
  }

  if (!povId) {
    mcpLogger.error({ title, actionId }, 'Missing povId — would create orphaned task');
    throw new Error('povId is required for task creation. Tasks must be associated with a POV. Please provide the povId parameter.');
  }

  mcpLogger.info({ title, povId, phaseId, stageId, actionId }, 'Creating task');

  // 🔧 JAN MARSHAL'S FIX: Auto-inherit POV team structure
  let finalTeamId = teamId;
  let finalAssigneeId = assigneeId;
  let povWithTeam = null;

  // If povId is provided, get POV team information
  if (povId) {
    mcpLogger.debug({ povId }, 'Looking up POV team structure');
    povWithTeam = await prisma.pOV.findUnique({
      where: { id: povId },
      select: {
        id: true,
        teamId: true,
        ownerId: true,
        title: true,
        team: {
          select: {
            id: true,
            name: true,
            members: {
              select: {
                userId: true,
                role: true,
                user: {
                  select: { id: true, name: true, email: true }
                }
              }
            }
          }
        }
      }
    });

    if (povWithTeam) {
      mcpLogger.debug({ povId, teamId: povWithTeam.teamId, memberCount: povWithTeam.team?.members?.length || 0 }, 'Found POV team structure');

      // Auto-inherit team from POV if not explicitly provided
      if (!finalTeamId && povWithTeam.teamId) {
        finalTeamId = povWithTeam.teamId;
        mcpLogger.debug({ teamId: finalTeamId }, 'Auto-inherited team from POV');
      }

      // Smart assignee assignment if not provided. NOT when a name was given — that is resolved
      // below, after the access check (defaulting here would overwrite the named person with the owner).
      if (!finalAssigneeId && !assigneeNameParam) {
        // Option 1: Assign to POV owner
        if (povWithTeam.ownerId) {
          finalAssigneeId = povWithTeam.ownerId;
          mcpLogger.debug({ assigneeId: finalAssigneeId }, 'Auto-assigned to POV owner');
        }
        // Option 2: Could assign to team lead or first team member
        // For now, POV owner is the most logical choice
      }
    } else {
      mcpLogger.warn({ povId }, 'POV not found');
    }
  }

  // 🔒 SECURITY: Validate POV access if creating task in a POV
  if (povWithTeam) {
    validatePOVAccess(user, povWithTeam, {
      throwOnDeny: true,
      requireWrite: true,  // 2026-05-26: isDemo read-only (demo-write fix)
      logContext: 'Task Create'
    });
  }

  // TEAM-LOOKUP-CROSS-TENANT (2026-10-31): a caller-supplied teamId must be a team the caller can reach — never
  // attach another POV's team. (The POV-inherited team needs no check: the caller just passed this POV's access check.)
  if (teamId) {
    const reachable = await prisma.team.findFirst({ where: scopeTeamLookup({ id: teamId }, user), select: { id: true } });
    if (!reachable) throw new Error(`task.create: team "${teamId}" was not found and no task was created.`);
  }

  // Person assignee by name/email — resolved AFTER the access check (the resolver's not-found error
  // lists user names, which a caller without POV access must not see) and BEFORE stage resolution
  // (which can auto-create a stage) and the create transaction, so a failure leaves nothing behind.
  if (!finalAssigneeId && assigneeNameParam) {
    if (!povWithTeam) {
      // No POV → no access check ran above; never run a user lookup (its error lists names) unchecked.
      throw new Error(`task.create: assignee "${assigneeNameParam}" was not applied and no task was created. POV "${povId}" was not found.`);
    }
    try {
      const resolved = await resolveUserByNameOrEmail(assigneeNameParam, povWithTeam, user);
      assertAssigneeInPovTeam(user, povWithTeam, resolved.id);
      finalAssigneeId = resolved.id;
    } catch (e: unknown) {
      const reason = e instanceof Error ? e.message : String(e);
      throw new Error(`task.create: assignee "${assigneeNameParam}" was not applied and no task was created. ${reason}`);
    }
  }

  // 🔧 FIX: Smart Phase and Stage Association
  let finalPhaseId = phaseId;
  let finalStageId = null;

  // If povId is provided but no phaseId, try to find the appropriate phase.
  // NOT when the caller named the phase (phaseName): the stage resolver owns that
  // lookup and refuses an unknown name. Pre-resolving here put a NEW stageName in
  // the PLANNING/first phase instead (TASK-CREATE-PHASENAME-IGNORED-ON-NEW-STAGE, 2026-11-27).
  if (povId && !finalPhaseId && !phaseName) {
    mcpLogger.debug({ povId }, 'No phaseId provided, resolving phase');

    // ============================================================================
    // PARALLEL QUERY OPTIMIZATION (Dec 2025 - 2 phase lookups → ~50% faster)
    // Run both phase search strategies in parallel, use best match
    // ============================================================================

    const [planningPhase, firstPhase] = await Promise.all([
      // Strategy 1: Look for planning phase (most common for MCP task creation)
      prisma.phase.findFirst({
        where: {
          povId: povId,
          type: 'PLANNING'
        },
        orderBy: { order: 'asc' }
      }),
      // Strategy 2: Get first available phase (fallback)
      prisma.phase.findFirst({
        where: { povId: povId },
        orderBy: { order: 'asc' }
      })
    ]);

    // Use best match (planning > first)
    finalPhaseId = planningPhase?.id || firstPhase?.id;

    if (planningPhase) {
      mcpLogger.debug({ phaseId: planningPhase.id }, 'Resolved to planning phase');
    } else if (firstPhase) {
      mcpLogger.debug({ phaseId: firstPhase.id }, 'Resolved to first available phase');
    }
  }

  // 🔧 PHASE 2: Comprehensive Stage Resolution with All Methods
  if (finalPhaseId || povId) {
    mcpLogger.debug({ phaseId: finalPhaseId, povId }, 'Starting stage resolution');

    // task #92 (2026-04-16): track whether the caller explicitly supplied a
    // phaseId so we can refuse a silent override below. Distinguish from the
    // case where finalPhaseId was auto-resolved (lines 290-322) — that's
    // legitimate, the caller didn't ask for a specific phase.
    const callerSuppliedPhaseId = !!phaseId;

    try {
      const resolvedStage = await resolveStageForTask({
        stageId: stageId, // Direct stage ID if provided
        stageName: stageName, // Stage name for lookup
        phaseId: finalPhaseId,
        phaseName: phaseName,
        povId: povId,
        title: title, // For auto-creation context
        // A phaseId the platform chose above is a default, not the caller's choice.
        phaseIsDefault: !callerSuppliedPhaseId && !!finalPhaseId,
      });

      // task #92 invariant: if caller supplied phaseId, the resolved stage
      // MUST live in that phase. Refuse silent cross-phase relocation —
      // that's the bug task #92 fixes (the bug Steve hit during the
      // 2026-04-16 smoke test where his Assessment-and-Validation phaseId
      // got overridden to Planning-and-Design). Helper-side fix
      // (stage-resolver.ts Priority 5.5) catches this earlier; this
      // assertion is defense in depth in case of future helper regressions.
      if (callerSuppliedPhaseId && resolvedStage.phaseId !== phaseId) {
        mcpLogger.error({
          callerPhaseId: phaseId,
          resolvedPhaseId: resolvedStage.phaseId,
          stageId: resolvedStage.stageId,
        }, 'Stage resolution returned a phase different from caller-supplied phaseId — refusing silent override');
        throw new Error(
          `Stage resolution returned phase "${resolvedStage.phaseId}" but caller supplied phaseId "${phaseId}". ` +
          `Refusing to silently relocate task across phase boundaries. ` +
          `Provide a stageId or stageName in the supplied phase, or omit phaseId to allow auto-resolution.`
        );
      }

      finalStageId = resolvedStage.stageId;
      finalPhaseId = resolvedStage.phaseId;

      mcpLogger.debug({ stageId: finalStageId, phaseId: finalPhaseId }, 'Stage resolution completed');
    } catch (stageError: unknown) {
      // CRITICAL FIX: Don't allow task creation without proper stage association
      const errorMessage = stageError instanceof Error ? stageError.message : String(stageError);
      mcpLogger.error({ err: stageError, povId, phaseId: finalPhaseId }, 'Stage resolution failed');
      throw new Error(`Cannot create task: Stage resolution failed. ${errorMessage}. Please provide valid stageId, stageName, or ensure the POV has at least one stage.`);
    }
  }

  // CRITICAL FIX: Validate that we have required associations before creating task
  if (!finalStageId) {
    mcpLogger.error({ povId, phaseId, stageId, actionId }, 'No stageId resolved — cannot create orphaned task');
    throw new Error('Cannot create task without a stage association. Please provide stageId, stageName, or ensure the POV has stages created. Use project(action: "pov.details") to see available stages.');
  }

  if (!finalPhaseId) {
    mcpLogger.error({ povId, actionId }, 'No phaseId resolved — cannot create orphaned task');
    throw new Error('Cannot create task without a phase association. Please provide phaseId or phaseName.');
  }

  // 🔧 FIX: Smart Task Ordering using the same pattern as reorder endpoint
  let finalOrder = 0;

  if (finalStageId) {
    mcpLogger.debug({ stageId: finalStageId }, 'Calculating task order');

    if (order && typeof order === 'number') {
      // Explicit order provided - use it with 1000x multiplier
      finalOrder = order * 1000;
      mcpLogger.debug({ order: finalOrder }, 'Using explicit order');
    } else if (afterTask || beforeTask) {
      // Relative positioning requested
      const referenceTaskTitle = afterTask || beforeTask;
      mcpLogger.debug({ referenceTaskTitle }, 'Looking for reference task');

      const referenceTask = await prisma.task.findFirst({
        where: {
          stageId: finalStageId,
          title: { equals: referenceTaskTitle, mode: 'insensitive' }
        },
        select: { id: true, title: true, order: true }
      });

      if (referenceTask) {
        mcpLogger.debug({ refTaskId: referenceTask.id, refOrder: referenceTask.order }, 'Found reference task');

        if (afterTask) {
          // Insert after the reference task
          const nextTask = await prisma.task.findFirst({
            where: {
              stageId: finalStageId,
              order: { gt: referenceTask.order }
            },
            orderBy: { order: 'asc' },
            select: { order: true }
          });

          if (nextTask) {
            // Insert between reference task and next task
            finalOrder = Math.floor((referenceTask.order + nextTask.order) / 2);
          } else {
            // Insert at the end
            finalOrder = referenceTask.order + 1000;
          }
          mcpLogger.debug({ order: finalOrder }, 'Positioned after reference task');
        } else if (beforeTask) {
          // Insert before the reference task
          const prevTask = await prisma.task.findFirst({
            where: {
              stageId: finalStageId,
              order: { lt: referenceTask.order }
            },
            orderBy: { order: 'desc' },
            select: { order: true }
          });

          if (prevTask) {
            // Insert between previous task and reference task
            finalOrder = Math.floor((prevTask.order + referenceTask.order) / 2);
          } else {
            // Insert at the beginning
            finalOrder = Math.max(1000, referenceTask.order - 1000);
          }
          mcpLogger.debug({ order: finalOrder }, 'Positioned before reference task');
        }
      } else {
        mcpLogger.debug({ referenceTaskTitle }, 'Reference task not found, using default ordering');
        finalOrder = await getNextTaskOrder(finalStageId);
      }
    } else if (position) {
      // Position-based ordering (e.g., "first", "last", "middle")
      if (position === 'first') {
        const firstTask = await prisma.task.findFirst({
          where: { stageId: finalStageId },
          orderBy: { order: 'asc' },
          select: { order: true }
        });
        finalOrder = firstTask ? Math.max(1000, firstTask.order - 1000) : 1000;
      } else if (position === 'last') {
        finalOrder = await getNextTaskOrder(finalStageId);
      } else {
        // Default to end
        finalOrder = await getNextTaskOrder(finalStageId);
      }
      mcpLogger.debug({ position, order: finalOrder }, 'Using position-based order');
    } else {
      // No specific ordering requested - append to end
      finalOrder = await getNextTaskOrder(finalStageId);
      mcpLogger.debug({ order: finalOrder }, 'Using default order (append to end)');
    }
  }

  mcpLogger.debug({ povId, phaseId: finalPhaseId, stageId: finalStageId, order: finalOrder }, 'Resolved final IDs for task creation');

  // 🔧 FIX: Duplicate Prevention - Check for existing tasks with same title
  if (finalStageId && povId) {
    mcpLogger.debug({ title, stageId: finalStageId, povId }, 'Checking for duplicate tasks');

    // ============================================================================
    // PARALLEL QUERY OPTIMIZATION (Dec 2025 - 2 duplicate checks → ~50% faster)
    // Run both existence checks in parallel for faster validation
    // ============================================================================

    const [existingInStage, existingInPOV] = await Promise.all([
      // Check 1: Within same stage
      prisma.task.findFirst({
        where: {
          stageId: finalStageId,
          title: { equals: title, mode: 'insensitive' }
        },
        include: {
          stage: {
            include: { phase: true }
          }
        }
      }),
      // Check 2: Across entire POV for data integrity
      prisma.task.findFirst({
        where: {
          stage: {
            phase: {
              povId: povId
            }
          },
          title: { equals: title, mode: 'insensitive' }
        },
        include: {
          stage: {
            include: { phase: true }
          }
        }
      })
    ]);

    // Handle results with priority: stage check first
    if (existingInStage) {
      mcpLogger.info({ existingTaskId: existingInStage.id, stageId: finalStageId }, 'Duplicate task found in same stage');
      return {
        actionId,
        action: 'task.create',
        status: 'completed',
        result: {
          task: {
            id: existingInStage.id,
            title: existingInStage.title,
            description: existingInStage.description,
            priority: existingInStage.priority,
            status: existingInStage.status,
            order: existingInStage.order,
            stage: existingInStage.stage ? {
              id: existingInStage.stage.id,
              name: existingInStage.stage.name
            } : null,
            phase: existingInStage.stage?.phase ? {
              id: existingInStage.stage.phase.id,
              name: existingInStage.stage.phase.name
            } : null,
            pov: povWithTeam ? {
              id: povWithTeam.id,
              title: povWithTeam.title
            } : null,
            assignee: null,
            team: null
          },
          message: `Task "${title}" already exists in stage "${existingInStage.stage?.name || 'Unknown Stage'}"`,
          created: false
        }
      };
    }

    // Cross-stage collision is NOT a reason to reject creation. Different
    // pipelines in different stages can legitimately have identically-named
    // tasks (e.g., each pipeline has its own "Audit security posture"). The
    // Pipeline Harness relies on this — children in a new child stage may
    // share titles with completed children from prior runs. Prior behavior
    // (return the old task as if it were the new one) caused the harness to
    // inherit ghost children from other pipelines and lose track of its own
    // children.
    //
    // Log a warning for visibility (operators can investigate if the collision
    // was unintentional) but proceed with creation.
    if (existingInPOV && existingInPOV.stageId !== finalStageId) {
      mcpLogger.warn(
        {
          title,
          targetStageId: finalStageId,
          collisionTaskId: existingInPOV.id,
          collisionStageId: existingInPOV.stageId,
          collisionStageName: existingInPOV.stage?.name,
        },
        'Task title collision with existing task in another stage — creating new task anyway (different stages = different work items)'
      );
    }

    mcpLogger.debug({ title }, 'No same-stage duplicate found, proceeding with creation');
  }

  // Depth guard for dependency edges (May 2026). Cycle is structurally
  // impossible on create (the new task ID doesn't exist in the graph yet —
  // nothing can reach it). But if the chain we're joining is already at
  // MAX_DEPTH, our new task pushes it over. Use a placeholder that won't
  // collide with any real task ID; checkDependencyCycle returns hasCycle=false
  // (placeholder unreachable) plus the measured depth.
  // TASK-BODY-IDS-POV-UNBOUND (2026-12-07): the phase and every dependency target must be in this task's PoV (agents reach this
  // path). Before the cycle check and before any write. The stage is resolved inside the PoV by stage-resolver.
  await assertTaskRefsInPov(prisma, povId, { phaseId: finalPhaseId, dependencyIds });
  if (dependencyIds && Array.isArray(dependencyIds) && dependencyIds.length > 0) {
    const PLACEHOLDER = '__MCP_NEW_TASK_PLACEHOLDER__';
    for (const dependsOnId of dependencyIds) {
      try {
        const { depth } = await checkDependencyCycle(PLACEHOLDER, dependsOnId);
        if (depth >= GraphLimits.MAX_DEPTH) {
          throw new Error(
            `Dependency chain too deep (max depth: ${GraphLimits.MAX_DEPTH}). Cannot create task with dependency on ${dependsOnId}.`
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        if (message.includes('exceeds limit') || message.includes('too complex')) {
          throw new Error(`Dependency graph too complex: ${message}`);
        }
        throw err;
      }
    }
  }

  // ── C2-a (2026-10-04): the platform copies the PROGRAM PLAN's contract ────────────────────────
  // A program child's `interfaceContract` is TRANSCRIBED by the PLAN-SPAWN harness (an LLM) from the
  // Program Architect's plan, and 23 of 55 rosters since 08-28 were not byte-equal to it. The platform
  // holds the deterministic source, so for a child of a PROGRAM stage the stored contract is the PLAN's
  // and the model's copy is recorded only as a fact (`interfaceContractSource.suppliedMatched`).
  // The decision lives in plan-spawn-carry.ts (decideCreateContract); this is one call + the spread.
  //  - FAIL-OPEN, TOTAL (Q1/T1): any failure stores the supplied value exactly as before, stamped
  //    `resolver-error`. The resolver never throws by construction; the try/catch here is the belt.
  //  - Runs AFTER the duplicate-title early return (a duplicate writes nothing) and BEFORE the tx, so
  //    the fact is born with its row inside the ONE tx.task.create (no post-create update).
  //  - The task.create RESULT is unchanged on this (supplied) arm: neither return projection may reference the fact or
  //    the substituted contract (the PLAN-SPAWN model is the population `suppliedMatched` measures). The ONE recorded
  //    exception is the Q2 ABSENT arm below (owner decision D-8, 2026-10-17): its result carries one storage-fact sentence.
  //  - Not a program stage → byte-unchanged, no key written.
  let contractToStore: unknown = interfaceContract;
  let interfaceContractSource: InterfaceContractSourceFact | null = null;
  if (interfaceContract && typeof interfaceContract === 'object' && !Array.isArray(interfaceContract)) {
    try {
      const decision = await resolveCreateContract(prisma, finalStageId, interfaceContract as Record<string, unknown>,
        undefined, routeOpts?.callingExecutionId ?? null);
      contractToStore = decision.stored;
      interfaceContractSource = decision.sourceFact;
      const f = decision.sourceFact;
      if (f) {
        const base = { stageId: finalStageId, title, source: f.source, planResolution: f.planResolution,
          architectTaskId: f.architectTaskId, architectExecutionId: f.architectExecutionId, planSha256: f.planSha256 };
        if (decision.signals.resolveError) {
          const e = decision.signals.resolveError as { name?: string; code?: string };
          mcpLogger.error({ ...base, errorClass: e?.name ?? typeof e, errorCodeRaw: e?.code ?? null, errorCode: 'CONTRACT_PLAN_RESOLVE_FAILED' },
            'program plan contract could not be resolved at create — the supplied contract is stored, as before');
        } else if (f.source === 'supplied') {
          mcpLogger.warn({ ...base, errorCode: 'CONTRACT_PLAN_UNRESOLVED' },
            'program plan contract unresolved at create — the supplied contract is stored, as before (fail-open)');
        } else if (decision.signals.suppliedMismatch) {
          mcpLogger.info({ ...base, suppliedDiffPathCount: f.suppliedDiffPathCount, errorCode: 'CONTRACT_SUPPLIED_MISMATCH' },
            "the harness's contract differs from the program plan — the PLAN's contract is stored");
        } else {
          mcpLogger.info({ ...base, errorCode: 'CONTRACT_STORED_FROM_PLAN' }, 'program plan contract stored (supplied copy matched)');
        }
        if (decision.signals.divergesFromLegs) {
          mcpLogger.warn({ ...base, legBaseline: f.legBaseline, errorCode: 'CONTRACT_PLAN_DIVERGES_FROM_LEGS' },
            'the existing legs hold a contract other than the current plan — the plan is stored and the divergence stamped');
        }
        if (decision.signals.operatorEvent && operatorEventOnce(f.architectExecutionId, f.storedAtWriteSha256)) {
          mcpLogger.warn({ securityEvent: true, site: 'C2-create', stageId: finalStageId,
            rewriteClasses: decision.signals.operatorEvent.classes, matches: decision.signals.operatorEvent.matches,
            planSha256: f.planSha256 }, 'R9 would rewrite the rendered program contract (classified, not applied)');
        }
      }
    } catch (err) {
      contractToStore = interfaceContract;
      interfaceContractSource = null;
      mcpLogger.error({ stageId: finalStageId, errorClass: (err as Error)?.name, errorCode: 'CONTRACT_PLAN_RESOLVE_FAILED' },
        'program plan contract resolution threw at create — the supplied contract is stored, as before');
    }
  }
  // Built by the PLATFORM before the tx, never spread from input (TS-F8).
  const createContractMetadata: Record<string, unknown> = {
    requiresInterfaceContract: true,
    ...(interfaceContractSource ? { interfaceContractSource } : {}),
  };

  // ── Q2 leg-contract heal (2026-10-17): the ABSENT arm ─────────────────────────────────────────
  // A PIPELINE child created WITHOUT a contract by an agent-loop call. When it is the program's OWN root harness and the plan
  // resolves, the platform stores the PLAN's contract (what a supplied create stores since C2-a). Q2 is NARROWED, not reversed:
  // every other door (GUI, REST, external MCP, other agents, a contract sent but dropped in transit) stays loud at F16.
  // Record: cline_docs/reviews/q2-leg-contract-heal-2026-10-17/ (SYNTHESIS v3 §8-§9). After the duplicate-title return (a
  // duplicate writes nothing), before the tx (the fact is born with its row). Fail-open: a throw stores today's (no contract).
  let absentDecision: AbsentLegDecision = { kind: 'none' };
  if ((interfaceContract === undefined || interfaceContract === null) && type === 'PIPELINE' && routeOpts?.callingExecutionId && finalStageId) {
    try {
      const contractKeySeen = interfaceContractKeySeen(routeOpts.rawParameters, routeOpts.unappliedTopLevelKeys);
      absentDecision = await resolveAbsentLegContract(prisma, finalStageId, { callingExecutionId: routeOpts.callingExecutionId, contractKeySeen });
      const af = absentDecision.kind === 'none' ? null : absentDecision.fact;
      const base = { stageId: finalStageId, title, callerExecutionId: af?.callerExecutionId ?? null, callerTaskId: af?.callerTaskId ?? null };
      if (absentDecision.kind === 'store') {
        mcpLogger.warn({ ...base, planSha256: absentDecision.planSha256, errorCode: 'CONTRACT_SUPPLIED_ABSENT_AT_CREATE' },
          "program harness created a pipeline child without interfaceContract — the platform stores the program plan's contract");
        if (absentDecision.operatorEvent && operatorEventOnce(af?.architectExecutionId ?? null, absentDecision.planSha256)) {
          mcpLogger.warn({ securityEvent: true, site: 'C2-create-absent', stageId: finalStageId,
            rewriteClasses: absentDecision.operatorEvent.classes, matches: absentDecision.operatorEvent.matches,
            planSha256: absentDecision.planSha256 }, 'R9 would rewrite the rendered program contract (classified, not applied)');
        }
      } else if (absentDecision.kind === 'decline') {
        if (af?.declineReason === 'contract-key-seen') {
          mcpLogger.error({ ...base, declineReason: af.declineReason, errorCode: 'CONTRACT_SENT_BUT_DROPPED' },
            'an interfaceContract was sent in this task.create but did not survive to the validated parameters — not supplied (F16 stays loud)');
        } else {
          mcpLogger.warn({ ...base, declineReason: af?.declineReason ?? null, planResolution: af?.planResolution ?? null,
            errorCode: 'CONTRACT_ABSENT_NOT_SUPPLIED' }, 'the platform declined to supply the program plan contract at create');
        }
      }
    } catch (err) {
      absentDecision = { kind: 'none' };
      mcpLogger.error({ stageId: finalStageId, errorClass: (err as Error)?.name, errorCode: 'CONTRACT_ABSENT_RESOLVE_FAILED' },
        'absent-contract resolution threw at create — nothing supplied (as before)');
    }
  }
  // ONE discriminated, pre-tx contract write (SYNTHESIS v3 V1): store / decline / none, spread once into the ONE tx.task.create.
  // The supplied-arm condition is EXACTLY today's (any object — `{}` included) and byte-identical. Keys are omitted, never null.
  const contractWrite: Partial<Pick<Prisma.TaskUncheckedCreateInput, 'inputContext' | 'metadata'>> =
    interfaceContract && typeof interfaceContract === 'object'
      ? { inputContext: { interfaceContract: contractToStore } as Prisma.InputJsonValue, metadata: createContractMetadata as Prisma.InputJsonValue }
      : absentDecision.kind === 'store'
        ? { inputContext: { interfaceContract: absentDecision.contract } as Prisma.InputJsonValue,
            metadata: { requiresInterfaceContract: true, interfaceContractSource: absentDecision.fact } as unknown as Prisma.InputJsonValue }
        : absentDecision.kind === 'decline'
          ? { metadata: { interfaceContractSource: absentDecision.fact } as unknown as Prisma.InputJsonValue }
          : {};
  // The comparand for the post-tx read-back, held in a const NOT named after the fact (keeps pin C2.3 green).
  const absentArmPlanSha: string | null = absentDecision.kind === 'store' ? absentDecision.planSha256 : null;

  // BC47/BC19 FIX (2026-06-08): a plain $transaction does NOT prevent the duplicate-order race —
  // at READ COMMITTED the max-order findFirst takes no lock, so two concurrent default-appends both
  // read the same max and write the same order (silent — `order` has no unique constraint). Lock the
  // parent stage row with FOR UPDATE (waits, no abort) so appends to the same stage serialize.
  // See BC19 / transaction-atomicity-pattern.md.
  const task = await prisma.$transaction(async (tx) => {
    // Re-calculate order inside transaction if using default append (finalOrder came from getNextTaskOrder outside tx)
    let txOrder = finalOrder;
    if (!afterTask && !beforeTask && !position && !order) {
      // Default append — lock the stage row, THEN recalc the max order inside the tx.
      await tx.$executeRaw`SELECT id FROM stages WHERE id = ${finalStageId} FOR UPDATE`;
      const lastTask = await tx.task.findFirst({
        where: { stageId: finalStageId },
        orderBy: { order: 'desc' },
        select: { order: true }
      });
      txOrder = lastTask ? lastTask.order + 1000 : 1000;
    }

    const created = await tx.task.create({
      data: {
        title,
        description,
        assigneeId: finalAssigneeId,
        teamId: finalTeamId,
        povId,
        phaseId: finalPhaseId,
        stageId: finalStageId,
        order: txOrder,
        priority: finalPriority,
        type: type || 'ACTION',
        status: finalStatus,
        dueDate: dueDate ? new Date(dueDate) : null,
        // CC7 (2026-07-15, program-harness design / boundary B1): the program interface
        // contract rides a STRUCTURED inputContext channel, never prose — atomically
        // written at create so a program child is born with its binding design constants
        // (and flagged so prepare-task-for-execution fails LOUD if the contract is ever
        // lost before execution). Nested-parameters form only (flat top-level is
        // schema-stripped, same as waitForCompletion).
        ...contractWrite,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      include: {
        assignee: { select: { id: true, name: true, email: true } },
        team: { select: { id: true, name: true } },
        phase: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true } },
        pov: { select: { id: true, title: true } }
      }
    });

    // Wire dependencies atomically with task creation (transaction-atomicity-pattern)
    // Validate that dependency tasks exist before creating FK references — prevents
    // "Foreign key constraint violated" when harness creates tasks with deps on
    // not-yet-created sibling tasks (race condition in pipeline creation)
    if (dependencyIds && Array.isArray(dependencyIds) && dependencyIds.length > 0) {
      const existingTasks = await tx.task.findMany({
        // DEPENDENCY-IDS-UNSCOPED: only tasks in POVs the caller can access (a foreign id = a missing id).
        where: scopeTaskIdLookup({ id: { in: dependencyIds } }, user),
        select: { id: true },
      });
      const existingIds = new Set(existingTasks.map(t => t.id));
      const validDepIds = dependencyIds.filter((id: string) => existingIds.has(id));
      const invalidDepIds = dependencyIds.filter((id: string) => !existingIds.has(id));

      if (invalidDepIds.length > 0) {
        mcpLogger.warn(
          { taskId: created.id, invalidDepIds, validCount: validDepIds.length },
          'Skipped non-existent dependency IDs (tasks not yet created)'
        );
      }

      if (validDepIds.length > 0) {
        await tx.taskDependency.createMany({
          data: validDepIds.map((depId: string) => ({
            taskId: created.id,
            dependsOnId: depId,
          })),
        });
        mcpLogger.info({ taskId: created.id, dependencyCount: validDepIds.length }, 'Task dependencies created atomically');
      }
    }

    return created;
  });

  // DURABILITY ASSERTION — guard the phantom-commit class (resolved $transaction, no durable row).
  // See cline_docs/findings/2026-06-20-mcp-task-create-false-success.md. (Protocol 10: ship the fact.)
  await assertPersisted(
    () => prisma.task.findUnique({ where: { id: task.id }, select: { id: true } }),
    { entity: 'Task', actionLabel: 'task.create', id: task.id, log: { taskId: task.id, povId: task.povId, stageId: task.stageId, actionId } }
  );

  mcpLogger.info({ taskId: task.id, povId: task.povId, stageId: task.stageId, actionId }, 'Task created successfully');

  // Q2 absent arm — the storage-fact sentence (owner decision D-8, SYNTHESIS v3 V2/V3). Emitted ONLY when: the pre-tx arm is
  // `create-absent` AND the row the create RETURNED holds an object contract whose canonical sha equals the plan's AND the flag
  // is set. The guarantee is BOTH reads together: the returned row proves WHAT was written; the `{id}` durability assertion above
  // proves the COMMIT landed — neither is redundant. A mismatch or a throw NEVER throws after commit: no sentence, an error log.
  // ⚠️ Relies on the create using `include` (not `select`), so `inputContext` + `metadata` ride the returned row (pinned).
  let absentStoredPlanSha: string | null = null;
  if (absentArmPlanSha) {
    try {
      const row = task as unknown as { inputContext?: { interfaceContract?: unknown } | null; metadata?: { requiresInterfaceContract?: unknown } | null };
      const stored = row.inputContext?.interfaceContract;
      const storedSha = stored !== null && typeof stored === 'object' && !Array.isArray(stored) ? canonicalContractSha(stored) : null;
      if (storedSha === absentArmPlanSha && row.metadata?.requiresInterfaceContract === true) absentStoredPlanSha = storedSha;
      else mcpLogger.error({ taskId: task.id, planSha256: absentArmPlanSha, storedSha256: storedSha, errorCode: 'CONTRACT_ABSENT_READBACK_MISMATCH' },
        'the created row does not hold the program plan contract the absent arm decided to store — no result sentence');
    } catch (err) {
      mcpLogger.error({ taskId: task.id, planSha256: absentArmPlanSha, errorClass: (err as Error)?.name, errorCode: 'CONTRACT_ABSENT_READBACK_MISMATCH' },
        'absent-arm read-back threw — no result sentence');
    }
  }

  // 🎯 RICH ACTIVITY LOGGING (Phase 2.3 - 2025-12-31)
  // Fire-and-forget pattern - logs task creation with title in details
  const activityUserId = finalAssigneeId || user.userId;
  const mcpMetadata: ActivityMetadata = { source: 'MCP' };

  logTaskCreated(
    task.id,
    activityUserId,
    task.title,
    mcpMetadata
  );

  mcpLogger.debug({ taskId: task.id }, 'Activity logged for task creation');

  // DEFENSIVE — currently always a no-op. task.create never sets agentTemplateId: template keys are
  // REJECTED at the L3 schema (task.create creates no task when one is sent — Steve ruling 2026-09-25,
  // cline_docs/reviews/perform-template-param-2026-09-25/), and before that ruling they were silently
  // stripped there. So the reactor returns at its `!task.agentTemplateId` check on every create. The
  // start of a created task is owned by agent.assign / agent.configure+agent.execute, and by the
  // dep-completion reactor for tasks with dependencies.
  //
  // Kept because it is idempotent and cheap, and a template-bearing create path could reappear (a new
  // caller writing agentTemplateId in the create transaction) — the same reactor rules would then apply.
  //
  // STRUCTURAL ARGUMENT for the ruling, recorded here because this is where it bites: this call site has
  // NO PIPELINE skip (DA1, 2026-07-18 delta review), unlike agent.assign / task.update, which skip PIPELINE
  // entirely. The reactor's own PIPELINE skip covers only PIPELINEs WITH dependencies (CC6). So if a
  // template were ever accepted at create, a dep-free PIPELINE would AUTO-RUN AT CREATE — the one start
  // path assign deliberately refuses ("a PIPELINE task never starts on assign"). Do not add template
  // support to task.create without first adding a PIPELINE skip here.
  // @see lib/services/taskReadyReactorService.ts (maybeQueueIfDepFree)
  const { maybeQueueIfDepFree } = await import('@/lib/services/taskReadyReactorService');
  maybeQueueIfDepFree(task.id).catch(() => {});

  return {
    actionId,
    action: 'task.create',
    status: 'completed',
    result: {
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        priority: task.priority,
        status: task.status,
        order: task.order,
        stage: task.stage ? {
          id: task.stage.id,
          name: task.stage.name
        } : null,
        phase: task.phase ? {
          id: task.phase.id,
          name: task.phase.name
        } : null,
        pov: task.pov ? {
          id: task.pov.id,
          title: task.pov.title
        } : null,
        assignee: task.assignee ? {
          id: task.assignee.id,
          name: task.assignee.name,
          email: task.assignee.email
        } : null,
        team: task.team ? {
          id: task.team.id,
          name: task.team.name
        } : null
      },
      message: `Task "${task.title}" created successfully via MCP${task.stage ? ` in stage "${task.stage.name}"` : ''}${task.phase ? ` of phase "${task.phase.name}"` : ''}`
        + (absentStoredPlanSha ? ` ${absentArmSentence(absentStoredPlanSha)}` : ''),
      ...(absentStoredPlanSha ? { contractSuppliedFromPlan: { planSha256Prefix: absentStoredPlanSha.slice(0, 8) } } : {}),
      created: true
    }
  };
}

/** The Q2 absent-arm storage fact (owner decision D-8): what the platform stored, from which plan sha. Facts only — no advice. */
export function absentArmSentence(planSha256: string): string {
  return `interfaceContract was not in this call; the platform stored the program plan's contract (plan sha256 ${planSha256.slice(0, 8)}), the same contract a create carrying interfaceContract stores.`;
}
