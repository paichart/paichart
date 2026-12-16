#!/usr/bin/env ts-node
/**
 * replay-report-gate — run the SHIPPING report gate carrier (P0) over every stored artifact-synthesis root and report what it would
 * do to each stored `qualityGate.outcome`. READ-ONLY: point REPLAY_DATABASE_URL at a LOCAL snapshot (the nets replay's scratch
 * database), never production. Nothing is written: the carrier mutates an in-memory copy of each stored stamp.
 *
 *   REPLAY_DATABASE_URL=postgresql://…/nets_replay_<id> npx ts-node --transpile-only -r tsconfig-paths/register scripts/replay-report-gate.ts
 */
import { PrismaClient } from '@prisma/client';
import { applyReportGateCarrier, isReportGateTask, reportReleaseBinding } from '../lib/agents/harness/report-gate-carrier';
import { selectAuthoritativeExecution } from '../lib/services/execution-selection';

const url = process.env.REPLAY_DATABASE_URL;
if (!url || !/localhost|127\.0\.0\.1/.test(url)) { console.error('REPLAY_DATABASE_URL must point at a LOCAL snapshot database'); process.exit(2); }

(async () => {
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await db.$executeRawUnsafe('SET default_transaction_read_only = on');
    const roots = await db.task.findMany({
      where: { type: 'PIPELINE' },
      select: { id: true, type: true, title: true, metadata: true, createdAt: true, povId: true },
      orderBy: { createdAt: 'asc' },
    });
    const quiet = { warn: () => {}, info: () => {} };
    const rows: Array<Record<string, unknown>> = [];
    for (const t of roots) {
      if (!isReportGateTask(t)) continue;
      const qg = (t.metadata as Record<string, any> | null)?.qualityGate;
      if (!qg || typeof qg.outcome !== 'string') { rows.push({ id: t.id, at: t.createdAt.toISOString().slice(0, 10), stored: null, title: t.title?.slice(0, 60) }); continue; }
      const { reportGate: _drop, ...stored } = qg;
      const pendingMerge: Record<string, any> = { qualityGate: { ...stored } };
      await applyReportGateCarrier(db as never, t, pendingMerge, quiet);
      const rg = pendingMerge.qualityGate.reportGate ?? {};
      // C3: would report.md, made now, carry the banner? Source = the deliverable task's authoritative execution (the persist's read).
      const src = (t.metadata as Record<string, any> | null)?.deliverableSourceTaskId;
      let binding: string | null = null;
      if (typeof src === 'string') {
        const { execution } = await selectAuthoritativeExecution(db as never, src, { requireNonEmptyArtifact: true });
        binding = await reportReleaseBinding(db as never, t, pendingMerge.qualityGate, { taskId: src, executionId: execution?.id ?? null });
      }
      rows.push({ id: t.id, at: t.createdAt.toISOString().slice(0, 10), stored: qg.outcome, after: pendingMerge.qualityGate.outcome,
        forced: rg.forced ?? null, reason: rg.reason ?? null, freshness: rg.freshness ?? null, reviewerApproved: rg.reviewerApproved ?? null,
        agreement: rg.agreement ?? null, releaseBinding: binding, title: t.title?.slice(0, 60) });
    }
    for (const r of rows) console.log(JSON.stringify(r));
    const stamped = rows.filter((r) => r.stored);
    const moved = stamped.filter((r) => r.stored !== r.after);
    const approvedAfter = stamped.filter((r) => r.after === 'approved');
    console.log(`approved after the carrier: ${approvedAfter.length} · of those, unbound at report.md (C3): ${approvedAfter.filter((r) => r.releaseBinding).length}`);
    console.log(`\nreport roots: ${rows.length} · stamped: ${stamped.length} · approved stamps: ${stamped.filter((r) => r.stored === 'approved').length} · outcomes moved: ${moved.length}`);
  } finally { await db.$disconnect(); }
})();
