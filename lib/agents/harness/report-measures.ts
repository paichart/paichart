/**
 * report-measures — the stored-only measurement record of an artifact-synthesis (report pipeline) execution. Plan A items
 * 1–3 (owner-approved 2026-12-09; cline_docs/reviews/source-backed-roadmap-2026-12-09/RECONCILIATION.md). PURE: no prisma.
 *
 * WHY A SEPARATE ARTIFACT, NOT A result.json KEY. Plan A is measurement only: nothing an agent reads may change. Any key in
 * result.json — whitelisted or not — reaches an agent through `agent.results` verbose (the formatter prints every returned
 * artifact's full content, lib/mcp/server/utils/formatters.js "COPYABLE OBJECT"), and pov-program SYNTHESIZE / PLAN-SPAWN read
 * children that way. So these measures live in their own artifact, `report-measures.json`, which:
 *   - agent.results excludes by name (REPORT_MEASURE_ARTIFACTS, beside HELD_OPERATOR_ARTIFACTS — lean AND verbose);
 *   - the terminal persist leaves out of `createdArtifacts`, so it never reaches `tasks.outputArtifacts`, the "Artifacts
 *     generated: N" log or the auto completion comment that task.context returns;
 *   - no other agent tool reads (agent.status selects no artifacts; project task.context reads none; the §6 chainer reads
 *     result.json / pipeline-index.json / report.md by name; analytics reads result.json and the NAME of a > 50 KB artifact);
 *   - agents have no fetch/search tool (CONSOLIDATED_TOOLS + read_more), so `mcp://artifacts/<id>` is an operator path only.
 * Pinned by test:report-measures (RM-EXCL*).
 *
 * POPULATION: written ONLY for artifact-synthesis executions, keyed on
 *   - a LEAF whose role is one of three artifact-synthesis roles (`REPORT_MEASURE_LEAF_ROLES`) — exact match. Measured
 *     2026-12-09 in production: these roles occur in no other protocol's stage (89 of 99 tasks under an
 *     artifact-synthesis-protocol root, 10 with no owning root — orphans, never a change leg);
 *   - the ROOT: a PIPELINE task whose `metadata.protocol === 'artifact-synthesis-protocol'`.
 * Every other execution writes no artifact row (proven by the nets-replay artifact-row count in the build record).
 *
 * WHAT IT HOLDS (each part named, each absence a named reason — Protocol 10; no verdict word of the platform's own):
 *   runIdentity             (root)                — sha256 of the brief = the root task's stored description, UTF-8 bytes;
 *                                                   the gate's first and final outcome, transcribed from `qualityGate`.
 *   publicationReviewerVerdict (publication_reviewer) — the reviewer's terminal `## VERDICT:` block, transcribed by the
 *                                                   SHIPPING parser (parseReviewerVerdict). NOT `reviewerVerdict`: the role
 *                                                   stays out of REVIEWER_ROLES (that move changes the card, reviewerWarnings
 *                                                   and the mismatch guard — a later, lab-gated change).
 *   derivedClaims           (editorial_writer, artifact_harvester) — derived-claims.ts against the Acquirer's stored results.
 *   reportNumbers           (editorial_writer)    — report-numbers.ts (REPORT-NUMBER-CHECK v1, 2026-12-11): every number in the
 *                                                   delivered report, cited to a returned field or not; a cited number whose
 *                                                   field does not hold it is listed. Facts about citations, never "correct".
 *   quoteFidelityAcquirer   (artifact_harvester)  — quoteFidelity's harvest check paired against the ACQUIRER's raw results
 *                                                   (QUOTEFIDELITY-VACUOUS-ON-REPORTS). The registry `quoteFidelity` stamp is
 *                                                   UNCHANGED (owner/coordinator decision 2026-12-09: the swap joins the
 *                                                   REVIEWER_ROLES change in the later Protocol 16 lab).
 */
import { createHash } from 'crypto';
import { parseReviewerVerdict } from './parse-verdict';

export const REPORT_MEASURES_ARTIFACT_NAME = 'report-measures.json';
export const REPORT_MEASURES_VERSION = 1;
export const ARTIFACT_SYNTHESIS_PROTOCOL = 'artifact-synthesis-protocol';

export const ACQUIRER_ROLE = 'synthesis_source_acquirer';
export const HARVESTER_ROLE = 'artifact_harvester';
export const WRITER_ROLE = 'editorial_writer';
export const PUBLICATION_REVIEWER_ROLE = 'publication_reviewer';
/** The artifact-synthesis leaf roles that get a record (exact match). The Acquirer is the EVIDENCE, not a measured party:
 *  it gets no record. */
export const REPORT_MEASURE_LEAF_ROLES: ReadonlySet<string> = new Set([HARVESTER_ROLE, WRITER_ROLE, PUBLICATION_REVIEWER_ROLE]);

export type ReportMeasuresPoint = 'leaf' | 'root';

/** Which part of a report run this execution is, or null — the ONE population predicate (persist and replay share it). */
export function reportMeasuresPoint(task: { type?: string | null; metadata?: unknown }, agentRole: string | null | undefined): ReportMeasuresPoint | null {
  if (task.type === 'PIPELINE') {
    const md = task.metadata && typeof task.metadata === 'object' ? task.metadata as Record<string, unknown> : null;
    return md?.protocol === ARTIFACT_SYNTHESIS_PROTOCOL ? 'root' : null;
  }
  return agentRole && REPORT_MEASURE_LEAF_ROLES.has(agentRole) ? 'leaf' : null;
}

/** sha256 hex of the brief text, UTF-8 — byte-for-byte the stored description. */
export function briefSha256(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

/**
 * The root's identity and the gate's outcome. `finalOutcome` is the outcome stamped now; `firstOutcome` is the FIRST round's
 * outcome. Today there is no revision round, so they are equal and `firstOutcomeSource` says why (`no-revision-round`). When
 * a revision round exists and records `qualityGate.revision.firstOutcome`, that is used instead — the series survives it.
 */
export function buildRunIdentity(description: string | null | undefined, metadata: unknown): Record<string, unknown> {
  const md = metadata && typeof metadata === 'object' ? metadata as Record<string, unknown> : {};
  const qg = md.qualityGate && typeof md.qualityGate === 'object' ? md.qualityGate as Record<string, unknown> : null;
  const outcome = qg && typeof qg.outcome === 'string' ? qg.outcome : null;
  const rev = qg && qg.revision && typeof qg.revision === 'object' ? qg.revision as Record<string, unknown> : null;
  const revFirst = rev && typeof rev.firstOutcome === 'string' ? rev.firstOutcome : null;
  const hasText = typeof description === 'string' && description.length > 0;
  return {
    briefSource: 'task.description',
    ...(hasText
      ? { briefSha256: briefSha256(description as string), briefBytes: Buffer.byteLength(description as string, 'utf8') }
      : { briefSha256: null, briefReason: 'no-description' }),
    finalOutcome: outcome,
    firstOutcome: revFirst ?? outcome,
    firstOutcomeSource: revFirst ? 'qualityGate.revision.firstOutcome' : (outcome ? 'no-revision-round' : 'no-quality-gate-yet'),
  };
}

/** The publication reviewer's terminal block, transcribed by the shipping parser. Absent block ⇒ a named reason, never a
 *  fabricated verdict (parse-verdict.ts fact-framing rules). */
export function buildPublicationReviewerVerdict(finalResponse: string | null | undefined): Record<string, unknown> {
  const v = parseReviewerVerdict(finalResponse);
  if (!v) return { transcribed: false, reason: typeof finalResponse === 'string' && finalResponse.trim() ? 'no-verdict-block' : 'no-deliverable' };
  return { transcribed: true, approved: v.approved, blockingCount: v.blocking.length, blocking: v.blocking, raw: v.raw };
}
