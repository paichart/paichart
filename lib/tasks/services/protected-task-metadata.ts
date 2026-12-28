/**
 * protected-task-metadata.ts — the ONE home for platform-owned task-metadata key protection.
 * THREE classes, three semantics (WS2 Phase A 2026-08-17 + platform-run-keys panel 2026-08-19 —
 * cline_docs/reviews/platform-owned-metadata-keys-2026-08-19/SYNTHESIS.md):
 *
 *   (a) PLATFORM_STAMP_KEYS — immutable after platform write. Echo accepted, DIFFER rejected
 *       (400 / strip-warn per surface). Closes FORGE/CHANGE.
 *   (b) PLATFORM_RUN_KEYS — platform-MUTABLE run state (written by the harness via MCP
 *       task.update and by engine/completion writers). DROPPED UNCONDITIONALLY at EDITOR
 *       surfaces (drop-always, warn on STRUCTURAL differ, never throw). Closes the THIRD axis:
 *       STALE-CLOBBER — the POV editor round-trips every task's load-time metadata snapshot, so
 *       any key whose value changed since form-load would be silently reverted by a save (the
 *       verified live case: a stale pipelineStageId breaks the retrigger reactor's lookup and
 *       the pipeline hangs with no error). Echo-equality CANNOT rescue a throw here: these
 *       values legitimately change mid-run, so a differing inbound is the signature of an
 *       INNOCENT stale snapshot, not a user error (PhasesSection auto-saves without the user
 *       even pressing Save).
 *       AGENT-LOOP WRITE SCOPE of (b) (RUN-KEYS-OWN-TASK, 2026-12-07): from inside an agent run, run keys only on the run's own
 *       task, except CHILD_WRITABLE_RUN_KEYS on a child in the run's own child stage (lib/services/agent-run-key-scope.ts).
 *       An attribute of class (b), not a fourth class; humans keep MCP write access to the other run keys (the repair channel).
 *       RELEASE FLAGS (RELEASE-FLAGS-NOT-BY-HAND, 2026-12-28): the two run keys in HAND_REFUSED_RUN_KEYS are refused on MCP
 *       task.update when the call comes from outside an agent run (same module). They say whether a change may be released.
 *   (c) AUDIT_STRIP_KEYS — guard-written audit facts, stripped on ALL client surfaces INCLUDING
 *       MCP (a client-writable audit fact is a spoofable claim). Different from (b): the MCP
 *       path must KEEP writing run keys while NEVER writing audit facts.
 *
 * The three ERASE/FORGE/STALE axes:
 *   - ERASE is closed by MERGE SEMANTICS (assembleUpdateData C5 / the MCP handler's merge /
 *     put.ts read-merge) — omission means "don't touch".
 *   - FORGE/CHANGE is closed by enforceProtocolStampImmutable (stamp keys).
 *   - STALE-CLOBBER is closed by dropPlatformRunKeys (run keys, editor surfaces only).
 *
 * ⚠️ SURFACE MAP (normative): dropPlatformRunKeys is wired at the FIVE editor seams ONLY —
 * assembleUpdateData (web funnel), put.ts update + both create branches, taskBulkService. It must
 * NEVER be added to the MCP task.update handler, MCP task.complete, the completion core, or any
 * engine writer: the harness writes qualityGate/pipelineStageId/etc THROUGH the MCP path — a
 * "consistency" edit adding the drop there breaks every pipeline (mutation-pinned in
 * scripts/test-platform-run-keys.ts P4).
 * CREATE SEAMS (TASK-CREATE-BIRTH-KEYS, 2026-11-22): every create path that writes caller- or template-supplied metadata drops
 * the run keys and the stamp keys at BIRTH through `stripPlatformKeysAtCreate` (the REST stage-task route,
 * `PhaseService.createTask`, the phase-template service, the template storage) or the same two calls inline
 * (`TaskService.createTask`, put.ts's two create branches). The MCP `task.create` handler is NOT one of them.
 *
 * EXCLUDED from PLATFORM_RUN_KEYS, deliberately (each would break a legitimate writer):
 *   - duplicateAcknowledged — HUMAN operator clearance at the root, EXTENDED by a named rule at execution
 *     prep (C3-a, 2026-10-04: `duplicateAcknowledgedCarry.basis`). The platform APPENDS the root's
 *     clearance and the prior-phase `Pipeline:` stages to each program leg's list — it appends, never
 *     narrows, and never MATCHES (the same-stage duplicate decision stays the model's). The program
 *     harness may also copy the root's clearance itself (pov-program 1.8.5). `duplicateAcknowledgedFrom`
 *     (= the root) is written by the platform only if ABSENT, and is excluded with the clearance for the
 *     same reason: it is the provenance of that clearance and must survive every write path the
 *     clearance survives. On a leg a human stamped directly, the carry fact's `added` disambiguates which
 *     entries the platform contributed. A future GUI clearance affordance must be a TARGETED endpoint like
 *     /api/agents/configure, never the wholesale save. Revisit-trigger: if the protocol's clearance
 *     stage-binding rule loosens.
 *     ⚠️ STALE-CLOBBER AXIS, accepted on record (QS4, 2026-10-04): the key stays client-writable (the P5
 *     editor channel), so a POV-editor snapshot autosaved after a leg's prep can REVERT the carried union
 *     (and a POV PUT update replaces inputContext wholesale, erasing an inherited Node C contract). Both
 *     heal at the next prep; the audit-stripped facts survive and read stale. Playbook check 7
 *     (`carry.added ⊆ current`) and check 6 (live contract sha vs `storedAtWriteSha256`) make it visible.
 *   - runDisposition — HUMAN operator decision that a run is no longer being pursued, or (state `preserved`,
 *     2026-09-27) is deliberately KEPT as a specimen (item 10, 2026-09-15). Same posture as duplicateAcknowledged and for the same reason: humans write it
 *     through MCP, so stripping it there would remove its only write path. Known exposure, accepted
 *     knowingly: an AGENT with task.update could also stamp it, which would quietly remove a live run
 *     from the liveness report. No protocol mentions the key, so nothing prompts that today.
 *     Revisit-trigger: the first agent-written runDisposition, or any protocol that names the key.
 *   - modelParameters, mcpConfiguration — editor-OWNED (the wholesale save exists to carry them).
 *   - workflowResult — written by workflowEngine THROUGH the web funnel (an automation caller on
 *     an editor-classified surface); listing it would erase the workflow engine's own output.
 *   - protocol/protocolResolvedAt — the stronger stamp guard (folding them here would lose the
 *     forge observable).
 *
 * CONSEQUENCES documented (panel D6): after this ships, a corrupted run key cannot be repaired
 * from any GUI/REST surface — MCP task.update (or a script) is the repair channel, by design. The two release flags
 * (HAND_REFUSED_RUN_KEYS) are the exception: no client surface repairs them by hand; run the program again.
 * NON-GOALS: automation-surface staleness (an MCP client re-sending old metadata is the platform
 * channel, Phase A settled); platform-side key DELETION undone by automation resends; the
 * editor's DISPLAY of run state going stale mid-run (a UI refresh concern, not a write hazard).
 * Stage metadata needs NO arm: the POV PUT stage-update branch writes only
 * name/description/status/order (verified put.ts:899-908) — harnessTaskId is not exposed.
 *
 * `task.metadata.protocol` + `protocolResolvedAt` are platform-written routing facts (resolved
 * once from the title token at the execution chokepoint, `prepare-task-for-execution.ts`).
 * Client task paths must not forge, change, OR erase them:
 *
 *   - ERASE is closed by MERGE SEMANTICS (assembleUpdateData C5 / the MCP handler's merge /
 *     put.ts read-merge) — omission means "don't touch", so no guard can or needs to see it.
 *   - FORGE/CHANGE is closed HERE: an inbound value that DIFFERS from the stored one (including
 *     a novel value on an unstamped task, and `null` over a stamp — clearing is a platform
 *     re-resolution, not a client op) is rejected. An EQUAL echo is accepted silently and the
 *     key is dropped from the incoming object so the merge preserves the stored copy untouched
 *     — the POV editor legitimately round-trips whole task entities and must not 400 on save.
 *
 * ONE shared function called at every surface, deliberately NOT per-site copies: the four-site
 * `completedWithDependencyOverride` strip pattern already shipped one ordering bug (the bulk
 * wave-3 incident). Loudness per surface: schema-guarded surfaces THROW
 * (`ProtocolStampImmutableError`, 400, code `PROTOCOL_STAMP_IMMUTABLE`); the POV bulk-save
 * surface STRIPS-WITH-WARN under the SAME error code (Steve-approved F5 exception — its callers
 * cannot reasonably omit fields they never set; the shared code keeps the greps unified).
 *
 * PLATFORM CHANNELS ARE EXEMPT BY CONSTRUCTION, not by allowlist: the stamp writer
 * (`prepareTaskForExecution`, Postgres-side jsonb merge) and the engine's terminal writers do
 * not cross the client update surfaces this guard sits on.
 */

import { ProtocolStampImmutableError } from '@/lib/errors';

export const PLATFORM_STAMP_KEYS = ['protocol', 'protocolResolvedAt'] as const;

export interface StampGuardOptions {
  /** Surface label for logs/errors (e.g. 'web-funnel', 'mcp-task-update', 'pov-bulk-save'). */
  surface: string;
  /** 'throw' = clean 400 (schema-guarded surfaces); 'strip-warn' = POV bulk exception (F5). */
  onViolation: 'throw' | 'strip-warn';
  /** Warn sink for the strip-warn mode and the echo debug line. */
  warn?: (fields: Record<string, unknown>, message: string) => void;
}

/**
 * Enforce stamp immutability on an inbound metadata object. MUTATES `incoming`: platform stamp
 * keys are always removed from it (echo or violation), so downstream merge/replace logic never
 * sees them — the stored values survive by omission under merge, and by the caller re-applying
 * `existing` under any residual replace path.
 *
 * @returns the list of keys that were VIOLATIONS (empty on clean/echo input).
 */
export function enforceProtocolStampImmutable(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown> | null | undefined,
  taskId: string,
  opts: StampGuardOptions
): string[] {
  const existingMeta = existing ?? {};
  const violations: string[] = [];

  for (const key of PLATFORM_STAMP_KEYS) {
    if (!(key in incoming)) continue;
    const inboundValue = incoming[key];
    const storedValue = key in existingMeta ? existingMeta[key] : undefined;
    const isEcho = key in existingMeta && inboundValue === storedValue;

    // Always remove the key from the incoming object — echo or not, the stored value governs.
    delete incoming[key];

    if (isEcho) continue; // legitimate round-trip: silent no-op.

    violations.push(key);
    if (opts.onViolation === 'throw') {
      throw new ProtocolStampImmutableError(taskId, key, {
        surface: opts.surface,
        inboundValue,
        storedValue: storedValue ?? '(unstamped)',
      });
    }
    opts.warn?.(
      { taskId, key, surface: opts.surface, errorCode: 'PROTOCOL_STAMP_IMMUTABLE' },
      `Stripped inbound platform stamp key "${key}" (differing value) from ${opts.surface} metadata — the stamp is platform-written`
    );
  }
  return violations;
}

/**
 * Platform-run keys: platform-MUTABLE run state. Written by the harness LLM via MCP task.update
 * (qualityGate, pipelineStageId, duplicateHalt, cannotRun, deliverableSourceTaskId,
 * suppressDefaultReportMd, programReleasable — protocol-prescribed stamps) and by
 * engine/completion writers (truncationStall + cannotRunPersistedAt: execution-terminal-persist;
 * blockedByUpstreamFailure{failedDependencyTaskId nested}: mark-forward-cone — the agent bail
 * contract ALSO stamps failedDependencyTaskId TOP-LEVEL, so both forms are listed;
 * programConfidence family: complete-task-terminally F10; confidenceScore + completionSummary:
 * MCP task.complete buildUpdateData; requiresInterfaceContract: task-create-handler CC7;
 * mcpStorageVersion/mcpStorageLocation: agent-configure-handler). Shallow TOP-LEVEL keys only —
 * nested content (verdictMismatch*, reviewerVerdict, the cone's nested failedDependencyTaskId)
 * rides its carrier.
 */
export const PLATFORM_RUN_KEYS = [
  'qualityGate',
  'pipelineStageId',
  'duplicateHalt',
  'cannotRun',
  'cannotRunPersistedAt',
  'deliverableSourceTaskId',
  'suppressDefaultReportMd',
  'programReleasable',
  'programConfidence',
  'programConfidenceChildren',
  'programConfidenceMissing',
  'blockedByUpstreamFailure',
  'failedDependencyTaskId',
  'truncationStall',
  'requiresInterfaceContract',
  'confidenceScore',
  'completionSummary',
  'mcpStorageVersion',
  'mcpStorageLocation',
] as const;

/**
 * RUN-KEYS-OWN-TASK (2026-12-07): the ONLY run keys an agent run may write on a task other than its own, and only on a
 * child in that run's own child stage (its `metadata.pipelineStageId`). Enforced by `lib/services/agent-run-key-scope.ts`
 * on MCP task.update when the call comes from an agent's tool loop. Measured: these two keys are every cross-task run-key
 * write in the stored agent corpus (562 `suppressDefaultReportMd` on Step-5a leaves, 4 `cannotRun` superseded/disposed
 * children; cline_docs/reviews/run-keys-own-task-2026-12-07/). Adding a key here needs a measured, protocol-prescribed writer.
 */
export const CHILD_WRITABLE_RUN_KEYS = ['suppressDefaultReportMd', 'cannotRun'] as const satisfies readonly (typeof PLATFORM_RUN_KEYS)[number][];

/**
 * RELEASE-FLAGS-NOT-BY-HAND (2026-12-28, owner decision): the run keys that say whether a change may be released. Only an agent run
 * writes them; a call from outside a run that names one is refused, whatever the value. Enforced by `refuseReleaseFlagsByHand`
 * (lib/services/agent-run-key-scope.ts) on MCP task.update. Measured on production 2026-12-28, read-only: all 466 logged writes of
 * these keys (2026-09-29 → 2026-12-21) fall inside a run of the same task; 0 outside one. A person records that a
 * released program should not be used with `runDisposition` (it changes neither flag). Every other run key stays open to people: that path repairs stuck runs.
 */
export const HAND_REFUSED_RUN_KEYS = ['programReleasable', 'qualityGate'] as const satisfies readonly (typeof PLATFORM_RUN_KEYS)[number][];

/** Guard-written audit facts — stripped on ALL client surfaces INCLUDING MCP (class (c)). */
export const AUDIT_STRIP_KEYS = [
  'completedWithDependencyOverride',
  // RWF A2 (2026-09-26): written ONLY by the engine (reactor-budget-exhausted-persist.ts, in its own tx).
  // No client — the harness included — has a legitimate write, so it is stripped on every client surface.
  'reactorBudgetExhausted',
  // RWF A3 (2026-09-26): written ONLY by the engine (runTerminalSuccessTx) when a SYNTHESIZE dead-end declines
  // to terminalize because a child is in flight or was dispatched this run. A forged value would be a
  // spoofable "I was in flight" exoneration on exactly the runs forensics reads.
  'deadEndExempt',
  // C2-a (2026-10-04): written ONLY by the platform — at MCP task.create (inside the one tx.task.create)
  // and at execution prep (plan-spawn-carry.ts). Provenance of a program child's interface contract; a
  // forged value would launder a paraphrased contract as "the plan's".
  'interfaceContractSource',
  // C3-a (2026-10-04): written ONLY by the platform at a program leg's execution prep. Records which
  // clearance entries the PLATFORM appended (cumulative `added`); `agent.status` reads its `carries`.
  'duplicateAcknowledgedCarry',
  // COMPLETE-THEN-FAIL (2026-10-05, DESIGN-v2 §2.3): written ONLY by the completion core's Layer 1, from the agent
  // loop's callingExecutionId. It is the anchor the post-completion rescue keys on, so a forged value would let a
  // task.update claim "this execution completed me" and arm (or disarm) a rescue. Same writer class as
  // completedWithDependencyOverride. NOT a PLATFORM_RUN_KEY: those stay MCP-writable, which would leave the agent's
  // own task.update as a forgery channel.
  'completedByExecutionId',
  // held-network step 3 push 2 (O-2, the J1 entry gate — sec-ops batch-2b SF-1, 2026-10-26): written ONLY by the platform at a
  // Device-sources leg's FIRST execution (prepare-task-for-execution.ts, with the protocol stamp). Capture holds a device / Git base
  // only for what THIS snapshot declares, so a client-writable copy would let an agent re-declare its own sources — the exact hole it
  // closes. Stripped on every client surface, MCP included; omission under merge semantics keeps the stored value.
  'deviceSourcesSnapshot',
  // Config sources STEP 2 (2026-11-15): the same snapshot for a Config-sources leg (kubernetes-gitops from 1.19.0), written ONLY by the
  // platform at the leg's first execution. Same reason: a client-writable copy would let an agent re-declare which Git file is held.
  'configSourcesSnapshot',
  // SYN-1 (2026-11-29): written ONLY by the engine (runTerminalSuccessTx, the failed-child-unclosed branch) when a program
  // leg's SYNTHESIZE ended unclosed over a settled child stage with a FAILED child. A forged copy would counterfeit a
  // terminalization record on exactly the runs forensics reads (the deadEndExempt / reactorBudgetExhausted precedent).
  'failedChildUnclosed',
  // BRIEF-RULES (2026-12-12, cline_docs/reviews/brief-rules-2026-12-12/DESIGN.md D1): written ONLY by the platform at a report-pipeline
  // child's FIRST execution (prepare-task-for-execution.ts, with the protocol stamp) — the brief's every-role paragraphs copied byte for
  // byte. A client- or agent-writable copy would let anyone plant "rules" that render under the platform-copied label.
  'briefRulesSnapshot',
  // DISPOSITIONS-AT-SOURCE (2026-12-13, sec-ops C2): the brief's rule spec + its service allowlist, taken by the platform at the first
  // stamp. A planted copy could name a look-alike service id the binding would then accept.
  'dispositionSpecSnapshot',
  // SBPW v1 (2026-12-16): the source-data opt-in, taken by the platform at the first stamp (allow list of platform services, aggregate
  // specs, step-1 code sha). A planted copy could name a look-alike service id whose bytes the platform would then render.
  'sourceDataSnapshot',
] as const;

/** The error code of the create-surface strip's warn (one per removed key; the KEY NAME and the surface — never a value). */
export const AUDIT_KEY_STRIPPED_AT_CREATE = 'AUDIT_KEY_STRIPPED_AT_CREATE';

/** The task id the two shared guards are given at a create seam (the row does not exist yet). */
const NEW_TASK = '(new)';

type WarnSink = (fields: Record<string, unknown>, message: string) => void;

/**
 * The warn sink of a BIRTH drop. The create seams reuse the shared guards and so their error codes
 * (`AUDIT_KEY_STRIPPED_AT_CREATE`, `PLATFORM_RUN_KEY_STALE_DROP`, `PROTOCOL_STAMP_IMMUTABLE`) — the existing greps see births. What
 * tells a birth from an editor drop is the structured field `atCreate: true`, never the text; and the text says what happened
 * at a create (nothing is stored yet, so "value differed from stored" would be untrue).
 */
export function atCreateWarn(warn: WarnSink | undefined): WarnSink | undefined {
  if (!warn) return undefined;
  return (fields) => warn({ ...fields, atCreate: true },
    `Dropped platform-only key "${String(fields.key)}" at create on ${String(fields.surface)} — a task is not born with it`);
}

/**
 * THE task-CREATE seam strip, for a path that writes caller- or template-supplied metadata. A task is never BORN with a
 * platform-only key. One function, called on the metadata object each path is ABOUT TO WRITE:
 *
 *   1. `AUDIT_STRIP_KEYS` (TASK-CREATE-AUDIT-KEYS-UNSTRIPPED, 2026-11-22, owner decision O28) — a planted
 *      `configSourcesSnapshot`, `completedByExecutionId`, …; warn code `AUDIT_KEY_STRIPPED_AT_CREATE`.
 *   2. `PLATFORM_RUN_KEYS` (TASK-CREATE-BIRTH-KEYS, 2026-11-22) — "a task must not be BORN with qualityGate / pipelineStageId /
 *      etc" was enforced at `lib/pov/handlers/put.ts`'s two create branches only. A born `qualityGate` / `programReleasable`
 *      shows a task approved and releasable before anything ran; a born `cannotRun` stops it. Dropped through
 *      `dropPlatformRunKeys(copy, null, …)`, the call `put.ts` makes: with nothing stored, any present key differs ⇒ one warn,
 *      code `PLATFORM_RUN_KEY_STALE_DROP` (the editor's code, so one grep sees editor drops and births).
 *   3. `PLATFORM_STAMP_KEYS` (`protocol`, `protocolResolvedAt`; same register entry) — "a task must not be born with a platform
 *      stamp" was enforced by the REST schema only (`lib/validation/task-validation.ts`, a 400). A planted stamp is
 *      authoritative over the title (`resolveTaskProtocol`, `protocol: null` included). Dropped through
 *      `enforceProtocolStampImmutable(copy, null, …, 'strip-warn')`, as `put.ts` does; warn code `PROTOCOL_STAMP_IMMUTABLE`.
 *      The first execution then stamps from the title, as for any unstamped task (`prepare-task-for-execution.ts`).
 *
 * Returns a COPY (the caller's object is never mutated). A value that is not a plain object is returned AS GIVEN. For a metadata
 * object carrying none of the keys the copy has the same keys in the same order with the same values: the created row is
 * byte-identical to before. One warn per removed key, naming the surface and the KEY — never the value — and carrying
 * `atCreate: true` (`atCreateWarn`: the field, not the text, tells a birth from an editor drop). It NEVER THROWS and
 * returns no error: a throw inside the phase-template transaction would abort a whole new POV, and the editor's template-task
 * loop (`put.ts` ~:233) catches and would silently not create the task.
 *
 * ⚠️ NOT for the MCP `task.create` handler, and never for an update path: that handler builds its metadata from platform values
 * (`requiresInterfaceContract`, `interfaceContractSource`) and the harness writes run keys through MCP `task.update` — both must
 * keep working (pinned: `test:config-sources` SN4, `test:platform-run-keys` P4).
 */
export function stripPlatformKeysAtCreate<T>(
  metadata: T,
  surface: string,
  warn?: (fields: Record<string, unknown>, message: string) => void
): T {
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) return metadata;
  const copy: Record<string, unknown> = { ...(metadata as Record<string, unknown>) };
  const birth = atCreateWarn(warn);
  stripAuditFacts(copy, birth, { surface, errorCode: AUDIT_KEY_STRIPPED_AT_CREATE });
  enforceProtocolStampImmutable(copy, null, NEW_TASK, { surface, onViolation: 'strip-warn', warn: birth });
  dropPlatformRunKeys(copy, null, NEW_TASK, { surface, warn: birth });
  return copy as T;
}

export interface RunKeyDropOptions {
  /** Surface label for the warn (e.g. 'web-funnel', 'pov-bulk-save', 'pov-bulk-create', 'bulk-update'). */
  surface: string;
  /** Warn sink — fired ONLY when a dropped value STRUCTURALLY differs from stored. */
  warn?: (fields: Record<string, unknown>, message: string) => void;
}

/** Structural equality over platform-serialized JSONB round-trips (key order is stable through
 *  the storage round-trip; `===` would classify EVERY object echo as differing → 100% warn noise). */
function structurallyEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

/**
 * Drop platform-run keys from an EDITOR-surface inbound metadata object. MUTATES `incoming`:
 * every PLATFORM_RUN_KEY present is removed unconditionally — the stored value governs (the
 * inbound copy is a form-load-time snapshot that may predate mid-run platform writes). Never
 * throws. Warns ONCE per key ONLY when the dropped value structurally differed from stored
 * (an equal echo is silent — the routine case for every save of a previously-run task).
 *
 * The warn is a FACT log (Protocol 10): "the editor's copy of <key> was stale; the run's value
 * was kept" — expected during live runs, not a violation. Error code
 * PLATFORM_RUN_KEY_STALE_DROP is deliberately DISTINCT from PROTOCOL_STAMP_IMMUTABLE so the
 * forge-signal greps stay clean.
 *
 * @returns the keys that were dropped WITH a differing value (the forensic observable).
 */
export function dropPlatformRunKeys(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown> | null | undefined,
  taskId: string,
  opts: RunKeyDropOptions
): string[] {
  const existingMeta = existing ?? {};
  const differed: string[] = [];
  for (const key of PLATFORM_RUN_KEYS) {
    if (!(key in incoming)) continue;
    const inboundValue = incoming[key];
    const storedValue = key in existingMeta ? existingMeta[key] : undefined;
    delete incoming[key];
    if (structurallyEqual(inboundValue, storedValue)) continue; // echo — silent
    differed.push(key);
    opts.warn?.(
      { taskId, key, surface: opts.surface, errorCode: 'PLATFORM_RUN_KEY_STALE_DROP' },
      `Dropped stale platform-run key "${key}" from ${opts.surface} metadata (value differed from stored — the run's value was kept)`
    );
  }
  return differed;
}

/**
 * Strip guard-written AUDIT facts from ANY client-surface inbound metadata (class (c) — applies
 * to MCP too, unlike the run-key drop). MUTATES `incoming`. Warns on presence when a sink is
 * given (presence IS the anomaly for audit facts — they are never legitimately client-sent).
 */
export function stripAuditFacts(
  incoming: Record<string, unknown>,
  warn?: (fields: Record<string, unknown>, message: string) => void,
  context?: Record<string, unknown>
): void {
  for (const key of AUDIT_STRIP_KEYS) {
    if (!(key in incoming)) continue;
    delete incoming[key];
    warn?.(
      { ...(context ?? {}), key },
      `Stripped inbound ${key} from metadata (audit fact is guard-written only)`
    );
  }
}
