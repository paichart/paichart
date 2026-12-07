import { NextRequest, NextResponse } from 'next/server';
import { createTaskHandler, getPhaseTasksHandler, getTaskHandler, updateTaskHandler } from '@/lib/tasks/handlers/task';
import { povLogger } from '@/lib/logger';
import { ApiError } from '@/lib/errors';
import { readJsonBody, payloadTooLargeResponse } from '@/lib/utils/read-json-body';

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ povId: string; phaseId: string }> }
) {
  const params = await props.params;
  try {
    const data = await readJsonBody(req);
    const response = await createTaskHandler(req, params.povId, params.phaseId, data);
    return NextResponse.json(response);
  } catch (error) {
    const tooLarge = payloadTooLargeResponse(error); if (tooLarge) return tooLarge;
    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): typed client errors (e.g. PHASE_NOT_IN_POV → 404) keep their status, never a 500.
    if (error instanceof ApiError && error.statusCode < 500) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
    }
    povLogger.error({ err: error }, 'task create error');
    return NextResponse.json(
      { error: 'Failed to create task' },
      { status: 500 }
    );
  }
}

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ povId: string; phaseId: string; taskId?: string }> }
) {
  const params = await props.params;
  try {
    // Get the taskId from the URL if it exists
    const url = new URL(req.url);
    const segments = url.pathname.split('/');
    const taskId = segments[segments.length - 1];

    // If taskId is present in the URL, get a single task
    if (taskId && taskId !== 'task') {
      const response = await getTaskHandler(req, params.povId, params.phaseId, taskId);
      return NextResponse.json(response);
    }

    // Otherwise, get all tasks for the phase
    const response = await getPhaseTasksHandler(req, params.povId, params.phaseId);
    return NextResponse.json(response);
  } catch (error) {
    // PHASE-TASK-ROUTE-POV-UNBOUND (2026-12-07): typed client errors (e.g. PHASE_NOT_IN_POV → 404) keep their status, never a 500.
    if (error instanceof ApiError && error.statusCode < 500) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
    }
    povLogger.error({ err: error }, 'task GET error');
    return NextResponse.json(
      { error: 'Failed to fetch task(s)' },
      { status: 500 }
    );
  }
}
