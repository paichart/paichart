/**
 * BRIEF-RULES capture (design D2/D3/D6) — the ONE impure step: at a child's FIRST execution, find its owning report pipeline and
 * take the snapshot of the brief's every-role paragraphs. Called from the protocol-stamp branch of prepare-task-for-execution.ts.
 *
 * SCOPE (D3, exec C3 + sec C5): a non-PIPELINE task whose stage is owned (owningLegPredicate — the ONE owning-leg query) by
 * EXACTLY ONE PIPELINE task, in the child's own POV, stamped `canonicalProtocolName('artifact-synthesis')`. None, several, another
 * POV or another protocol ⇒ null (no snapshot, no fact key, today's prompt). No title fallback.
 *
 * NEVER THROWS (D5): any failure answers null and logs the reason — counts only, never the brief's text (sec C6).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { detectPromptInjection } from '@/lib/security/prompt-injection-prevention';
import { canonicalProtocolName, owningLegPredicate } from './program-protocol';
import { buildBriefRulesSnapshot, type BriefRulesSnapshot } from './brief-rules';

const log = logger.child({ module: 'brief-rules-capture' });

export const BRIEF_RULES_SNAPSHOT_KEY = 'briefRulesSnapshot' as const;
export const REPORT_PIPELINE_PROTOCOL = canonicalProtocolName('artifact-synthesis');

export interface BriefRulesChild {
  id: string;
  type: string | null;
  stageId: string | null;
  povId: string | null;
}

/** Pure scope decision over the owner rows (exported for tests). */
export function pickReportPipelineOwner(
  child: BriefRulesChild,
  owners: Array<{ id: string; povId: string | null; protocol: string | null; description: string | null }>
): { id: string; description: string } | { skip: 'not-a-child' | 'no-owner' | 'several-owners' | 'other-pov' | 'other-protocol' } {
  if (child.type === 'PIPELINE' || !child.stageId) return { skip: 'not-a-child' };
  if (owners.length === 0) return { skip: 'no-owner' };
  if (owners.length > 1) return { skip: 'several-owners' };
  const o = owners[0];
  if (!o.povId || o.povId !== child.povId) return { skip: 'other-pov' };
  if (o.protocol !== REPORT_PIPELINE_PROTOCOL) return { skip: 'other-protocol' };
  return { id: o.id, description: o.description ?? '' };
}

/**
 * FRESH read of the stored snapshot at render time (D7, exec C4): the stream route reads its task row BEFORE prepare runs, so on a
 * first execution its copy has no snapshot. Both adapters and the lab call this. Never throws: a failure ⇒ null ⇒ today's prompt.
 */
export async function readStoredBriefRulesSnapshot(taskId: string): Promise<unknown> {
  try {
    const rows = await prisma.$queryRaw<Array<{ snap: unknown }>>(
      Prisma.sql`SELECT metadata->'briefRulesSnapshot' AS snap FROM tasks WHERE id = ${taskId} AND type <> 'PIPELINE'`
    );
    return rows[0]?.snap ?? null;
  } catch (err) {
    log.warn({ taskId, err: String(err), errorCode: 'BRIEF_RULES_READ_FAILED' }, 'brief rules read failed — nothing rendered');
    return null;
  }
}

/** Take the snapshot for a child at its first execution, or null when it is out of scope or anything fails. */
export async function captureBriefRulesSnapshot(child: BriefRulesChild): Promise<BriefRulesSnapshot | null> {
  try {
    if (child.type === 'PIPELINE' || !child.stageId) return null;
    const owners = await prisma.$queryRaw<Array<{ id: string; povId: string | null; protocol: string | null; description: string | null }>>(
      Prisma.sql`SELECT id, pov_id AS "povId", metadata->>'protocol' AS protocol, description
                   FROM tasks WHERE ${owningLegPredicate(child.stageId)}`
    );
    const pick = pickReportPipelineOwner(child, owners);
    if ('skip' in pick) {
      if (pick.skip === 'several-owners' || pick.skip === 'other-pov') {
        log.warn({ taskId: child.id, skip: pick.skip, owners: owners.length, errorCode: 'BRIEF_RULES_OWNER_REFUSED' },
          'brief rules not copied: the child stage has no single same-POV owning pipeline');
      }
      return null;
    }
    const snapshot = buildBriefRulesSnapshot(pick.id, pick.description, (text) => detectPromptInjection(text).isSafe);
    log.info({ taskId: child.id, fromTaskId: pick.id, paragraphs: snapshot.paragraphs.length, chars: snapshot.chars,
      reason: snapshot.reason ?? null, injectionCheck: snapshot.injectionCheck, errorCode: 'BRIEF_RULES_SNAPSHOT_TAKEN' },
      'report brief rules snapshotted at the child\'s first execution');
    if (snapshot.injectionCheck === 'failed') {
      log.warn({ taskId: child.id, fromTaskId: pick.id, securityEvent: true, errorCode: 'BRIEF_RULES_INJECTION_CHECK_FAILED' },
        'report brief rules failed the injection check — nothing will be copied');
    }
    return snapshot;
  } catch (err) {
    log.warn({ taskId: child.id, err: String(err), errorCode: 'BRIEF_RULES_CAPTURE_FAILED' },
      'brief rules capture failed — nothing will be copied (today\'s prompt)');
    return null;
  }
}
