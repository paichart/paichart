/**
 * DISPOSITIONS-AT-SOURCE capture (2026-12-13; design cline_docs/reviews/dispositions-at-source-2026-12-13/DESIGN.md §2.1; sec-ops C2/C9).
 *
 * At a report-pipeline child's FIRST execution (the protocol-stamp branch of prepare-task-for-execution.ts, the same statement as the
 * stamp): find the owning pipeline with the BRIEF-RULES owner rule (exactly one same-POV artifact-synthesis owner — the one query),
 * parse its `DISPOSITION SPEC (…)` block, resolve the allowlist of ACTIVE, ownerless service rows the spec names, and return a
 * platform-only snapshot (`metadata.dispositionSpecSnapshot`, on AUDIT_STRIP_KEYS). The Acquirer's leaf-persist net reads only this.
 *
 * Outcomes:
 *   - `null`            — out of scope, or the brief has no spec: no key, today's behaviour exactly.
 *   - `{ snapshot }`    — a valid spec whose every service resolves.
 *   - `{ refuse }`      — a spec is PRESENT but invalid, fails the injection check, or names a service that is not an ACTIVE platform
 *                         row: the caller throws CanNeverRunError before spend (C9). The owner's brief is wrong; a retry cannot fix it.
 * A lookup failure (DB) answers `null` with a warning — never a refusal, never a throw: the spec is then simply not applied, and the
 * report is written as before.
 *
 * Logs carry counts and codes only, never spec text (C10).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { detectPromptInjection } from '@/lib/security/prompt-injection-prevention';
import { owningLegPredicate } from './program-protocol';
import { pickReportPipelineOwner, type BriefRulesChild } from './brief-rules-capture';
import { decideDispositionSnapshot, extractDispositionSpecText, type DispositionCapture } from './disposition-rules';
import { OWNERLESS_SQL, type ServiceRegistrationRow } from './platform-service';
export { DISPOSITION_SPEC_SNAPSHOT_KEY, decideDispositionSnapshot, refusalDetail, type DispositionSpecSnapshot, type DispositionSpecUnavailable, type DispositionCapture } from './disposition-rules';

const log = logger.child({ module: 'disposition-spec-capture' });



export async function captureDispositionSpecSnapshot(child: BriefRulesChild & { agentRole?: string | null }): Promise<DispositionCapture> {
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
    // The owner could not be read, so whether a spec exists is unknown: the brief-rules capture fails the same way (null).
    log.warn({ taskId: child.id, err: String(err).slice(0, 120), errorCode: 'DISPOSITION_SPEC_CAPTURE_FAILED' },
      'disposition spec capture could not read the owning pipeline — no spec applied');
    return null;
  }
  const t = extractDispositionSpecText(owner.description);
  if (t === null) return null; // no spec: no extra query
  const names = 'text' in t ? (() => {
    try {
      const j = JSON.parse(t.text) as { subjects?: { service?: unknown }; sources?: Record<string, { service?: unknown }> };
      return [j.subjects?.service, ...Object.values(j.sources ?? {}).map((s) => s?.service)].filter((x): x is string => typeof x === 'string').slice(0, 12);
    } catch { return []; }
  })() : [];
  let rows: ServiceRegistrationRow[] = [];
  if (names.length) {
    try {
      rows = await prisma.$queryRaw<typeof rows>(
        Prisma.sql`SELECT id, name, status::text AS status, ${Prisma.raw(OWNERLESS_SQL)} AS ownerless
                     FROM mcp_tools WHERE name IN (${Prisma.join(names)})`
      );
    } catch (err) {
      // X4: the brief CARRIES a spec — running without it would contradict the brief's own words. Retryable, never silent.
      // G3 (audit): a thrown error here froze the task OPEN (agent-execution-create rethrows; nothing retries). Record instead that the
      // spec was unavailable: the run proceeds, the net stamps not-computed, and every reader is told the sections could not be attached.
      log.warn({ taskId: child.id, fromTaskId: owner.id, err: String(err).slice(0, 120), errorCode: 'DISPOSITION_SPEC_CAPTURE_FAILED' },
        'disposition spec present but its service rows could not be read — recorded as unavailable; the sections will say so');
      return { snapshot: { version: 1, fromTaskId: owner.id, unavailable: 'service-rows-unreadable', takenAt: new Date().toISOString() } };
    }
  }
  let out: DispositionCapture;
  try {
    out = decideDispositionSnapshot(owner.id, owner.description, (n) => rows.filter((r) => n.includes(r.name)),
      (text) => detectPromptInjection(text).isSafe, new Date().toISOString(), child.agentRole === 'synthesis_source_acquirer');
  } catch {
    // X15 (agent-execution F9): a throw here would leave the task OPEN; a refusal fails it cleanly through F16.
    out = { refuse: 'spec-invalid: internal' };
  }
  if (out && 'refuse' in out) {
    log.warn({ taskId: child.id, fromTaskId: owner.id, errorCode: 'DISPOSITION_SPEC_INVALID', reasonCode: out.refuse.split(':')[0] },
      'the report brief carries an invalid DISPOSITION SPEC — the run is refused before spend');
  } else if (out && 'spec' in out.snapshot) {
    log.info({ taskId: child.id, fromTaskId: owner.id, rules: out.snapshot.spec.rules.length, services: out.snapshot.allow.length,
      errorCode: 'DISPOSITION_SPEC_SNAPSHOT_TAKEN' }, 'disposition spec snapshotted at the child\'s first execution');
  }
  return out;
}
