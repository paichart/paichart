/** Cap on the MISSING-lines detail. The Facts line is read through head-slice caps (fetch 50KB ->
 *  tool-loop 8KB), so one verbose net must not crowd out the ones the gate reads first. Truncation
 *  is STAMPED (`+N more`), never silent — an elided finding that looks complete is the failure this
 *  whole module exists to prevent. */
const MAX_MISSING_CHARS = 160;

/**
 * PROGRAM-GATE-FACTS-ON-REPORT-RUNS (2026-12-05; review record cline_docs/reviews/program-gate-facts-report-runs-2026-12-05/).
 *
 * MIRROR of the seed's `noAuthorStageByDesign: true` set (`scripts/seed-protocol-prompts.ts` ProtocolSeed). This file is plain JS
 * loaded by the MCP server and cannot import the seed; `test:no-author-stage-protocols` pins the two EQUAL and pins the set to
 * exactly `['artifact-synthesis-protocol']`. A closed list: adding a protocol is a panel decision, not an edit.
 */
const NO_AUTHOR_STAGE_PROTOCOLS = Object.freeze(['artifact-synthesis-protocol']);

/**
 * THE ONE SHARED PREDICATE (card render, `report:gate`, the Node C discharge telemetry). TRUE only when ALL of these stored facts
 * hold — each by exact equality; anything absent, null, degraded or contradictory ⇒ FALSE ⇒ today's bytes:
 *  1. the run's protocol stamp is on the closed list: `protocolInjection.delta.name`, chosen by `stampSource === 'stamp'`, not degraded;
 *  2. no program parent when stamped: a carrier (`dialectLint` / `contractPropagation`) holds `contractApplicability`
 *     `{expected:false, basis:'no-program-parent'}`, and NEITHER carrier says `expected:true` (a contradiction fails toward today);
 *  3. no interface contract on the leg: `contractPropagation.checked !== true` with reason `no-contract-on-leg` (the leg's own
 *     `inputContext.interfaceContract`, which agents cannot write — this conjunct excludes the 2026-09-12..17 program legs whose
 *     stored basis is wrong, and a program leg whose root key was overwritten).
 * The per-line reason test (condition 4) is applied at each render site, by exact string. Panel: 8 reviewers + audit + 3 Fable
 * reviewers + a sec-ops follow-up; two blind reads (the first, keeping the stored word on the line, failed).
 * @param {object|null|undefined} exec - hoisted summary fields (or a stored pipeline-index.json object — same key names)
 * @returns {boolean}
 */
function isNoAuthorStandaloneReportStamp(exec) {
  if (!exec || typeof exec !== 'object') return false;
  const pi = exec.protocolInjection;
  if (!pi || typeof pi !== 'object' || pi.stampSource !== 'stamp' || pi.degraded) return false;
  const name = pi.delta && typeof pi.delta === 'object' ? pi.delta.name : null;
  if (typeof name !== 'string' || !NO_AUTHOR_STAGE_PROTOCOLS.includes(name)) return false;
  const cp = exec.contractPropagation;
  if (!cp || typeof cp !== 'object' || cp.checked === true || cp.reason !== 'no-contract-on-leg') return false;
  const ca = (f) => (f && typeof f === 'object' && f.contractApplicability && typeof f.contractApplicability === 'object'
    ? f.contractApplicability : null);
  const carriers = [ca(exec.dialectLint), ca(cp)].filter(Boolean);
  if (!carriers.length) return false;
  if (carriers.some((c) => c.expected !== false || c.basis !== 'no-program-parent')) return false;
  return true;
}

/** The text that REPLACES the stored disposition word on a matching line (blind read 2 passed; the stored value stays in
 *  pipeline-index.json). Pinned by test:lean-card-facts — it must never contain a word SYNTHESIZE acts on as a pass. */
function noAuthorReportScopeText(exec) {
  const name = exec.protocolInjection.delta.name.replace(/-protocol$/, '');
  return `not checked — ${name} run with no program parent, interface contract or Author stage when stamped (stored value in pipeline-index.json)`;
}

/** ROLLBACK-NO-AUTHOR-CHILD (2026-12-06): the text that REPLACES the stored word `benign (no-author-child-no-package)` on a program
 *  leg's card — the checked facts, no verdict word (blind read 2026-12-06 passed: 0 misreadings over 6 arms). Pinned by
 *  test:lean-card-facts. */
const NO_AUTHOR_NO_PACKAGE_TEXT = "not checked — no Author child found in this leg's stage, so no package was read (stored value in pipeline-index.json)";

/** Form-correction trigger kinds (mirror of FORM_CHECK_TRIGGER_KINDS in package-form-check.ts). */
const FORM_TRIGGER_KINDS = ['hunk-count-mismatch', 'marker-line-located'];
/**
 * Neutral not-adopted phrases (review B-L2). MIRROR of NOT_ADOPTED_PHRASES in lib/agents/harness/form-correction.ts
 * (this file is plain JS loaded by the MCP server and cannot import the TS module); test:lean-card-facts pins the two
 * maps equal key for key.
 */
const NOT_ADOPTED_PHRASES = Object.freeze({
  'empty': 'empty correction',
  'llm-error': 'correction call failed',
  'not-end-turn': 'correction did not end normally',
  'trigger-hits-remain': 'trigger hits remain in the correction',
  'new-hit': 'a hit absent from the original appears',
  'block-changed': 'an unnamed block differs',
  'placeholder-changed': 'placeholder set differs',
  'prose-changed': 'prose outside fences differs',
  'confidence-missing': 'confidence line absent',
  'confidence-changed': 'confidence line differs',
  'header-start-changed': 'hunk start line differs',
  'content-not-from-named-source': 'content outside named lines',
  'new-address-token': 'address token absent from the original',
});

/**
 * The R4 retry state for a TRUNCATED deliverable, from the toolLoop facts (register E1, 2026-09-25).
 * Called only when `deliverableTruncated === true`. Each branch is a transcription; the ordering
 * matters because the stamped fields are not mutually exclusive in every historical shape.
 * @param {object} tl - exec.toolLoop
 * @returns {string}
 */
// WARNINGS-INVISIBLE (2026-10-08, sec-ops F2): a warning id is reviewer-written text. Only ids of a plain token shape are
// joined onto a Facts line (so an id cannot forge a fact-looking fragment); the rest are counted, never echoed.
function safeWarningIds(ids) {
  const uniq = [...new Set((ids || []).filter((x) => typeof x === 'string'))];
  const ok = uniq.filter((x) => /^[A-Za-z0-9._:-]{1,64}$/.test(x));
  const other = uniq.length - ok.length;
  return [...ok, ...(other ? [`${other} other id${other === 1 ? '' : 's'}`] : [])].join(', ');
}

function truncationRetryState(tl) {
  if (typeof tl.truncationRetrySkippedReason === 'string' && tl.truncationRetrySkippedReason.length) {
    return `retry skipped: ${tl.truncationRetrySkippedReason}`;
  }
  if (tl.truncationRetryUsed === true) {
    if (tl.truncationRetryStopReason === 'max_tokens') return 'retry also stopped at max_tokens';
    // No stop reason stamped: the retry THREW (the original was kept), or returned without one, or
    // the artifact predates the field (2759488a). The facts cannot tell these apart, so the card
    // says only what they do say — naming "threw" here would be an inference, not a transcription.
    if (typeof tl.truncationRetryStopReason !== 'string') return 'retry used, no retry stop reason stamped';
    return 'retry spent on an earlier turn';
  }
  return 'no retry';
}

/**
 * Lean-card Facts line — SINGLE SOURCE (2026-07-18, exec-review E advisory).
 *
 * Renders the `**Facts:** ...` line for execution "lean cards" from the hoisted
 * RESULT_JSON_SUMMARY_KEYS fields on `exec` (confidenceScore, reviewerVerdict,
 * derivationContainment, ...). ⚠️ EVERY `exec.<key>` READ HERE MUST BE A KEY THE RESULTS
 * HANDLER EMITS — the whitelist or one of its own literals. A read of an unlisted key is a
 * branch that never fires while looking fully wired (chainedContext, 2026-09-10 → 2026-09-16:
 * six days, 47.5% of artifacts, zero renders). RW1 in scripts/test-lean-card-facts.ts derives
 * the read set from this file and fails on the first unmatched key. Born in run-8 GAP-1 (2026-07-18): the hoisted facts
 * existed on `exec` but neither card printed them, so the program gate's
 * derivation conjunct silently degraded to Node-C-only. The block was then
 * duplicated verbatim in task-action-handler.js AND agent-results-handler.js —
 * this module is the dedup. Consumers: those two handlers ONLY (grep before
 * adding more). The pov-program protocol's SYNTHESIZE Step 2 reads this line —
 * its exact shape is load-bearing for the program gate; change it only with a
 * paired protocol review (fixture test pins the format:
 * scripts/test-lean-card-facts.ts).
 *
 * @param {object|null|undefined} exec - execution row with hoisted summary fields
 * @returns {string|null} the full `**Facts:** ...` line, or null when no facts
 */
function leanFactsLine(exec) {
  if (!exec) return null;
  const facts = [];
  if (typeof exec.confidenceScore === 'number') facts.push(`confidence: ${exec.confidenceScore}`);
  // 2026-09-16 (boundary review F2): the degradation/failure category — the VALUE, never a count or
  // a boolean (the F7 lesson: a reasoner told "degraded" without the category verifies the nearest
  // thing and reports nothing anomalous). The categories the orchestrator protocol's reviewer-less gate names (the
  // OUTPUT-EXISTS-BUT-MAY-BE-UNBACKED set, incl. PROTOCOL_STEP_SKIPPED and TRUNCATED_PARTIAL_OUTPUT —
  // count them THERE, not here; this comment said "four" while the list held six) are gate inputs, so this is rendered FIRST among the facts. No ABSENT token,
  // deliberately: a degradation is stamped only when one was detected, so absence here is the true
  // clean state, unlike the containment disposition where absence means "not yet decided".
  if (typeof exec.errorCategory === 'string' && exec.errorCategory.length) {
    facts.push(`errorCategory: ${exec.errorCategory}`);
  }
  // TRUNCATION (register E1, 2026-09-25) — rendered iff `toolLoop.deliverableTruncated === true`, so
  // every non-truncated card stays byte-identical. Two reasons it exists beside errorCategory:
  //  1. MASKING. errorCategory is first-wins; BUDGET_EXHAUSTED / TOOL_LOOP_DEGRADED / TOOL_FAILURES /
  //     SILENT_REFUSAL / TEMPLATE_MISMATCH_SELF_REPORTED all outrank TRUNCATED_*, so a cut-off
  //     deliverable can be stamped `deliverableTruncated: true` while the card names another
  //     category — stamped on one branch, rendered on another (the A1 class). Measured 2026-09-25:
  //     3 of 7 note-bearing prod rows carried a different category (the retired
  //     TEMPLATE_SCOPE_MISMATCH), so the shape is not hypothetical.
  //  2. THE RETRY STATE, as a transcription. Only facts PROVABLY about the FINAL turn are named: a
  //     skip returns the max_tokens response, a retry that itself stops at max_tokens IS the final
  //     response, and a retry that threw keeps the original — every max_tokens stop exits the loop.
  //     A retry that returned any OTHER stop reason ran on an EARLIER turn (e.g. #89's correction
  //     turn truncated later), so its stop reason is NOT rendered as if it described this one.
  //     Observed 2026-09-25: 3 of 3 surviving prod rows with an R4 retry still ended truncated.
  // NO `ABSENT` token, deliberately: an artifact predating F2 carries no field, and a
  // blocking-flavoured token would be false for it; `false` is the common clean state.
  // Protocol 10: every word is a transcription of a stamped field — no judgement of the partial.
  const tl = exec.toolLoop;
  if (tl && typeof tl === 'object' && tl.deliverableTruncated === true) {
    facts.push(`truncation: final stop max_tokens (${truncationRetryState(tl)})`);
  }
  // F-A (2026-09-10): chained-context coverage — rendered whenever chain-capable predecessors exist,
  // predecessors 0 INCLUDED (the case that used to vanish), with the drop reasons.
  if (exec.chainedContext && typeof exec.chainedContext === 'object') {
    const cc = exec.chainedContext;
    const nc = Array.isArray(cc.notChained) && cc.notChained.length
      ? `; notChained: ${cc.notChained.map((n) => `${n.taskId}:${n.reason}`).join(', ')}` : '';
    // A11/C8 (2026-09-16): cross-pipeline entries INHERITED from the stage's owning leg. Rendered as
    // its own clause because it is its own axis — these entries cross no dependency edge, so folding
    // them into the `N of M chain-capable` counts would move the gate's numerator. It is rendered at
    // all because without it an injected-only child's line reads `0 of 0 chain-capable`, which is a
    // TRUE sentence that leaves a reasoner with a false picture: zero coverage, on an execution that
    // was handed an upstream deliverable. The denominator (`of M`) and the skip REASONS both render
    // — a bare count would tell a reader something was dropped and deny it the subject (F7).
    // Byte-identical to the pre-2026-09-16 line whenever nothing was inherited and nothing was on
    // offer, which is every non-program execution and every artifact predating the fix.
    const inh = typeof cc.inheritedPredecessors === 'number' ? cc.inheritedPredecessors : 0;
    const offered = typeof cc.legCrossPipelineEntries === 'number' ? cc.legCrossPipelineEntries : 0;
    // ⚠️ The skip list is part of the FIRING condition, not only of the text. `legCrossPipelineEntries`
    // counts POST-POLICY candidates, so a leg whose every entry was policy-filtered reports 0 while
    // `inheritedSkipped` names the filtered entries — keying the clause on the counts alone would
    // suppress exactly the rows that explain a zero.
    const skips = Array.isArray(cc.inheritedSkipped) ? cc.inheritedSkipped : [];
    let inherited = '';
    if (inh > 0 || offered > 0 || skips.length > 0) {
      const from = typeof cc.inheritedFromLeg === 'string' ? ` from leg ${cc.inheritedFromLeg}` : '';
      const skipped = skips.length
        ? `; inheritedSkipped: ${skips.map((n) => `${n.taskId}:${n.reason}`).join(', ')}` : '';
      inherited = `; inherited ${inh} of ${offered} cross-pipeline${from}${skipped}`;
    }
    facts.push(`chainedContext: ${cc.predecessors} of ${cc.chainCapablePredecessors} chain-capable (degraded ${cc.degradedPredecessors}${nc}${inherited})`);
  }
  // H-4 (2026-09-10): marker presence — which machine-parsed blocks the platform found (a fact).
  if (exec.markerPresence && typeof exec.markerPresence === 'object') {
    const mp = exec.markerPresence;
    const t = (b) => (b === true ? '✓' : '✗');
    facts.push(`markerPresence: harvested ${t(mp.harvestedAllocations)} derived ${t(mp.derivedValues)} consumed ${t(mp.consumedValues)}`);
  }
  if (exec.reviewerVerdict && typeof exec.reviewerVerdict === 'object') {
    const rv = exec.reviewerVerdict;
    const blocking = Array.isArray(rv.blocking) ? rv.blocking.length : 0;
    facts.push(`reviewerVerdict: ${rv.approved ? 'approved' : 'rejected'}${blocking ? ` (${blocking} blocking)` : ''}`);
    // WARNINGS-INVISIBLE (2026-10-08): the reviewer's own transcribed warnings — rendered ONLY when > 0, so every
    // reviewer card without one stays byte-identical. Ids only; the text lives on the leg fact and the report.
    if (Array.isArray(rv.warnings) && rv.warnings.length > 0) {
      const ids = safeWarningIds(rv.warnings.map((w) => w && w.id));
      facts[facts.length - 1] += `, warnings ${rv.warnings.length + (rv.warningsOverflowCount || 0)} (${ids})`;
    }
  }
  if (exec.derivationContainment && typeof exec.derivationContainment === 'object') {
    const dc = exec.derivationContainment;
    // `harvestedCount` is the DERIVING TEST for a no-derived-values-block leg (present ⇒ harvested a
    // pool and emitted nothing ⇒ refused/dropped ⇒ blocking; absent ⇒ nothing to derive ⇒ benign).
    // It MUST render here: SYNTHESIZE Step 2 reads the fact off this card, so a field the card omits
    // is a field the gate cannot gate on — the exact failure that made `upstreamContainment` inert on
    // Run 15 (and run-8 GAP-1 before it). Rendered only when present, so absent stays distinguishable
    // from zero and the no-harvest shape is byte-identical to before.
    const harvestSuffix = typeof dc.harvestedCount === 'number' ? `, harvestedCount ${dc.harvestedCount}` : '';
    // P0 FIX 2026-08-03 — `violations` MUST render on the checked:FALSE branch too.
    // It did not, and `consumed-value-mismatch` is stamped ONLY inside `checked === false`
    // (derivation-containment-enrichment.ts:272). The two conditions are mutually exclusive, so that
    // violation class was STRUCTURALLY UNRENDERABLE: a consuming leg that applied a /30 where upstream
    // derived a /31 produced a Facts line BYTE-IDENTICAL to a clean leg, and the consuming-leg
    // exception then positively cleared it. `cd8ad793` ("acceptance check 1 made mechanical") shipped
    // inert for that reason, and its body's claim of "no new gate wiring" was false at this boundary.
    // Found by the 2026-08-03 taxonomy panel (boundary-contract F1), runtime-proven before the fix.
    // Instance 4 of this module's stamp -> render -> gate class; see the two comments below for 1-3.
    // Empty when there are no violations, so every previously-rendered shape stays byte-identical.
    const violationSuffix = (dc.violations || []).length ? `, ${dc.violations.length} violation(s)` : '';
    // F7 FIX 2026-08-03 — RENDER WHAT IS UNCOVERED, not just how many.
    // VT-14 Run 23: a `vlan` value landed in `unsupported[]`, the card said `1 unsupported`, and Node C
    // — instructed by `needs-node-c` to decide and state what it relied on — discharged the obligation
    // by re-verifying the CIDR derivation, which was already covered and never in question. It then
    // reported "observed nothing anomalous". It was asked to verify a derivation the card refused to
    // name. An escape hatch that cannot say what escaped is a rubber stamp with extra steps.
    // Kinds only, deduped and capped: the VALUES can be long and this line is size-sensitive, and the
    // kind is what tells a reader whether the gap is one they can reason about at all.
    const unsupportedKinds = [...new Set((dc.unsupported || [])
      .map(u => (u && typeof u === 'object' ? u.kind : undefined))
      .filter(k => typeof k === 'string' && k.length > 0))];
    const unsupportedSuffix = (dc.unsupported || []).length
      ? `, ${dc.unsupported.length} unsupported${unsupportedKinds.length
          ? ` (${unsupportedKinds.slice(0, 3).join(', ')}${unsupportedKinds.length > 3 ? `, +${unsupportedKinds.length - 3} more` : ''})`
          : ''}`
      : '';
    facts.push(`derivationContainment: ${dc.checked
      ? `checked, ${(dc.violations || []).length} violation(s)${unsupportedSuffix}`
      : `NOT checked (${dc.reason || 'no reason given'}${harvestSuffix}${violationSuffix})`}`);
    // Consuming-leg attribution (2026-07-29). APPEND-ONLY — the segment above is fixture-pinned
    // and load-bearing for the program gate; this adds a suffix and never alters it.
    // WHY IT MUST BE HERE: pov-program SYNTHESIZE Step 2 tells the gate to read the fact off THIS
    // card, so a field absent here is a field the gate cannot gate on. The v1.0.18 taxonomy makes
    // `harvest-block-missing-or-unparseable` non-blocking only when upstreamContainment.green — and
    // treats ABSENT as fail-closed, so omitting it here would silently re-park every correct
    // sequenced run (the run-8 GAP-1 failure mode this whole module exists to prevent).
    // G2 (2026-08-03) — ABSENCE MUST BE A POSITIVE TOKEN ON THE CARD, not a rule in prose.
    // Every other segment here is conditional, so an absent object prints NOTHING: no token to read,
    // no anomaly to notice. That is the Run-15 shape verbatim (a tier asserted green:true for a field
    // absent from the artifact), and a derived disposition makes it strictly worse because it is more
    // trusted — a reader seeing no disposition beside a benign-looking `NOT checked (...)` has been
    // handed a card that reads clean. Rendered from the ABSENCE itself, at render time.
    const cdp = dc.containmentDisposition;
    // Scope fact (2026-08-19, morning-list #5): the disposition is a PROGRAM-release conjunct —
    // on a standalone pipeline (e.g. an artifact-synthesis run, which has no author child by
    // design) a 'blocking' disposition gates nothing and read as a scary anomaly on an approved
    // run. The suffix states the consumer, true in both contexts; it weakens nothing (the
    // program gate still reads the disposition word itself). The ABSENT token is untouched —
    // its G2 wording is load-bearing.
    // FRESH-INSTALL-PLATFORM-FINDINGS (n) (2026-11-29, Track C text, Protocol 16 arm): a PROGRAM harness's own fact is the
    // tier-inapplicable shape `{ tier: 'program', applicable: false }` (H-3, derivation-containment-enrichment.ts), which returns
    // before any disposition is computed, so the program card printed the LEG token `ABSENT ⇒ treat as blocking` about a fact
    // that is never computed at that tier. That shape now prints what is true of it. The leg-tier ABSENT token (G2) is
    // byte-identical and fixture-pinned (test:lean-card-facts), and a program fact that DOES carry a disposition renders as before.
    const programTierUncomputed = dc.tier === 'program' && dc.applicable === false;
    // PROGRAM-GATE-FACTS-ON-REPORT-RUNS (2026-12-05): the shared predicate AND the exact no-author-child reasons ⇒ the scope text
    // replaces the stored word on THIS line only. Every other card is byte-identical (test:lean-card-facts NA* fixtures).
    const noAuthorReport = !!(cdp && typeof cdp === 'object' && dc.reason === 'no-author-child'
      && cdp.reason === 'no-author-child-leg-kind-undecidable' && isNoAuthorStandaloneReportStamp(exec));
    facts.push(`containmentDisposition: ${noAuthorReport
      ? noAuthorReportScopeText(exec)
      : cdp && typeof cdp === 'object' && cdp.disposition
      ? `${cdp.disposition} (${cdp.reason || 'no reason given'}) [program-gate conjunct]`
      : programTierUncomputed
        ? 'not computed at program tier (each leg\'s card carries its own)'
        : 'ABSENT ⇒ treat as blocking'}`);

    // VALUE LEG (value-chain build B4, 2026-10-02). APPEND-ONLY and only when `legShape` is present, so every
    // existing card is byte-identical. The pov-program SYNTHESIZE text (VALUE_LEG_SYNTHESIZE_BLOCK, folded in from
    // value-chain-program at promotion E) names these segments EXACTLY (`legShape: value`, `value:` / `NONE STAMPED`,
    // `orphanCheck: not applicable (value leg)`) — rename one and test:value-leg-containment's two-way pin goes red.
    // The VALUE renders because the value gate is reading for it (EF F7); kind + value verbatim, no adjective.
    const ls = dc.legShape;
    if (ls && typeof ls === 'object' && ls.shape === 'value') {
      facts.push('legShape: value');
      const dv = Array.isArray(dc.derivedValues)
        ? dc.derivedValues.filter(d => d && typeof d.kind === 'string' && typeof d.value === 'string')
        : [];
      facts.push(`value: ${dv.length ? dv.map(d => `${d.kind} ${d.value}`).join(', ') : 'NONE STAMPED'}`);
      // VALUE-LEG-GIT (owner G2-d, 2026-11-06): the value leg's live-evidence SUMMARY WORD beside the value (e.g. `git-only` — derived
      // from Git files, not checked against the running devices). A fact; gates nothing. Rendered ONLY when the execution carries a
      // checked liveEvidence stamp (a declared value leg at network-derivation ≥ 1.3.0), so every existing value card is byte-identical.
      const le = exec.liveEvidence;
      if (le && typeof le === 'object' && le.checked === true && typeof le.summary === 'string' && /^[a-z-]{1,40}$/.test(le.summary)) {
        // sec-ops F1 (2026-11-06): the scope clause the §6 render carries — the word is about the DECLARED devices only.
        facts.push(`liveEvidence: ${le.summary} (declared devices)`);
      }
      facts.push('orphanCheck: not applicable (value leg)');
    }

    const uc = dc.upstreamContainment;
    if (uc && typeof uc === 'object') {
      const legs = Array.isArray(uc.legs) ? uc.legs : [];
      facts.push(`upstreamContainment: ${uc.green ? 'green' : 'NOT green'} (${legs.length} leg${legs.length === 1 ? '' : 's'})`);
    }
    // D3 (2026-10-31, K8S-ARCHITECT-CONSUMED-AS-DERIVED): `## Derived Values` entries equal to an upstream derived
    // value, checked on the CONSUMED path instead. Rendered only when stamped (every other card byte-identical), and
    // it names WHAT (kind + value, verbatim) so a reader seeing the marker line's `derived ✓` beside a consumed
    // disposition is told why. No ABSENT token: absence means nothing was rerouted, which is the common case.
    const cid = dc.carriedInDerivedBlock;
    if (cid && typeof cid === 'object' && Array.isArray(cid.entries) && cid.entries.length) {
      const ents = cid.entries.filter((e) => e && typeof e.kind === 'string' && typeof e.value === 'string');
      facts.push(`carriedInDerivedBlock: ${ents.map((e) => `${e.kind} ${e.value}`).join(', ')} (equals upstream; checked as consumed)`);
    }
    // DELEGATED UPSTREAM (PHASE4-CONTAINMENT-PROPAGATION, 2026-10-12; owner decision B2). Keyed on the
    // disposition REASON and nothing else, so every other card — the other green-false ones included —
    // is byte-identical. It names WHAT (F7): the upstream leg(s) whose own question this consumer
    // inherits, with the reason each stamped, and the stamped check-1 state, because `0 violation(s)`
    // above reads "compared and equal" when nothing was compared. pov-program BRANCH D4 reads these
    // two segments; an absent subject renders a positive token, never nothing (G2).
    if (cdp && typeof cdp === 'object' && cdp.reason === 'consuming-leg-upstream-delegated') {
      const inp = cdp.inputs && typeof cdp.inputs === 'object' ? cdp.inputs : {};
      const ud = Array.isArray(inp.upstreamDelegated)
        ? inp.upstreamDelegated.filter((u) => u && typeof u.taskId === 'string') : [];
      // Bug Class 85 (2026-10-22; pipeline-harness's D4 requirements 1 + 2): a G4 subject names the consumed
      // KIND its own net never checked, a G5 subject is named as the MIDDLE leg with the deriving legs reached
      // through it. Both clauses render only when stamped, so every earlier card is byte-identical.
      const subjectClauses = (u) => [
        Array.isArray(u.uncheckedKinds) && u.uncheckedKinds.length
          ? `consumed ${u.uncheckedKinds.join(', ')} NOT machine-checked upstream` : null,
        Array.isArray(u.middleLegFor) && u.middleLegFor.length
          ? `middle leg — values reached through it from ${u.middleLegFor.join(', ')}` : null,
      ].filter(Boolean);
      facts.push(`upstreamDelegated: ${ud.length
        ? ud.map((u) => {
          const extra = subjectClauses(u);
          return `${u.taskId} (${u.dispositionReason || 'no reason given'}${extra.length ? `; ${extra.join('; ')}` : ''})`;
        }).join(', ')
        : 'NONE STAMPED ⇒ treat as blocking'}`);
      // D4 requirement 3: per kind what ran, and never "check 1 NOT run" for a kind that WAS compared. The two
      // original strings are kept verbatim for the uniform states (D4's preamble quotes one of them).
      const byKind = Array.isArray(inp.consumedValueCheckByKind)
        ? inp.consumedValueCheckByKind.filter((k) => k && typeof k.kind === 'string') : [];
      const kindText = (k) => (k.state === 'ran-no-mismatch'
        ? `${k.kind}: check 1 ran (ran-no-mismatch)`
        : k.state === 'ran-against-unchecked-upstream'
          ? `${k.kind}: check 1 ran against an upstream value never machine-checked (ran-against-unchecked-upstream)`
          : `${k.kind}: check 1 NOT run (${k.state || 'state not stamped'})`);
      facts.push(`consumedValueCheck: ${byKind.length
        ? byKind.map(kindText).join('; ')
        : inp.consumedValueCheck === 'ran-no-mismatch'
          ? 'check 1 ran (ran-no-mismatch)'
          : `check 1 NOT run (${inp.consumedValueCheck || 'state not stamped'})`}`);
    }
  }
  // ROLLBACK CONTAINMENT (net #3, 2026-09-11) — rendered from the FIRST commit that stamps it.
  // §5.1 convention (ruled 2026-09-11): a net ships with its render or with a recorded reason for
  // having none; it never passes through a stamped-and-invisible interval. Two earlier nets ARE
  // stamped and whitelisted while rendering nowhere here; they are remediated when the net registry
  // lands, and this net was not allowed to become a third.
  //
  // ⚠️ THOSE TWO ARE DELIBERATELY NOT NAMED IN THIS COMMENT. The execution-facts discovery carries
  // an `expect 0` tripwire that greps this file for their identifiers, so that a non-zero result
  // means the gap was CLOSED. Naming them in prose makes that grep non-zero while the gap is still
  // open — a checking tool made to lie by a comment about it. Same class as the derivation
  // -containment discovery's "no backtick in this comment" note.
  //
  // ⚠️ NO `ABSENT` TOKEN HERE, and that is a RULING, not an oversight (H2, 2026-09-11). While the
  // fact gates nothing, ABSENT means "not yet produced" — a leg whose Author predates this net, or
  // one mid-flight across the deploy — so a blocking-flavoured token would be false. IF this ever
  // becomes a `programReleasable` conjunct, ABSENT must flip to fail-closed in the SAME commit
  // (the G2 precedent set by the derivation fact's own disposition token above — named indirectly
  // because a documented mention-count greps this file for that symbol); adopting the conjunct and
  // adopting fail-closed absence are one decision, not two.
  if (exec.rollbackContainment && typeof exec.rollbackContainment === 'object') {
    const rc = exec.rollbackContainment;
    if (rc.checked) {
      const missing = Array.isArray(rc.missing) ? rc.missing : [];
      // RENDER WHAT, NOT JUST HOW MANY (the F7 lesson). A count tells a reasoner something is wrong
      // and denies it the subject; Node C, asked to verify an unnamed line, verified the nearest
      // thing and reported "nothing anomalous". Capped because this line is size-sensitive.
      let detail = `${rc.restoreLinesFound}/${rc.restoreLinesTotal} restore lines found in harvest`;
      if (missing.length) {
        const names = missing.map((m) => (m && typeof m === 'object' ? m.line : String(m)))
          .filter((s) => typeof s === 'string' && s.length);
        let shown = [];
        let used = 0;
        for (const n of names) {
          if (used + n.length > MAX_MISSING_CHARS) break;
          shown.push(n);
          used += n.length + 2;
        }
        const more = names.length - shown.length;
        detail += ` — MISSING: ${shown.join(', ')}${more > 0 ? `, +${more} more` : ''}`;
      } else {
        detail += ' (0 missing)';
      }
      facts.push(`rollbackContainment: ${detail}`);
    } else {
      facts.push(`rollbackContainment: NOT checked (${rc.reason || 'no reason given'})`);
    }
    const rdp = rc.rollbackDisposition;
    if (rdp && typeof rdp === 'object' && rdp.disposition) {
      // PROGRAM-GATE-FACTS-ON-REPORT-RUNS (2026-12-05): same shared predicate + the exact `no-author-child` hoist reason. Re-reviewed
      // for ROLLBACK-NO-AUTHOR-CHILD (2026-12-06): the report branch keys on the hoist REASON, never the disposition, so report cards
      // render the same scope text under the old (`blocking (hard-gap)`) and new stored value — it stays first.
      const noAuthorReport = rc.checked !== true && rc.reason === 'no-author-child' && isNoAuthorStandaloneReportStamp(exec);
      // ROLLBACK-NO-AUTHOR-CHILD (2026-12-06): a NEW stamp (`benign (no-author-child-no-package)`) prints the checked facts in place of
      // the word (Protocol 10 worked example 2026-12-05: a verdict word kept beside a scope clause still wins). Keyed on the EXACT
      // disposition reason, so the 11 stored `blocking (hard-gap)` stamps re-render byte-identically. Literal mirrors
      // NO_AUTHOR_CHILD_NO_PACKAGE in rollback-containment.ts (test:rollback-containment pins the pair).
      const noAuthorNoPackage = !noAuthorReport && rc.checked !== true && rc.reason === 'no-author-child'
        && rdp.reason === 'no-author-child-no-package';
      facts.push(`rollbackDisposition: ${noAuthorReport ? noAuthorReportScopeText(exec)
        : noAuthorNoPackage ? NO_AUTHOR_NO_PACKAGE_TEXT
        : `${rdp.disposition} (${rdp.reason || 'no reason given'})`}`);
    }
  }
  // ── dialectLint + contractPropagation (2026-09-12, stage 2b) ──────────────────────────────
  //
  // STAMPED AND WHITELISTED SINCE 2026-08-25 / 2026-08-26, AND RENDERED NOWHERE UNTIL TODAY. Both
  // survived every parity suite because a fact that is written correctly and read by nobody is
  // green at every layer in isolation — the A1/F7 class. The registry's render-required field is
  // the mechanical end of that state; these two blocks are the debt it was built to repay.
  //
  // Render WHAT, not how many. A bare count tells a reasoner something is wrong and denies it the
  // subject, which is how Node C came to "verify" the nearest thing and report nothing anomalous.
  if (exec.dialectLint && typeof exec.dialectLint === 'object') {
    const dl = exec.dialectLint;
    if (dl.checked !== true) {
      facts.push(`dialectLint: NOT checked (${dl.reason || 'no reason given'})`);
    } else {
      const v = Array.isArray(dl.violations) ? dl.violations : [];
      const parts = [];
      if (v.length) {
        const named = v.slice(0, 3).map((x) => `${x.token || '?'}${typeof x.line === 'number' ? `@L${x.line}` : ''}`).join(', ');
        parts.push(`${v.length} banned (${named}${v.length > 3 ? `, +${v.length - 3} more` : ''})`);
      } else {
        parts.push('0 banned');
      }
      const t = dl.transcription;
      if (t && typeof t.linesRequired === 'number' && t.linesRequired > 0) {
        // BOTH counts, deliberately. A REMOVAL leg legitimately reads near-zero and a DEPLOY leg
        // that dropped a line reads high-but-not-complete; naming only the misses makes those two
        // indistinguishable, which is the false positive dialect-lint's own SCOPE_NOTE warns about.
        const miss = Array.isArray(t.missing) ? t.missing : [];
        let seg = `transcription ${t.linesPresent || 0}/${t.linesRequired}`;
        if (miss.length) {
          let shown = miss.slice(0, 2).join(', ');
          if (shown.length > MAX_MISSING_CHARS) shown = `${shown.slice(0, MAX_MISSING_CHARS - 1)}…`;
          seg += ` (missing: ${shown}${miss.length > 2 ? `, +${miss.length - 2} more` : ''})`;
        }
        parts.push(seg);
      }
      facts.push(`dialectLint: ${parts.join(' · ')}`);
    }
  }
  if (exec.contractPropagation && typeof exec.contractPropagation === 'object') {
    const cp = exec.contractPropagation;
    if (cp.checked !== true) {
      facts.push(`contractPropagation: NOT checked (${cp.reason || 'no reason given'})`);
    } else {
      const kids = Array.isArray(cp.children) ? cp.children : [];
      const executed = kids.filter((k) => k.executed);
      const starved = executed.filter((k) => !k.hasInterfaceContract);
      if (!starved.length) {
        facts.push(`contractPropagation: ${executed.length} of ${executed.length} executed children held the contract`);
      } else {
        const first = starved[0];
        const absent = Array.isArray(first.canonicalLinesAbsentFromBrief) ? first.canonicalLinesAbsentFromBrief.length : 0;
        facts.push(`contractPropagation: ${starved.length} of ${executed.length} children STARVED (${first.role || '?'} — ${absent} canonical lines absent from brief)`);
      }
    }
  }
  // contractApplicability rides NESTED inside both facts above (E3b) and is rendered as their
  // qualifier rather than as a fact of its own — a standalone pipeline's absent contract is
  // BY DESIGN, and a reader told only "no-contract" grades it as a gap (9 of 37 archived legs did).
  for (const key of ['dialectLint', 'contractPropagation']) {
    const ca = exec[key] && typeof exec[key] === 'object' ? exec[key].contractApplicability : null;
    if (ca && typeof ca === 'object' && ca.expected === false) {
      facts.push(`contractApplicability(${key}): none expected (${ca.basis || 'no basis given'})`);
      break;
    }
  }
  // RWF C.3 (2026-09-26) — three retry/freshness facts. Each renders ONLY when present, and every word is a
  // transcription of a stamped or computed field (Protocol 10).
  // supersession: keep-best's audit on a stamped retry. `supersededById` present = this run LOST to its
  // target; `skipped` = the comparison was deliberately not run (changed or unknown input), so this run stays
  // authoritative; `keep-best-error` = the comparison threw. Absence means "not a stamped retry", nothing more.
  const ss = exec.supersession;
  if (ss && typeof ss === 'object') {
    if (typeof ss.supersededById === 'string') {
      const why = Array.isArray(ss.reasons) && ss.reasons.length ? ` (${ss.reasons.map((r) => String(r).split(':')[0]).join(', ')})` : '';
      facts.push(`supersession: superseded by ${ss.supersededById}${why}`);
    } else if (typeof ss.skipped === 'string') {
      facts.push(`supersession: comparison skipped (${ss.skipped}) — this run is authoritative`);
    } else if (ss.checked === false) {
      facts.push(`supersession: NOT compared (${ss.reason || 'no reason given'})`);
    }
  }
  // verdictFresh: computed at READ time on a reviewer's card (agent.results): were the predecessor executions
  // it judged still the authoritative ones now? yes | no | unknown — unknown is never "yes".
  if (typeof exec.verdictFresh === 'string') {
    const stale = Array.isArray(exec.verdictFreshPredecessors)
      ? exec.verdictFreshPredecessors.filter((p) => p && p.match === false).map((p) => p.taskId) : [];
    facts.push(`verdictFresh: ${exec.verdictFresh}${stale.length ? ` (changed since review: ${stale.join(', ')})` : ''}`);
  }
  // verdictFreshness: the leg-synthesize STAMP (what was true when the leg's outcome was stamped). Rendered
  // only when it says something: a proven `different`, or an unchecked state other than "no reviewer".
  const vf = exec.verdictFreshness;
  if (vf && typeof vf === 'object') {
    if (vf.match === 'different') {
      const ids = Array.isArray(vf.predecessors) ? vf.predecessors.filter((p) => p && p.match === false).map((p) => p.taskId) : [];
      facts.push(`verdictFreshness: different${ids.length ? ` (${ids.join(', ')})` : ''}`);
    } else if (vf.checked === false && vf.reason !== 'no-reviewer' && vf.reason !== 'program-tier') {
      facts.push(`verdictFreshness: NOT checked (${vf.reason || 'no reason given'})`);
    }
  }
  // reviewerWarnings: the leg-synthesize STAMP (WARNINGS-INVISIBLE, 2026-10-08; audit A3 — AR's rule). Key absent
  // (every artifact before the feature) ⇒ nothing, so past cards stay byte-identical. checked ⇒ the count, `0`
  // included: a clean zero must be readable at program SYNTHESIZE. Not checked ⇒ the named reason, except
  // no-reviewer (nothing to say). Count + ids only — a FACT, never a pass/fail glyph; it gates nothing.
  const rwf = exec.reviewerWarnings;
  if (rwf && typeof rwf === 'object') {
    if (rwf.checked === true) {
      const n = typeof rwf.count === 'number' ? rwf.count : 0;
      const ids = Array.isArray(rwf.ids) ? safeWarningIds(rwf.ids) : '';
      facts.push(`reviewerWarnings: ${n}${n > 0 && ids ? ` (${ids})` : ''}`);
    } else if (rwf.reason !== 'no-reviewer') {
      facts.push(`reviewerWarnings: not checked (${rwf.reason || 'no reason given'})`);
    }
  }
  // FORM CORRECTION (mechanical-reflection-trigger Step B, 2026-10-07; plan decision D3). APPEND-ONLY and rendered
  // ONLY when `toolLoop.formCheck.correction.attempted === true`, so every card where no correction ran — every
  // non-Author card, every Author card with the flag off or no undercount — stays byte-identical. Only a
  // `config_change_author` execution ever carries `formCheck`; this is the Author's card. It is never PUSHED to a
  // Reviewer (no §6 render; the context chainer does not copy `toolLoop`), and D9 — showing the fact to the Reviewer —
  // is DEFERRED. A Reviewer that PULLS its sibling Author's card via `agent.results` can read it (review M2, accepted).
  // Protocol 10: every word transcribes a stamped field — attempted, the decision-point hit kinds, adopted or the
  // guard's named reason, the re-check count. No judgement of the package.
  if (tl && typeof tl === 'object' && tl.formCheck && typeof tl.formCheck === 'object') {
    const fc = tl.formCheck;
    const c = fc.correction && typeof fc.correction === 'object' ? fc.correction : null;
    if (c && c.attempted === true) {
      const n = typeof c.decisionTriggerHitsTotal === 'number' ? c.decisionTriggerHitsTotal : null;
      // B-L1: the kind list sits under "N trigger hits", so it lists TRIGGER kinds only (decisionHits holds all kinds).
      const kinds = {};
      for (const h of Array.isArray(c.decisionHits) ? c.decisionHits : []) {
        if (h && FORM_TRIGGER_KINDS.includes(h.kind)) kinds[h.kind] = (kinds[h.kind] || 0) + 1;
      }
      const kindList = Object.entries(kinds).map(([k, v]) => `${k} ×${v}`).join(', ');
      const what = `${n === null ? '?' : n} trigger hit${n === 1 ? '' : 's'}${kindList ? ` (${kindList})` : ''}`;
      let outcome;
      if (c.adopted === true) {
        const re = fc.textSource === 'form-correction' && typeof fc.triggerHitsTotal === 'number'
          ? `, re-check ${fc.triggerHitsTotal} trigger hit${fc.triggerHitsTotal === 1 ? '' : 's'}` : '';
        // B-L1: fact-only hits the correction legitimately left in place are named, never dropped silently.
        const other = typeof c.postHitsTotal === 'number' && typeof c.postTriggerHitsTotal === 'number' && c.postHitsTotal > c.postTriggerHitsTotal
          ? `, ${c.postHitsTotal - c.postTriggerHitsTotal} other hit${c.postHitsTotal - c.postTriggerHitsTotal === 1 ? '' : 's'}` : '';
        outcome = `adopted${re}${other}`;
      } else {
        // B-L2: a NEUTRAL observation about the discarded correction — not a finding about the Author's package.
        const phrase = (c.notAdoptedReason && NOT_ADOPTED_PHRASES[c.notAdoptedReason]) || 'no reason given';
        outcome = `correction not adopted (guard: ${phrase}); the persisted package is the Author's original`;
      }
      facts.push(`formCheck: correction attempted on ${what} → ${outcome}`);
    }
  }
  // PLATFORM-HELD-BYTES Stage B V-9 (2026-10-15; EF n3-5), Phase 10 (2026-10-17, panel EF-S7): the held-edit application, keyed on
  // the PRESENCE of the conditional fact. Since the fold the fact is stamped on EVERY held-capable (observability-config) leg's
  // Author, so every obs card carries this segment — including `no-edits (0/0)` / `no-base (0/0)` on a package that touched no held
  // file. The stamp's own `outOfScope: true` (the platform's scope decision, held-bytes/scope.ts) renders as `; out of scope` so Node C
  // and pov-program SYNTHESIZE read the same fact the carrier acted on. Non-held-capable cards stay byte-identical. Whitelisted only.
  // Paths come from the digest's `files` rows, already R9-defanged at stamp; one-lined here so a newline cannot break the
  // card's single line.
  const ea = exec.editApplication;
  if (ea && typeof ea === 'object' && typeof ea.state === 'string') {
    const one = (v) => String(v).replace(/[\r\n\t|]+/g, ' ');
    const counts = typeof ea.applied === 'number' && typeof ea.total === 'number' ? `${ea.applied}/${ea.total}` : '?/?';
    const refused = ea.refused && typeof ea.refused === 'object'
      ? Object.entries(ea.refused).filter(([, n]) => typeof n === 'number' && n > 0).map(([k, n]) => `${one(k)}×${n}`).join(', ')
      : '';
    const mode = ea.state === 'applied' ? (typeof ea.diffOnlyFiles === 'number' && ea.diffOnlyFiles > 0 ? 'diff-only' : 'replace-file') : null;
    const trunc = ea.digestTruncated === true ? '; digest truncated' : '';
    const oos = ea.outOfScope === true ? '; out of scope' : '';
    facts.push(`editApplication: ${one(ea.state)} (${counts}${refused ? `; refused: ${refused}` : ''}${mode ? `; ${mode}` : ''}${trunc}${oos})`);
    if (Array.isArray(ea.files) && ea.files.length) {
      const rows = ea.files.filter((f) => f && typeof f === 'object').map((f) => `${one(f.handle)} ${one(f.path)}`);
      facts.push(`heldFiles: ${rows.join(', ')}${typeof ea.filesOmitted === 'number' && ea.filesOmitted > 0 ? `, +${ea.filesOmitted} more` : ''}`);
    }
  }
  return facts.length ? `**Facts:** ${facts.join(' | ')}` : null;
}

/**
 * A5 FIX 2026-08-03 — the gate's read surface must not be a TRUNCATION ARTIFACT.
 *
 * `leanFactsLine` was reachable only from the lean-summary builders, which run only when
 * `!verbose && formattedText.length > 3000`. The non-truncated formatter renders no containment
 * fields at all (grep `derivationContainment` in analytics-formatters.js: zero hits). So the
 * containment fact — the thing pov-program SYNTHESIZE Step 2 tells the gate to read off this card —
 * was invisible in TWO common cases:
 *   1. a response that happens to come in under 3,000 chars, and
 *   2. ANY `verbose: true` call, which skips the lean path entirely.
 * In both, the gate is told to read a fact that is not on the page. Found by boundary-contract F6
 * (taxonomy panel, 2026-08-03); it also bounds what the A1 render fix buys, since A1 renders into a
 * line that may not exist.
 *
 * Idempotent by construction: the lean summary already embeds the line, so this is a no-op there.
 *
 * @param {string} text  the response body about to be returned
 * @param {object} exec  the execution carrying the hoisted fact fields
 * @returns {string} text, with the Facts line appended when it was missing
 */
function appendFactsLine(text, exec) {
  if (typeof text !== 'string' || !text) return text;
  if (text.includes('**Facts:** ')) return text; // lean summary already carries it
  const line = leanFactsLine(exec);
  return line ? `${text}\n\n${line}` : text;
}

module.exports = { leanFactsLine, appendFactsLine, NOT_ADOPTED_PHRASES, FORM_TRIGGER_KINDS, NO_AUTHOR_STAGE_PROTOCOLS, isNoAuthorStandaloneReportStamp, NO_AUTHOR_NO_PACKAGE_TEXT };
