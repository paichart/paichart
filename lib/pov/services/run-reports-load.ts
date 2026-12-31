/** Reads the rows `buildRunReports` needs, for one project. The caller has already decided that the user may see this project. */
import { prisma } from '@/lib/prisma';
import { EDIT_APPLICATION_MANIFEST_NAME } from '@/lib/agents/harness/held-bytes/edit-manifest';
import { buildRunReports, runResults, type RunResult, type Approval, type KeptCopy, type ReceiptRow, type ReportFile, type ReportTask, type RunReports } from './run-reports';

export async function loadRunReports(povId: string): Promise<RunReports[]> {
  const [tasks, files, receipts, copies, approvals] = await Promise.all([
    prisma.$queryRaw<ReportTask[]>`
      SELECT id, title, type::text AS type, stage_id AS "stageId", "agentRole", metadata->>'pipelineStageId' AS "ownsStageId", metadata->>'protocol' AS protocol,
             metadata->>'programReleasable' AS releasable, metadata->'qualityGate'->>'outcome' AS outcome, metadata->>'deliverableSourceTaskId' AS "sourceTaskId", created_at AS created
      FROM tasks WHERE pov_id = ${povId}`,
    prisma.$queryRaw<ReportFile[]>`
      SELECT DISTINCT ON (e."taskId") e."taskId", a.id AS "artifactId", a."createdAt" AS created
      FROM agent_artifacts a JOIN agent_executions e ON e.id = a."executionId" JOIN tasks t ON t.id = e."taskId"
      WHERE t.pov_id = ${povId} AND a.name = 'report.md' ORDER BY e."taskId", a."createdAt" DESC`,
    prisma.$queryRaw<ReceiptRow[]>`
      SELECT DISTINCT ON (e."taskId") e."taskId", e.id AS "executionId", a.content
      FROM agent_artifacts a JOIN agent_executions e ON e.id = a."executionId" JOIN tasks t ON t.id = e."taskId"
      WHERE t.pov_id = ${povId} AND a.name = ${EDIT_APPLICATION_MANIFEST_NAME} ORDER BY e."taskId", a."createdAt" DESC`,
    prisma.$queryRaw<KeptCopy[]>`
      SELECT id, target, "sourceRevision" AS revision, "lineCount" AS lines, "redactedCount" AS redacted FROM held_file_refs WHERE scope = ${povId} AND kind IN ('BASE', 'CANDIDATE')`,
    prisma.$queryRaw<Approval[]>`
      SELECT t.stage_id AS "stageId", u.name, max(a.timestamp) AS at FROM task_activities a JOIN tasks t ON t.id = a.task_id JOIN "User" u ON u.id = a.user_id
      WHERE t.pov_id = ${povId} AND t.type::text = 'APPROVAL' AND t.status::text = 'COMPLETED' AND a.action = 'COMPLETED' GROUP BY 1, 2`,
  ]);
  return buildRunReports(tasks, files, receipts, copies, approvals);
}

/** Which of these projects ever had an agent run, runs whose details were cleaned up included. */
export async function loadProjectsThatRan(povIds: string[]): Promise<Set<string>> {
  if (!povIds.length) return new Set();
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT DISTINCT t.pov_id AS id FROM agent_executions e JOIN tasks t ON t.id = e."taskId" WHERE t.pov_id = ANY(${povIds})
    UNION SELECT "povId" AS id FROM token_usage_daily WHERE "povId" = ANY(${povIds}) AND executions > 0`;
  return new Set(rows.map((r) => r.id));
}

/** How the runs of these projects ended, newest first in each. The caller has already limited the list to projects the user may see. */
export async function loadRunResults(povIds: string[]): Promise<Map<string, RunResult[]>> {
  if (!povIds.length) return new Map();
  const [pipelines, reports] = await Promise.all([
    prisma.$queryRaw<Array<ReportTask & { povId: string }>>`
      SELECT id, pov_id AS "povId", type::text AS type, stage_id AS "stageId", metadata->>'pipelineStageId' AS "ownsStageId", metadata->>'protocol' AS protocol,
             metadata->>'programReleasable' AS releasable, metadata->'qualityGate'->>'outcome' AS outcome, created_at AS created
      FROM tasks WHERE pov_id = ANY(${povIds}) AND type::text = 'PIPELINE'`,
    prisma.$queryRaw<Array<{ taskId: string; created: Date }>>`
      SELECT e."taskId", max(a."createdAt") AS created FROM agent_artifacts a JOIN agent_executions e ON e.id = a."executionId" JOIN tasks t ON t.id = e."taskId"
      WHERE t.pov_id = ANY(${povIds}) AND t.type::text = 'PIPELINE' AND a.name = 'report.md' GROUP BY 1`,
  ]);
  const byPov = new Map<string, Array<ReportTask & { povId: string }>>(); for (const p of pipelines) { const l = byPov.get(p.povId); if (l) l.push(p); else byPov.set(p.povId, [p]); }
  return new Map([...byPov].map(([povId, list]) => [povId, runResults(list, reports)]));
}
