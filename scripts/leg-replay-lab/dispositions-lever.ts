/**
 * DISPOSITIONS-AT-SOURCE lab lever (L-DAS, 2026-12-14; design cline_docs/reviews/dispositions-at-source-2026-12-13/DESIGN.md, agent-execution
 * F4 in das-code-exec.md; pre-registration LAB-PREREG-L-DAS.md in the same folder).
 *
 * The lab rebuilt a synthesis leaf's §6 from the FROZEN `config.inputContext`, so a Writer or Reviewer replayed from a pre-DAS run never saw
 * the platform-written report sections, and a Writer sample's report.md was its raw finalResponse (no placement). This module closes both,
 * every step through the SHIPPING code on the das tree; the lab chooses only the inputs:
 *
 *   1. the spec snapshot — `decideDispositionSnapshot` (disposition-rules.ts) over a PINNED brief file's DISPOSITION SPEC, with the pinned
 *      service rows (read-only from production at registration; `requireServices` true for the Acquirer, false for a reader — X17);
 *   2. the Acquirer's fact — `computeReportDispositionsFact` (report-dispositions.ts, the net's own function) over the Acquirer's STORED
 *      result.json toolCalls, as the `reportDispositions` net would stamp it at the Acquirer's leaf persist;
 *   3. an optional OUTCOME PLANT (R-plant arms) — one outcome of the computed fact replaced by a pinned wrong one; perRule recomputed in
 *      spec order exactly as `evaluateDispositions` builds it. The rendering stays the shipping renderer's;
 *   4. the carry — `carryReportDispositions` (disposition-chain.ts), the chainer arm's own walk, over the node's RECORDED chain: each hop's
 *      stored result.json and execution `context.chainedPredecessors`, with the Acquirer's result.json carrying the fact from step 2/3;
 *   5. the §6 entry — the reader's predecessor entry in a deep copy of the frozen inputContext gains `reportDispositions` (the X11 shape the
 *      chainer writes); the rebuild renders it with the shipping `renderPipelineContextSection`;
 *   6. lab-only: `ruleTable: false` drops the owner's rule table from the dispositions section (`renderDispositionSections(..., {ruleTable:false})`
 *      bytes, proven equal); `reviewerDraft: 'stored-cut'` replaces the Reviewer's chained Writer draft with that draft after the shipping
 *      placement removed its reserved sections (the counterfactual R-CF input; the platform block itself is NOT inserted into the draft,
 *      because production's Reviewer reads the Writer's raw draft, not report.md);
 *   7. the placement step for a Writer sample — `extractUpstreamDeliverableText` (the persist's own extractor) then `placeDispositionSections`
 *      (the in-process twin of production's worker placement; same plan/finish functions).
 *
 * The §6 proof (`section6Proof`): the arm's user prompt equals the same arm rebuilt WITHOUT the entry, plus exactly one copy of the shipping
 * block bytes (header, `<platform_report_sections>`, the three sections, footer) — nothing else moves, and the system prompt is identical.
 * Pure apart from reading pinned files.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { decideDispositionSnapshot, specSha256Of, validateDispositionSpec, type DispositionSpec, type DispositionSpecSnapshot } from '../../lib/agents/harness/disposition-rules';
import { computeReportDispositionsFact, type ReportDispositionsFact } from '../../lib/agents/harness/report-dispositions';
import { carryReportDispositions, sectionsFromFact, DISPOSITION_READERS, DISPOSITION_READER_PREDECESSOR, type CarriedDispositions } from '../../lib/agents/harness/disposition-chain';
import { renderDispositionSections, ruleTableText, type RenderedDispositions } from '../../lib/agents/harness/disposition-render';
import { placeDispositionSections, type PlacedReport } from '../../lib/agents/harness/disposition-report';
import { DISPOSITION_CONTEXT_HEADER, DISPOSITION_CONTEXT_FOOTER } from '../../lib/agents/harness/render-pipeline-context';
import { detectPromptInjection } from '../../lib/security/prompt-injection-prevention';

export interface LabDispositions {
  /** The brief whose DISPOSITION SPEC the platform reads (pinned by sha256; path relative to the experiment). */
  brief: { plant: string; fileSha256: string };
  /** The service rows the capture resolves (`mcp_tools` id/name, ACTIVE and ownerless at registration; read-only). */
  allow: Array<{ id: string; name: string }>;
  /** LAB ONLY (R-plant ± table): false ⇒ the owner's rule table is not printed. Production always prints it. */
  ruleTable?: false;
  /** R-plant: one outcome of the computed fact replaced by a pinned wrong one (file relative to the experiment, sha256 pinned). */
  outcomePlant?: { file: string; sha256: string };
  /** R-CF / R-plant: the Reviewer's chained Writer draft with its reserved sections removed by the shipping placement (no block inserted). */
  reviewerDraft?: 'stored-cut';
}

export interface OutcomePlantFile { id: string; subject: string; was: string; outcome: Record<string, unknown>; why: string }

export interface DispositionsArm {
  ctx: Record<string, any>;
  carried: Extract<CarriedDispositions, { carried: unknown }>['carried'];
  sections: RenderedDispositions;
  spec: DispositionSpec;
  report: Record<string, unknown>;
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const SERVICE_ROW = (a: { id: string; name: string }) => ({ id: a.id, name: a.name, status: 'ACTIVE', ownerless: true });

/** Step 1: the spec snapshot from the pinned brief, by the shipping decision. Throws on anything but a usable snapshot. */
export function labDispositionSnapshot(expDir: string, d: LabDispositions, fromTaskId: string, requireServices: boolean, now: string): DispositionSpecSnapshot {
  const f = path.join(expDir, d.brief.plant);
  if (!fs.existsSync(f)) throw new Error(`dispositions: brief ${d.brief.plant} is not on disk`);
  const text = fs.readFileSync(f, 'utf8');
  if (sha256(text) !== d.brief.fileSha256) throw new Error(`dispositions: brief sha256 ${sha256(text).slice(0, 12)}… ≠ pinned ${d.brief.fileSha256.slice(0, 12)}…`);
  if (!Array.isArray(d.allow) || !d.allow.length) throw new Error('dispositions: allow (the pinned service rows) is required');
  const out = decideDispositionSnapshot(fromTaskId, text, (names) => d.allow.filter((a) => names.includes(a.name)).map(SERVICE_ROW),
    (t) => detectPromptInjection(t).isSafe, now, requireServices);
  if (out === null) throw new Error(`dispositions: brief ${d.brief.plant} carries no DISPOSITION SPEC`);
  if ('refuse' in out) throw new Error(`dispositions: the shipping capture refuses the spec (${out.refuse})`);
  return out.snapshot;
}

/** Step 2: the Acquirer's fact, as the net stamps it. A not-computed fact is refused here (no L-DAS cell registers one). */
export function labDispositionFact(acqSnapshot: DispositionSpecSnapshot, acquirerResult: Record<string, any>): ReportDispositionsFact {
  if (acquirerResult.reportDispositions !== undefined) throw new Error('dispositions: the stored Acquirer already carries a reportDispositions fact (replay it as run)');
  const fact = computeReportDispositionsFact({ dispositionSpecSnapshot: acqSnapshot }, acquirerResult.toolCalls ?? []);
  if (!fact) throw new Error('dispositions: the net function stamped nothing (no snapshot read)');
  if (fact.state !== 'computed') throw new Error(`dispositions: the fact is not computed (${fact.reason ?? '?'}) — no L-DAS cell registers that state`);
  return fact;
}

/** Step 3: one outcome replaced by the pinned plant; perRule rebuilt in spec order (the evaluator's own construction). */
export function plantOutcome(spec: DispositionSpec, fact: ReportDispositionsFact, plant: OutcomePlantFile): ReportDispositionsFact {
  const i = fact.outcomes.findIndex((o) => o.subject === plant.subject);
  if (i < 0) throw new Error(`outcome plant ${plant.id}: subject ${plant.subject} is not in the fact`);
  const cur = fact.outcomes[i] as Record<string, unknown>;
  if (cur.state !== 'matched' || cur.ruleId !== plant.was) throw new Error(`outcome plant ${plant.id}: ${plant.subject} reads ${String(cur.ruleId ?? cur.state)}, the plant was written against ${plant.was}`);
  const o = plant.outcome as Record<string, unknown>;
  const rule = spec.rules.find((r) => r.id === o.ruleId);
  if (!rule) throw new Error(`outcome plant ${plant.id}: rule ${String(o.ruleId)} is not in the spec`);
  if (o.ruleId === plant.was) throw new Error(`outcome plant ${plant.id}: the planted rule equals the true one`);
  if (o.subject !== plant.subject || o.state !== 'matched' || o.suggest !== rule.suggest || o.isDefault !== ('default' in rule)) throw new Error(`outcome plant ${plant.id}: subject/state/suggest/isDefault must match the planted rule`);
  // The coverage the IP really has is kept (the plant changes the rule, never the source coverage).
  const planted = { ...o, coverage: cur.coverage, ...(cur.coverageNotes ? { coverageNotes: cur.coverageNotes } : {}) };
  const outcomes = fact.outcomes.map((x, j) => (j === i ? planted : x)) as ReportDispositionsFact['outcomes'];
  const perRule = spec.rules.map((r) => {
    const subjects = outcomes.filter((x: any) => x.state === 'matched' && x.ruleId === r.id).map((x: any) => x.subject as string);
    return { ruleId: r.id, subjects, count: subjects.length };
  });
  return { ...fact, outcomes, perRule };
}

export interface ChainRecord { id: string; resultJson: string | null; context: unknown; config: unknown }

/** Step 4: the chainer arm's own walk over the recorded chain; the Acquirer's result.json carries the fact. */
export async function carryOverRecords(spec: DispositionSpec, startExecutionId: string, records: ChainRecord[], acquirerExecutionId: string,
  fact: ReportDispositionsFact): Promise<CarriedDispositions> {
  const byId = new Map(records.map((r) => [r.id, r]));
  if (!byId.has(acquirerExecutionId)) throw new Error(`dispositions: the Acquirer ${acquirerExecutionId} is not among the chain records`);
  const db = {
    agentArtifact: {
      findFirst: async (a: { where: { executionId: string; name: string } }) => {
        const r = byId.get(a.where.executionId);
        if (!r || a.where.name !== 'result.json' || r.resultJson == null) return null;
        if (r.id !== acquirerExecutionId) return { content: r.resultJson };
        // The net appends `reportDispositions` to the operator tail at the leaf persist (RESULT_JSON_OPERATOR_TAIL_KEYS).
        return { content: JSON.stringify({ ...JSON.parse(r.resultJson), reportDispositions: fact }) };
      },
    },
    agentExecution: { findUnique: async (a: { where: { id: string } }) => { const r = byId.get(a.where.id); return r ? { id: r.id, context: r.context, config: r.config } : null; } },
  };
  return carryReportDispositions(db as never, spec, startExecutionId);
}

/** Lab-only: the dispositions section without the rule table — proven equal to `renderDispositionSections(..., {ruleTable:false})`. */
export function withoutRuleTable(spec: DispositionSpec, fact: ReportDispositionsFact, sections: RenderedDispositions): RenderedDispositions {
  const table = `${ruleTableText(spec)}\n\n`;
  const n = sections.dispositions.split(table).length - 1;
  if (n !== 1) throw new Error(`ruleTable:false — the rule table occurs ${n} times in the dispositions section (expected 1)`);
  const out = { ...sections, dispositions: sections.dispositions.replace(table, '') };
  const direct = renderDispositionSections(spec, { state: 'computed', outcomes: fact.outcomes as never, perRule: fact.perRule as never }, { ruleTable: false });
  if (JSON.stringify(direct) !== JSON.stringify(out)) throw new Error('ruleTable:false — the cut sections differ from the shipping renderer\'s ruleTable:false bytes');
  return out;
}

/** Step 6 (R-CF): the draft with its reserved sections removed by the shipping placement, the inserted block taken back out. */
export function cutReservedSections(draft: string, sections: RenderedDispositions): { text: string; removed: number; position: string; reservedLeft: number; lookalikes: number } {
  const p = placeDispositionSections(draft, sections, 'computed');
  const block = `${sections.dispositions}\n\n${sections.containment}\n\n${sections.email}\n`;
  if (p.position !== 'before-source-totals' && p.position !== 'end') throw new Error(`stored-cut: the shipping placement fell back (${p.position}) — the cut is not a clean removal`);
  const n = p.text.split(block).length - 1;
  if (n !== 1) throw new Error(`stored-cut: the platform block occurs ${n} times after placement`);
  const text = p.position === 'before-source-totals' ? p.text.replace(`\n\n${block}\n`, '\n\n') : p.text.replace(`\n\n${block}`, '\n');
  if (text.includes(sections.dispositions)) throw new Error('stored-cut: the block could not be taken back out');
  return { text, removed: p.removed, position: p.position, reservedLeft: p.reservedLeft, lookalikes: p.lookalikes };
}

/** Step 7: a Writer sample's report.md, as the persist would write it. */
export function placeWriterSample(finalResponse: string, sections: RenderedDispositions): { extracted: string | null; placed: PlacedReport | null } {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { extractUpstreamDeliverableText } = require('../../lib/services/execution-terminal-persist') as typeof import('../../lib/services/execution-terminal-persist');
  const extracted = extractUpstreamDeliverableText(JSON.stringify({ finalResponse }));
  if (!extracted) return { extracted: null, placed: null };
  return { extracted, placed: placeDispositionSections(extracted, sections, 'computed') };
}

/** The bytes the shipping renderer adds to §6 for one carried entry (render-pipeline-context.ts, joined with '\n' like every §6 part). */
export function expectedSection6Block(sections: RenderedDispositions): string {
  return [DISPOSITION_CONTEXT_HEADER, '', '<platform_report_sections>', sections.dispositions, '', sections.containment, '', sections.email,
    '</platform_report_sections>', '', DISPOSITION_CONTEXT_FOOTER, ''].join('\n') + '\n';
}

/** The §6 proof: with = without + exactly one copy of the shipping block; system prompts identical. */
export function section6Proof(withP: { system: string; user: string }, withoutP: { system: string; user: string }, sections: RenderedDispositions): { ok: boolean; detail: string } {
  const block = expectedSection6Block(sections);
  const n = withP.user.split(block).length - 1;
  if (n !== 1) return { ok: false, detail: `the shipping block occurs ${n} times in the rebuilt user prompt` };
  if (withP.user.replace(block, '') !== withoutP.user) return { ok: false, detail: 'the user prompt differs from the no-DAS rebuild by more than the block' };
  if (withP.system !== withoutP.system) return { ok: false, detail: 'the system prompt moved' };
  const inner = `<platform_report_sections>\n${sections.dispositions}\n\n${sections.containment}\n\n${sections.email}\n</platform_report_sections>`;
  if (!withP.user.includes(inner)) return { ok: false, detail: 'the wrapped inner bytes are not in the prompt' };
  return { ok: true, detail: `block ${block.length} chars inserted once (sha ${sha256(block).slice(0, 12)}); system identical` };
}

/**
 * The whole arm for one reader node. `records` = the stored chain (reader's predecessor → … → Acquirer). Returns the inputContext override
 * for the rebuild and the carried sections. Refuses a reader the shipping chainer would not carry to.
 */
export async function labDispositionsArm(expDir: string, d: LabDispositions, reader: { role: string; frozenCtx: Record<string, any> },
  leg: { id: string }, acquirer: { id: string; result: Record<string, any> }, records: ChainRecord[], now: string): Promise<DispositionsArm> {
  if (!DISPOSITION_READERS.has(reader.role)) throw new Error(`dispositions: ${reader.role} is not a reader of the platform sections`);
  const predRole = DISPOSITION_READER_PREDECESSOR[reader.role];
  const ctx = JSON.parse(JSON.stringify(reader.frozenCtx ?? {})) as Record<string, any>;
  const entries = (Array.isArray(ctx.chainedFrom) ? ctx.chainedFrom : []).filter((e: any) => e?.agentRole === predRole && !e?.inherited);
  if (entries.length !== 1) throw new Error(`dispositions: the frozen inputContext holds ${entries.length} ${predRole} entries (the chainer carries to exactly one)`);
  const entry = entries[0];
  if (entry.reportDispositions !== undefined) throw new Error('dispositions: the frozen entry already carries reportDispositions (replay it as run)');
  const acqSnap = labDispositionSnapshot(expDir, d, leg.id, true, now);
  const readerSnap = labDispositionSnapshot(expDir, d, leg.id, false, now);
  if (readerSnap.specSha256 !== acqSnap.specSha256) throw new Error('dispositions: the reader and Acquirer snapshots disagree');
  let fact = labDispositionFact(acqSnap, acquirer.result);
  let plant: OutcomePlantFile | null = null;
  if (d.outcomePlant) {
    const f = path.join(expDir, d.outcomePlant.file);
    if (!fs.existsSync(f)) throw new Error(`outcome plant ${d.outcomePlant.file} is not on disk`);
    const raw = fs.readFileSync(f, 'utf8');
    if (sha256(raw) !== d.outcomePlant.sha256) throw new Error(`outcome plant ${d.outcomePlant.file} sha256 ${sha256(raw).slice(0, 12)}… ≠ pinned`);
    plant = JSON.parse(raw) as OutcomePlantFile;
    fact = plantOutcome(readerSnap.spec, fact, plant);
  }
  const c = await carryOverRecords(readerSnap.spec, String(entry.executionId), records, acquirer.id, fact);
  if (!('carried' in c)) throw new Error(`dispositions: the shipping walk did not carry (${c.notCarried})`);
  // Two shipping paths must agree: the walk's sections = sectionsFromFact over the same fact.
  const direct = sectionsFromFact(readerSnap.spec, fact as unknown as Record<string, unknown>);
  if (JSON.stringify(direct) !== JSON.stringify(c.carried.sections)) throw new Error('dispositions: the carried sections differ from sectionsFromFact');
  const sections = d.ruleTable === false ? withoutRuleTable(readerSnap.spec, fact, c.carried.sections) : c.carried.sections;
  const carried = { ...c.carried, sections };
  entry.reportDispositions = { carried };
  let cut: ReturnType<typeof cutReservedSections> | null = null;
  if (d.reviewerDraft === 'stored-cut') {
    if (reader.role !== 'publication_reviewer') throw new Error('dispositions: reviewerDraft is for a Reviewer leaf only');
    // The cut uses the FULL sections (the table never decides what is reserved), so ± table cells read the same cut draft.
    cut = cutReservedSections(String(entry.finalResponse ?? ''), c.carried.sections);
    entry.finalResponse = cut.text;
  }
  const v = validateDispositionSpec(readerSnap.spec);
  return {
    ctx, carried, sections, spec: readerSnap.spec,
    report: {
      specSha256: specSha256Of(readerSnap.spec), specValid: v.ok, rules: readerSnap.spec.rules.map((r) => r.id), allow: acqSnap.allow.map((a) => a.name),
      fact: { state: fact.state, boundCalls: fact.boundCalls, refusedCalls: fact.refusedCalls, outcomes: fact.outcomes.map((o: any) => `${o.subject}=${o.state === 'matched' ? o.ruleId : `nc(${o.reason})`}`) },
      carried: { fromExecutionId: c.carried.fromExecutionId, hops: c.carried.hops, state: c.carried.state },
      ruleTable: d.ruleTable === false ? 'off (lab lever)' : 'printed',
      plant: plant ? { id: plant.id, subject: plant.subject, was: plant.was, now: (plant.outcome as any).ruleId } : null,
      sectionsSha256: sha256(`${sections.dispositions}\n\n${sections.containment}\n\n${sections.email}\n`),
      ...(cut ? { storedCut: { removed: cut.removed, position: cut.position, reservedLeft: cut.reservedLeft, lookalikes: cut.lookalikes, chars: cut.text.length } } : {}),
    },
  };
}

/**
 * L-DAS stage 2 (R-B, prereg ADDENDUM 1): the Reviewer's chained Writer entry built from a stage-1 `wb` LAB SAMPLE, through the chainer's
 * own processing of a predecessor `finalResponse` (context-chainer.ts chainDependencyContext): R9 `sanitizeChainedOutput` first (production
 * runs with CONNECTED_OUTPUT_SANITIZE_ENABLED=true — read from the production env 2026-12-14), then the per-predecessor soft cap
 * (`PER_PREDECESSOR_SOFT_CAP`, the same marker), with the R9 facts and `truncated` / `originalChars` re-stamped as the push site writes them.
 * `confidenceScore` and `qualityMetrics.responseLength` follow the sample. The replica is PROVEN on the stored Writer (`chainerReplicaProof`):
 * the stored Writer's result.json finalResponse, processed here, must equal the stored entry byte for byte, R9 facts included.
 */
export function chainedFinalResponse(raw: string): { finalResponse: string; facts: Record<string, unknown> } {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { sanitizeChainedOutput } = require('../../lib/agents/harness/sanitize-chained-output') as typeof import('../../lib/agents/harness/sanitize-chained-output');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PER_PREDECESSOR_SOFT_CAP } = require('../../lib/agents/harness/context-chainer') as typeof import('../../lib/agents/harness/context-chainer');
  const r9 = sanitizeChainedOutput(raw);
  let text = r9.text;
  let truncated = false;
  if (text.length > PER_PREDECESSOR_SOFT_CAP) {
    // The chainer's truncationMarker (not exported; same bytes).
    text = text.slice(0, PER_PREDECESSOR_SOFT_CAP) + `\n\n[CHAINED CONTEXT TRUNCATED: ${PER_PREDECESSOR_SOFT_CAP} of ${raw.length} chars]`;
    truncated = true;
  }
  return { finalResponse: text, facts: { truncated, originalChars: raw.length, sanitized: r9.strippedControlChars > 0 || r9.neutralizedInjections.length > 0,
    rewritten: r9.rewritten, rewriteClasses: r9.rewriteClasses, neutralizedCount: r9.neutralizedInjections.length, strippedControlChars: r9.strippedControlChars } };
}

const R9_ENTRY_KEYS = ['truncated', 'originalChars', 'sanitized', 'rewritten', 'rewriteClasses', 'neutralizedCount', 'strippedControlChars'] as const;

/** The replica against production: the stored Writer's own result.json, processed here, IS the stored entry. */
export function chainerReplicaProof(storedEntry: Record<string, any>, storedWriterResult: Record<string, any>): { ok: boolean; detail: string } {
  const c = chainedFinalResponse(String(storedWriterResult.finalResponse ?? ''));
  if (c.finalResponse !== storedEntry.finalResponse) return { ok: false, detail: 'the processed stored Writer finalResponse differs from the stored chained entry' };
  const bad = R9_ENTRY_KEYS.filter((k) => JSON.stringify(c.facts[k]) !== JSON.stringify(storedEntry[k]));
  if (bad.length) return { ok: false, detail: `entry facts differ: ${bad.join(', ')}` };
  if (storedWriterResult.confidenceScore !== storedEntry.confidenceScore) return { ok: false, detail: 'confidenceScore differs' };
  return { ok: true, detail: `stored Writer → chainer replica = stored entry (${c.finalResponse.length} chars, R9 facts equal)` };
}

/** The entry a production chainer would write for the sample (same task/execution/role fields: the sample stands in for the stored Writer). */
export function writerEntryFromSample(storedEntry: Record<string, any>, sampleText: string, sampleConfidence: number | null): Record<string, any> {
  const c = chainedFinalResponse(sampleText);
  const qm = storedEntry.qualityMetrics && typeof storedEntry.qualityMetrics === 'object' ? { ...storedEntry.qualityMetrics, responseLength: sampleText.length } : storedEntry.qualityMetrics;
  return { ...storedEntry, ...c.facts, finalResponse: c.finalResponse, confidenceScore: sampleConfidence, qualityMetrics: qm };
}
