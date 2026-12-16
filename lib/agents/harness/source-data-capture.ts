/**
 * SBPW v1 — the opt-in snapshot's CAPTURE (2026-12-16). At a report-pipeline child's FIRST execution (the protocol-stamp statement of
 * prepare-task-for-execution.ts, beside the DISPOSITIONS-AT-SOURCE snapshot): find the owning pipeline with the BRIEF-RULES owner rule,
 * and — only when its brief carries SOURCE_DATA_OPT_IN_LINE on a line of its own — read the platform-registered service rows through the
 * ONE predicate (platform-service.ts) and return the snapshot (`metadata.sourceDataSnapshot`, an AUDIT_STRIP_KEYS member). Out of scope or
 * no line ⇒ null ⇒ the stamp statement is byte-identical to before. A failed owner read ⇒ null (warned). A failed service-row read on an
 * opted-in brief ⇒ a snapshot that says `unavailable` (named; every reader says "not carried"), never an empty allow list.
 * Never throws. Logs carry counts and codes only.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { owningLegPredicate } from './program-protocol';
import { pickReportPipelineOwner, type BriefRulesChild } from './brief-rules-capture';
import { OWNERLESS_SQL, type ServiceRegistrationRow } from './platform-service';
import { briefOptsIn, decideSourceDataSnapshot, SOURCE_DATA_LIMITS, type SourceDataSnapshot, type SourceDataSnapshotUnavailable } from './source-data';

const log = logger.child({ module: 'source-data-capture' });

export async function captureSourceDataSnapshot(child: BriefRulesChild): Promise<SourceDataSnapshot | SourceDataSnapshotUnavailable | null> {
  let owner: { id: string; description: string };
  try {
    if (child.type === 'PIPELINE' || !child.stageId) return null;
    const owners = await prisma.$queryRaw<Array<{ id: string; povId: string | null; protocol: string | null; description: string | null }>>(
      Prisma.sql`SELECT id, pov_id AS "povId", metadata->>'protocol' AS protocol, description
                   FROM tasks WHERE ${owningLegPredicate(child.stageId)}`
    );
    const pick = pickReportPipelineOwner(child, owners);
    if ('skip' in pick) return null;
    owner = pick;
  } catch (err) {
    log.warn({ taskId: child.id, err: err instanceof Error ? err.name : 'unknown', errorCode: 'SOURCE_DATA_CAPTURE_FAILED' },
      'source data capture could not read the owning pipeline — not opted in for this run');
    return null;
  }
  if (!briefOptsIn(owner.description)) return null;
  const now = new Date().toISOString();
  let rows: ServiceRegistrationRow[];
  try {
    rows = await prisma.$queryRaw<ServiceRegistrationRow[]>(
      Prisma.sql`SELECT id, name, status::text AS status, ${Prisma.raw(OWNERLESS_SQL)} AS ownerless
                   FROM mcp_tools ORDER BY id LIMIT ${SOURCE_DATA_LIMITS.ALLOW * 4}`
    );
  } catch (err) {
    log.warn({ taskId: child.id, fromTaskId: owner.id, err: err instanceof Error ? err.name : 'unknown', errorCode: 'SOURCE_DATA_CAPTURE_FAILED' },
      'source data opted in but the service rows could not be read — recorded as unavailable; every reader says not carried');
    return { version: 1, fromTaskId: owner.id, unavailable: 'service-rows-unreadable', takenAt: now };
  }
  const snap = decideSourceDataSnapshot(owner.id, owner.description, rows, now);
  if (snap && 'unavailable' in snap) {
    log.warn({ taskId: child.id, fromTaskId: owner.id, unavailable: snap.unavailable, errorCode: 'SOURCE_DATA_OPT_IN_REPEATED' },
      'the brief carries the source data marker more than once — recorded as unavailable; every reader says not carried');
  } else if (snap) {
    log.info({ taskId: child.id, fromTaskId: owner.id, services: snap.allow.length, aggregateSpecs: snap.aggregateSpecs.length,
      hasStep1Code: snap.step1CodeSha256 !== null, errorCode: 'SOURCE_DATA_SNAPSHOT_TAKEN' }, 'source data opt-in snapshotted at the child\'s first execution');
  }
  return snap;
}
