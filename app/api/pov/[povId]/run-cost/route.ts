import { NextResponse } from 'next/server';
import { withPOVAccess } from '@/lib/auth/validate-pov-access';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { loadRunResults } from '@/lib/pov/services/run-reports-load';
import { buildRunCost, type CostPast, type CostRun, type CostTask } from '@/lib/pov/services/run-cost';

type Big<T, K extends keyof T> = Omit<T, K> & Record<K, bigint>;

/** GET /api/pov/[povId]/run-cost: what this project's agent runs cost, by program. For anyone who may see the project. */
export const GET = withPOVAccess(async (_request, { pov }) => {
  try {
    const [tasks, runs, past, results] = await Promise.all([
      prisma.$queryRaw<CostTask[]>`
        SELECT id, title, type::text AS type, status::text AS status, stage_id AS "stageId", "agentRole", metadata->>'pipelineStageId' AS "ownsStageId",
               metadata->>'programReleasable' AS releasable, metadata->'qualityGate'->>'outcome' AS outcome
        FROM tasks WHERE pov_id = ${pov.id} ORDER BY created_at DESC`,
      prisma.$queryRaw<CostRun[]>`
        SELECT e."taskId", e."modelUsed" AS model, e."startTime" AS start, e."endTime" AS "end", e."createdAt" AS created, e.status::text AS status, e."inputTokens" AS input,
               e."outputTokens" AS output, e."cacheReadTokens" AS "cacheRead", e."cacheCreationTokens" AS "cacheWrite"
        FROM agent_executions e JOIN tasks t ON t.id = e."taskId" WHERE t.pov_id = ${pov.id}`,
      prisma.$queryRaw<Array<Big<CostPast, 'runs' | 'input' | 'output' | 'cacheRead' | 'cacheWrite'>>>`
        SELECT "modelUsed" AS model, "bucketDate" AS day, executions AS runs, "inputTokens" AS input, "outputTokens" AS output, "cacheReadTokens" AS "cacheRead", "cacheCreationTokens" AS "cacheWrite"
        FROM token_usage_daily WHERE "povId" = ${pov.id}`,
      loadRunResults([pov.id]),
    ]);
    const data = buildRunCost(tasks, runs, past.map((d) => ({ ...d, runs: Number(d.runs), input: Number(d.input), output: Number(d.output), cacheRead: Number(d.cacheRead), cacheWrite: Number(d.cacheWrite) })),
      new Map((results.get(pov.id) ?? []).map((r) => [r.taskId, r.state])));
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    logger.error({ err, povId: pov.id }, 'run-cost failed');
    return NextResponse.json({ error: { message: 'The cost could not be worked out', code: 'INTERNAL_ERROR' } }, { status: 500 });
  }
});
