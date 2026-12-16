#!/usr/bin/env ts-node
/**
 * replay-source-data-placement — run the SHIPPING report.md placement (DISPOSITIONS-AT-SOURCE + SBPW, the ONE placement function) over every
 * stored report root and print, per root, what it would place: the pre-step's kind, the placement fact and the sha256 of the resulting
 * report text. READ-ONLY: REPLAY_DATABASE_URL must point at a LOCAL snapshot (the nets replay's scratch database). Run it on the base tree
 * and on the new tree and diff the two outputs: every root that has not opted in must print the same line.
 *
 *   REPLAY_DATABASE_URL=postgresql://…/nets_replay_<id> npx ts-node --transpile-only -r tsconfig-paths/register scripts/replay-source-data-placement.ts
 */
import { createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { precomputeDispositionPlacement } from '../lib/agents/harness/disposition-placement-pre';
import { decidePlacement } from '../lib/agents/harness/disposition-report';
import { extractUpstreamDeliverableText } from '../lib/services/execution-terminal-persist';
import { selectAuthoritativeExecution } from '../lib/services/execution-selection';

const url = process.env.REPLAY_DATABASE_URL;
if (!url || !/localhost|127\.0\.0\.1/.test(url)) { console.error('REPLAY_DATABASE_URL must point at a LOCAL snapshot database'); process.exit(2); }

(async () => {
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await db.$executeRawUnsafe('SET default_transaction_read_only = on');
    const roots = await db.task.findMany({ where: { type: 'PIPELINE' }, select: { id: true, type: true, povId: true, metadata: true }, orderBy: { createdAt: 'asc' } });
    let n = 0;
    for (const t of roots) {
      const src = (t.metadata as Record<string, unknown> | null)?.deliverableSourceTaskId;
      if (typeof src !== 'string' || !src) continue;
      n++;
      const pre = await precomputeDispositionPlacement(db as never, t as never, undefined, extractUpstreamDeliverableText);
      const { execution } = await selectAuthoritativeExecution(db as never, src, { requireNonEmptyArtifact: true });
      const art = execution ? await db.agentArtifact.findFirst({ where: { executionId: execution.id, name: 'result.json' }, orderBy: { createdAt: 'desc' }, select: { content: true } }) : null;
      const extracted = art?.content ? extractUpstreamDeliverableText(art.content) : null;
      const d = extracted ? decidePlacement(extracted, pre, src, execution?.id ?? null) : null;
      const textSha = d ? createHash('sha256').update(d.text).digest('hex').slice(0, 16) : extracted ? `unplaced:${createHash('sha256').update(extracted).digest('hex').slice(0, 16)}` : 'no-text';
      console.log(`${t.id} pre=${pre.kind} text=${textSha} fact=${d ? JSON.stringify(d.fact) : '-'}`);
    }
    console.error(`roots with a deliverable source: ${n}`);
  } finally {
    await db.$disconnect();
  }
})();
