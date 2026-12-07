import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { TaskService } from '@/lib/tasks/services/task';
import { mapTaskFromPrisma } from '@/lib/tasks/prisma/mappers';
import { withPOVAccess } from '@/lib/auth/validate-pov-access';
import { checkDependencyCycle, GraphLimits } from '@/lib/utils/graph';
import { povLogger } from '@/lib/logger';
import { readJsonBody, payloadTooLargeResponse } from '@/lib/utils/read-json-body';
import { PHASE_NOT_IN_POV_MESSAGE } from '@/lib/tasks/helpers/phase-in-pov';

/**
 * GET /api/pov/[povId]/phase/[phaseId]/task/[taskId]/dependencies
 *
 * Get dependencies for a task
 *
 * SECURITY: withPOVAccess middleware (auth + POV validation)
 */
export const GET = withPOVAccess(async (
  request: NextRequest,
  { params, user, pov }
) => {
  try {
    // user and pov already validated by withPOVAccess middleware! ✅

    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): the access check is on the URL's POV — tie the task (and so its phase) to it
    // before reading its edges. 404 on mismatch, never confirming another tenant's task exists.
    const owned = await prisma.task.findFirst({
      where: { id: params.taskId, phaseId: params.phaseId, povId: params.povId },
      select: { id: true },
    });
    if (!owned) {
      return NextResponse.json({ error: 'Task not found in this PoV', code: 'TASK_NOT_IN_POV' }, { status: 404 });
    }

    // Get task dependencies
    const dependencies = await prisma.taskDependency.findMany({
      where: { taskId: params.taskId },
      include: {
        dependsOn: {
          select: {
            id: true,
            title: true,
            status: true,
            stageId: true,
            phaseId: true,
          }
        }
      }
    });

    return NextResponse.json({ data: dependencies });
  } catch (error) {
    povLogger.error({ err: error }, 'task dependencies GET error');
    return NextResponse.json(
      { error: 'Failed to fetch task dependencies' },
      { status: 500 }
    );
  }
});

/**
 * PUT /api/pov/[povId]/phase/[phaseId]/task/[taskId]/dependencies
 *
 * Update dependencies for a task
 *
 * SECURITY: withPOVAccess middleware (auth + POV validation)
 */
export const PUT = withPOVAccess(async (
  request: NextRequest,
  { params, user, pov }
) => {
  try {
    // user and pov already validated by withPOVAccess middleware! ✅

    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): tie the URL's phase to the URL's POV (the task-in-phase check below then
    // ties the task to it too). 404 on mismatch.
    const phaseInPov = await prisma.phase.findFirst({ where: { id: params.phaseId, povId: params.povId }, select: { id: true } });
    if (!phaseInPov) {
      return NextResponse.json({ error: PHASE_NOT_IN_POV_MESSAGE, code: 'PHASE_NOT_IN_POV' }, { status: 404 });
    }

    // Parse request body
    const { dependencyIds } = await readJsonBody(request);
    
    if (!Array.isArray(dependencyIds)) {
      return NextResponse.json(
        { error: 'dependencyIds must be an array' },
        { status: 400 }
      );
    }

    // Validate task exists
    const task = await prisma.task.findUnique({
      where: { id: params.taskId },
    });

    if (!task) {
      return NextResponse.json(
        { error: 'Task not found' },
        { status: 404 }
      );
    }

    // Verify task belongs to the specified phase
    if (task.phaseId !== params.phaseId) {
      return NextResponse.json(
        { error: 'Task does not belong to this phase' },
        { status: 400 }
      );
    }

    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): every dependency target must be a task in this PoV (an edge into another tenant
    // would leak that task's title/status through GET). Measured: 0 of 4,665 production edges cross a PoV.
    if (!dependencyIds.every((id: unknown) => typeof id === 'string')) {
      return NextResponse.json({ error: 'dependencyIds must be an array of task ids' }, { status: 400 });
    }
    if (dependencyIds.length > 0) {
      const inPov = await prisma.task.count({ where: { id: { in: dependencyIds }, povId: params.povId } });
      if (inPov !== new Set(dependencyIds).size) {
        return NextResponse.json({ error: 'Dependency task not found in this PoV', code: 'DEPENDENCY_NOT_IN_POV' }, { status: 404 });
      }
    }

    // SECURITY FIX: Check for circular dependencies before creating (P0 vulnerability fix)
    // Uses BFS algorithm with DoS protection (MAX_DEPTH=GraphLimits.MAX_DEPTH (single source, CC4 2026-07-15), MAX_NODES=100)
    for (const dependsOnId of dependencyIds) {
      try {
        const { hasCycle, depth } = await checkDependencyCycle(params.taskId, dependsOnId);

        if (hasCycle) {
          return NextResponse.json(
            { error: `Circular dependency detected: adding ${dependsOnId} would create a cycle` },
            { status: 400 }
          );
        }

        if (depth >= GraphLimits.MAX_DEPTH) {
          return NextResponse.json(
            { error: `Dependency chain too deep (max depth: ${GraphLimits.MAX_DEPTH})` },
            { status: 400 }
          );
        }
      } catch (error: unknown) {
        // DoS protection errors from graph.ts — safe to surface (controlled messages)
        const message = error instanceof Error ? error.message : '';
        if (message.includes('exceeds limit') || message.includes('too complex')) {
          return NextResponse.json(
            { error: 'Dependency graph too complex' },
            { status: 400 }
          );
        }
        throw error;
      }
    }

    // Apply atomic transaction pattern for dependency updates (race condition prevention)
    await prisma.$transaction(async (tx) => {
      povLogger.debug({ taskId: params.taskId }, 'atomically updating task dependencies');
      
      // Step 1: Delete existing dependencies within transaction
      await tx.taskDependency.deleteMany({
        where: { taskId: params.taskId }
      });
      
      // Step 2: Create new dependencies within same transaction (atomic guarantees)
      if (dependencyIds.length > 0) {
        const createPromises = dependencyIds.map(dependsOnId => 
          tx.taskDependency.create({
            data: {
              taskId: params.taskId,
              dependsOnId
            }
          })
        );
        
        // All dependencies created atomically - either all succeed or all fail
        const results = await Promise.all(createPromises);
        povLogger.info({ taskId: params.taskId, count: results.length }, 'atomic dependency update successful');
      } else {
        povLogger.info({ taskId: params.taskId }, 'atomic dependency cleanup: removed all dependencies');
      }
    });

    // Get updated task with dependencies
    const updatedTask = await TaskService.getTask(params.taskId);
    
    return NextResponse.json({
      data: mapTaskFromPrisma(updatedTask),
      message: 'Dependencies updated successfully'
    });
  } catch (error) {
    const tooLarge = payloadTooLargeResponse(error); if (tooLarge) return tooLarge;
    povLogger.error({ err: error }, 'task dependencies PUT error');
    return NextResponse.json(
      { error: 'Failed to update task dependencies' },
      { status: 500 }
    );
  }
});

/**
 * POST /api/pov/[povId]/phase/[phaseId]/task/[taskId]/dependencies
 *
 * Add a dependency to a task
 *
 * SECURITY: withPOVAccess middleware (auth + POV validation)
 */
export const POST = withPOVAccess(async (
  request: NextRequest,
  { params, user, pov }
) => {
  try {
    // user and pov already validated by withPOVAccess middleware! ✅

    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): tie the URL's phase to the URL's POV (the task-in-phase check below then
    // ties the task to it too). 404 on mismatch.
    const phaseInPov = await prisma.phase.findFirst({ where: { id: params.phaseId, povId: params.povId }, select: { id: true } });
    if (!phaseInPov) {
      return NextResponse.json({ error: PHASE_NOT_IN_POV_MESSAGE, code: 'PHASE_NOT_IN_POV' }, { status: 404 });
    }

    // Parse request body
    const { dependsOnId } = await readJsonBody(request);
    
    if (!dependsOnId) {
      return NextResponse.json(
        { error: 'dependsOnId is required' },
        { status: 400 }
      );
    }

    // Validate task exists
    const task = await prisma.task.findUnique({
      where: { id: params.taskId },
    });

    if (!task) {
      return NextResponse.json(
        { error: 'Task not found' },
        { status: 404 }
      );
    }

    // Verify task belongs to the specified phase
    if (task.phaseId !== params.phaseId) {
      return NextResponse.json(
        { error: 'Task does not belong to this phase' },
        { status: 400 }
      );
    }

    // Validate dependency task exists
    const dependencyTask = await prisma.task.findUnique({
      where: { id: dependsOnId },
    });

    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): the target must be a task in this PoV (same 404 as missing).
    if (!dependencyTask || dependencyTask.povId !== params.povId) {
      return NextResponse.json(
        { error: 'Dependency task not found' },
        { status: 404 }
      );
    }

    // Check for circular dependency using full BFS algorithm (handles transitive cycles A→B→C→A)
    try {
      const { hasCycle, depth } = await checkDependencyCycle(params.taskId, dependsOnId);

      if (hasCycle) {
        return NextResponse.json(
          { error: 'Circular dependency detected in the dependency chain' },
          { status: 400 }
        );
      }

      if (depth >= GraphLimits.MAX_DEPTH) {
        return NextResponse.json(
          { error: `Dependency chain too deep (max depth: ${GraphLimits.MAX_DEPTH})` },
          { status: 400 }
        );
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('exceeds limit') || message.includes('too complex')) {
        return NextResponse.json(
          { error: 'Dependency graph too complex' },
          { status: 400 }
        );
      }
      throw error;
    }

    // Create dependency
    const dependency = await prisma.taskDependency.create({
      data: {
        taskId: params.taskId,
        dependsOnId
      },
      include: {
        dependsOn: {
          select: {
            id: true,
            title: true,
            status: true,
            stageId: true,
          }
        }
      }
    });

    return NextResponse.json({
      data: dependency,
      message: 'Dependency added successfully'
    });
  } catch (error) {
    const tooLarge = payloadTooLargeResponse(error); if (tooLarge) return tooLarge;
    povLogger.error({ err: error }, 'task dependencies POST error');

    // Check for unique constraint violation
    if (error instanceof Error && error.message.includes('Unique constraint failed')) {
      return NextResponse.json(
        { error: 'This dependency already exists' },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to add task dependency' },
      { status: 500 }
    );
  }
});

/**
 * DELETE /api/pov/[povId]/phase/[phaseId]/task/[taskId]/dependencies/[dependencyId]
 *
 * Remove a dependency from a task
 *
 * SECURITY: withPOVAccess middleware (auth + POV validation)
 */
export const DELETE = withPOVAccess(async (
  request: NextRequest,
  { params, user, pov }
) => {
  try {
    // user and pov already validated by withPOVAccess middleware! ✅

    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): tie the URL's phase to the URL's POV (the task-in-phase check below then ties
    // the task to it too). 404 on mismatch.
    const phaseInPov = await prisma.phase.findFirst({ where: { id: params.phaseId, povId: params.povId }, select: { id: true } });
    if (!phaseInPov) {
      return NextResponse.json({ error: PHASE_NOT_IN_POV_MESSAGE, code: 'PHASE_NOT_IN_POV' }, { status: 404 });
    }

    const url = new URL(request.url);
    const dependencyId = url.searchParams.get('dependencyId');

    if (!dependencyId) {
      return NextResponse.json(
        { error: 'dependencyId is required' },
        { status: 400 }
      );
    }

    // Validate task exists
    const task = await prisma.task.findUnique({
      where: { id: params.taskId },
    });

    if (!task) {
      return NextResponse.json(
        { error: 'Task not found' },
        { status: 404 }
      );
    }

    // Verify task belongs to the specified phase
    if (task.phaseId !== params.phaseId) {
      return NextResponse.json(
        { error: 'Task does not belong to this phase' },
        { status: 400 }
      );
    }

    // Delete dependency — PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): ONLY an edge of THIS task. Deleting by `dependencyId` alone
    // removed any edge on the platform (e.g. another program's gate edge) once the caller passed the checks above.
    const removed = await prisma.taskDependency.deleteMany({
      where: { id: dependencyId, taskId: params.taskId }
    });
    if (removed.count === 0) {
      return NextResponse.json({ error: 'Dependency not found' }, { status: 404 });
    }

    return NextResponse.json({
      message: 'Dependency removed successfully'
    });
  } catch (error) {
    povLogger.error({ err: error }, 'task dependencies DELETE error');

    // Check if dependency not found
    if (error instanceof Error && error.message.includes('Record to delete does not exist')) {
      return NextResponse.json(
        { error: 'Dependency not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to remove task dependency' },
      { status: 500 }
    );
  }
});