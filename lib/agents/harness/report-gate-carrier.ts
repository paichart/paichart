/**
 * REPORT-GATE-STAMP-UNCHECKED (P0, owner go 2026-12-14) — the FAIL-CLOSED report gate carrier.
 *
 * Records: cline_docs/reviews/revision-round-2026-12-14/SYNTHESIS.md § P0 (move 4 panel; lanes L1 Q1-a, L2 S2/RR-C5, L4 F2; audit A3)
 * and P0-BUILD-REVIEW-sec-ops.md (conditions C1–C6, all measured 0-mover on the 26 stamped report roots).
 *
 * WHY. On a report pipeline (`artifact-synthesis`), the release stamp `qualityGate.outcome` is written by the harness LLM alone.
 * `publication_reviewer` is outside REVIEWER_ROLES, so its result.json carries no `reviewerVerdict` and the verdict-mismatch guard is
 * silent for it; report.md's NOT-RELEASED banner keys only on the harness stamp. Agreement was 25 of 25 when measured — by
 * compliance, not by a check (the 2026-07-14 class: an LLM reading a verdict through truncation caps).
 *
 * THE RULE (asymmetric — it only ever blocks, pattern #71 facts-only-tighten). On an artifact-synthesis PIPELINE root:
 *   - C1: ANY write that carries the `qualityGate` key is checked — the handler wires on key PRESENCE. A value that is not a plain
 *     object, has no outcome, or an outcome outside approved | needs-revision | escalated, is rewritten to `needs-revision`
 *     (`outcome-absent` / `outcome-unrecognised`): a later write must never erase a forced stamp or the report.md banner.
 *   - An `approved` STANDS only when ALL hold:
 *       1. the root's STORED `metadata.pipelineStageId` names its child stage (an incoming re-point forces `stage-rebind`);
 *       2. C2(b): no OTHER task's `metadata.pipelineStageId` names that stage (`stage-not-of-run` — closes the two-step re-point);
 *       3. C2(c): every child of that stage is in the root's POV and created at or after the root (`stage-not-of-run`);
 *       4. C2(a): the stage holds EXACTLY ONE reviewer child (isReviewerSet), else `reviewer-absent` / `reviewer-ambiguous` (a
 *          harness-made decoy reviewer can never be the one trusted);
 *       5. it has an AUTHORITATIVE execution (CHAIN_SELECTION_OPTIONS — what the chainer and the guard select);
 *       6. that execution is FRESH: computeVerdictFreshness `same` over at least one predecessor (C5: a zero-id record is unknown);
 *       7. the shipped parser reads its stored finalResponse as `approved === true` (unparseable forces — audit A3);
 *       8. REPORT GATE v2 (PATH-QUOTE-FIDELITY, owner go 2026-12-18; DESIGN-v0 §2): the Writer execution that reviewer JUDGED (its
 *          chained record — the record C3 binds) carries a `markedStringQuotes` stamp that is checked (`checked` / `no-markers`) with
 *          0 mismatches. A mismatch forces `quote-not-as-returned`; a missing, unchecked or unreadable stamp forces `quote-fact-absent`
 *          (fails closed — also a run in flight across the deploy, owner Q6). Read only on an incoming `approved` whose seven
 *          conditions passed; `needs-revision` / `escalated` never read it. The stamp records `quoteMismatches`.
 *     Otherwise the outcome is rewritten to `needs-revision` with a named reason. A read error forces (`could-not-check`).
 *   - An incoming `needs-revision` / `escalated` is never changed; a fresh APPROVED under it is recorded (`agreement`).
 *   - C3 lives at the report.md banner (`reportReleaseBinding`): an approved report whose extracted source execution is not the one the
 *     gate's reviewer judged gets the NOT-RELEASED banner (`deliverable-not-reviewed`).
 *
 * THE ONLY WRITER of `qualityGate.reportGate`: an inbound copy is deleted first, on every write, and logged as a security event.
 * C4: the stamp and the logs carry only a closed set of outcome words (`other` + its length otherwise) — never agent text.
 * FAIL-CLOSED: never throws; every failure on an `approved` write is a forcing state. A non-report task reads nothing.
 * Protocol 10: the stamp records what the platform checked and did — `forced`, `reason`, ids — never a grade.
 */
import { parseReviewerVerdict, isReviewerSet } from './parse-verdict';
import { resolveTaskProtocol } from './program-protocol';
import { computeVerdictFreshness } from './chained-predecessors';
import { readChainedRecord } from './chained-record';
import { ARTIFACT_SYNTHESIS_PROTOCOL } from './report-measures';
import { HARVESTER_ROLE, WRITER_ROLE } from './report-measures';
import { MARKED_STRING_QUOTES_KEY, quoteFactReading } from './marked-string-quotes';
import { readSourceDataSnapshot, briefOptInCount } from './source-data';
import type { SourceDataShown } from './source-data-chain';
import type { SourceDataPlacementFact } from './disposition-report';
import { selectAuthoritativeExecution, CHAIN_SELECTION_OPTIONS } from '../../services/execution-selection';

/** C6 pin 4: ONE protocol constant, shared with the report measures — a renamed report protocol cannot silently disable the carrier
 *  in one place and not the other. */
export const REPORT_GATE_PROTOCOLS: readonly string[] = Object.freeze([ARTIFACT_SYNTHESIS_PROTOCOL]);
/** 2 (2026-12-19, PATH-QUOTE-FIDELITY): condition 8 — the judged Writer draft's marked-string quotes. 1: the P0 seven conditions. */
export const REPORT_GATE_VERSION = 2;
/** The most children a report stage may hold before the carrier refuses to judge it from a read (re-review R1). */
export const STAGE_CHILDREN_CAP = 50;
export const GATE_OUTCOMES: readonly string[] = Object.freeze(['approved', 'needs-revision', 'escalated']);

export type ReportGateReason =
  | 'outcome-absent'
  | 'outcome-unrecognised'
  | 'stage-rebind'
  | 'no-child-stage'
  | 'stage-not-of-run'
  | 'stage-too-large'
  | 'reviewer-absent'
  | 'reviewer-ambiguous'
  | 'reviewer-no-execution'
  | 'verdict-stale'
  | 'verdict-freshness-unknown'
  | 'verdict-unparseable'
  | 'verdict-not-approved'
  | 'quote-not-as-returned'
  | 'quote-fact-absent'
  | 'could-not-check';

export interface ReportGateStamp {
  version: number;
  /** C4: the agent's outcome as a closed word — one of GATE_OUTCOMES, `absent`, or `other` (with `agentOutcomeChars`). */
  agentOutcome: string;
  agentOutcomeChars?: number;
  forced: boolean;
  reason: ReportGateReason | null;
  reviewerExecutionId: string | null;
  freshness: 'same' | 'different' | 'unknown' | null;
  reviewerApproved: boolean | null;
  /** v2: the judged Writer draft's `markedStringQuotes.mismatches` (null when its stamp is absent or unchecked). Present only when
   *  condition 8 was read (an incoming `approved` that passed the seven conditions). */
  quoteMismatches?: number | null;
  agreement?: 'stamp-blocks-approved-verdict';
}

type Child = { id: string; type?: string | null; agentRole?: string | null; povId?: string | null; createdAt?: Date | null;
  agentTemplate?: { templateType?: string | null } | null };

/** The DB surface the carrier reads (method-shorthand, so the real PrismaClient is assignable; mocks implement only this). */
export type ReportGateDb = {
  task: { findMany(args: any): Promise<Child[]> };
  agentExecution: { findMany(args: any): Promise<any[]>; findFirst?(args: any): Promise<any>; findUnique(args: any): Promise<any> };
  agentArtifact: { findFirst(args: any): Promise<{ content: string } | null> };
  taskDependency: { findMany(args: any): Promise<Array<{ dependsOnId: string }>> };
};

type LoggerLike = { warn: (d: Record<string, unknown>, m: string) => void; info?: (d: Record<string, unknown>, m: string) => void };
type RootTask = { id?: string | null; type?: string | null; title?: string | null; metadata?: unknown; povId?: string | null; createdAt?: Date | null };

/** Is this task a report pipeline root the carrier governs? Stamp first (resolveTaskProtocol — the ONE ladder). */
export function isReportGateTask(task: { type?: string | null; title?: string | null; metadata?: unknown } | null | undefined): boolean {
  if (!task || task.type !== 'PIPELINE') return false;
  const p = resolveTaskProtocol({ title: task.title ?? null, metadata: task.metadata }).protocol;
  return p !== null && REPORT_GATE_PROTOCOLS.includes(p);
}

/** C4: an agent-chosen outcome as a closed word. */
export function closedOutcome(v: unknown): { word: string; chars?: number } {
  if (typeof v === 'string' && GATE_OUTCOMES.includes(v)) return { word: v };
  if (v === undefined || v === null) return { word: 'absent' };
  return { word: 'other', chars: typeof v === 'string' ? v.length : String(v).length };
}

/** Read the stage's reviewer verdict facts, with the C2 run binding. Throws only on a database error (the caller: `could-not-check`). */
export async function readStageReviewerVerdict(db: ReportGateDb, stageId: string, root: RootTask): Promise<{
  reason: ReportGateReason | null; reviewerExecutionId: string | null; freshness: ReportGateStamp['freshness']; approved: boolean | null;
  /** v2: the stage's Writer task ids (exact role), for condition 8. Empty unless the stage was read. */
  writerTaskIds?: string[];
}> {
  const none = { reviewerExecutionId: null, freshness: null, approved: null } as const;
  // C2(c) needs the root's own facts: unknown POV or creation time cannot prove the stage is its own — force.
  if (!root.povId || !(root.createdAt instanceof Date)) return { reason: 'could-not-check', ...none };
  // C2(b): the stage belongs to THIS root only — no other PIPELINE task of this POV names it (closes the two-step re-point). Scoped to
  // the POV and the type (re-review N1): another tenant's stage id cannot be aimed at, and the query stays on the index.
  const others = await db.task.findMany({
    where: { id: { not: root.id ?? '' }, povId: root.povId, type: 'PIPELINE', metadata: { path: ['pipelineStageId'], equals: stageId } },
    select: { id: true }, take: 1,
  });
  if (others.length > 0) return { reason: 'stage-not-of-run', ...none };
  const children = await db.task.findMany({
    where: { stageId, ...(root.id ? { id: { not: root.id } } : {}) },
    select: { id: true, type: true, agentRole: true, povId: true, createdAt: true, agentTemplate: { select: { templateType: true } } },
    take: STAGE_CHILDREN_CAP + 1, // a report stage holds four specialists; one row past the cap proves the window is not the whole stage
  });
  // Re-review R1: an unordered, capped read could hold a decoy reviewer and miss the real one. A stage larger than the cap is never
  // judged from a window: force.
  if (children.length > STAGE_CHILDREN_CAP) return { reason: 'stage-too-large', ...none };
  // C2(c): every child is this run's — same POV, created at or after the root.
  const rootAt = root.createdAt.getTime();
  if (children.some((c) => c.povId !== root.povId || !(c.createdAt instanceof Date) || c.createdAt.getTime() < rootAt)) {
    return { reason: 'stage-not-of-run', ...none };
  }
  // C2(a): exactly one reviewer — a decoy reviewer-typed child makes the stage ambiguous, never trusted.
  const reviewers = children.filter((c) => c.type !== 'PIPELINE' && isReviewerSet(c.agentRole ?? null, c.agentTemplate?.templateType ?? null));
  if (reviewers.length === 0) return { reason: 'reviewer-absent', ...none };
  if (reviewers.length > 1) return { reason: 'reviewer-ambiguous', ...none };
  const { execution } = await selectAuthoritativeExecution(db as any, reviewers[0].id, CHAIN_SELECTION_OPTIONS);
  if (!execution) return { reason: 'reviewer-no-execution', ...none };
  const cmp = await computeVerdictFreshness(db as any, execution.id);
  // C5: a 'chained' record with zero predecessors compares 'same' vacuously — for this carrier that is unknown.
  const freshness: ReportGateStamp['freshness'] = cmp?.match === 'same' && cmp.predecessors.length > 0 ? 'same'
    : cmp?.match === 'different' ? 'different' : 'unknown';
  const artifact = await db.agentArtifact.findFirst({ where: { executionId: execution.id, name: 'result.json' }, select: { content: true } });
  let finalResponse: string | null = null;
  if (artifact?.content) {
    try {
      const parsed = JSON.parse(artifact.content) as Record<string, unknown>;
      finalResponse = typeof parsed.finalResponse === 'string' ? parsed.finalResponse : null;
    } catch { finalResponse = null; }
  }
  const verdict = parseReviewerVerdict(finalResponse);
  const approved = verdict ? verdict.approved : null;
  const writerTaskIds = children.filter((c) => c.type !== 'PIPELINE' && c.agentRole === WRITER_ROLE).map((c) => c.id);
  const base = { reviewerExecutionId: execution.id, freshness, approved, writerTaskIds };
  // Precedence: a stale or unknown verdict forces before its content is read as a release.
  if (freshness === 'different') return { reason: 'verdict-stale', ...base };
  if (freshness === 'unknown') return { reason: 'verdict-freshness-unknown', ...base };
  if (!verdict) return { reason: 'verdict-unparseable', ...base };
  if (!verdict.approved) return { reason: 'verdict-not-approved', ...base };
  return { reason: null, ...base };
}

/**
 * REPORT GATE v2, condition 8 (PATH-QUOTE-FIDELITY). The Writer execution the gate's reviewer JUDGED — named by the reviewer
 * execution's chained record, among the stage's Writer tasks (exactly one, else absent) — and its stored `markedStringQuotes` stamp.
 * Facts only: the stamp is read, never recomputed. Throws only on a database error (the caller: `could-not-check`).
 */
export async function readJudgedWriterQuoteFact(db: ReportGateDb, reviewerExecutionId: string, writerTaskIds: readonly string[]): Promise<{
  reason: 'quote-not-as-returned' | 'quote-fact-absent' | null; quoteMismatches: number | null; writerExecutionId: string | null;
}> {
  const absent = { reason: 'quote-fact-absent' as const, quoteMismatches: null, writerExecutionId: null };
  const row = await db.agentExecution.findUnique({ where: { id: reviewerExecutionId }, select: { context: true, config: true } });
  if (!row) return absent;
  const { record } = readChainedRecord(row);
  if (record?.status !== 'chained') return absent;
  const judged = writerTaskIds.filter((id) => typeof record.ids[id] === 'string' && record.ids[id]);
  if (judged.length !== 1) return absent;
  const writerExecutionId = record.ids[judged[0]];
  const art = await db.agentArtifact.findFirst({ where: { executionId: writerExecutionId, name: 'result.json' }, orderBy: { createdAt: 'desc' }, select: { content: true } });
  let stamp: unknown;
  try { stamp = art?.content ? (JSON.parse(art.content) as Record<string, unknown>)[MARKED_STRING_QUOTES_KEY] : undefined; } catch { stamp = undefined; }
  const reading = quoteFactReading(stamp);
  if (reading.state === 'clean') return { reason: null, quoteMismatches: 0, writerExecutionId };
  if (reading.state === 'mismatch') return { reason: 'quote-not-as-returned', quoteMismatches: reading.mismatches, writerExecutionId };
  return { ...absent, writerExecutionId };
}

/**
 * Mutates `pendingMerge.qualityGate` in place (replacing a non-object value on a report root). The caller invokes it whenever the
 * merge carries the `qualityGate` KEY (C1). No-op (beyond deleting an inbound `reportGate`) off report roots. Never throws.
 */
export async function applyReportGateCarrier(
  db: ReportGateDb,
  task: RootTask | null | undefined,
  pendingMerge: Record<string, unknown>,
  logger: LoggerLike,
): Promise<{ applied: boolean; forced: boolean; reason: ReportGateReason | null }> {
  const raw = pendingMerge?.qualityGate;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'reportGate' in (raw as object)) {
    delete (raw as Record<string, unknown>).reportGate; // the carrier is the only writer
    logger.warn({ taskId: task?.id ?? null, securityEvent: true }, 'report gate carrier: an inbound qualityGate.reportGate was deleted (platform-only key)');
  }
  if (!pendingMerge || !('qualityGate' in pendingMerge) || !isReportGateTask(task)) return { applied: false, forced: false, reason: null };

  // C1: normalise the written value. A non-object keeps nothing; an object keeps its keys.
  const isObj = !!raw && typeof raw === 'object' && !Array.isArray(raw);
  const qg: Record<string, unknown> = isObj ? (raw as Record<string, unknown>) : {};
  if (!isObj) pendingMerge.qualityGate = qg;
  const inbound = isObj ? qg.outcome : raw;
  const closed = closedOutcome(isObj ? qg.outcome : raw);
  const stamp: ReportGateStamp = { version: REPORT_GATE_VERSION, agentOutcome: closed.word, ...(closed.chars !== undefined ? { agentOutcomeChars: closed.chars } : {}),
    forced: false, reason: null, reviewerExecutionId: null, freshness: null, reviewerApproved: null };
  const outcomeKnown = isObj && typeof inbound === 'string' && GATE_OUTCOMES.includes(inbound);

  let reason: ReportGateReason | null = null;
  if (!outcomeKnown) {
    // Absent = nothing written (null / undefined, or an object without `outcome`); anything else is unrecognised — including a bare
    // string `qualityGate: "approved"`, which is not the object the gate is.
    reason = inbound === undefined || inbound === null ? 'outcome-absent' : 'outcome-unrecognised';
  } else {
    const stageId = (task!.metadata as Record<string, unknown> | null)?.pipelineStageId;
    const incomingStage = pendingMerge.pipelineStageId;
    if (incomingStage !== undefined && incomingStage !== stageId) reason = 'stage-rebind';
    else if (typeof stageId !== 'string' || !stageId) reason = 'no-child-stage';
    else {
      try {
        const r = await readStageReviewerVerdict(db, stageId, task!);
        reason = r.reason; stamp.reviewerExecutionId = r.reviewerExecutionId; stamp.freshness = r.freshness; stamp.reviewerApproved = r.approved;
        // v2 condition 8 — tighten only: read only when an incoming `approved` passed the seven conditions.
        if (reason === null && inbound === 'approved' && r.reviewerExecutionId) {
          const q = await readJudgedWriterQuoteFact(db, r.reviewerExecutionId, r.writerTaskIds ?? []);
          stamp.quoteMismatches = q.quoteMismatches;
          reason = q.reason;
        }
      } catch (error) {
        reason = 'could-not-check';
        logger.warn({ taskId: task!.id ?? null, errorName: error instanceof Error ? error.name : typeof error },
          'report gate carrier: reading the reviewer verdict failed — an approved stamp is forced');
      }
    }
  }

  if (!outcomeKnown || inbound === 'approved') {
    if (reason !== null) {
      stamp.forced = true; stamp.reason = reason;
      qg.outcome = 'needs-revision';
      logger.warn({ taskId: task!.id ?? null, agentOutcome: stamp.agentOutcome, reason, reviewerExecutionId: stamp.reviewerExecutionId,
        freshness: stamp.freshness, reviewerApproved: stamp.reviewerApproved }, 'report gate carrier: FORCED needs-revision');
    }
  } else if (reason === null) {
    // A blocking stamp over a fresh, parser-read APPROVED: never changed (blocking is always allowed); recorded as a fact.
    stamp.agreement = 'stamp-blocks-approved-verdict';
    logger.info?.({ taskId: task!.id ?? null, agentOutcome: stamp.agentOutcome, reviewerExecutionId: stamp.reviewerExecutionId },
      'report gate carrier: a blocking stamp over a fresh APPROVED verdict — recorded, not changed');
  } else {
    stamp.reason = reason; // why the platform could not confirm an approval; nothing to force on a blocking stamp
  }
  qg.reportGate = stamp;
  return { applied: true, forced: stamp.forced, reason: stamp.reason };
}

/** SBPW lane 2: which role's source-data binding failed, and how — codes only (never a sha, never text). */
export type SourceDataBindingFailure = {
  role: 'root' | 'placement' | 'reviewer' | 'writer' | 'harvester';
  how: 'opt-in-unreadable' | 'opt-in-repeated' | 'opt-in-changed' | 'not-computed' | 'snapshot-missing' | 'absent' | 'not-carried' | 'sha-differs' | 'acquirer-differs'
    | 'rendered-absent' | 'rendered-differs' | 'not-found' | 'ambiguous';
};

export type ReleaseBindingDb = {
  agentExecution: { findUnique(args: any): Promise<any>; findMany(args: any): Promise<any[]> };
  agentArtifact: { findFirst(args: any): Promise<any> };
  /** SBPW lane 2: read only on an approved, otherwise-bound report root (the Writer's opt-in snapshot and the Harvester's role).
   *  REQUIRED: a caller without it could not tell an opted-in report from another, and the binding must never guess. */
  task: { findUnique(args: any): Promise<any>; findMany(args: any): Promise<any[]> };
};

/**
 * C3 — the release binding, read at the report.md banner. For an APPROVED report root: the released source execution must be the one the
 * gate's reviewer judged (its chained record names the source task with that execution id). Returns null when bound, else the reason
 * the banner must be added. Never throws (a read error is `could-not-check`, which adds the banner — fail closed).
 *
 * SBPW lane 2 (2026-12-16, owner decision 5 + R4) — `source-data-not-bound`, TIGHTEN-ONLY. Evaluated only after every check above has
 * passed, and only on an OPTED-IN report. S5 (sec-ops build review 2026-12-16): opt-in is decided from the ROOT BRIEF ONLY — the root's
 * stored description, read fresh by id, through `briefOptInCount` (the marker once ⇒ on; twice or more ⇒ on but broken ⇒ not bound,
 * fail closed). Never from the placement fact or a child's snapshot: a child whose snapshot capture failed would otherwise switch the
 * check off. R-a: a root whose brief does NOT carry the marker while a role of the chain holds a snapshot (the brief was edited after
 * capture) ⇒ not bound (`opt-in-changed`); no marker AND no snapshot in the chain ⇒ the true non-opted case, no check. On an opted-in root the
 * placed section must be `computed`; the Reviewer, the released Writer and the Harvester in the Writer's RECORDED chain must each hold
 * a VALID `sourceDataSnapshot` (else `snapshot-missing`), and must each carry BOTH:
 *   - the create-time stamp `context.sourceDataShown` — `shown`, with the placed `sectionSha256` and the placed Acquirer execution;
 *   - the belt `protocolInjection.sourceDataRendered` on its result.json — `shown`, with the same sha (observed on the prompt it sent).
 * Anything else ⇒ `source-data-not-bound` (the report is NOT RELEASED). A non-opted root never reads past the existing checks, so its
 * outcome cannot move. `onSourceDataFailure` receives the failing role and kind as codes, for the caller's log line.
 */
export async function reportReleaseBinding(
  db: ReleaseBindingDb,
  task: RootTask,
  gate: { outcome?: unknown; reportGate?: { reviewerExecutionId?: unknown } } | null,
  source: { taskId: string; executionId: string | null },
  opts: { sourceData?: SourceDataPlacementFact | null; onSourceDataFailure?: (f: SourceDataBindingFailure) => void } = {},
): Promise<'deliverable-not-reviewed' | 'no-gate-reviewer' | 'could-not-check' | 'source-data-not-bound' | null> {
  if (!gate || gate.outcome !== 'approved' || !isReportGateTask(task)) return null;
  const reviewerExecutionId = gate.reportGate?.reviewerExecutionId;
  if (typeof reviewerExecutionId !== 'string' || !reviewerExecutionId) return 'no-gate-reviewer';
  if (!source.executionId) return 'deliverable-not-reviewed';
  try {
    const row = await db.agentExecution.findUnique({ where: { id: reviewerExecutionId }, select: { taskId: true, context: true, config: true } });
    if (!row) return 'could-not-check';
    // Re-review N2: the stamped reviewer execution must still be its task's authoritative one (a later reviewer run replaces it).
    const { execution: current } = await selectAuthoritativeExecution(db as any, row.taskId, CHAIN_SELECTION_OPTIONS);
    if (!current || current.id !== reviewerExecutionId) return 'deliverable-not-reviewed';
    const { record } = readChainedRecord(row);
    if (!(record?.status === 'chained' && record.ids[source.taskId] === source.executionId)) return 'deliverable-not-reviewed';
    const failure = await sourceDataBindingFailure(db, task.id ?? null, opts.sourceData ?? null,
      { id: reviewerExecutionId, taskId: row.taskId, context: row.context }, source as { taskId: string; executionId: string });
    if (failure === 'could-not-check') return 'could-not-check';
    if (failure) { try { opts.onSourceDataFailure?.(failure); } catch { /* a log hook never decides */ } return 'source-data-not-bound'; }
    return null;
  } catch {
    return 'could-not-check';
  }
}

/** SBPW lane 2: null when bound or not opted in; a failure (codes) when not bound; 'could-not-check' when a needed read is impossible. */
async function sourceDataBindingFailure(db: ReleaseBindingDb, rootId: string | null, placed: SourceDataPlacementFact | null,
  reviewer: { id: string; taskId: string; context: unknown }, source: { taskId: string; executionId: string }): Promise<SourceDataBindingFailure | 'could-not-check' | null> {
  // S5: the ROOT brief alone decides opt-in. No root id ⇒ the binding cannot tell ⇒ fail closed (the persist always passes it).
  if (!rootId) return 'could-not-check';
  const root = await db.task.findUnique({ where: { id: rootId }, select: { description: true } });
  if (!root) return { role: 'root', how: 'opt-in-unreadable' };
  const marks = briefOptInCount(root.description);
  if (marks > 1) return { role: 'root', how: 'opt-in-repeated' };

  // The chain's role tasks. Read on EVERY approved report root (R-a): a root whose brief no longer carries the marker must still be
  // checked when any role took a snapshot under it — reading only the root would let an edit of the brief after capture switch the
  // binding off. Reads only; on a truly non-opted chain they decide nothing.
  const roleTasks = await db.task.findMany({ where: { id: { in: [reviewer.taskId, source.taskId] } }, select: { id: true, metadata: true } });
  const metaOf = (id: string) => roleTasks.find((t: { id: string }) => t.id === id)?.metadata;
  const writer = await db.agentExecution.findUnique({ where: { id: source.executionId }, select: { id: true, context: true, config: true } });
  // The Harvester is the one the released Writer was GIVEN (its recorded chain) — never a stage scan.
  const { record: writerRecord } = writer ? readChainedRecord(writer) : { record: null };
  const predTaskIds = writerRecord?.status === 'chained' ? Object.keys(writerRecord.ids) : [];
  const predTasks = predTaskIds.length
    ? await db.task.findMany({ where: { id: { in: predTaskIds } }, select: { id: true, agentRole: true, metadata: true } }) : [];
  const harvesterTasks = predTasks.filter((t: { agentRole?: string | null }) => t.agentRole === HARVESTER_ROLE);

  if (marks === 0) {
    // R-a (sec-ops residual, owner go 2026-12-16): no marker now, but a role holds a snapshot (any state — taken, invalid or unavailable)
    // ⇒ the brief's opt-in CHANGED after capture ⇒ not bound. No snapshot anywhere in the chain AND no marker ⇒ the true non-opted case.
    const held = (meta: unknown) => readSourceDataSnapshot(meta) !== null;
    const anySnapshot = held(metaOf(reviewer.taskId)) || held(metaOf(source.taskId))
      || harvesterTasks.some((t: { metadata?: unknown }) => held(t.metadata));
    return anySnapshot ? { role: 'root', how: 'opt-in-changed' } : null;
  }
  if (!placed || placed.placed !== 'computed' || typeof placed.sectionSha256 !== 'string') return { role: 'placement', how: 'not-computed' };
  if (!writer) return { role: 'writer', how: 'not-found' };
  if (harvesterTasks.length === 0) return { role: 'harvester', how: 'not-found' };
  if (harvesterTasks.length > 1) return { role: 'harvester', how: 'ambiguous' };
  const harvesterExecutionId = writerRecord && writerRecord.status === 'chained' ? writerRecord.ids[harvesterTasks[0].id] : undefined;
  const harvester = harvesterExecutionId
    ? await db.agentExecution.findUnique({ where: { id: harvesterExecutionId }, select: { id: true, context: true } }) : null;
  if (!harvester) return { role: 'harvester', how: 'not-found' };

  // S5: every role of an opted-in root holds a VALID snapshot (a failed capture leaves it absent; invalid / unavailable count as missing).
  const snapshotOk = (meta: unknown) => readSourceDataSnapshot(meta)?.ok === true;
  if (!snapshotOk(metaOf(reviewer.taskId))) return { role: 'reviewer', how: 'snapshot-missing' };
  if (!snapshotOk(metaOf(source.taskId))) return { role: 'writer', how: 'snapshot-missing' };
  if (!snapshotOk((harvesterTasks[0] as { metadata?: unknown }).metadata)) return { role: 'harvester', how: 'snapshot-missing' };

  const roles: Array<[SourceDataBindingFailure['role'], { id: string; context: unknown }]> = [
    ['reviewer', reviewer], ['writer', writer], ['harvester', harvester],
  ];
  for (const [role, exec] of roles) {
    const shown = (exec.context as { sourceDataShown?: SourceDataShown } | null)?.sourceDataShown;
    if (!shown || typeof shown !== 'object') return { role, how: 'absent' };
    if (shown.status !== 'shown') return { role, how: 'not-carried' };
    if (shown.sectionSha256 !== placed.sectionSha256) return { role, how: 'sha-differs' };
    if (shown.acquirerExecutionId !== placed.acquirerExecutionId) return { role, how: 'acquirer-differs' };
    // The belt: what the prompt this execution actually SENT carried (re-hashed from the emitted body at prompt build).
    const art = await db.agentArtifact.findFirst({ where: { executionId: exec.id, name: 'result.json' }, orderBy: { createdAt: 'desc' }, select: { content: true } });
    let rendered: { status?: unknown; sectionSha256?: unknown } | undefined;
    try {
      const parsed = art?.content ? JSON.parse(art.content) as { protocolInjection?: { sourceDataRendered?: { status?: unknown; sectionSha256?: unknown } } } : null;
      rendered = parsed?.protocolInjection?.sourceDataRendered;
    } catch { rendered = undefined; }
    if (!rendered || typeof rendered !== 'object') return { role, how: 'rendered-absent' };
    if (rendered.status !== 'shown' || rendered.sectionSha256 !== placed.sectionSha256) return { role, how: 'rendered-differs' };
  }
  return null;
}
