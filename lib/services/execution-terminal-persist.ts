/**
 * Execution Terminal Persist — the ONE implementation of the terminal transactions
 * (convergence Phase 4b, 2026-07-05)
 *
 * Both agent execution paths end a run by persisting a terminal state:
 *   - Engine path:  lib/services/agentExecutionEngine.ts (MCP/API/polling triggers)
 *   - Stream path:  app/api/pov/agent/execute/stream/route.ts (GUI/SSE triggers)
 *
 * Pre-Phase-4b each path carried its own ~250-line terminal transaction (SUCCESS
 * and FAILURE), inline-mirrored — the last large duplicate of the dual-execution-path
 * drift class (see divergence-manifest.md Part C rows I-3/I-6/I-7/I-9/M11/M13/M14).
 * This module is the single source of truth; the paths are callers.
 *
 * Design (Phase-4 panel, ~90% → ~94% post-edit; phase-4-confidence-assessment.md):
 *
 *  - In-tx statements run on a `Prisma.TransactionClient` passed IN (`runTerminal*Tx`);
 *    the `persistTerminal*` wrappers own the `$transaction` + the post-commit tail
 *    (reactors, auto-comment). Never reference the global prisma inside tx bodies —
 *    the known "prisma-inside-tx" bug class (db-manager).
 *  - Canonical statement order (I-7): status-first exec-update (stream's order), then
 *    report-md decision/extraction + artifact writes, pointer substitution,
 *    `createdArtifacts` findMany AFTER substitution, PRUNE after the exec-update
 *    (current row must be in the keep-set), fresh in-tx task-type read (engine's),
 *    tasks row LAST (deadlock-safe).
 *  - CAS failure persist (Phase 4a, MUST survive): FAILED is flipped via
 *    `updateMany where status IN (PENDING, RUNNING)` gated on `flipped.count`; a
 *    count of 0 means the row is already terminal — no task flip, no error.json,
 *    no clobber. `persisted: false` tells the adapter its failure tail is moot.
 *  - Reactors + PRUNE are TRANSITIONAL PARAMETERS preserving today's behavior
 *    byte-identically (engine: fireReactors+prune ON; stream: both OFF). The flips
 *    are separate Steve-gated phases (implementation-plan.md §Flip 1/Flip 2) —
 *    do NOT turn them on here. Reactor policy when enabled: success fires BOTH
 *    (retrigger + ready-dependents), failure fires retrigger ONLY, both post-commit
 *    fire-and-forget via fire-time dynamic import.
 *  - Timing facts (I-6, Protocol-10): ONE derivation from row timestamps —
 *    `queuedMs = startTime − createdAt`, `executionMs = endTime − (startTime ?? createdAt)`.
 *    Used for the auto-comment duration and error.json executionTimeMs; returned to
 *    adapters as facts.
 *  - error.json (I-3): ONE `buildErrorJson()` shape union
 *    `{error, errorCategory?, source, taskId, taskTitle?, executionTimeMs?, timestamp}`;
 *    `source` is an adapter-supplied fact
 *    ('executeAgent' | 'stream' | 'safety-net' | 'mcp-dispatch').
 *    Verified 2026-07-05: zero in-tree readers of error.json fields by name.
 *  - agentRole (I-9): ONE `resolveAgentRole` — the engine's `determineAgentRole`
 *    chain lifted verbatim (config > template.defaultRole > task.agentRole >
 *    'AI Assistant'). The stream adopted this engine-canonical chain at Phase 4b
 *    (its old inline chain was a mis-mirror: body > task > template > 'custom').
 *  - G8 preserved: this module contains ZERO `agentExecution.create` and zero
 *    status-claim writes. Creation stays at the agent-execution-create.ts chokepoint;
 *    claiming stays in the adapters.
 *
 * Gate: scripts/test-terminal-persist-shape.ts (statement-set fixtures against a
 * tx-recording mock, captured from the inline code BEFORE the swap).
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '@/lib/errors';
import type { AccumulatedUsage } from '@/lib/agents/harness/agentic-tool-loop';
import { redactArtifactsForPersist, redactSecretsDeep } from '@/lib/agents/harness/redact-artifact-secrets';
import { getReportMdDecision } from './agentArtifactPolicy';
import { selectAuthoritativeExecution } from './execution-selection';
import { buildTokenUsageColumns, rollUpAndDeleteExecutions, sanitizeLLMForMarkdown, orderResultJsonForPersist } from './execution-artifacts';
import { appendReviewerWarningsSection, appendApplyBlockPlaceholderSection, appendHeldEditOutcomeSection } from './report-warnings-section';
import { placeProgramApplyGuideSection } from '@/lib/agents/harness/program-apply-guide';
import { precomputeDispositionPlacement, type DispositionPre } from '@/lib/agents/harness/disposition-placement-pre';
import { decidePlacement, type PlacementFact } from '@/lib/agents/harness/disposition-report';
import { selectExecutionsToDelete, PRUNE_ON_COMPLETE_RETENTION } from './execution-retention';
import { markForwardConeBlocked } from './mark-forward-cone';
import { sliceSurrogateSafe, stringifyWellFormed } from '@/lib/utils/surrogate-safe';
import { countUnsettledChildren, isProgramLeg, listFailedChildren } from './child-stage-settled';
import {
  buildFailedChildUnclosedFact, readRunScopedServices, renderFailedChildUnclosedComment,
  UPSTREAM_FAILED_CHILD_UNCLOSED, FAILED_CHILD_UNCLOSED_TERMINALIZED, FAILED_CHILD_UNCLOSED_CONE_PHRASE,
} from './failed-child-unclosed';
import { childTasksDispatchedBy, maybeSelfCheckLostWakeup } from './harness-dispatch-fact';
import { errorFacts, insertHeldPackageRows, type HeldCaptureBatch, type HeldPackageRefRow, type HeldRefWrite } from './held-bytes-store';
import { REPORT_MEASURES_ARTIFACT_NAME } from '@/lib/agents/harness/report-measures';
import { reportReleaseBinding } from '@/lib/agents/harness/report-gate-carrier';

// BC38: truncate artifact content to prevent database bloat (5MB per artifact).
// Formerly duplicated as an inline const in BOTH paths.
export const MAX_ARTIFACT_SIZE = 5 * 1024 * 1024; // exported for the tier-invariant test (Finding D)
const truncate = (s: string) =>
  s.length > MAX_ARTIFACT_SIZE ? sliceSurrogateSafe(s, MAX_ARTIFACT_SIZE) + '\n\n[TRUNCATED: exceeded 5MB limit]' : s;

export interface TerminalPersistLogger {
  info(data: Record<string, unknown>, msg: string): void;
  warn(data: Record<string, unknown>, msg: string): void;
  error(data: Record<string, unknown>, msg: string): void;
}

/**
 * I-9: the ONE agent-role resolution chain (engine-canonical — the engine's
 * `determineAgentRole` lifted verbatim). Both paths resolve the role they stamp
 * into result.json and the completion comment through this function.
 */
export function resolveAgentRole(
  configRole: string | null | undefined,
  templateDefaultRole: string | null | undefined,
  taskRole: string | null | undefined,
): string {
  // Priority: config.agentRole > agentTemplate.defaultRole > task.agentRole > default
  return configRole || templateDefaultRole || taskRole || 'AI Assistant';
}

/**
 * I-3: the ONE error.json content builder. Union shape
 * `{error, errorCategory?, source, taskId, taskTitle?, executionTimeMs?, timestamp}` —
 * optional fields drop out of the JSON when undefined. `source` is an
 * adapter-supplied FACT naming the persist site, never a verdict.
 */
export function buildErrorJson(input: {
  errorMessage: string;
  errorCode?: string;
  source: string;
  taskId: string;
  taskTitle?: string;
  executionTimeMs?: number;
  timestamp: Date;
  /** COMPLETE-THEN-FAIL (v2 §3.6, W2): the rescue outcome the core attached to the original error, transcribed
   *  verbatim. Present ONLY when the execution had completed its own PIPELINE SYNTHESIZE task (P2–P4 held). */
  postCompletionRescue?: unknown;
}): string {
  return stringifyWellFormed({
    error: input.errorMessage,
    errorCategory: input.errorCode || undefined,
    source: input.source,
    taskId: input.taskId,
    taskTitle: input.taskTitle,
    executionTimeMs: input.executionTimeMs,
    timestamp: input.timestamp.toISOString(),
    postCompletionRescue: input.postCompletionRescue ?? undefined,
  }, 2).json;
}

/**
 * COMPLETE-THEN-FAIL O4 (2026-10-05, DESIGN-v2 §5): the ONE task-side write of a terminated (FAILED) execution.
 *
 * On a COMPLETED task a terminated execution writes `executionStatus = NULL` (reaper parity — reaped-task-persist.ts
 * writes null on a COMPLETED task); on any other task it writes FAILED, exactly as before. "Stop writing FAILED"
 * implemented as SKIP-the-write would be wrong: the claim left the column at RUNNING/PENDING/READY, which on a terminal
 * task would read as running forever and refuse every later claim (DUPLICATE_ACTIVE_EXECUTION).
 *
 * The status predicate lives in the WHERE of two statements — never a read-then-branch — so the row lock decides: a
 * completion committing between a read and the write cannot recreate the mixed COMPLETED + FAILED state.
 * Callers: runTerminalFailureTx and the engine poller's safety net. The reapers keep their locked read-branch
 * (race-safe under FOR UPDATE) until phase 2 (O6); a parity pin holds the two to the same outcomes.
 */
export async function writeTerminatedExecutionTaskStatus(
  tx: Prisma.TransactionClient,
  taskId: string,
  now: Date,
): Promise<void> {
  await tx.task.updateMany({
    where: { id: taskId, status: { not: 'COMPLETED' } },
    data: { executionStatus: 'FAILED', updatedAt: now },
  });
  await tx.task.updateMany({
    where: { id: taskId, status: 'COMPLETED' },
    data: { executionStatus: null, updatedAt: now },
  });
}

/**
 * COMPLETE-THEN-FAIL (v2 §4): thrown INSIDE the anchored success tx so that every statement in it rolls back —
 * pipeline-index.json, report.md, PRUNE and the task write. Never returned early; artifacts are never written onto a
 * row someone else terminalized (they would be invisible to the selector). The core rethrows the ORIGINAL loop error.
 */
export class PostCompletionAnchorError extends AppError {
  declare code: 'POST_COMPLETION_CAS_MISS' | 'POST_COMPLETION_PREDICATE_MISMATCH';
  constructor(code: 'POST_COMPLETION_CAS_MISS' | 'POST_COMPLETION_PREDICATE_MISMATCH', message: string) {
    super(message, code);
  }
}

/** The fixed report.md body for an anchored run whose upstream extraction FAILED (v2 §3.2 step 5, BC-F-3): never the
 *  platform-authored finalResponse, which would otherwise become the customer-facing deliverable's body. */
export const ANCHORED_EXTRACTION_FALLBACK_BODY =
  '*No harness deliverable — the SYNTHESIZE run ended after task.complete; see postCompletionFailure in pipeline-index.json*';

/** I-6 fact pair — ONE derivation from row timestamps (Protocol-10 facts). */
function deriveTimingFacts(
  endTime: Date,
  startTime: Date | null | undefined,
  createdAt: Date | null | undefined,
): { queuedMs: number | null; executionMs: number | null } {
  const queuedMs = startTime && createdAt ? startTime.getTime() - createdAt.getTime() : null;
  const anchor = startTime ?? createdAt ?? null;
  const executionMs = anchor ? endTime.getTime() - anchor.getTime() : null;
  return { queuedMs, executionMs };
}

export interface TerminalTaskSnapshot {
  id: string;
  type: string | null | undefined;
  metadata: Prisma.JsonValue | null;
  povId: string | null;
  title: string;
}

export interface TerminalSuccessInput {
  /** DISPOSITIONS-AT-SOURCE X3: the placement's reads, done by `persistTerminalSuccess` BEFORE the transaction. Absent ⇒ none. */
  dispositionPre?: DispositionPre;
  executionId: string;
  task: TerminalTaskSnapshot;
  /** The FINAL deliverable — the loop's text, or the adopted form correction / #90 reflection that replaced it
   *  (execution-core's `finalResponse`) — report.md 'self' body + extraction fallback. */
  finalText: string;
  /** Caller-built via buildExecutionResultJson (supersession audit already mirrored in). */
  resultJson: Record<string, unknown>;
  /** Adapter-shaped execution.logs to persist (engine: canned 5-line; stream: rich narrative). */
  logs: string[];
  /** The single terminal timestamp (M11) — endTime, exec updatedAt, task updatedAt. */
  endTime: Date;
  executionCreatedAt: Date | null;
  executionStartTime: Date | null;
  /** Caller-owned accumulated usage; ONE buildTokenUsageColumns spread happens here. */
  usage: AccumulatedUsage | undefined;
  /** ONE serving-model evaluation at the persist call site from the final currentResponse. */
  servingModel: string | null;
  /** Keep-best self-supersession target (computeSelfSupersession pre-tx, caller-owned). */
  supersededById: string | null;
  /**
   * R4 Layer 2 (truncation-stall): TRUE iff this execution is a SYNTHESIZE that produced no
   * deliverable at max_tokens (R2 `TRUNCATED_NO_OUTPUT`) — i.e. `errorCategory ===
   * 'TRUNCATED_NO_OUTPUT' && resolvedMode === 'SYNTHESIZE'`, derived caller-side where both facts
   * are in hand (execution-core), so the tx makes no shape-assumptions on resultJson. Gates the
   * in-tx terminalization that marks a stalled PIPELINE leg FAILED (never COMPLETED) so the owning
   * program escalates instead of hanging IN_PROGRESS. Default false everywhere it isn't a stall.
   */
  truncationStalled: boolean;
  /** HARNESS_NO_OUTPUT Layer 2 (2026-07-17 panel + harness-specialist GO-WITH-CHANGES):
   *  quality-layer fact (PIPELINE empty pre-note deliverable OR dead-end CREATE shape).
   *  The tx conjoins it with fresh in-tx facts before terminalizing — see the branch. */
  harnessNoOutput: boolean;
  /** SYNTHESIZE dead-end (2026-09-14): `harnessNoOutput && resolvedMode === 'SYNTHESIZE'`, derived
   *  caller-side beside `truncationStalled`. The SECOND provable nothing-in-flight shape — see the
   *  HARNESS_NO_OUTPUT branch, whose ABSENT-link conjunct proves it only for a CREATE. */
  synthesizeDeadEnd: boolean;
  /** SYN-1 (2026-11-29, fold #9): `resultJson.resolvedMode === 'SYNTHESIZE'` — the ONE hoisted expression in
   *  execution-core that `truncationStalled` and `synthesizeDeadEnd` are also built from. It means "this run RESOLVED
   *  SYNTHESIZE", not "SYNTHESIZE finished". Required, so every constructor states it; the anchored caller passes
   *  `false` (its task is COMPLETED by construction). Gates the failed-child-unclosed branch. */
  resolvedSynthesize: boolean;
  /** resolveAgentRole output — the completion-comment Role line. */
  agentRole: string;
  confidenceScore: number | null;
  toolCallsTotal: number;
  toolCallsSucceeded: number;
  toolCallsFailed: number;
  commentUserId: string;
  /** TRANSITIONAL (Flip 2): PRUNE-ON-COMPLETE. Engine true / stream false — preserves today. */
  prune: boolean;
  /** TRANSITIONAL (Flip 1): post-commit reactors. Engine true / stream false — preserves today. */
  fireReactors: boolean;
  logger: TerminalPersistLogger;
  /**
   * COMPLETE-THEN-FAIL (DESIGN-v2 §4): the completion-anchored rescue. Absent/false on every normal persist, which
   * stays byte-identical. When true: the execution flip is a CAS (`status: RUNNING`), the rescue predicate is
   * re-asserted in-tx from the existing task read, an extraction failure gets the fixed fallback body, and any miss
   * throws PostCompletionAnchorError inside the tx so the whole tx rolls back.
   */
  anchored?: boolean;
  /** COMPLETE-THEN-FAIL (v2 §3.2 step 6): one extra line appended to the auto-comment naming postCompletionFailure. */
  autoCommentNote?: string | null;
  /**
   * PLATFORM-HELD-BYTES Stage A (2026-10-14): the shadow-capture rows, built and validated PRE-tx by
   * lib/services/held-bytes-capture.ts (the `supersededById` "computed pre-tx, caller-owned" precedent above). Absent,
   * or present with zero rows ⇒ the persist is byte-identical and issues ZERO new statements. Inserted inside
   * SAVEPOINT held_capture so a bad row costs the shadow measurement, never this SUCCESS (owner decision OA-19).
   */
  heldCaptures?: HeldCaptureBatch | null;
  /**
   * PLATFORM-HELD-BYTES Stage B V-5e: present ONLY for a variant-leg package batch (`kind: 'package'`, an Author with BASE /
   * CANDIDATE rows) or a variant-leg Harvester capture batch (`kind: 'capture'`). Built pre-tx by the core. The persist
   * serializes BOTH result.json variants and BOTH manifest variants BEFORE the savepoint, writes the rows inside exactly one
   * savepoint, then pushes the PICKED strings (`refWrite` = what the savepoint did). Absent ⇒ every byte and statement of
   * this persist is unchanged. The completion-anchored rescue never passes it (a variant Author/Harvester is never rescued —
   * `rescueOrRethrow` rethrows outside PIPELINE SYNTHESIZE).
   */
  heldVariant?: HeldVariantPersist | null;
  /**
   * Plan A (2026-12-09): the report-pipeline measurement record (lib/agents/harness/report-measures.ts), built pre-tx by
   * stampExecutionNets. Non-null ONLY for an artifact-synthesis execution; absent/null ⇒ this persist writes exactly the
   * artifacts it wrote before. Persisted as its OWN artifact `report-measures.json` (R10 deep walk), and LEFT OUT of
   * `createdArtifacts` — so it reaches no outputArtifacts list, no "Artifacts generated" count, no completion comment.
   */
  reportMeasures?: Record<string, unknown> | null;
}

export interface HeldVariantPersist {
  kind: 'package' | 'capture';
  /** The result.json keys that differ by refWrite (e.g. `{ editApplication }` / `{ heldBytes }`). */
  overlay: (refWrite: HeldRefWrite) => Record<string, unknown>;
  /** Manifests persisted beside result.json, one object per refWrite; built through R10's deep walk, then stringified. */
  manifests: Array<{ name: string; build: (refWrite: HeldRefWrite) => Record<string, unknown> }>;
  /** kind 'package': the BASE + CANDIDATE rows (validated pre-tx). */
  packageRows?: HeldPackageRefRow[];
}

/**
 * Stage B V-5e: THE result.json serializer — order → R10 (with report.md) → well-formed stringify → truncate. Extracted
 * verbatim from runTerminalSuccessTx so the variant pick serializes each candidate the same way; a non-variant batch's
 * output is byte-identical (the persist calls it once, exactly as before).
 */
export function serializeResultJsonArtifact(obj: Record<string, unknown>, reportMdContent: string | null) {
  const persistRedaction = redactArtifactsForPersist(orderResultJsonForPersist(obj), reportMdContent);
  const wellFormed = stringifyWellFormed(persistRedaction.resultJson, 2);
  return { persistRedaction, wellFormed, content: truncate(wellFormed.json) };
}

/** A manifest object → R10's deep walk (both arms; JSON-escaped secrets included) → stringify → truncate. */
export function serializeManifestArtifact(obj: Record<string, unknown>): { content: string; redactedCount: number } {
  const r = redactSecretsDeep(obj);
  return { content: truncate(JSON.stringify(r.value, null, 2)), redactedCount: r.redactedCount };
}

export interface TerminalSuccessTxResult {
  createdArtifacts: Array<{ id: string; name: string; type: string; createdAt: Date }>;
}

export interface TerminalSuccessResult extends TerminalSuccessTxResult {
  queuedMs: number | null;
  executionMs: number | null;
}

/**
 * The SUCCESS terminal transaction body. Runs on the caller's TransactionClient —
 * atomicity boundary unchanged (pattern #37: artifacts + execution status + task
 * status commit together; getReportMdDecision's SUCCESS-filter read depends on it).
 */
/**
 * Strip a model's own working-out from the FRONT of a deliverable.
 *
 * The deliverable contract mandates that a producer's response BEGIN at its first heading — the
 * producer itself quotes that instruction. So text before the first heading is contract-violating by
 * definition, and it lands in the customer-facing `report.md` verbatim.
 *
 * Observed twice, both on the program-synthesis producer, both reaching `report.md`:
 *   "Now I'll compose the final program-level deliverable. Based on the task description and the two
 *    chained pipeline outputs, I need to synthesize: 1. Pipeline 1 (network-provisioning)…"
 * and once with the instruction quoted inside its own violation ("I must begin at the first heading
 * with no preamble"). A customer opening the deliverable read an agent's planning notes first.
 *
 * SAFE BY CONSTRUCTION — nothing is lost. `report.md` is a DERIVED view; the complete finalResponse
 * remains in the source execution's `result.json`. That is what allows a deterministic strip here
 * rather than a heuristic one, and why the stripped text is recorded as a fact rather than discarded.
 *
 * CONSERVATIVE: never strips when there is no heading (a heading-less deliverable is all we have, and
 * removing it would destroy the artifact to enforce a formatting rule). Never strips when the heading
 * is already first — the common case costs one regex and no allocation.
 */
/**
 * DISPOSITIONS-AT-SOURCE (audit re-check): the upstream deliverable text exactly as the extraction below produces it — the same checks
 * (truncation marker, JSON, a non-empty finalResponse) and the same transforms (sanitize → strip preamble). The disposition pre-step runs
 * it BEFORE the transaction so its placement (parsed in a worker) applies to these very bytes; the transaction compares and reuses.
 */
/** The ONE transform both the transaction's extraction and the disposition pre-step apply (audit: never two copies). */
export function prepareUpstreamCandidate(candidate: string): { text: string; stripped: string | null } {
  return stripPreHeadingPreamble(sanitizeLLMForMarkdown(candidate));
}

export function extractUpstreamDeliverableText(content: string): string | null {
  if (content.endsWith('[TRUNCATED: exceeded 5MB limit]')) return null;
  try {
    const candidate = (JSON.parse(content) as { finalResponse?: unknown }).finalResponse;
    return typeof candidate === 'string' && candidate.length > 0 ? prepareUpstreamCandidate(candidate).text : null;
  } catch {
    return null;
  }
}

export function stripPreHeadingPreamble(text: string): { text: string; stripped: string | null } {
  if (!text) return { text, stripped: null };
  const m = /^#{1,6}[ \t]+\S/m.exec(text);
  if (!m || m.index === 0) return { text, stripped: null };          // no heading, or already clean
  const head = text.slice(0, m.index);
  if (!head.trim()) return { text: text.slice(m.index), stripped: null }; // leading whitespace only
  return { text: text.slice(m.index), stripped: head.trim() };
}

/**
 * PLATFORM-HELD-BYTES Stage A (2026-10-14, WI-6). Inside the SUCCESS transaction, so a ref or refusal exists only for an
 * execution whose SUCCESS committed (rows ⇔ SUCCESS — moving these pre-tx "for safety" would lose that). Bracketed by
 * SAVEPOINT held_capture: ANY error between SAVEPOINT and RELEASE rolls back to it and the transaction continues, so
 * capture can never fail a Harvester (owner decision OA-19; panel DB-3(c), proven on Prisma 6.19.3). That makes a lost
 * batch silent here — MI-13 🔴 9 is its witness. The warn carries name / code / metaCode only, never the message or
 * meta.message (a Postgres DETAIL prints the key values — panel SF-3, DB NEW-1). Stage B RE-DECIDED (V-5e): the savepoint
 * stays (a capture never fails a SUCCESS), and the outcome is RETURNED, so a variant Harvester's result.json says
 * `heldBytes.refWrite` truthfully; the package refs use their own savepoint (`insertHeldPackageRows`, held-bytes-store.ts).
 */
async function insertHeldCaptureRows(
  tx: Prisma.TransactionClient,
  batch: HeldCaptureBatch,
  logger: TerminalPersistLogger,
  executionId: string,
): Promise<HeldRefWrite> {
  await tx.$executeRaw`SAVEPOINT held_capture`;
  try {
    if (batch.refs.length > 0) await tx.heldFileRef.createMany({ data: batch.refs });
    if (batch.refusals.length > 0) {
      await tx.heldCaptureRefusal.createMany({
        data: batch.refusals as unknown as Prisma.HeldCaptureRefusalCreateManyInput[],
      });
    }
    await tx.$executeRaw`RELEASE SAVEPOINT held_capture`;
    return 'committed';
  } catch (err) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT held_capture`;
    logger.warn(
      { executionId, ...errorFacts(err), refs: batch.refs.length, refusals: batch.refusals.length },
      'held-bytes: shadow capture rows rolled back to savepoint (the SUCCESS persist continues)',
    );
    return 'rolled-back';
  }
}

export async function runTerminalSuccessTx(
  tx: Prisma.TransactionClient,
  input: TerminalSuccessInput,
): Promise<TerminalSuccessTxResult> {
  const { executionId, task, finalText, logs, endTime, usage, servingModel, supersededById, logger } = input;

  const successExecData = {
    status: 'SUCCESS' as const,
    endTime,
    logs,
    updatedAt: endTime,
    // token-usage-persistence: structured token facts + serving model, via the shared
    // dual-path builder. Zero new statements — same tx update.
    ...buildTokenUsageColumns(usage, servingModel),
    // keep-best: self-mark (Adj #1) — the row is never observable as SUCCESS-and-unjudged.
    ...(supersededById ? { supersededById } : {}),
  };
  if (input.anchored) {
    // COMPLETE-THEN-FAIL (v2 §4): CAS. A user cancel, the periodic stale sweep or the startup reaper may have
    // terminalized this row while the rescue was being built; then nothing here may commit.
    const anchoredFlip = await tx.agentExecution.updateMany({
      where: { id: executionId, status: 'RUNNING' },
      data: successExecData,
    });
    if (anchoredFlip.count === 0) {
      throw new PostCompletionAnchorError('POST_COMPLETION_CAS_MISS',
        `anchored success persist: execution ${executionId} is no longer RUNNING — rolled back, nothing committed`);
    }
  } else {
    // Normal path: the unconditional update is a documented reliance (runtime-limits.ts — a falsely-reaped live run
    // is overwritten by its SUCCESS). Changing it is filed separately (COMPLETE-THEN-FAIL D2).
    await tx.agentExecution.update({
      where: { id: executionId },
      data: successExecData,
    });
  }

  // Artifact policy (lib/services/agentArtifactPolicy.ts, 2026-04-28):
  //  - JSON artifact: always produced. Name differs by task type:
  //      * PIPELINE (harness) → `pipeline-index.json`
  //      * non-PIPELINE        → `result.json`
  //  - report.md: per `getReportMdDecision()`:
  //      * leaf (no dependents, no suppress) → from own finalText
  //      * leaf with `metadata.suppressDefaultReportMd` → none
  //      * PIPELINE harness with `metadata.deliverableSourceTaskId` set
  //        AND source task has SUCCESS execution → extract source's
  //        finalResponse (Option A defense — gates on source SUCCESS so
  //        harness CREATE doesn't write a misleading report.md before
  //        the upstream Editor task has completed).
  // FRESHNESS CLASS: `task.metadata` is LIVE, not a snapshot.
  //
  // The `task` object in scope was fetched PRE-CLAIM — before this execution ran. Anything the
  // agent stamped DURING its run (`deliverableSourceTaskId`, `qualityGate`, `programReleasable`)
  // is absent from it. Read those from `freshMeta`, never from `task.metadata`.
  //
  // This is the fifth instance of one bug class — a live field read through a snapshot captured
  // before the writer ran (2026-06-06 stream `inputContext`; 2026-07-17 BC-T6-1; 2026-08-18 the
  // verdict banner ~150 lines below, which fetched this same row separately; 2026-09-15 the
  // protocol validator). Each was fixed in isolation because the class had no name. It has one
  // now: classify every metadata read as snapshot / live / immutable before you write it.
  //
  // One read serves both consumers below. `deliverableSourceTaskId` is written mid-run by ~30%
  // of SYNTHESIZE executions, so the decision itself needs the fresh value; it was previously
  // correct only because the Option-A source-SUCCESS gate happened to mask the stale read.
  const freshTask = await tx.task.findUnique({
    where: { id: task.id },
    select: { metadata: true },
  });
  const freshMeta = (freshTask?.metadata ?? null) as Record<string, unknown> | null;

  const decision = await getReportMdDecision(tx, {
    id: task.id,
    type: task.type,
    metadata: (freshTask?.metadata ?? task.metadata) as typeof task.metadata,
  });
  const jsonArtifactName = task.type === 'PIPELINE' ? 'pipeline-index.json' : 'result.json';

  let reportMdContent: string | null = null;
  let reportMdSource: { mode: 'self' | 'upstream'; sourceTaskId?: string; extractFailureReason?: string; preambleStripped?: number; reviewerWarnings?: 'not-stamped'; reviewerWarningsAppended?: number; applyBlockPlaceholderAppended?: number; heldEditOutcomeAppended?: number; applyGuideAppended?: boolean; applyGuideOmittedReason?: string; dispositionPlacement?: PlacementFact } | null = null;
  // The upstream source's own `applyBlockPlaceholder` stamp, read off the SAME parsed artifact the extraction reads
  // (no extra query inside the transaction). Undefined for a self-sourced report or a source that carries no stamp.
  let sourceApplyBlockPlaceholder: unknown = undefined;
  if (decision.produce) {
    if (decision.source === 'self') {
      // BC46/0.5d: sanitize freshly generated text — report.md renders in the same
      // GUI viewer regardless of creating path (stored-XSS surface).
      const selfRaw = finalText ? sanitizeLLMForMarkdown(finalText) : '*No response generated.*';
      const selfStrip = stripPreHeadingPreamble(selfRaw);
      reportMdContent = selfStrip.text;
      reportMdSource = { mode: 'self', ...(selfStrip.stripped ? { preambleStripped: selfStrip.stripped.length } : {}) };
      if (selfStrip.stripped) {
        logger.warn({ executionId, taskId: task.id, source: 'self',
          strippedChars: selfStrip.stripped.length, preview: selfStrip.stripped.slice(0, 160) },
          'Stripped pre-heading preamble from report.md — the deliverable contract requires starting at the first heading');
      }
    } else {
      // source === 'upstream' — fetch source task's finalResponse.
      //
      // Pattern #37 dependency: artifact-creation + execution.status update
      // are committed in a single transaction. The status='SUCCESS' filter
      // therefore cannot return a mid-write execution. Future readers: do
      // NOT unwire that atomicity without breaking this read.
      //
      // Transaction isolation: PostgreSQL READ COMMITTED is sufficient. The
      // source task's tx already committed before our SYNTHESIZE execution
      // fires (reactor fires fire-and-forget AFTER the last child commits).
      // Our findFirst reads already-committed data outside our own write set.
      //
      // POV-scoping (boundary-contract Q6): cross-tenant safety guard. If a
      // misbehaved harness in CREATE sets deliverableSourceTaskId to a task
      // in another POV, the povId guard prevents cross-tenant content leak.
      const thisPovId = task.povId;
      // keep-best C4/C5 adoption (2026-07-04): select the AUTHORITATIVE execution
      // first via the shared selector (supersession filter + R8 empty floor +
      // createdAt ordering), THEN read its artifact. povId guard preserved.
      let sourceArtifact: { content: string; executionId: string } | null = null;
      const sourceTaskInPov = await tx.task.findFirst({
        where: { id: decision.sourceTaskId, povId: thisPovId },
        select: { id: true },
      });
      if (sourceTaskInPov) {
        const { execution: authoritativeSource } = await selectAuthoritativeExecution(
          tx, decision.sourceTaskId, { requireNonEmptyArtifact: true });
        if (authoritativeSource) {
          sourceArtifact = await tx.agentArtifact.findFirst({
            where: { executionId: authoritativeSource.id, name: 'result.json' },
            orderBy: { createdAt: 'desc' },
            select: { content: true, executionId: true },
          });
        }
      }

      let extracted: string | null = null;
      let extractedPreambleChars = 0;
      let extractFailureReason: string | null = null;

      if (sourceArtifact) {
        if (sourceArtifact.content.endsWith('[TRUNCATED: exceeded 5MB limit]')) {
          logger.warn({
            executionId,
            sourceTaskId: decision.sourceTaskId,
            sourceExecutionId: sourceArtifact.executionId,
            sourceContentLength: sourceArtifact.content.length,
          }, 'Upstream source result.json was truncated at write time; report.md extraction unreliable');
          extractFailureReason = 'upstream_truncated';
        } else {
          try {
            const sourceJson = JSON.parse(sourceArtifact.content);
            sourceApplyBlockPlaceholder = sourceJson.applyBlockPlaceholder;
            const candidate = sourceJson.finalResponse;
            if (typeof candidate === 'string' && candidate.length > 0) {
              // SEC-UPSTREAM-REPORT-UNSANITISED (2026-10-31): sanitised HERE, for parity with the self branch. A leg's
              // source child (Author / producer / requirements author) has a dependent, so its own report.md decision is
              // produce:false and its finalResponse never passed sanitizeLLMForMarkdown (WARNINGS-INVISIBLE panel AE F7 /
              // MA F2). Measured before applying (X26 once rewrote valid config): 0 of 509 stored harness report.md bodies
              // contain anything this sanitiser changes (<script>, <iframe>, an event handler inside a tag).
              const upStrip = prepareUpstreamCandidate(candidate);
              extractedPreambleChars = upStrip.stripped ? upStrip.stripped.length : 0;
              extracted = upStrip.text;
              if (upStrip.stripped) {
                logger.warn({
                  executionId, sourceTaskId: decision.sourceTaskId,
                  sourceExecutionId: sourceArtifact.executionId,
                  strippedChars: upStrip.stripped.length,
                  preview: upStrip.stripped.slice(0, 160),
                }, 'Stripped pre-heading preamble from upstream deliverable — observed twice on the program-synthesis producer, reaching the customer-facing report.md');
              }
              if (candidate.length < 100) {
                logger.warn({
                  executionId,
                  sourceTaskId: decision.sourceTaskId,
                  sourceExecutionId: sourceArtifact.executionId,
                  sourceContentLength: candidate.length,
                }, 'Upstream finalResponse is suspiciously short (<100 chars) — possible empty/error response slipped through SUCCESS');
              } else {
                logger.info({
                  executionId,
                  sourceTaskId: decision.sourceTaskId,
                  sourceExecutionId: sourceArtifact.executionId,
                  sourceContentLength: candidate.length,
                }, 'Extracted upstream finalResponse for harness report.md');
              }
            } else {
              logger.warn({
                executionId,
                sourceTaskId: decision.sourceTaskId,
                sourceExecutionId: sourceArtifact.executionId,
                candidateType: typeof candidate,
                isNull: candidate === null,
              }, 'Upstream source result.json finalResponse is not a non-empty string; falling back to error-header report.md');
              extractFailureReason = 'finalresponse_not_string';
            }
          } catch (err) {
            logger.warn({
              executionId,
              sourceTaskId: decision.sourceTaskId,
              sourceExecutionId: sourceArtifact.executionId,
              err,
            }, 'Failed to parse upstream source result.json for report.md extraction; falling back to error-header report.md');
            extractFailureReason = 'parse_error';
          }
        }
      } else {
        logger.warn({
          executionId,
          sourceTaskId: decision.sourceTaskId,
          thisPovId,
        }, 'No upstream source artifact found for report.md extraction (source not SUCCESS, or cross-POV mismatch); falling back to error-header report.md');
        extractFailureReason = 'no_source_artifact';
      }

      // Hoisted single-write semantics: every non-success path funnels here.
      // On extraction failure, prepend an error header so the customer
      // immediately sees the failure indicator instead of reading
      // misleading content.
      // DISPOSITIONS-AT-SOURCE (2026-12-13): the platform's own three sections, ONLY when the deliverable's source task (a report
      // pipeline's Writer) carries a disposition spec snapshot — every other report.md is byte-identical. Same bytes the Writer and
      // Reviewer were shown (sectionsFromFact), walked from the source's AUTHORITATIVE execution through the recorded chain.
      // X3/X4 (code review): the reads ran BEFORE this transaction (disposition-placement-pre.ts); here only the pure strip-and-place.
      // When the source carries a spec, the sections are ALWAYS placed — computed, or saying why they could not be attached — and the
      // Writer's own sections under the reserved headings are removed either way (sec-ops F3(i)). The outcome is a stored fact.
      let dispositionPlacement: PlacementFact | null = null;
      if (extracted) {
        const d = decidePlacement(extracted, input.dispositionPre, decision.sourceTaskId, sourceArtifact?.executionId ?? null);
        if (d) {
          extracted = d.text;
          dispositionPlacement = d.fact;
          logger.info({ executionId, sourceTaskId: decision.sourceTaskId, ...d.fact, errorCode: 'DISPOSITION_SECTIONS_PLACED' },
            'platform disposition sections: placement decided');
          if (d.fact.position === 'parse-guarded' || d.fact.position === 'parse-failed' || d.fact.position === 'parse-timeout' || d.fact.position === 'source-changed-top' || (d.fact.lookalikes ?? 0) > 0) {
            logger.warn({ executionId, sourceTaskId: decision.sourceTaskId, position: d.fact.position, lookalikes: d.fact.lookalikes ?? 0,
              securityEvent: true, errorCode: 'DISPOSITION_SECTIONS_SUSPICIOUS_DRAFT' },
              'the draft was outside the parse guard, failed to parse, or carried look-alike reserved headings — sections placed at the top');
          }
          if ((d.fact.reservedLeft ?? 0) > 0) {
            logger.warn({ executionId, sourceTaskId: decision.sourceTaskId, reservedLeft: d.fact.reservedLeft, securityEvent: true,
              errorCode: 'DISPOSITION_SECTIONS_RESERVED_LEFT' }, 'a platform-reserved heading survived placement in report.md');
          }
          if (d.fact.removed > 0) {
            logger.warn({ executionId, sourceTaskId: decision.sourceTaskId, removed: d.fact.removed, securityEvent: true,
              errorCode: 'DISPOSITION_SECTIONS_WRITER_REMOVED' }, 'the draft wrote under a platform-reserved heading — removed from report.md');
          }
          // SBPW v1: an agent's own "Source totals" / "SOURCE BLOCK" section on an opted-in report is removed (the platform writes it);
          // a look-alike heading is a security event (the DAS shape). Counts only, never text.
          if (d.fact.sourceData && (d.fact.sourceData.removed > 0 || d.fact.sourceData.lookalikes > 0)) {
            logger.warn({ executionId, sourceTaskId: decision.sourceTaskId, removed: d.fact.sourceData.removed, lookalikes: d.fact.sourceData.lookalikes,
              securityEvent: d.fact.sourceData.lookalikes > 0, errorCode: 'SOURCE_DATA_SECTION_AGENT_COPY_REMOVED' },
              'an agent source section was removed from report.md — the platform writes it');
          }
        }
      }
      if (extracted) {
        // ── VERDICT BANNER (2026-08-18) — FACT TRANSCRIPTION, NOT A DECISION ─────────────────
        // A needs-revision/escalated pipeline still produces its composed draft as report.md,
        // and before this banner NOTHING in that document said the run was refused — the verdict
        // lived on every surface EXCEPT the one a human forwards (metadata.qualityGate,
        // pipeline-index.json, the final comment). A recipient of the bare file had no way to
        // know it was an unreleased draft (found live 2026-08-17: a blocked program's report.md
        // read as an approved-looking plan built around a rejected /29). The banner TRANSCRIBES
        // the already-stamped facts onto the artifact — it commands nothing, adds no decision
        // point, and never uses imperative language (Steve's ruling, 2026-08-18: decisions few,
        // explicit and audited; facts on every surface the artifact travels). A future audited
        // release-waiver feature would be transcribed here the same way.
        //
        // Reads `freshMeta` — the hoisted live-class read taken above. `qualityGate` is stamped
        // by the harness DURING this run, so the pre-claim `task.metadata` would miss this run's
        // verdict. (Until 2026-09-16 this site did its own `findUnique` for exactly that reason,
        // ~150 lines below a sibling read of the same row that was stale for want of the same
        // insight. One read now serves both; see the freshness-class note at the hoist.)
        const gate = (freshMeta?.qualityGate ?? null) as { outcome?: string; reportGate?: { reviewerExecutionId?: unknown } } | null;
        const releasable = freshMeta?.programReleasable;
        // REPORT-GATE C3 (P0 sec-ops review B3): on a report root, an `approved` stands for THIS document only when the released source
        // execution is the one the gate's reviewer judged. `deliverableSourceTaskId` is harness-written and can change after the stamp, so
        // the binding is read here, at the moment the document is made. Unbound ⇒ the banner, with the reason (fail closed).
        // SBPW lane 2: the placed source-data section (opted-in reports only) is bound to what each role was shown — tighten-only.
        const releaseBinding = await reportReleaseBinding(tx, { id: task.id, type: task.type, title: (task as { title?: string | null }).title ?? null,
          metadata: freshMeta }, gate, { taskId: decision.sourceTaskId, executionId: sourceArtifact?.executionId ?? null }, {
          sourceData: dispositionPlacement?.sourceData ?? null,
          onSourceDataFailure: (f) => logger.warn({ executionId, taskId: task.id, sourceTaskId: decision.sourceTaskId, role: f.role, how: f.how,
            errorCode: 'SOURCE_DATA_NOT_BOUND' }, 'report gate: the placed source data is not what every role was shown — NOT-RELEASED banner'),
        });
        if ((gate?.outcome && gate.outcome !== 'approved') || releaseBinding) {
          const releasableClause = releasable !== undefined ? ` · \`programReleasable: ${String(releasable)}\`` : '';
          const gateWords = releaseBinding
            ? `approved, but this document is not the draft the reviewer judged (\`${releaseBinding}\`)`
            : gate?.outcome;
          if (releaseBinding) {
            logger.warn({ executionId, taskId: task.id, sourceTaskId: decision.sourceTaskId, releaseBinding },
              'report gate: approved report not bound to its reviewed draft — NOT-RELEASED banner added');
          }
          extracted =
            `> ⚠ **NOT RELEASED — quality gate: ${gateWords}**${releasableClause}\n` +
            `> This document is the composed draft deliverable exactly as produced; the run's release ` +
            `gate did not clear it. The verdict and its blocking reasons are stamped on the pipeline ` +
            `task (quality-gate metadata and final comment).\n\n` +
            extracted;
          logger.info({ executionId, outcome: gate?.outcome ?? null, releaseBinding, releasable: releasable ?? null },
            'report.md verdict banner prepended (non-approved quality gate)');
        }
        reportMdContent = extracted;
        reportMdSource = { mode: 'upstream', sourceTaskId: decision.sourceTaskId, ...(dispositionPlacement ? { dispositionPlacement } : {}),
          ...(extractedPreambleChars ? { preambleStripped: extractedPreambleChars } : {}) };
      } else {
        const errorHeader = `# ⚠️ Report Extraction Failed\n\nThe pipeline harness was configured to extract its customer deliverable from task \`${decision.sourceTaskId}\`, but extraction failed: \`${extractFailureReason}\`.\n\n**Recovery**: Fetch the source task's result.json directly via \`fetch(id: "artifact-<source result.json id>")\`.\n\n---\n\n`;
        // 0.5d: fallback body is freshly generated text — sanitize. COMPLETE-THEN-FAIL (v2 §3.2 step 5): an anchored
        // run's finalText is PLATFORM-authored and must never become the deliverable body — a fixed line instead.
        const fallbackBody = input.anchored
          ? ANCHORED_EXTRACTION_FALLBACK_BODY
          : (finalText ? sanitizeLLMForMarkdown(finalText) : '*No response generated.*');
        reportMdContent = errorHeader + fallbackBody;
        reportMdSource = {
          mode: 'upstream',
          sourceTaskId: decision.sourceTaskId,
          extractFailureReason: extractFailureReason || 'unknown',
        };
        logger.error({
          executionId,
          sourceTaskId: decision.sourceTaskId,
          extractFailureReason,
        }, 'Customer-facing report.md extraction failed; produced error-header report.md instead. Customer pointer will land but content is degraded.');
      }

      // ── REVIEWER WARNINGS SECTION (WARNINGS-INVISIBLE, 2026-10-08; SYNTHESIS v0.3 P3, O1/O2) ──────────────────
      // Rendered from the `reviewerWarnings` leg-synthesize STAMP already on resultJson (stamped pre-tx by
      // stampExecutionNets, which the core and the rescue share) — never by reading a reviewer here. Both arms (an
      // extraction-failure report is the one a human reads closely — R3). No lines / out of scope ⇒ the report is
      // byte-identical. Appended BEFORE R10 below, so redaction covers it. Facts only, commands nothing (the banner
      // ruling above). A report.md produced without the stamp (a non-SYNTHESIZE execution) records `not-stamped`.
      // APPLY-GUIDE-FIRST (2026-12-07, owner): on a PROGRAM ROOT (⇔ the `programApplyGuide` stamp is present — NOT_STAMPED on every
      // other task) this section moves to the very END of the report, after the narrative and every other platform section: it is
      // audit detail, and the apply guide now opens the report. Every other report keeps this exact placement, byte-identical.
      const guideFact = (input.resultJson as Record<string, unknown>).programApplyGuide;
      const warningsLast = guideFact !== undefined;
      const appendWarnings = () => {
        if (reportMdContent === null || !reportMdSource) return;
        const rwFact = (input.resultJson as Record<string, unknown>).reviewerWarnings;
        if (rwFact === undefined) {
          reportMdSource = { ...reportMdSource, reviewerWarnings: 'not-stamped' };
        } else {
          const { content, appended } = appendReviewerWarningsSection(reportMdContent, rwFact);
          if (appended > 0) {
            reportMdContent = content;
            reportMdSource = { ...reportMdSource, reviewerWarningsAppended: appended };
          }
        }
      };
      if (!warningsLast) appendWarnings();

      // ── PLATFORM WARNINGS SECTION (PLACEHOLDER-APPLIES-AS-LITERAL interim guard, 2026-10-13; owner decision (a)) ───
      // Rendered from the deliverable SOURCE's own `applyBlockPlaceholder` stamp (the Author leaf), captured from the
      // artifact the extraction above already parsed — and only on an extracted body (an error-header report carries
      // no package). No hit ⇒ the report is byte-identical. Appended BEFORE R10 below. Facts only, gates nothing.
      if (extracted && reportMdContent !== null && reportMdSource && decision.sourceTaskId) {
        const { content, appended } = appendApplyBlockPlaceholderSection(
          reportMdContent, sourceApplyBlockPlaceholder, decision.sourceTaskId);
        if (appended > 0) {
          reportMdContent = content;
          reportMdSource = { ...reportMdSource, applyBlockPlaceholderAppended: appended };
        }
      }

      // ── PLATFORM OUTCOME LINE (PLATFORM-HELD-BYTES Stage B V-9, PC S-18 / v4 N-20) ─────────────────────────────────────
      // Present IFF the fail-closed carrier forced this leg's approval (`qualityGate.heldEdit.forced` in the FRESH metadata —
      // stamped by the harness during this run). Every other report is byte-identical. Appended BEFORE R10 below.
      if (reportMdContent !== null && reportMdSource) {
        const { content, appended } = appendHeldEditOutcomeSection(
          reportMdContent, (freshMeta?.qualityGate as Record<string, unknown> | undefined)?.heldEdit);
        if (appended > 0) {
          reportMdContent = content;
          reportMdSource = { ...reportMdSource, heldEditOutcomeAppended: appended };
        }
      }

      // ── HOW TO UNDERSTAND AND APPLY THIS CHANGE (REPORT-HOW-TO-APPLY, owner-reshaped 2026-12-06; APPLY-GUIDE-FIRST 2026-12-07) ────
      // A PROGRAM ROOT only: rendered from the `programApplyGuide` stamp (stamped pre-tx by stampExecutionNets, NOT_STAMPED on every
      // other task) — never by reading a leg, a gate or a held ref here. No stamp ⇒ nothing is recorded and every leg / leaf report is
      // byte-identical. Facts only (the 2026-08-18 banner ruling): the section names the leg reports, the held file + commit and who
      // released each gate; it never restates a leg. No agent reads the root's report.md after this save. PLACED AT THE TOP (after
      // the verdict banner and the H1 title, before the narrative) since 2026-12-07; the key keeps its name `applyGuideAppended` so
      // the stored series does not fork. BEFORE R10 below. NEVER THROWS INTO THE SAVE: any error omits the section and logs.
      if (reportMdContent !== null && reportMdSource && guideFact !== undefined) {
        try {
          const { content, placed } = placeProgramApplyGuideSection(reportMdContent, guideFact,
            { qualityGateOutcome: (freshMeta?.qualityGate as Record<string, unknown> | undefined)?.outcome });
          if (placed) reportMdContent = content;
          const why = (guideFact as Record<string, unknown> | null)?.reason;
          reportMdSource = { ...reportMdSource, applyGuideAppended: placed,
            ...(placed ? {} : { applyGuideOmittedReason: typeof why === 'string' ? why : 'unreadable-fact' }) };
        } catch (err) {
          logger.warn({ executionId, err }, 'program apply guide render failed; report.md saved without the section');
          reportMdSource = { ...reportMdSource, applyGuideAppended: false, applyGuideOmittedReason: 'render-error' };
        }
      }
      // Program root: the reviewer warnings go last (see the REVIEWER WARNINGS block above).
      if (warningsLast) appendWarnings();
    }
  }

  const enrichedResultJson = reportMdSource
    ? { ...input.resultJson, reportMdSource }
    : input.resultJson;

  // WS2 (R10): coarse secret redaction of the persisted artifacts before write. This is THE
  // pAIchart-side control, DEFAULT-ON (Steve, 2026-08-28) — the helper disables only on an
  // explicit ARTIFACT_SECRET_REDACT_ENABLED='false'. It was "opt-in, default OFF" until that
  // flip and this comment said so for a day too long. Scope is PERSISTED artifacts only: the
  // live SSE stream and the in-flight finalResponse are narrower-audience and deliberately out
  // of scope, so this is not "no secret anywhere". The original enrichedResultJson is not
  // mutated. See redact-artifact-secrets.ts.
  // RWF C.3: every compact fact before the bulky payloads, including the ones appended after the builder
  // (net stamps, supersession, reportMdSource). See orderResultJsonForPersist.
  // Stage B V-5e: a variant batch serializes BOTH variants here (before its savepoint) and picks after it.
  const hv = input.heldVariant ?? null;
  const variants = hv
    ? {
        committed: serializeResultJsonArtifact({ ...enrichedResultJson, ...hv.overlay('committed') }, reportMdContent),
        'rolled-back': serializeResultJsonArtifact({ ...enrichedResultJson, ...hv.overlay('rolled-back') }, reportMdContent),
      }
    : null;
  const manifestVariants = hv
    ? hv.manifests.map((m) => ({ name: m.name, committed: serializeManifestArtifact(m.build('committed')), 'rolled-back': serializeManifestArtifact(m.build('rolled-back')) }))
    : [];
  let heldRefWrite: HeldRefWrite | null = null;
  if (hv?.kind === 'package') {
    heldRefWrite = await insertHeldPackageRows(tx, hv.packageRows ?? [], logger, executionId);
  } else if (hv?.kind === 'capture') {
    heldRefWrite = input.heldCaptures && (input.heldCaptures.refs.length > 0 || input.heldCaptures.refusals.length > 0)
      ? await insertHeldCaptureRows(tx, input.heldCaptures, logger, executionId)
      : 'committed';
  }
  const picked = variants ? variants[heldRefWrite ?? 'committed'] : serializeResultJsonArtifact(enrichedResultJson, reportMdContent);
  const persistRedaction = picked.persistRedaction;

  // X11 (2026-09-27): the JSON artifact is serialised with every string made well-formed. A lone UTF-16 surrogate
  // (a cut through an emoji — ours, or an external service's in a tool result) otherwise persists as a `\udXXX` escape
  // that Postgres rejects as jsonb, breaking every query that casts this row. Repair is U+FFFD; the count is logged.
  const wellFormed = picked.wellFormed;
  if (wellFormed.repaired > 0) {
    logger.warn(
      { executionId, taskId: task.id, artifact: jsonArtifactName, repairedStrings: wellFormed.repaired },
      'Persist: replaced lone UTF-16 surrogate(s) with U+FFFD before writing the JSON artifact'
    );
  }
  const artifactData: Array<{ executionId: string; name: string; type: string; content: string }> = [
    {
      executionId,
      name: jsonArtifactName,
      type: 'application/json',
      content: picked.content,
    },
  ];
  // Stage B V-5h: the picked manifest variants (hidden from agent.results; read by V-6 only).
  let manifestRedacted = 0;
  for (const m of manifestVariants) {
    const v = m[heldRefWrite ?? 'committed'];
    manifestRedacted += v.redactedCount;
    artifactData.push({ executionId, name: m.name, type: 'application/json', content: v.content });
  }
  if (reportMdContent !== null) {
    artifactData.push({
      executionId,
      name: 'report.md',
      type: 'text/markdown',
      content: truncate(persistRedaction.reportMd ?? reportMdContent),
    });
  }
  // Plan A (2026-12-09): the report-measures operator artifact — artifact-synthesis executions only (the record is null for
  // every other one). Never in agent.results (REPORT_MEASURE_ARTIFACTS), never in createdArtifacts (below).
  let measuresRedacted = 0;
  if (input.reportMeasures) {
    const m = serializeManifestArtifact(input.reportMeasures);
    measuresRedacted = m.redactedCount;
    artifactData.push({ executionId, name: REPORT_MEASURES_ARTIFACT_NAME, type: 'application/json', content: m.content });
  }
  // The held manifests' redaction count joins the one securityEvent line below (parcel A 2026-11-28: the two requirements
  // correction artifacts that also fed this accumulator were removed with the retired Author; the accumulator stays).
  let extraRedacted = 0;
  extraRedacted += manifestRedacted;
  extraRedacted += measuresRedacted;
  if (persistRedaction.redactedCount + extraRedacted > 0) {
    // Protocol-10 FACT (not a verdict): N matched token(s) redacted before persist.
    logger.warn(
      // R10 v8: the echo share and the echo literal overflow (counts only — never a value; sec-ops R10v8 B-1).
      { executionId, taskId: task.id, redactedCount: persistRedaction.redactedCount + extraRedacted,
        echoRedactedCount: persistRedaction.echoRedactedCount, echoOverflow: persistRedaction.echoOverflow, securityEvent: true },
      'R10 backstop: redacted matched token(s) from persisted artifact(s) before write'
    );
  }
  await tx.agentArtifact.createMany({ data: artifactData });

  // PLATFORM-HELD-BYTES Stage A (2026-10-14): shadow capture rows, only when the pre-tx batch has ≥ 1 row. A VARIANT-leg
  // Harvester's capture batch was already written above (before the artifacts — its heldBytes pick depends on it).
  if (hv?.kind !== 'capture' && input.heldCaptures && (input.heldCaptures.refs.length > 0 || input.heldCaptures.refusals.length > 0)) {
    await insertHeldCaptureRows(tx, input.heldCaptures, logger, executionId);
  }

  // Pointer substitution (2026-04-29): the harness can't know its own
  // report.md ID at SYNTHESIZE compose time (the artifact only exists
  // after this transaction commits). Phase C.3 protocol prose tells the
  // harness to write the placeholder token {{HARNESS_REPORT_MD_ID}} —
  // substitute the real ID here. Restricted to harness PIPELINE +
  // upstream-extraction case so the placeholder can't accidentally fire
  // for other tasks.
  if (
    task.type === 'PIPELINE' &&
    reportMdContent !== null &&
    decision.produce &&
    decision.source === 'upstream'
  ) {
    const PLACEHOLDER = '{{HARNESS_REPORT_MD_ID}}';
    const reportMdArtifact = await tx.agentArtifact.findFirst({
      where: { executionId, name: 'report.md' },
      select: { id: true },
    });
    const pipelineIndexArtifact = await tx.agentArtifact.findFirst({
      where: { executionId, name: 'pipeline-index.json' },
      select: { id: true, content: true },
    });

    if (
      reportMdArtifact &&
      pipelineIndexArtifact &&
      pipelineIndexArtifact.content.includes(PLACEHOLDER)
    ) {
      const replacements = pipelineIndexArtifact.content.split(PLACEHOLDER).length - 1;
      const substituted = pipelineIndexArtifact.content.split(PLACEHOLDER).join(reportMdArtifact.id);
      await tx.agentArtifact.update({
        where: { id: pipelineIndexArtifact.id },
        data: { content: substituted },
      });
      logger.info({
        executionId,
        pipelineIndexArtifactId: pipelineIndexArtifact.id,
        reportMdArtifactId: reportMdArtifact.id,
        replacements,
      }, 'Substituted harness report.md ID in pipeline-index.json deliverable pointer');
    }

    // 2026-07-15 (T2/T3 program runs, finding 5): the harness's SYNTHESIZE final COMMENT
    // carries the same placeholder ("📄 Final deliverable: fetch(id: \"artifact-{{…}}\")")
    // and was never substituted anywhere — the artifact branch above only rewrites
    // pipeline-index.json, so every pipeline's final comment shipped the literal token
    // (masked by the engine auto-completion comment carrying real ids). Substitute in the
    // task's comments too, same guard branch, same tx.
    if (reportMdArtifact) {
      const tokenComments = await tx.comment.findMany({
        where: { taskId: task.id, text: { contains: PLACEHOLDER } },
        select: { id: true, text: true },
      });
      for (const c of tokenComments) {
        await tx.comment.update({
          where: { id: c.id },
          data: { text: c.text.split(PLACEHOLDER).join(reportMdArtifact.id) },
        });
      }
      if (tokenComments.length > 0) {
        logger.info({
          executionId,
          reportMdArtifactId: reportMdArtifact.id,
          comments: tokenComments.length,
        }, 'Substituted harness report.md ID in final-comment deliverable pointer(s)');
      }

      // 2026-08-23 (FW-A3 campaign, 4 live sightings): task.comment DUAL-WRITES — the Comment row
      // (substituted above) AND a rich task_activities record (details.comment), which every
      // activities-fed surface renders (MCP task.context COMMENTS, the activity feed, forensics).
      // The 2026-07-15 fix covered only the Comment store, so those surfaces kept shipping the
      // literal token while the Comment table showed the real id. Substitute the activities copy
      // too — read-modify-write of `details` (jsonb whole-replace on a single key is Bug Class 2;
      // spread the object, replace only `comment`).
      const tokenActivities = await tx.taskActivity.findMany({
        where: { taskId: task.id, details: { path: ['comment'], string_contains: PLACEHOLDER } },
        select: { id: true, details: true },
      });
      for (const a of tokenActivities) {
        const details = (a.details ?? {}) as Record<string, unknown>;
        const commentText = details.comment;
        if (typeof commentText !== 'string') continue;
        await tx.taskActivity.update({
          where: { id: a.id },
          data: { details: { ...details, comment: commentText.split(PLACEHOLDER).join(reportMdArtifact.id) } },
        });
      }
      if (tokenActivities.length > 0) {
        logger.info({
          executionId,
          reportMdArtifactId: reportMdArtifact.id,
          activities: tokenActivities.length,
        }, 'Substituted harness report.md ID in task_activities comment copy(ies)');
      }
    } else if (pipelineIndexArtifact && !pipelineIndexArtifact.content.includes(PLACEHOLDER)) {
      logger.warn({
        executionId,
        pipelineIndexArtifactId: pipelineIndexArtifact.id,
      }, 'Harness pipeline-index.json missing {{HARNESS_REPORT_MD_ID}} placeholder — deliverable pointer not substituted (harness LLM may have forgotten the placeholder, falling back to whatever literal ID the harness wrote)');
    }
  }

  // Plan A (2026-12-09): `report-measures.json` is an operator record — kept out of this list, which feeds
  // tasks.outputArtifacts, the "Artifacts generated" log and the completion comment task.context returns to agents.
  const createdArtifacts = await tx.agentArtifact.findMany({
    where: { executionId, name: { not: REPORT_MEASURES_ARTIFACT_NAME } },
    select: { id: true, name: true, type: true, createdAt: true },
  });

  if (input.prune) {
    // PRUNE-ON-COMPLETE: cap SUCCESS/FAILED executions per task to prevent DB bloat, via the SHARED
    // status-aware selector (Flip 2 Increment 2 — same algorithm the RM daily sweep uses, different budget).
    // PRUNE_ON_COMPLETE_RETENTION = 10/10 (the in-tx cap; ~10 × ≤200 KB ≈ 2 MB per task worst case).
    // selectExecutionsToDelete partitions SUCCESS/FAILED, applies the keep-best inversion (I-PRUNE-1), and
    // excludes non-terminal rows. I-PRUNE-3: never move this block out of the terminal transaction.
    const terminalExecs = await tx.agentExecution.findMany({
      where: { taskId: task.id, status: { in: ['SUCCESS', 'FAILED'] } },
      select: { id: true, status: true, supersededById: true, createdAt: true },
    });
    const allToDelete = selectExecutionsToDelete(terminalExecs, PRUNE_ON_COMPLETE_RETENTION);

    if (allToDelete.length > 0) {
      // BC-#2: roll token facts into token_usage_daily AND delete the executions in ONE atomic RETURNING step
      // (I-PRUNE-2: same tx, rollup-from-the-deleted-rows — exactly-once by construction). Artifacts cascade.
      await rollUpAndDeleteExecutions(tx, allToDelete);
      logger.info(
        { taskId: task.id, deleted: allToDelete.length },
        'Pruned old agent executions to cap per-task storage'
      );
    }
  }

  const taskUpdateLog = `Execution started with ID: ${executionId}\nAgent execution completed successfully\nArtifacts generated: ${createdArtifacts.length} files`;

  // Fresh in-tx type read (engine-canonical, I-7) — PIPELINE harness tasks must NOT
  // be auto-completed on successful agent execution. The harness exits after
  // CREATE/ORCHESTRATE modes before children have run; auto-completing would make
  // the task status=COMPLETED prematurely AND defeat the auto-retrigger (which
  // requires the harness to be IN_PROGRESS to fire).
  //
  // PIPELINE tasks only transition to COMPLETED through the guarded MCP
  // task.complete path when SYNTHESIZE mode explicitly finishes.
  // @see lib/mcp/tasks/action/handlers/task/task-complete-handler.ts
  // @see .claude/knowledge/domain/harness/automation-loop-closure-architecture.md
  const currentTaskType = await tx.task.findUnique({
    where: { id: task.id },
    // status/stageId/title added for R4 Layer 2: status distinguishes a truncation-stalled
    // SYNTHESIZE (still IN_PROGRESS) from one that called task.complete then truncated a trailing
    // turn (COMPLETED — untouched); stageId/title feed the shared forward-cone walk.
    // (stage.name dropped 2026-11-29, Bug Class 87: leg detection reads ownership, not the stage's display name.)
    select: { type: true, metadata: true, status: true, stageId: true, title: true },
  });
  const isPipelineTask = currentTaskType?.type === 'PIPELINE';
  // AGENT-RELEASES-GATE-BY-EXECUTION b3, belt A (2026-12-08): an execution never writes status on an APPROVAL task (a person completes
  // it). Keyed on THIS fresh in-tx read — zero new statements. Should be unreachable: createAgentExecution refuses APPROVAL (b1), so
  // only an execution created before that rule, or a task re-typed to APPROVAL mid-run, reaches here. executionStatus SUCCESS stays
  // (the execution fact, owner D9); agent.execute counts an APPROVAL upstream only when COMPLETED (b5), so SUCCESS releases nothing.
  const isApprovalTask = currentTaskType?.type === 'APPROVAL';
  if (isApprovalTask) {
    logger.error({ securityEvent: true, errorCode: 'APPROVAL_EXECUTION_TERMINAL_BELT', taskId: task.id, executionId },
      'Execution reached terminal persist on an APPROVAL task — status left unchanged (belt A)');
  }

  // COMPLETE-THEN-FAIL (v2 §3.0 / §4, DB-DB-7): re-assert the rescue predicate from THIS read — zero new statements.
  // A mismatch throws inside the tx, so every statement above rolls back and the core rethrows the original error.
  if (input.anchored) {
    const anchorMeta = (currentTaskType?.metadata as Record<string, unknown> | null) ?? {};
    if (currentTaskType?.status !== 'COMPLETED' || anchorMeta.completedByExecutionId !== executionId) {
      throw new PostCompletionAnchorError('POST_COMPLETION_PREDICATE_MISMATCH',
        `anchored success persist: task ${task.id} is no longer COMPLETED by execution ${executionId} — rolled back`);
    }
  }

  // F17/F20 program-leg terminalization (2026-07-16, non-terminal-family panel — see
  // cline_docs/reviews/nonterminal-family-2026-07-16/synthesis.md). The "never auto-complete
  // PIPELINE" rule below exists because a harness exits after CREATE before children run —
  // but a PROGRAM LEG (a harness-owned PIPELINE task — Bug Class 87, never the stage name) whose run ends
  // in a settled-non-terminal outcome would hang its parent program forever (T4e live):
  //  - F20 escalation-as-outcome: qualityGate.outcome='escalated' stamped + ALL children
  //    terminal ⇒ the leg's work is DONE with a terminal verdict → status=COMPLETED (the
  //    4-point invariant holds by construction here). The program gate consumes the outcome.
  //  - F17 duplicate-halt: metadata.duplicateHalt stamped (produced nothing, no children)
  //    ⇒ executionStatus='FAILED' (the F16 can-never-run taxonomy; program step-1 aborts
  //    naming it). Status stays untouched.
  // Scoped to program legs ONLY: standalone pipelines keep IN_PROGRESS (Guard-3b in-place
  // re-synthesis is load-bearing there) and programs keep their deliberate release park.
  // Platform-anchored (not protocol prose) per the harnessModeResolver lesson — prose
  // self-completion fails under budget exhaustion. Post-commit reactors (engine path)
  // retrigger the parent program off this transition — no new event machinery.
  let programLegCompletion: { status?: 'COMPLETED'; executionStatus?: 'FAILED' } = {};
  // R4 Layer 2 + F17 cone-gap: when a PIPELINE leg is terminalized FAILED here, its same-stage
  // forward cone must also be marked (a two-hop dependent like Node C otherwise re-hangs the
  // program one node downstream — the F16 lesson). Set the stageId to walk; null = leg mark only.
  let coneStageIdToMark: string | null = null;
  // The leg's honesty keys ONLY (a delta, never `{...legMeta, ...}`): written by ONE atomic `||` merge after the task
  // update below. `legMeta` is read without a row lock, so spreading it would overwrite any key another writer
  // committed in between (BC19 lost update — SYN-1-PANEL-FILED (c), fixed 2026-12-09).
  let legFailureMetaMerge: Record<string, unknown> | null = null;
  let legFailureComment: string | null = null;
  // E6 (2026-07-18) → SYN-1 fold #6 (2026-11-29): the cone label is set BY THE BRANCH THAT FIRES, beside the line that
  // sets `programLegCompletion` — no longer derived from input facts afterwards (the E6 lesson: a branch that sets
  // neither input fact fell through to the duplicate-halt label). Structural, so a new member cannot mislabel the cone.
  let coneReason: { reasonCode: string; reasonPhrase: string } | null = null;
  // SYN-1: the failed-child-unclosed branch's in-tx reads, carried to the tail (cone walk → fact → comment).
  let failedChildUnclosedPending: { childStageId: string; failed: Awaited<ReturnType<typeof listFailedChildren>> } | null = null;
  // Bug Class 87 (2026-11-29, SYN-1 fold #17): a program LEG is a harness-owned PIPELINE task — the shared
  // definition in child-stage-settled.ts (`isProgramLeg`), never `stage.name.startsWith('Program: ')`, which also
  // matched a program ROOT in a person-named "Program: …" stage (F20 could COMPLETE an escalated root). Read
  // LAZILY and at most once: one indexed ownership read, issued only when a branch below needs the answer, so a
  // persist that reaches no such branch issues zero new statements.
  let programLegMemo: boolean | null = null;
  const programLeg = async (): Promise<boolean> => {
    if (programLegMemo === null) programLegMemo = await isProgramLeg(tx, { id: task.id, type: currentTaskType?.type });
    return programLegMemo;
  };
  const legMeta = (currentTaskType?.metadata as Record<string, unknown> | null) ?? {};

  // F17/F20 program-leg outcomes are computed FIRST so an escalated leg with a stamped terminal
  // verdict WINS (F20 → COMPLETED) over the truncation branch below. The overlap is real: the
  // 'escalated' gate is metadata written by a mid-run tool call, so a leg can stamp escalated and
  // THEN truncate its final narrative turn — its decision exists, so it must complete-with-verdict,
  // not be marked FAILED (es-r4v/db-r4v F1). duplicate-halt is CREATE-mode so it never co-occurs
  // with a SYNTHESIZE truncation, but the ordering + the `!programLegCompletion` gate below make it
  // safe regardless.
  const legGateFresh = legMeta.qualityGate as Record<string, unknown> | undefined;
  if (
    isPipelineTask &&
    ((legMeta.duplicateHalt && currentTaskType?.status !== 'COMPLETED') || legGateFresh?.outcome === 'escalated') &&
    (await programLeg())
  ) {
    const legGate = legGateFresh;
    // COMPLETE-THEN-FAIL Q1(a) (DB-DB-1, Steve 2026-10-05): gated on the fresh status like its F20/R4/HNO/bail
    // siblings. A COMPLETED leg carrying a STALE duplicateHalt was written FAILED by its own SUCCESS persist and its
    // dependents cone-marked (prod cmu7or3ix0022yx4z9xukqs58, 2026-09-19) — the O4 rule: no FAILED onto COMPLETED.
    if (legMeta.duplicateHalt && currentTaskType?.status !== 'COMPLETED') {
      programLegCompletion = { executionStatus: 'FAILED' };
      // F17 cone-gap fold (2026-07-16): the shipped F17 branch marked the leg FAILED with NO cone
      // walk — a duplicate-halted leg with same-stage dependents had the identical one-node-downstream
      // re-hang R4 fixes for truncation. Mark the cone here too (shared helper).
      coneStageIdToMark = currentTaskType?.stageId ?? null;
      coneReason = { reasonCode: 'UPSTREAM_DUPLICATE_HALT', reasonPhrase: 'was halted as a duplicate and produced no deliverable' };
      logger.warn(
        { executionId, taskId: task.id, errorCode: 'PROGRAM_LEG_DUPLICATE_HALT' },
        'Program leg duplicate-halted — marked executionStatus=FAILED + forward cone so the program can escalate (F17 + cone-gap fold)'
      );
    } else if (legGate?.outcome === 'escalated') {
      const legStageId = typeof legMeta.pipelineStageId === 'string' ? legMeta.pipelineStageId : null;
      // RWF 1.1 (2026-09-26): the shared settledness predicate, in-tx. Before RWF this count had no
      // in-flight arm, so a leg stamped `escalated` while a re-executed child was still RUNNING was
      // COMPLETED here and the re-run was orphaned (E1). Now the leg stays IN_PROGRESS; the child's own
      // terminal persist (or, if it is reaped, the reaper's retrigger) re-enters it and this completes then.
      const nonTerminalChildren = legStageId
        ? await countUnsettledChildren(tx, legStageId)
        : 1; // no child stage → cannot assert the invariant → do not complete
      if (nonTerminalChildren === 0) {
        programLegCompletion = { status: 'COMPLETED' };
        logger.warn(
          { executionId, taskId: task.id, errorCode: 'PROGRAM_LEG_ESCALATED_COMPLETED' },
          'Program leg escalated with all children terminal — platform-completed so the program can escalate (F20)'
        );
      }
    }
  }

  // RWF A3 (2026-09-26) — the "nothing is in flight" premise, CHECKED instead of assumed. The two branches
  // below (R4 truncation stall, and HARNESS_NO_OUTPUT's SYNTHESIZE arm) terminalize a SYNTHESIZE that ended
  // with no deliverable on the premise that "SYNTHESIZE resolves only once every child is terminal, so no
  // future event can retrigger it". That is false the moment a SYNTHESIZE re-executes a child (the shipped
  // 50–69 blind retry): the leg and its program cone were FAILED while the re-run was still going. Decline
  // when EITHER
  //   (a) the harness's child stage is unsettled right now — fresh in-tx read, the shared predicate; or
  //   (b) THIS execution dispatched a child in its own child stage — the server-written row, read in-tx.
  //       (b) covers the child that settled DURING this run: its wakeup died at retrigger Guard 6 and (a)
  //       would read settled; the post-commit self-check (harness-dispatch-fact.ts) delivers that wakeup.
  // Never silent (§5d): a decline stamps `deadEndExempt` after the task write, below.
  // Plan + reviews: cline_docs/reviews/rwf-stage1-2026-09-26/ (PLAN §2 A.1b).
  let deadEndExempt: {
    reason: 'child-dispatched-this-run' | 'child-unsettled';
    executionId: string; unsettledChildren: number; dispatchedChildIds: string[]; at: string;
  } | null = null;
  const deadEndChildStageId =
    typeof (legMeta as Record<string, unknown>)?.pipelineStageId === 'string'
      ? ((legMeta as Record<string, unknown>).pipelineStageId as string)
      : null;
  if (
    isPipelineTask &&
    deadEndChildStageId &&
    (input.truncationStalled || input.synthesizeDeadEnd) &&
    currentTaskType?.status !== 'COMPLETED' &&
    !programLegCompletion.status &&
    !programLegCompletion.executionStatus
  ) {
    const unsettledChildren = await countUnsettledChildren(tx, deadEndChildStageId);
    const dispatchedChildIds = await childTasksDispatchedBy(tx, { executionId, childStageId: deadEndChildStageId });
    if (unsettledChildren > 0 || dispatchedChildIds.length > 0) {
      deadEndExempt = {
        reason: dispatchedChildIds.length > 0 ? 'child-dispatched-this-run' : 'child-unsettled',
        executionId, unsettledChildren, dispatchedChildIds, at: endTime.toISOString(),
      };
    }
  }

  // R4 Layer 2 — truncation stall. A SYNTHESIZE that produced no deliverable at max_tokens (R2
  // fact) and never reached task.complete leaves the leg IN_PROGRESS/execStatus=SUCCESS — invisible
  // to every predicate (the "settled-children, harness-mute" hang). Applies to ANY pipeline
  // SYNTHESIZE (program leg OR standalone). Gated so it fires only when F17/F20 did NOT already
  // terminalize the leg (an escalated-COMPLETED verdict wins), and the fresh in-tx status guard
  // excludes a leg that DID reach task.complete then truncated a trailing turn.
  if (
    isPipelineTask &&
    input.truncationStalled &&
    !deadEndExempt &&
    currentTaskType?.status !== 'COMPLETED' &&
    !programLegCompletion.status &&
    !programLegCompletion.executionStatus
  ) {
    programLegCompletion = { executionStatus: 'FAILED' };
    legFailureMetaMerge = {
      truncationStall: { executionId, errorCategory: 'TRUNCATED_NO_OUTPUT', at: endTime.toISOString() },
    };
    legFailureComment =
      `⛔ **Truncation stall — synthesis produced no deliverable** (\`TRUNCATED_NO_OUTPUT\`).\n\n` +
      `The final turn stopped at the output-token ceiling (likely mid-thinking) after an in-execution ` +
      `retry-with-headroom, so this pipeline never reached \`task.complete\`. Marked \`executionStatus: ` +
      `FAILED\` so the owning program can escalate (or, for a standalone pipeline, so you can re-execute) ` +
      `instead of hanging. Re-executing the task retries the synthesis.`;
    // Cone only for program legs — a standalone pipeline's SYNTHESIZE has no program Guard 4 to
    // unblock and truncation is recoverable (human re-execute), so leg-mark-only keeps recovery clean.
    const r4Leg = await programLeg();
    coneStageIdToMark = r4Leg ? (currentTaskType?.stageId ?? null) : null;
    coneReason = { reasonCode: 'UPSTREAM_TRUNCATION_STALL', reasonPhrase: 'produced no deliverable (truncated at the output-token ceiling)' };
    logger.warn(
      { executionId, taskId: task.id, isProgramLeg: r4Leg, errorCode: 'TRUNCATION_STALL_TERMINALIZED' },
      'Pipeline SYNTHESIZE truncated with no deliverable after retry — marked executionStatus=FAILED so the pipeline/program can escalate (R4 Layer 2)'
    );
  }

  // HARNESS_NO_OUTPUT Layer 2 (2026-07-17, 3-lens panel + pipeline-harness-specialist,
  // GO-WITH-CHANGES@88) — the silent-green PIPELINE stall (5th non-terminal-family member).
  // Live specimen: a CREATE ran a successful stage.create then stopped — no
  // metadata.pipelineStageId, no children, empty finalResponse, normal stop → SUCCESS +
  // leg IN_PROGRESS forever + ORPHAN stage. Evades truncationStalled (normal stop),
  // EMPTY_DELIVERABLE (NON-PIPELINE scope), and pre-fix P8 (mode UNKNOWN).
  //
  // THE DEAD-END CONJUNCTION (deliberately NOT emptiness alone — a hypothetical
  // legitimate empty-but-LINKED run must never be killed): quality-layer fact
  // (input.harnessNoOutput) AND fresh in-tx status !== COMPLETED AND fresh in-tx
  // metadata.pipelineStageId ABSENT. No text + no handoff link + not complete =
  // provably nothing in flight. The link is written by the agent's own task.update
  // (CREATE Step 3) committed mid-loop, so any healthy CREATE that linked is visible
  // here (single-writer: BC67 one active exec per harness task).
  // Ordering: AFTER truncationStalled (more specific cause wins) and gated on BOTH
  // F17/F20 outcomes exactly like it (the es/db F1 ruling) — an escalated-COMPLETED
  // verdict always wins.
  //
  // Terminalizing does NOT "stop a retrigger storm" — no automatic multiplication path
  // exists (the retrigger fires only on child-terminal cascades; this leg has none).
  // Its value: the program escalates NAMING the leg instead of waiting forever, and the
  // false SUCCESS basis is removed. Execution row stays SUCCESS (K4/§L: no
  // classification moves — identical to truncationStalled).
  if (
    isPipelineTask &&
    input.harnessNoOutput &&
    currentTaskType?.status !== 'COMPLETED' &&
    // TWO provable dead-end shapes, not one (2026-09-14). ABSENT LINK proves it for a CREATE:
    // no child stage exists, so nothing will ever cascade back. That inference is FALSE for a
    // SYNTHESIZE, where the link is present and nothing is in flight for the opposite reason —
    // SYNTHESIZE resolves only on all-children-terminal, so every cascade has ALREADY fired and
    // the retrigger reactor (child-completion driven) has no future event left. Prod specimen
    // cmu0yl664006kyx0e3olnguqe hung permanently in exactly that gap.
    (!(legMeta as Record<string, unknown> | null | undefined)?.pipelineStageId ||
      (input.synthesizeDeadEnd && !deadEndExempt)) &&
    !programLegCompletion.status &&
    !programLegCompletion.executionStatus
  ) {
    programLegCompletion = { executionStatus: 'FAILED' };
    const hnoLeg = await programLeg();
    legFailureMetaMerge = {
      harnessNoOutput: { executionId, errorCategory: 'HARNESS_NO_OUTPUT', at: endTime.toISOString() },
    };
    legFailureComment =
      `⛔ **Harness stall — no output** (\`HARNESS_NO_OUTPUT\`).

` +
      (input.synthesizeDeadEnd
        ? `This run's SYNTHESIZE produced no deliverable text and never closed the task. Every child ` +
          `was ALREADY terminal when it ran (that is what resolves SYNTHESIZE), so every dependency ` +
          `cascade has already fired and the retrigger reactor — which only fires on child ` +
          `completion — has no future event left. Nothing is in flight; without this mark the run ` +
          `would hang IN_PROGRESS forever. `
        : `This pipeline run produced no deliverable text and never linked a child stage ` +
          `(\`metadata.pipelineStageId\` absent) — nothing is in flight. `) +
      `Marked \`executionStatus: FAILED\` ` +
      (hnoLeg
        ? `so the owning program can escalate instead of hanging.`
        : `so the false SUCCESS basis is removed and this is visible as a failure rather than a ` +
          `silent stall — re-execute to retry.`) +
      `

` +
      `⚠️ **Before re-executing**: if this run created a stage (look for an unlinked ` +
      `\`Pipeline: …\` stage with zero child tasks), DELETE that orphan stage first — a re-run ` +
      `resolves CREATE again and would mint another orphan alongside it.`;
    coneStageIdToMark = hnoLeg ? (currentTaskType?.stageId ?? null) : null;
    coneReason = {
      reasonCode: 'UPSTREAM_HARNESS_NO_OUTPUT',
      // Same reasonCode, two phrasings — "never linked a child stage" is FALSE of the SYNTHESIZE shape (the link is
      // present; the cascades are spent). A cone explanation that is wrong about WHY is worse than a coarse one.
      reasonPhrase: input.synthesizeDeadEnd
        ? 'produced no output at SYNTHESIZE, with every child already terminal (no cascade left to fire)'
        : 'produced no output and never linked a child stage (nothing in flight)',
    };
    logger.warn(
      { executionId, taskId: task.id, isProgramLeg: hnoLeg, errorCode: 'HARNESS_NO_OUTPUT_TERMINALIZED' },
      'Pipeline harness produced no output and no stage link — marked executionStatus=FAILED so the pipeline/program can escalate (HARNESS_NO_OUTPUT Layer 2)'
    );
  }

  // PRE_FLIGHT_BAIL terminalization (2026-07-18, reactor-cascade audit PH1 — 6th non-terminal-
  // family member; run-9 specimen, follow-up (d)). A leg that bails in its own pre-flight
  // (e.g. upstream escalation detected before any child stage existed) stamps
  // metadata.cannotRun (contract: MANDATED on bail, orchestrator 3.9.1) and/or
  // qualityGate.outcome='escalated' with NO child stage, then ends its execution normally —
  // the unconditional SUCCESS write below would leave it non-terminal forever (Guard 4 and
  // harnessModeResolver both exclude SUCCESS), and would CLOBBER any FAILED flip raced in by
  // the task.update belt hook (harness-review PH1: separate-tx placement loses the race).
  // Terminalize in THIS tx so the FAILED write is authoritative. Gated on BOTH F17/F20
  // outcomes like its siblings (an escalated-COMPLETED verdict wins — es/db F1; note F20
  // deliberately falls through on escalated-with-no-child-stage, which is exactly this hole)
  // and on the fresh in-tx status.
  if (
    isPipelineTask &&
    currentTaskType?.status !== 'COMPLETED' &&
    !(legMeta as Record<string, unknown> | null | undefined)?.pipelineStageId &&
    (legMeta.cannotRun ||
      (legMeta.qualityGate as Record<string, unknown> | undefined)?.outcome === 'escalated') &&
    !programLegCompletion.status &&
    !programLegCompletion.executionStatus
  ) {
    programLegCompletion = { executionStatus: 'FAILED' };
    legFailureMetaMerge = {
      ...(legFailureMetaMerge ?? {}),
      cannotRunPersistedAt: endTime.toISOString(),
    };
    legFailureComment =
      `⛔ **Pre-flight bail — this leg can never run** (\`AGENT_STAMPED_CANNOT_RUN\`).\n\n` +
      `This pipeline stamped \`cannotRun\`/\`escalated\` in its own pre-flight and never created a ` +
      `child stage — nothing is or will be in flight. Marked \`executionStatus: FAILED\` in the ` +
      `terminal transaction so the owning program can escalate with attribution instead of hanging.`;
    const bailLeg = await programLeg();
    coneStageIdToMark = bailLeg ? (currentTaskType?.stageId ?? null) : null;
    coneReason = { reasonCode: 'UPSTREAM_PRE_FLIGHT_BAIL', reasonPhrase: 'bailed in its own pre-flight (stamped cannotRun/escalated with no child stage — it can never run)' };
    logger.warn(
      { executionId, taskId: task.id, isProgramLeg: bailLeg, errorCode: 'PRE_FLIGHT_BAIL_TERMINALIZED' },
      'Pipeline bailed in pre-flight (cannotRun/escalated stamped, no child stage) — marked executionStatus=FAILED so the pipeline/program can escalate'
    );
  }

  // SYN-1 FAILED_CHILD_UNCLOSED (2026-11-29) — the NINTH non-terminal-family member (ARCHITECTURE.md Invariant 5).
  // A program LEG whose SYNTHESIZE ended UNCLOSED — not completed, no `qualityGate` stamp — over a SETTLED child stage
  // holding a FAILED child, with no child dispatched by this run. Base Step 1 parks it ("any child FAILED ⇒ do not
  // synthesize … Leave your status IN_PROGRESS"), so without this the leg reads unsettled to its program forever.
  // Design + panel: cline_docs/reviews/syn1-platform-arm-2026-11-29/ (SYNTHESIS.md binding). Disjoint or loser-by-design:
  //   F17 (CREATE, no child stage) · F20 (needs `escalated`; any outcome declines here) · R4 / HNO (fire first; then
  //   programLegCompletion is set) · RWF A3 decline (`!deadEndExempt` — no duplicate reads) · pre-flight bail (needs NO
  //   link; this needs one).
  // m3 / reExecutionExit (pipelineProtocolValidator.ts: "ANY future 'SYNTHESIZE did not close itself' check must exempt
  // [reExecutionExit]"): met twice — an in-flight re-run makes the stage unsettled, and one that settled during this run
  // is in `childTasksDispatchedBy` (the same server-written fact). So this cannot FAIL a leg whose re-run will wake it.
  // Every in-memory conjunct is evaluated BEFORE the first query (the zero-new-statements precondition, DB D5). New
  // reads happen only on a program-leg SYNTHESIZE that ended unclosed and ungated: listFailedChildren first; the dispatch
  // fact and `countUnsettledChildren` (the ONE settled definition, called LAST — closest to commit) only if it is ≥1.
  // A decline stamps nothing (AE F9): each decline case has a future wakeup — unsettled ⇒ the child's own cascade;
  // dispatched this run ⇒ the post-commit lost-wakeup self-check. The execution row stays SUCCESS (K4/§L, AE F10).
  // Not covered, by design (fold #15): a FAILED child with an OPEN same-stage dependent (the stage never settles, so
  // SYNTHESIZE never resolves); a STALE gate from an earlier pass (any outcome declines — MI-13 counts that shape).
  if (
    isPipelineTask &&
    input.resolvedSynthesize &&
    currentTaskType?.status !== 'COMPLETED' &&
    legGateFresh?.outcome == null &&
    deadEndChildStageId &&
    !deadEndExempt &&
    !programLegCompletion.status &&
    !programLegCompletion.executionStatus &&
    (await programLeg())
  ) {
    const failed = await listFailedChildren(tx, deadEndChildStageId);
    if (
      failed.length > 0 &&
      (await childTasksDispatchedBy(tx, { executionId, childStageId: deadEndChildStageId })).length === 0 &&
      (await countUnsettledChildren(tx, deadEndChildStageId)) === 0
    ) {
      programLegCompletion = { executionStatus: 'FAILED' };
      // legFailureMetaMerge stays NULL on this branch (AE/DB P1 condition 1): the fact is ONE atomic `||` merge after the
      // cone walk (it carries `coneTaskIds`, known only after the walk), so the leg-delta merge must not also fire. Pinned by S15.
      failedChildUnclosedPending = { childStageId: deadEndChildStageId, failed };
      coneStageIdToMark = currentTaskType?.stageId ?? null;
      coneReason = { reasonCode: UPSTREAM_FAILED_CHILD_UNCLOSED, reasonPhrase: FAILED_CHILD_UNCLOSED_CONE_PHRASE };
      logger.warn(
        { executionId, taskId: task.id, childStageId: deadEndChildStageId, failedChildren: failed.length,
          casualties: failed.filter((f) => f.casualty).length, errorCode: FAILED_CHILD_UNCLOSED_TERMINALIZED },
        'Program leg SYNTHESIZE ended unclosed with a FAILED child over a settled child stage — marked executionStatus=FAILED + forward cone so the program can escalate (SYN-1)'
      );
    }
  }

  await tx.task.update({
    where: { id: task.id },
    data: {
      executionStatus: 'SUCCESS',
      // Skip status transition for PIPELINE tasks — the harness decides
      // when the pipeline is actually done via explicit task.complete
      // (guarded). For all other task types, successful execution means
      // the task is done. F17/F20 exception: a program leg with a settled
      // terminal outcome is transitioned here (programLegCompletion, above)
      // — its overrides win the spread.
      // APPROVAL (belt A, above): never — a person completes it.
      ...(isPipelineTask || isApprovalTask ? {} : { status: 'COMPLETED' }),
      ...programLegCompletion,
      // metadata is NOT written here: the honesty keys (legFailureMetaMerge) follow as one atomic `||` merge.
      agentLog: taskUpdateLog,
      outputArtifacts: createdArtifacts.map(artifact => ({
        id: artifact.id,
        name: artifact.name,
        type: artifact.type,
        createdAt: artifact.createdAt.toISOString(),
      })),
      updatedAt: endTime,
    },
  });

  // R4 / HNO / pre-flight bail: the leg's honesty keys, merged atomically over the CURRENT row. Keep this AFTER the
  // task update: that update takes the row lock, so this `||` takes no new lock and keeps the lock order (execution →
  // leg → cone ascending id). Normal completions write nothing here.
  if (legFailureMetaMerge) {
    await tx.$executeRaw`
      UPDATE tasks
      SET metadata = COALESCE(metadata::jsonb, '{}'::jsonb) || ${JSON.stringify(legFailureMetaMerge)}::jsonb
      WHERE id = ${task.id}`;
  }

  // RWF A3: record the decline. Atomic jsonb merge on the row AFTER the update above — never a spread of
  // `legMeta`, which was read without a row lock (a spread would be a lost-update). On this path the update
  // above did not write `metadata` (legFailureMetaMerge is null when a dead-end declined).
  if (deadEndExempt) {
    await tx.$executeRaw`
      UPDATE tasks
      SET metadata = COALESCE(metadata::jsonb, '{}'::jsonb) || jsonb_build_object('deadEndExempt', ${JSON.stringify(deadEndExempt)}::jsonb)
      WHERE id = ${task.id}`;
    logger.warn(
      { taskId: task.id, errorCode: 'DEAD_END_EXEMPT', ...deadEndExempt },
      'SYNTHESIZE ended with no deliverable but a child is in flight or was dispatched this run — NOT terminalized (RWF A3)'
    );
  }

  // R4 Layer 2 + F17 cone-gap: post the leg's honesty comment (truncation only) and mark the
  // forward cone (program legs only), in the SAME transaction, via the shared walk.
  if (legFailureComment) {
    await tx.comment.create({
      data: { taskId: task.id, userId: input.commentUserId, text: legFailureComment, createdAt: endTime },
    });
  }
  let coneTaskIds: string[] = [];
  if (coneStageIdToMark) {
    // The label is the firing branch's own (`coneReason`, set beside `programLegCompletion` — SYN-1 fold #6). Every
    // branch that sets `coneStageIdToMark` sets it, so the fallback below is unreachable; it keeps the old default.
    const reason = coneReason ?? { reasonCode: 'UPSTREAM_DUPLICATE_HALT', reasonPhrase: 'was halted as a duplicate and produced no deliverable' };
    coneTaskIds = await markForwardConeBlocked(tx, task.id, coneStageIdToMark, {
      reasonCode: reason.reasonCode,
      reasonPhrase: reason.reasonPhrase,
      failedTitle: currentTaskType?.title ?? '',
      commentUserId: input.commentUserId,
      now: endTime,
    });
  }

  // SYN-1 write order, THIS branch only (fold #2, X3 — database-manager: the leg row is already locked by the task update,
  // so the late `||` takes no new lock; order stays execution → leg → cone ascending id): task update → cone walk (above)
  // → teardown READ → ONE `||` merge carrying `coneTaskIds` → the comment rendered FROM that fact. Siblings keep theirs.
  if (failedChildUnclosedPending) {
    const registered = await readRunScopedServices(tx, task.id);
    const fact = buildFailedChildUnclosedFact({
      executionId, childStageId: failedChildUnclosedPending.childStageId, at: endTime.toISOString(),
      failed: failedChildUnclosedPending.failed, coneTaskIds, registered,
    });
    await tx.$executeRaw`
      UPDATE tasks
      SET metadata = COALESCE(metadata::jsonb, '{}'::jsonb) || jsonb_build_object('failedChildUnclosed', ${JSON.stringify(fact)}::jsonb)
      WHERE id = ${task.id}`;
    const titles = new Map(failedChildUnclosedPending.failed.map((f) => [f.id, f.title] as [string, string]));
    await tx.comment.create({
      data: { taskId: task.id, userId: input.commentUserId, text: renderFailedChildUnclosedComment(fact, titles, task.id), createdAt: endTime },
    });
  }

  return { createdArtifacts };
}

/**
 * SUCCESS terminal persist: the transaction + the core-owned post-commit tail
 * (reactors when enabled, auto-comment). Adapter-side presentation (SSE events,
 * engine progress events, activity log) stays with the callers.
 */
export async function persistTerminalSuccess(
  db: PrismaClient,
  input: TerminalSuccessInput,
): Promise<TerminalSuccessResult> {
  let txResult!: TerminalSuccessTxResult;
  // DISPOSITIONS-AT-SOURCE X3: the placement's reads happen HERE, before the transaction (never throws; `none` for every non-report run).
  const dispositionPre = input.dispositionPre ?? await precomputeDispositionPlacement(db, input.task, undefined, extractUpstreamDeliverableText);
  await db.$transaction(async (tx) => {
    txResult = await runTerminalSuccessTx(tx, { ...input, dispositionPre });
  });

  const { queuedMs, executionMs } = deriveTimingFacts(input.endTime, input.executionStartTime, input.executionCreatedAt);

  if (input.fireReactors) {
    // Fire-and-forget reactors after the completion tx commits.
    //
    // 1. PipelineRetrigger: if this task was the last non-terminal child of
    //    a PIPELINE harness, queue the harness for SYNTHESIZE.
    //    @see lib/services/pipelineRetriggerReactorService.ts
    // 2. TaskReady: if any dependent task in the same stage now has all
    //    its dependencies COMPLETED, queue executions for those dependents.
    //    @see lib/services/taskReadyReactorService.ts
    //
    // Both never throw (internal try/catch); safe to fire concurrently.
    // Fire-time dynamic import kept deliberately: the reactor services pull in
    // engine process-lifecycle dependencies that must not load on module import.
    const { maybeRetriggerPipelineHarness } = await import('./pipelineRetriggerReactorService');
    const { maybeQueueReadyDependents } = await import('./taskReadyReactorService');
    maybeRetriggerPipelineHarness(input.task.id).catch(() => {});
    maybeQueueReadyDependents(input.task.id).catch(() => {});
    // RWF A3: lost-wakeup self-check — if THIS harness run dispatched a child (server-written fact), or it
    // resolved CREATE/ORCHESTRATE and its child stage settled during the run, re-evaluate its own child
    // stage now that this execution is no longer active (Guard 6 swallowed any wakeup that fired meanwhile).
    const resolvedMode = (input.resultJson as { resolvedMode?: unknown } | null)?.resolvedMode;
    void maybeSelfCheckLostWakeup(db, {
      taskId: input.task.id, executionId: input.executionId,
      resolvedMode: typeof resolvedMode === 'string' ? resolvedMode : null, tail: 'success',
    }, input.logger);
  }

  // Auto-post completion comment with artifact fetch commands (visible in GUI +
  // MCP task.context). Core-owned (M13); reuses the in-tx artifact list (N-2);
  // failure is logged, never thrown (N-1 — engine-canonical, the stream used to swallow).
  try {
    const artifactLines = txResult.createdArtifacts.map(a =>
      `  - ${a.name} → \`fetch(id: "artifact-${a.id}")\``
    ).join('\n');
    const confidenceLine = input.confidenceScore != null ? `\n- **Confidence**: ${input.confidenceScore}/100` : '';
    const durationSec = Math.round((executionMs ?? 0) / 1000);

    const completionComment = `## Agent Execution Complete` +
      `\n- **Role**: ${input.agentRole}` +
      `\n- **Duration**: ${durationSec}s` +
      `\n- **Tool Calls**: ${input.toolCallsTotal} (${input.toolCallsSucceeded} succeeded, ${input.toolCallsFailed} failed)` +
      confidenceLine +
      `\n- **Artifacts**:\n${artifactLines}` +
      (input.autoCommentNote ? `\n- ${input.autoCommentNote}` : '');

    await db.comment.create({
      data: {
        taskId: input.task.id,
        userId: input.commentUserId,
        text: sliceSurrogateSafe(completionComment, 2000),
        createdAt: new Date(),
      }
    });
  } catch (commentErr) {
    input.logger.warn({ err: commentErr, executionId: input.executionId }, 'Failed to create completion comment — non-blocking');
  }

  return { ...txResult, queuedMs, executionMs };
}

export interface TerminalFailureInput {
  executionId: string;
  taskId: string;
  taskTitle?: string;
  /** Adapter-derived message (the non-Error fallback strings differ per adapter — preserved). */
  errorMessage: string;
  /** Typed-error `.code` when present (NoTemplateAssignedError, USER_CONFIG_REQUIRED, …). */
  errorCode?: string;
  /**
   * Adapter-supplied persist-site FACT:
   * 'executeAgent' | 'stream' | 'safety-net' | 'mcp-dispatch'.
   * ('mcp-dispatch' added 2026-07-25 — the MCP background-dispatch catch, formerly an inline
   * re-implementation that wrote no error.json at all.)
   */
  source: string;
  /** Adapter-shaped logs to persist (engine appends to prior logs; stream cans — M14 narrative unification is NOT this phase). */
  logs: string[];
  endTime: Date;
  executionCreatedAt: Date | null;
  executionStartTime: Date | null;
  /** capturedUsage — undefined when failure preceded any LLM call (→ all-null columns). */
  usage: AccumulatedUsage | undefined;
  servingModel: string | null;
  /** TRANSITIONAL (Flip 1): failure fires the pipeline retrigger ONLY (never ready-dependents). */
  fireReactors: boolean;
  logger: TerminalPersistLogger;
  /**
   * COMPLETE-THEN-FAIL (v2 §3.6, W2/W5): the ORIGINAL thrown error, passed through so this shared persist can
   * transcribe a `postCompletionRescue` outcome the core attached to it into error.json. Read for that one property
   * only — the cause of record is still `errorMessage`/`errorCode`, derived by the adapter from this same object.
   */
  originalError?: unknown;
}

export interface TerminalFailureResult {
  /** false → the CAS found a terminal row: nothing was written, the failure tail is moot. */
  persisted: boolean;
  errorArtifactId: string | null;
  executionMs: number | null;
}

/**
 * The FAILURE terminal transaction body — Phase 4a CAS preserved (crash-only
 * invariant): flip to FAILED ONLY if the row is still non-terminal. A throw AFTER
 * the SUCCESS tx commits lands in the adapter's catch; without the guard this
 * would overwrite the committed SUCCESS row with FAILED + a spurious error.json.
 * The same guard makes every other FAILED-persist site a no-op once one has
 * flipped, so a real failure persists exactly ONCE.
 */
// PLATFORM-HELD-BYTES: NO held-capture rows on the failure path — deliberate (rows ⇔ SUCCESS; panel DB §4). Do not "fix".
export async function runTerminalFailureTx(
  tx: Prisma.TransactionClient,
  input: TerminalFailureInput,
): Promise<TerminalFailureResult> {
  const { executionMs } = deriveTimingFacts(input.endTime, input.executionStartTime, input.executionCreatedAt);

  const flipped = await tx.agentExecution.updateMany({
    where: { id: input.executionId, status: { in: ['PENDING', 'RUNNING'] } },
    data: {
      status: 'FAILED',
      endTime: input.endTime,
      updatedAt: input.endTime,
      // token-usage-persistence: a FAILED run that spent tokens is real cost — persist the
      // partial (usage is undefined only if failure preceded any LLM call → all-null).
      ...buildTokenUsageColumns(input.usage, input.servingModel),
      // Branchable failure code — SAME `input.errorCode` that feeds buildErrorJson's
      // `errorCategory` below, written in the SAME statement as the terminal status flip and
      // the SAME transaction as the artifact. One value, one tx: column and error.json cannot
      // drift. `?? null` is literal ("no code recorded"), never a synthesized placeholder.
      errorCode: input.errorCode ?? null,
      logs: input.logs,
    },
  });

  if (flipped.count === 0) {
    // Row already terminal — committed SUCCESS (post-commit throw) or FAILED by
    // another site. Do NOT clobber the status and do NOT write a duplicate error.json.
    return { persisted: false, errorArtifactId: null, executionMs };
  }

  // COMPLETE-THEN-FAIL O4 (v2 §5): FAILED on a non-COMPLETED task, NULL on a COMPLETED one — the shared helper.
  await writeTerminatedExecutionTaskStatus(tx, input.taskId, input.endTime);

  // B4: errorCategory feeds GUI targeted remediation banners.
  const errorArtifact = await tx.agentArtifact.create({
    data: {
      executionId: input.executionId,
      name: 'error.json',
      type: 'application/json',
      content: buildErrorJson({
        errorMessage: input.errorMessage,
        errorCode: input.errorCode,
        source: input.source,
        taskId: input.taskId,
        taskTitle: input.taskTitle,
        executionTimeMs: executionMs ?? undefined,
        timestamp: input.endTime,
        postCompletionRescue: readPostCompletionRescue(input.originalError),
      }),
    },
  });

  return { persisted: true, errorArtifactId: errorArtifact.id, executionMs };
}

/** The rescue outcome the core attached to an original loop error (v2 §3.6), or undefined. */
export function readPostCompletionRescue(err: unknown): unknown {
  if (!err || typeof err !== 'object') return undefined;
  const v = (err as Record<string, unknown>).postCompletionRescue;
  return v && typeof v === 'object' ? v : undefined;
}

/**
 * FAILURE terminal persist. F-1 CONTRACT (caller-side, non-negotiable): if this
 * function THROWS, the adapter must log the persist failure and rethrow the
 * ORIGINAL execution error — never the persist error — so the crash-only safety
 * nets (poller catch, MCP .catch) still see an un-persisted failure and fire.
 * A swallow here is the one mis-implementation that LOSES a failure (row stuck
 * RUNNING, no error.json).
 *
 * COMPLETE-THEN-FAIL (2026-10-05, DESIGN-v2 §3.6/§9, W5) — the same contract, extended: the error this receives may
 * be a loop error that CARRIES an attached post-completion rescue outcome (`postCompletionRescue`) and partial loop
 * state (`agenticLoopPartial`). The cause of record is ALWAYS that original error — never the rescue's own failure,
 * which lives only inside `postCompletionRescue.failedWith`. This function transcribes `postCompletionRescue` into
 * error.json (via `originalError`) and nothing else changes; on a COMPLETED task the task column gets NULL, not FAILED
 * (O4, writeTerminatedExecutionTaskStatus).
 */
export async function persistTerminalFailure(
  db: PrismaClient,
  input: TerminalFailureInput,
): Promise<TerminalFailureResult> {
  let result!: TerminalFailureResult;
  await db.$transaction(async (tx) => {
    result = await runTerminalFailureTx(tx, input);
  });

  if (input.fireReactors) {
    // Fire-and-forget: a FAILED sibling is terminal for retrigger purposes —
    // queue the harness for SYNTHESIZE so it can escalate rather than leaving
    // the pipeline stuck. Failure fires the retrigger ONLY (asymmetry is core
    // policy: ready-dependents must not queue off a failure). Fires even on a
    // CAS-miss (preserves the pre-4b engine behavior: the retrigger sat outside
    // the tx, unconditional). Runs after the transaction commits.
    // @see lib/services/pipelineRetriggerReactorService.ts
    try {
      const { maybeRetriggerPipelineHarness } = await import('./pipelineRetriggerReactorService');
      maybeRetriggerPipelineHarness(input.taskId).catch(() => {});
    } catch {
      // Ignore import/retrigger errors on the failure path.
    }
    // Finding 9 amendment (2026-07-15): TaskReady on the failure path too — as a SAFETY NET
    // for the deferral in task-complete-handler. A PIPELINE SYNTHESIZE that calls
    // task.complete (task now COMPLETED, TaskReady deferred to "my terminal persist") and
    // THEN fails before/at persist would otherwise strand its dependents forever.
    // COMPLETE-THEN-FAIL (2026-10-05): the IN-LOOP throw after task.complete is now RESCUED by the core
    // (persistCompletionAnchored → a SUCCESS persist with the real deliverable). This net now covers the
    // RESIDUALS only: a throw inside the success persist itself / a rescue CAS miss, a declined rescue
    // (P1/P5/P6), a completion by a human or another execution, and a reap (phase 2, O6). The
    // asymmetry policy is preserved by the reactor itself: maybeQueueReadyDependents
    // no-ops unless the task's STATUS is COMPLETED — a normally-failed task (status not
    // COMPLETED) still never queues dependents off a failure.
    try {
      const { maybeQueueReadyDependents } = await import('./taskReadyReactorService');
      maybeQueueReadyDependents(input.taskId).catch(() => {});
    } catch {
      // Ignore import/reactor errors on the failure path.
    }
    // RWF A3: lost-wakeup self-check on the failure tail — DISPATCH FACT ONLY (no resolved mode here, and a
    // mode-based arm could re-enter a SYNTHESIZE that keeps failing). A harness that dispatched a child and
    // then failed still owes that child's wakeup.
    void maybeSelfCheckLostWakeup(db, {
      taskId: input.taskId, executionId: input.executionId, resolvedMode: null, tail: 'failure',
    }, input.logger);
  }

  return result;
}
