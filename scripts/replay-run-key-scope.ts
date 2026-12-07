#!/usr/bin/env ts-node
/**
 * RUN-KEYS-OWN-TASK replay (operator tooling, no DB): feeds stored agent calls through the REAL predicate
 * (`runKeyScopeViolation`) and prints every call it would refuse. Expected: 0 refusals — any refusal means the rule would
 * break a real run, so STOP.
 *
 * Input on stdin, tab-separated, one call per line (produced read-only by
 * cline_docs/reviews/run-keys-own-task-2026-12-07/MEASURE.sql):
 *   U <callingTaskId> <targetTaskId> <callingOwnedStageId|''> <targetStageId|''> <runKeys comma-separated> [S] — a task.update
 *     (a 7th column `S` = the call carried a status; 2026-12-07 corpus: 0 such calls)
 *     (callingOwnedStageId = the calling task's metadata.pipelineStageId when it is a PIPELINE task)
 *   C <callingTaskId> <targetTaskId> '' '' ''                                                               — a task.complete
 * Caveat: the export reads TODAY's pipelineStageId / stage_id, not the values at call time (a re-recorded stage reads as a refusal).
 *
 * Usage: ssh … psql … < export.sql | npx ts-node -r tsconfig-paths/register scripts/replay-run-key-scope.ts
 */
import * as readline from 'readline';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runKeyScopeViolation } = require('@/lib/services/agent-run-key-scope') as typeof import('@/lib/services/agent-run-key-scope');

(async () => {
  const counts = { update: 0, complete: 0, refusedUpdate: 0, refusedComplete: 0, malformed: 0 };
  const rl = readline.createInterface({ input: process.stdin });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const [kind, calling, target, ownedStage, targetStage, keys, status] = line.split('\t');
    if ((kind !== 'U' && kind !== 'C') || !calling) { counts.malformed++; console.log(`MALFORMED: ${line}`); continue; }
    if (kind === 'U') {
      counts.update++;
      const v = runKeyScopeViolation({ callingTaskId: calling, targetTaskId: target, callingOwnedStageId: ownedStage || null,
        targetStageId: targetStage || null, runKeys: (keys ?? '').split(',').filter(Boolean), setsStatus: status === 'S' });
      if (v) { counts.refusedUpdate++; console.log(`WOULD REFUSE task.update: calling=${calling} target=${target} ownedStage=${ownedStage || '-'} targetStage=${targetStage || '-'} ${v.reason} [${v.keys}]`); }
    } else {
      counts.complete++;
      if (target !== calling) { counts.refusedComplete++; console.log(`WOULD REFUSE task.complete: calling=${calling} target=${target}`); }
    }
  }
  console.log(JSON.stringify(counts));
  process.exit(counts.refusedUpdate + counts.refusedComplete + counts.malformed > 0 ? 1 : 0);
})();
