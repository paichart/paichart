#!/usr/bin/env ts-node
/**
 * replay-report-gate — run the SHIPPING report gate carrier (P0) over every stored artifact-synthesis root and report what it would
 * do to each stored `qualityGate.outcome`. READ-ONLY: point REPLAY_DATABASE_URL at a LOCAL snapshot (the nets replay's scratch
 * database), never production. Nothing is written: the carrier mutates an in-memory copy of each stored stamp.
 *
 *   REPLAY_DATABASE_URL=postgresql://…/nets_replay_<id> npx ts-node --transpile-only -r tsconfig-paths/register scripts/replay-report-gate.ts [--quote-fact=recompute]
 *
 * REPORT GATE v2 (PATH-QUOTE-FIDELITY, 2026-12-19): condition 8 reads the judged Writer's stored `markedStringQuotes`. A Writer stored
 * before the fact existed has none, so the default (`--quote-fact=stored`) shows the fail-closed series-cut effect (every otherwise
 * standing approved reads `quote-fact-absent`). `--quote-fact=recompute` is the counterfactual: a Writer result.json read WITHOUT the
 * key gets the fact computed NOW by the SHIPPING enrichment (computeMarkedStringQuotesFact — the recorded-chain walk against the same
 * snapshot), in memory only, and the carrier reads that. Compare against the base tree's (v1) replay per root to count moved outcomes.
 */
import { PrismaClient } from '@prisma/client';
import { applyReportGateCarrier, isReportGateTask, reportReleaseBinding } from '../lib/agents/harness/report-gate-carrier';
import { selectAuthoritativeExecution } from '../lib/services/execution-selection';
import { computeMarkedStringQuotesFact } from '../lib/agents/harness/marked-string-quotes-enrichment';
import { MARKED_STRING_QUOTES_KEY } from '../lib/agents/harness/marked-string-quotes';
import { WRITER_ROLE } from '../lib/agents/harness/report-measures';

const QUOTE_MODE = process.argv.includes('--quote-fact=recompute') ? 'recompute' : 'stored';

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
    // recompute: a Writer result.json without the fact gets it computed now (in memory), from the RAW db (never this wrapper).
    const recomputed = new Map<string, unknown>();
    const gateDb: any = QUOTE_MODE === 'stored' ? db : new Proxy(db, { get(target, prop) {
      if (prop !== 'agentArtifact') return (target as any)[prop];
      return { ...target.agentArtifact, findFirst: async (args: any) => {
        const row = await (target.agentArtifact.findFirst as any)(args);
        if (!row?.content || args?.where?.name !== 'result.json' || typeof args?.where?.executionId !== 'string') return row;
        let parsed: Record<string, unknown>;
        try { parsed = JSON.parse(row.content); } catch { return row; }
        if (parsed.agentRole !== WRITER_ROLE || MARKED_STRING_QUOTES_KEY in parsed) return row;
        const fact = await computeMarkedStringQuotesFact(db as never, { executionId: args.where.executionId, finalResponse: parsed.finalResponse as string });
        recomputed.set(args.where.executionId, fact);
        return { ...row, content: JSON.stringify({ ...parsed, [MARKED_STRING_QUOTES_KEY]: fact }) };
      } };
    } });
    const rows: Array<Record<string, unknown>> = [];
    for (const t of roots) {
      if (!isReportGateTask(t)) continue;
      const qg = (t.metadata as Record<string, any> | null)?.qualityGate;
      if (!qg || typeof qg.outcome !== 'string') { rows.push({ id: t.id, at: t.createdAt.toISOString().slice(0, 10), stored: null, title: t.title?.slice(0, 60) }); continue; }
      const { reportGate: _drop, ...stored } = qg;
      const pendingMerge: Record<string, any> = { qualityGate: { ...stored } };
      await applyReportGateCarrier(gateDb as never, t, pendingMerge, quiet);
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
        agreement: rg.agreement ?? null, quoteMismatches: rg.quoteMismatches ?? null, releaseBinding: binding, title: t.title?.slice(0, 60) });
    }
    for (const r of rows) console.log(JSON.stringify(r));
    const stamped = rows.filter((r) => r.stored);
    const moved = stamped.filter((r) => r.stored !== r.after);
    const approvedAfter = stamped.filter((r) => r.after === 'approved');
    console.log(`approved after the carrier: ${approvedAfter.length} · of those, unbound at report.md (C3): ${approvedAfter.filter((r) => r.releaseBinding).length}`);
    if (QUOTE_MODE === 'recompute') {
      const facts = [...recomputed.entries()].map(([id, f]: [string, any]) => `${id}:${f.reason}:m${f.markers}:e${f.equal}:x${f.mismatches}:b${f.bareMarkers}:s${f.shorthandRefs}`);
      console.log(`quote facts recomputed (judged Writers read by condition 8): ${facts.length}\n  ${facts.join('\n  ')}`);
    }
    console.log(`\nquote-fact mode: ${QUOTE_MODE} · report roots: ${rows.length} · stamped: ${stamped.length} · approved stamps: ${stamped.filter((r) => r.stored === 'approved').length} · outcomes moved: ${moved.length}`);
  } finally { await db.$disconnect(); }
})();
