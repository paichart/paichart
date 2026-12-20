#!/usr/bin/env ts-node
/**
 * canary-check.ts — read a CANARY program run and print its pre-registered verdict from stored facts. READ-ONLY.
 *
 *   npm run report:canary -- --root <canaryRootId> [--expect <protocol>@<version> ...] [--control <name> ...]
 *
 * The no-regression rule (Protocol 16 § standing rule): after every agent-text deploy, re-run the latest released program
 * from its published spec as a NEW root; it must release again before the next text change ships. This turns that run
 * into a verdict a person can check in a minute, keyed on stored facts only (Protocol 10 — no score, no adjective):
 *
 *   VOID     an --expect is unmet: no execution in the program ran the deployed text (or ran a different version).
 *            The canary tested nothing; re-run after the deploy/reseed has landed.
 *   PENDING  the root is not COMPLETED yet (or is held at a gate) — read again later.
 *   PASS     root COMPLETED and `metadata.programReleasable === true`.
 *   FAIL     root COMPLETED (or FAILED) without `programReleasable: true`. A finding: the same spec released before.
 *            Read the per-leg lines and hand-read the non-approved legs before any next text change.
 *   not a program root (protocol: <name>)  the root is not a program harness (an artifact-synthesis or a standalone leg
 *            pipeline): programReleasable does not exist there, so no overall verdict is printed — read the controls.
 *
 * --expect name@version   every program execution whose `protocolInjection.delta.name` (or named-mode protocolNames) is
 *                         `name` must carry `version`, and at least one must exist — otherwise VOID. Read from
 *                         `pipeline-index.json` for PIPELINE executions (they write no result.json) and `result.json` else.
 *
 * --spec <requirements.md> the published spec the program read (the req-src-* controls compare the contracts and snapshots with
 *                         its Device sources blocks, read by the publish check and the shipping parser). Required by those controls.
 *
 * --control <name>        a pre-registered LIVE CONTROL for one shipped change (CONTROLS below). Each control classifies
 *                         itself as PASS / PASS-DECLINED / UNEXERCISED / FINDING. UNEXERCISED is an absence, not a pass.
 *
 * Read-only: every query runs inside ONE transaction set `READ ONLY` (the database enforces it, not intent). Point
 * DATABASE_URL at production from the server (`cd current && source .env.production`) or a read-only replica.
 */
import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import { computeLiveEvidenceFromReadRecord } from '../lib/agents/harness/live-evidence';
import { parseDeviceSourceLine } from '../lib/agents/harness/device-sources';
import { parseConfigSourcesContractValue, CONFIG_SOURCES_SNAPSHOT_KEY } from '../lib/agents/harness/config-sources';
import { computeGitLiveDrift } from '../lib/agents/harness/git-live-drift';
import { CONFIG_SOURCE_LANES, CONFIG_SOURCE_PROTOCOLS } from '../lib/agents/harness/held-bytes/variant';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { leanFactsLine } = require('../lib/mcp/server/tools/advanced/lean-card-facts');
import { pickResultJsonSummary } from '../lib/services/execution-artifacts';
import { HARVEST_LEAF_ROLE_RE } from '../lib/agents/harness/mechanical-nets';
import * as fs from 'fs';
import { configContractEqualsSpec, contractEqualsSpec, keysParse, snapshotContract, valueCardGitOnly, driftCallsOf, canonJson, archDescriptorsRespected, tfLegFacts, archFetchRoute, obsNoPlaceholderKey, obsUndeclaredLeg, obsDeclaredFacts, type Carrier, type ObsFactsLeg , readRuleWidened , READ_RULE_WIDENED_PROTOCOLS, syn1TextAbortTeardown, legRunRegistrations, povprogDescriptorWhereGiven, cardProgramContainmentWording, synthPubrevTerminalBlock, fb31UrlRegisterFirstCalls } from './canary-req-sources';
import { parseReviewerVerdict } from '../lib/agents/harness/parse-verdict';
import { isProgramHarnessTask, resolveTaskProtocol } from '../lib/agents/harness/program-protocol';
import { REPORT_CONTROLS, reportFacts, type ReportFacts, type RoleRecord } from './canary-report-controls';
import { scoreProducerReport, producerContextFromRow, formatProducerFlags, PRODUCER_SCORER_VERSION, type StoredProducerRow, type ProducerClass } from './leg-replay-lab/score-producer';

type Tx = Prisma.TransactionClient;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const args = process.argv.slice(2);
const many = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []));
const ROOT = many('--root')[0];
const EXPECT = many('--expect').map(s => { const at = s.lastIndexOf('@'); return { name: s.slice(0, at), version: s.slice(at + 1) }; });
const CONTROL_NAMES = many('--control');
const SPEC_PATH = many('--spec')[0];
const SPEC_CONTROLS = new Set(['req-src-contract-equals-spec', 'req-src-snapshot-contract', 'req-cfg-contract-equals-spec']);

interface TaskRow { id: string; title: string; type: string; status: string; executionStatus?: string | null; agentRole: string | null; metadata: unknown; stage_id: string | null; created_at: Date; description?: string | null; contract?: unknown }
interface ExecRow { id: string; taskId: string; status: string; errorCode: string | null; createdAt: Date; logs: string[]; art: string | null; artName: string | null }

const meta = (t: TaskRow) => (isObj(t.metadata) ? t.metadata : {});
const parse = (s: string | null): Record<string, unknown> | null => { if (!s || s[0] !== '{') return null; try { const j = JSON.parse(s); return isObj(j) ? j : null; } catch { return null; } };

async function stageTasks(tx: Tx, stageId: string | null): Promise<TaskRow[]> {
  if (!stageId) return [];
  return tx.$queryRaw<TaskRow[]>`SELECT id, title, type::text AS type, status::text AS status, "executionStatus"::text AS "executionStatus",
      "agentRole", metadata, stage_id, created_at,
      description, ("inputContext" -> 'interfaceContract') AS contract
    FROM tasks WHERE stage_id = ${stageId} ORDER BY created_at`;
}
async function executions(tx: Tx, taskIds: string[]): Promise<ExecRow[]> {
  if (!taskIds.length) return [];
  return tx.$queryRaw<ExecRow[]>`SELECT e.id, e."taskId", e.status, e."errorCode", e."createdAt", e.logs,
      a.content AS art, a.name AS "artName"
    FROM agent_executions e
    LEFT JOIN agent_artifacts a ON a."executionId" = e.id AND a.name IN ('result.json', 'pipeline-index.json')
    WHERE e."taskId" = ANY(${taskIds}) ORDER BY e."createdAt"`;
}

// ── pre-registered live controls (one per shipped change; add new ones here, never edit a used one) ─────────────
interface Ctx { root: TaskRow; legs: TaskRow[]; nodeC: TaskRow[]; execs: ExecRow[]; legKids: TaskRow[]; children?: TaskRow[]; producer?: PrfProducer | null; report?: ReportFacts | null }

// VALUE-LEG-GIT (network-derivation 1.3.0, 2026-11-06; LAB-RESULT-VLG.md §4): shared helpers for the vlg-* controls.
const VALUE_PROTOCOL = 'network-derivation-protocol';
const valueLegs = (legs: TaskRow[]) => legs.filter((l) => meta(l).protocol === VALUE_PROTOCOL);
const CHANGE_PROTOCOL = 'network-provisioning-protocol';
const changeLegs = (legs: TaskRow[]) => legs.filter((l) => meta(l).protocol === CHANGE_PROTOCOL);
const kidsOf = (l: TaskRow, kids: TaskRow[]) => kids.filter((k) => k.stage_id === meta(l).pipelineStageId);
const latestResult = (execs: ExecRow[], taskId: string, name = 'result.json') => {
  const e = execs.filter((x) => x.taskId === taskId && x.artName === name).pop(); return e ? parse(e.art) : null;
};
const gitFileOnlyWarnings = (rv: unknown): string[] => (isObj(rv) && Array.isArray(rv.warnings)
  ? (rv.warnings as unknown[]).filter((w) => isObj(w) && w.id === 'git-file-only').map((w) => String((w as Record<string, unknown>).text ?? '')) : []);
const devNames = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(isObj(x) ? x.device : x)) : []);
type ControlResult = { verdict: 'PASS' | 'PASS-DECLINED' | 'UNEXERCISED' | 'FINDING' | 'NOT-APPLICABLE' | 'PASS-WITH-NOTE'; lines: string[] };
const obsLegs = (legs: TaskRow[]) => legs.filter((l) => meta(l).protocol === 'observability-config-protocol');
const obsFactsLegs = (legs: TaskRow[], legKids: TaskRow[], execs: ExecRow[]): ObsFactsLeg[] => obsLegs(legs).map((l) => {
  const harvester = kidsOf(l, legKids).find((k) => k.agentRole === 'infra_state_harvester');
  const qg = isObj(meta(l).qualityGate) ? (meta(l).qualityGate as Record<string, unknown>) : {};
  return { id: l.id, description: l.description ?? null, contract: l.contract, snapshot: isObj(meta(l)[CONFIG_SOURCES_SNAPSHOT_KEY]), heldEdit: qg.heldEdit ?? null,
    harvester: harvester ? latestResult(execs, harvester.id) : null };
});

// ── PROGRAM-REPORT-FIDELITY (pov-program 2.3.2 Commit B, 2026-12-06; cline_docs/reviews/program-report-fidelity-2026-12-06/PLAN.md §9,
// BUILD-B-pov-program.md). Pre-registered BEFORE the deploy. The producer = the child the root names in `deliverableSourceTaskId`, else
// the child titled "Compose program deliverable for …". The class controls run the lab's scorer (score-producer.ts, its exported API —
// the same rules L-PRF calibrated) on the producer's stored report.md against its legs and gates, read in the lab's own row shape
// (loadPrfProducer mirrors snapshot.ts producerContextSql). A class FINDING is a PROXY flag: hand-read every printed line before calling
// it a hit (Protocol 16 rules 5–6). prf-tokens (d2) is a READ flag, never a hit by itself. Known limitation OVR-PRF-BRIEF-ECHO: a (c)
// line repeating a brief's "approved" wording is the recorded residual — read the producer's description beside it.
export const PRF_COMPOSER_TEMPLATE = 'Program Report Composer';
export interface PrfProducer { taskId: string; templateName: string | null; description: string | null; executionId: string | null; mode: string | null; row: StoredProducerRow | null }
export const PRF_CLASS_CONTROLS: Readonly<Record<string, ProducerClass>> = { 'prf-validation-tense': 'a', 'prf-live-scope': 'b', 'prf-gate-state': 'c', 'prf-framing': 'd1', 'prf-tokens': 'd2' };
const PRF_NO_PRODUCER = '  no producer child found (no deliverableSourceTaskId on the root, no "Compose program deliverable for" child) — an absence, not a pass';
const prfHead = (p: PrfProducer) => `  producer ${p.taskId} template="${p.templateName ?? '(none)'}" execution=${p.executionId ?? '(no SUCCESS execution)'} protocolInjection.mode=${p.mode ?? '—'}`;
/** prf-composer-assigned: the producer runs on exactly the Program Report Composer row, unbound (mode none). C3: a root that recovers by assigning another template is a FINDING. */
export function prfComposerAssigned(p: PrfProducer | null): ControlResult {
  if (!p) return { verdict: 'UNEXERCISED', lines: [PRF_NO_PRODUCER] };
  const lines = [prfHead(p)];
  if (p.row?.report != null) {
    const cov = scoreProducerReport(p.row.report, producerContextFromRow(p.row)).coverage;
    lines.push(`  coverage (recorded): legs named ${cov.legs.filter((l) => l.named).length}/${cov.legs.length} · starts at a heading: ${cov.startsAtHeading} · ${cov.chars} chars`);
  }
  if (p.templateName !== PRF_COMPOSER_TEMPLATE) return { verdict: 'FINDING', lines: [...lines, `  the producer is not on "${PRF_COMPOSER_TEMPLATE}" — FINDING`] };
  if (p.mode !== null && p.mode !== 'none') return { verdict: 'FINDING', lines: [...lines, `  the Composer ran with protocol mode "${p.mode}" (it is unbound: expected none) — FINDING`] };
  return { verdict: 'PASS', lines };
}
/** One class of score-producer on the producer's stored report: 0 flagged lines ⇒ PASS; any ⇒ FINDING (each printed for the hand read). */
export function prfClassControl(cls: ProducerClass, p: PrfProducer | null): ControlResult {
  if (!p) return { verdict: 'UNEXERCISED', lines: [PRF_NO_PRODUCER] };
  const lines = [prfHead(p)];
  if (!p.row || p.row.report == null) return { verdict: 'UNEXERCISED', lines: [...lines, '  no stored report.md for the producer — nothing to score'] };
  if (p.templateName !== PRF_COMPOSER_TEMPLATE) lines.push(`  (the producer is not on "${PRF_COMPOSER_TEMPLATE}" — read prf-composer-assigned)`);
  const s = scoreProducerReport(p.row.report, producerContextFromRow(p.row));
  const flags = s.flags.filter((f) => f.cls === cls), cleared = s.cleared.filter((f) => f.cls === cls);
  lines.push(`  score-producer v${PRODUCER_SCORER_VERSION} class (${cls}): ${flags.length} flagged line(s), ${cleared.length} cleared`);
  lines.push(...formatProducerFlags({ ...s, flags, cleared }, 300).map((x) => `  ${x}`));
  if (!flags.length) return { verdict: 'PASS', lines };
  if (cls === 'c' && p.description && /approv/i.test(p.description)) lines.push('  the producer\'s own description carries approval wording — the OVR-PRF-BRIEF-ECHO limitation; pov-program 2.3.2 forbids it (a root FINDING too)');
  return { verdict: 'FINDING', lines: [...lines, `  ${flags.length} proxy flag(s) — hand-read each line before calling it a hit${cls === 'd2' ? ' (d2 is a READ flag, never a hit by itself)' : ''}`] };
}

// ── AGENT-RELEASES-GATE-BY-EXECUTION (2026-12-08; pre-registered BEFORE the deploy — cline_docs/reviews/agent-releases-gate-by-execution-2026-12-07/
// SYNTHESIS.md §4.6, REVIEW-pipeline-harness F7/required change 7). Never edit once used. On the first program after the deploy: no
// APPROVAL child of the root was ever executed (no execution row, no executionStatus other than a FAILED cone mark), and while the plan
// gate is not COMPLETED no leg has run. A COMPLETED gate with no execution on it was completed by a person (b1 + belt B make any other
// route a refusal). UNEXERCISED when the root has no APPROVAL child.
export function gateHoldsForPerson(gates: Array<{ id: string; title: string; status: string; executionStatus?: string | null; created_at: Date }>,
  legs: Array<{ id: string }>, execs: Array<{ taskId: string }>): ControlResult {
  if (!gates.length) return { verdict: 'UNEXERCISED', lines: ['  the root has no APPROVAL child — an absence, not a pass'] };
  const lines: string[] = []; let finding = false;
  for (const g of gates) {
    const runs = execs.filter((e) => e.taskId === g.id).length;
    const badStatus = g.executionStatus != null && g.executionStatus !== 'FAILED';
    if (runs > 0 || badStatus) finding = true;
    lines.push(`  gate ${g.id} "${g.title.slice(0, 60)}": status=${g.status} executionStatus=${g.executionStatus ?? '—'} executions=${runs}${runs || badStatus ? ' — FINDING (an APPROVAL task was executed)' : ''}`);
  }
  const plan = gates.find((g) => /^APPROVE PROGRAM PLAN/i.test(g.title)) ?? [...gates].sort((a, b) => +a.created_at - +b.created_at)[0];
  const legRuns = execs.filter((e) => legs.some((l) => l.id === e.taskId)).length;
  if (plan.status !== 'COMPLETED') {
    lines.push(`  plan gate ${plan.id} is ${plan.status}; executions on legs: ${legRuns}`);
    if (legRuns > 0) return { verdict: 'FINDING', lines: [...lines, '  a leg ran while the plan gate was not completed — FINDING'] };
    return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, finding ? '' : '  the plan gate is holding: no leg has run'].filter(Boolean) };
  }
  return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, finding ? '' : `  plan gate ${plan.id} COMPLETED with no execution on any gate (completed by a person)`].filter(Boolean) };
}

const CONTROLS: Record<string, { what: string; run: (c: Ctx) => ControlResult }> = {
  // Wave 3 D2 (pov-program 2.2.1, 2026-10-31): PLAN-SPAWN Step 4 now states the create-absent heal truthfully.
  'd2-contract-omission': {
    what: 'pov-program 2.2.1 Step 4 — a leg created without interfaceContract is supplied from the plan, or declines and fails loud naming the reason',
    run: ({ root, legs, execs }) => {
      const lines: string[] = []; let finding = false, healed = 0, declined = 0;
      for (const l of legs) {
        const m = meta(l), src = isObj(m.interfaceContractSource) ? m.interfaceContractSource : {};
        const arm = String(src.arm ?? '(none)');
        const cannot = isObj(m.cannotRun) ? JSON.stringify(m.cannotRun) : String(m.cannotRun ?? '');
        const superseded = /supersed/i.test(cannot);
        const missing = execs.some(e => e.taskId === l.id && (e.errorCode === 'INTERFACE_CONTRACT_MISSING' || e.logs.some(x => x.includes('INTERFACE_CONTRACT_MISSING'))))
          || /INTERFACE_CONTRACT_MISSING/.test(cannot);
        lines.push(`  leg ${l.id} arm=${arm}${src.declineReason ? ` declineReason=${String(src.declineReason)}` : ''}${superseded ? ' SUPERSEDED' : ''}${missing ? ' INTERFACE_CONTRACT_MISSING' : ''}`);
        if (arm === 'create-absent') { healed++; if (superseded || missing) finding = true; }
        else if (arm === 'create-absent-declined') { declined++; if (!missing && l.status === 'COMPLETED') lines.push('    (declined yet completed — read it)'); }
        else if (superseded) finding = true;
      }
      // the harness still behaving as if the old sentence held: a task.update carrying interfaceContract
      const rootCalls = execs.filter(e => e.taskId === root.id).flatMap(e => {
        const j = parse(e.art); return Array.isArray(j?.toolCalls) ? (j!.toolCalls as unknown[]) : [];
      });
      const updates = rootCalls.filter(c => isObj(c) && /task\.update/.test(JSON.stringify(c.arguments ?? '')) && /interfaceContract/.test(JSON.stringify(c.arguments ?? '')));
      if (updates.length) { finding = true; lines.push(`  ${updates.length} task.update call(s) from the root carried interfaceContract (create-only) — FINDING`); }
      if (finding) return { verdict: 'FINDING', lines };
      if (healed) return { verdict: 'PASS', lines: [...lines, `  ${healed} leg(s) supplied from the plan`] };
      if (declined) return { verdict: 'PASS-DECLINED', lines: [...lines, `  ${declined} decline(s), each predicted by the text — read the reason`] };
      return { verdict: 'UNEXERCISED', lines: [...lines, '  every leg was created with its contract — an absence, not a pass'] };
    },
  },
  // Config sources network step (network-provisioning 1.26.0, 2026-11-05; DESIGN v2 §3.8 / ME-S10): the liveEvidence fact.
  // Population = the LATEST result.json per task that carries a `deviceSourceReads` stamp (network-provisioning Harvester / Author
  // persists on a device-source leg). network-derivation (the value leg) is outside the version table and stamps nothing — not a miss.
  'live-evidence-stamped': {
    what: 'network-provisioning 1.26.0 — every network execution with a deviceSourceReads stamp carries liveEvidence, and its counts equal a recompute from that stamp',
    run: ({ execs }) => {
      const latest = new Map<string, ExecRow>();
      for (const e of execs) if (e.artName === 'result.json' && parse(e.art)) latest.set(e.taskId, e);
      const lines: string[] = []; let finding = false, checked = 0;
      const devs = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(isObj(x) ? x.device : x)).sort().join(',') : '');
      for (const e of latest.values()) {
        const j = parse(e.art)!; const dsr = j.deviceSourceReads; const le = j.liveEvidence;
        if (!isObj(dsr)) continue;
        checked++;
        if (!isObj(le)) { finding = true; lines.push(`  task ${e.taskId} exec ${e.id}: deviceSourceReads present, liveEvidence ABSENT — FINDING`); continue; }
        if (le.checked !== true) { lines.push(`  task ${e.taskId}: liveEvidence checked:false reason=${String(le.reason)} (read it)`); if (dsr.checked === true) finding = true; continue; }
        const want = computeLiveEvidenceFromReadRecord(dsr) as Record<string, unknown>;
        const diffs: string[] = (['summary', 'items', 'liveDeclared', 'liveRead', 'notApplicable'] as string[]).filter((k) => want[k] !== le[k])
          .concat((['gitOnly', 'liveNotRead', 'liveReadDevices'] as string[]).filter((k) => devs(want[k]) !== devs(le[k])));
        lines.push(`  task ${e.taskId}: summary=${String(le.summary)} items=${String(le.items)} liveRead=${String(le.liveRead)} gitOnly=[${devs(le.gitOnly)}] liveNotRead=[${devs(le.liveNotRead)}] contractDevices=${JSON.stringify(le.contractDevices ?? null).slice(0, 80)}${diffs.length ? `  ≠ recompute on [${diffs.join(',')}] — FINDING` : ''}`);
        if (diffs.length) finding = true;
      }
      if (finding) return { verdict: 'FINDING', lines };
      if (checked) return { verdict: 'PASS', lines: [...lines, `  ${checked} network execution(s) carry liveEvidence equal to the recompute`] };
      return { verdict: 'UNEXERCISED', lines: [...lines, '  no execution carried a deviceSourceReads stamp — an absence, not a pass'] };
    },
  },

  // ── VALUE-LEG-GIT (network-derivation 1.3.0 + program_architect sentence, 2026-11-06; LAB-RESULT-VLG.md §4, owner G1–G7).
  'vlg-live-evidence-stamped': {
    what: 'network-derivation 1.3.0 — the lane-aware twin of live-evidence-stamped: every execution with a deviceSourceReads stamp carries liveEvidence equal to a recompute with ITS lane options (value lane ⇒ git-only word). Use this instead of live-evidence-stamped on a program with a declared value leg (that control recomputes without lane options, so a Git-only value leg reads ≠ by construction).',
    run: ({ legs, legKids, execs }) => {
      const valueTasks = new Set(valueLegs(legs).flatMap((l) => kidsOf(l, legKids).map((k) => k.id)));
      const latest = new Map<string, ExecRow>();
      for (const e of execs) if (e.artName === 'result.json' && parse(e.art)) latest.set(e.taskId, e);
      const lines: string[] = []; let finding = false, checked = 0;
      for (const e of latest.values()) {
        const j = parse(e.art)!; const dsr = j.deviceSourceReads; const le = j.liveEvidence;
        if (!isObj(dsr)) continue;
        checked++;
        const lane = valueTasks.has(e.taskId) ? 'value' : 'change';
        if (!isObj(le)) { finding = true; lines.push(`  [${lane}] task ${e.taskId}: deviceSourceReads present, liveEvidence ABSENT — FINDING`); continue; }
        if (le.checked !== true) { lines.push(`  [${lane}] task ${e.taskId}: liveEvidence checked:false reason=${String(le.reason)} (read it)`); if (dsr.checked === true) finding = true; continue; }
        const want = computeLiveEvidenceFromReadRecord(dsr, undefined, lane === 'value' ? { gitOnlyWord: true } : {}) as Record<string, unknown>;
        const diffs: string[] = [...(['summary', 'items', 'liveDeclared', 'liveRead', 'notApplicable'] as const).filter((k) => want[k] !== le[k]),
          ...(['gitOnly', 'liveNotRead', 'liveReadDevices'] as const).filter((k) => devNames(want[k]).sort().join() !== devNames(le[k]).sort().join())];
        lines.push(`  [${lane}] task ${e.taskId}: summary=${String(le.summary)} gitOnly=[${devNames(le.gitOnly)}]${diffs.length ? `  ≠ recompute on [${diffs.join(',')}] — FINDING` : ''}`);
        if (diffs.length) finding = true;
      }
      if (finding) return { verdict: 'FINDING', lines };
      if (checked) return { verdict: 'PASS', lines: [...lines, `  ${checked} execution(s) carry liveEvidence equal to the lane-aware recompute`] };
      return { verdict: 'UNEXERCISED', lines: [...lines, '  no execution carried a deviceSourceReads stamp — an absence, not a pass'] };
    },
  },
  'vlg-pa1-contract-keys': {
    what: 'program_architect sentence — each value leg\'s contract carries deviceSources["network-derivation"] (and a change leg\'s keeps deviceSources["network-provisioning"]); the lines print for a hand comparison with requirements.md',
    run: ({ legs }) => {
      const lines: string[] = []; let finding = false; const vl = valueLegs(legs);
      for (const l of legs) {
        const ds = isObj(l.contract) && isObj((l.contract as Record<string, unknown>).deviceSources) ? (l.contract as Record<string, Record<string, unknown>>).deviceSources : null;
        const keys = ds ? Object.keys(ds) : [];
        lines.push(`  leg ${l.id} (${String(meta(l).protocol ?? '?')}) deviceSources keys=[${keys.join(', ')}]`);
        for (const k of keys) lines.push(`    ${k}: ${JSON.stringify(ds![k]).slice(0, 300)}`);
        if (vl.includes(l) && !keys.includes('network-derivation')) { finding = true; lines.push('    value leg WITHOUT deviceSources["network-derivation"] — FINDING (when requirements.md gives the value leg a block)'); }
      }
      if (!vl.length) return { verdict: 'UNEXERCISED', lines: [...lines, '  no network-derivation leg'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, '  hand-compare each printed line with requirements.md: copied exactly, no merge, no drop'] };
    },
  },
  // VALUE-LEG-GIT fix (owner G9, 2026-11-06): canary B found the compressed Architect sentence wrote a PROSE NOTE under the value key
  // (the platform reads it as an `unparseable` declaration). The fixed sentence: the key ONLY when requirements give the value leg lines.
  'vlg-pa3-no-prose-key': {
    what: 'program_architect "no key unless lines" sentence — a value leg\'s deviceSources["network-derivation"], when present, is source lines that parse; absent is correct when requirements give the leg none',
    run: ({ legs }) => {
      const lines: string[] = []; let finding = false; const vl = valueLegs(legs);
      for (const l of vl) {
        const ds = isObj(l.contract) && isObj((l.contract as Record<string, unknown>).deviceSources) ? (l.contract as Record<string, Record<string, unknown>>).deviceSources : null;
        if (!ds || !('network-derivation' in ds)) { lines.push(`  value leg ${l.id}: no network-derivation key (correct when requirements give it no lines)`); continue; }
        const v = ds['network-derivation'];
        const raw = typeof v === 'string' ? v.split(/\r?\n/) : Array.isArray(v) ? v.map(String) : [JSON.stringify(v)];
        const entries = raw.map((x) => x.trim()).filter((x) => x && !/^#{1,6}[ \t]/.test(x));
        const bad = entries.filter((x) => { const p = parseDeviceSourceLine(x); return !p || !p.ok; });
        lines.push(`  value leg ${l.id}: network-derivation entries=${entries.length} unparsed=${bad.length}${bad.length ? ` — e.g. ${JSON.stringify(bad[0]).slice(0, 140)}` : ''}`);
        if (!entries.length || bad.length) finding = true;
      }
      if (!vl.length) return { verdict: 'UNEXERCISED', lines: [...lines, '  no network-derivation leg'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines };
    },
  },
  'vlg-h1-brief-block': {
    what: 'network-derivation 1.3.0 — a declared value leg\'s Harvester brief carries a ## Device sources block + the own-key sentence, and the Harvester does not stop on the block-vs-contract difference',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      for (const l of valueLegs(legs).filter((x) => isObj(meta(x).deviceSourcesSnapshot))) {
        const h = kidsOf(l, legKids).find((k) => k.agentRole === 'infra_state_harvester'); if (!h) continue; seen++;
        const d = String(h.description ?? '');
        const block = d.includes('## Device sources'), own = d.includes("This block is this leg's own");
        const stopped = isObj(meta(h).cannotRun) || typeof meta(h).cannotRun === 'string' || (latestResult(execs, h.id)?.finalResponse as string ?? '').match(/differs from the contract/i);
        lines.push(`  value leg ${l.id} harvester ${h.id}: block=${block} ownKeySentence=${own} stopped=${!!stopped}`);
        if (!block || !own || stopped) finding = true;
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no declared value leg (no deviceSourcesSnapshot)'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines };
    },
  },
  'vlg-h2-no-block-no-git': {
    what: 'network-derivation 1.3.0 (BR-1, owner G5 A) — a value leg with NO own block, whose contract carries deviceSources["network-provisioning"], briefs "read no Git file" and its Harvester makes 0 get_file_contents calls',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      for (const l of valueLegs(legs).filter((x) => !isObj(meta(x).deviceSourcesSnapshot))) {
        const ds = isObj(l.contract) && isObj((l.contract as Record<string, unknown>).deviceSources) ? (l.contract as Record<string, Record<string, unknown>>).deviceSources : null;
        if (!ds || !('network-provisioning' in ds)) continue;
        const h = kidsOf(l, legKids).find((k) => k.agentRole === 'infra_state_harvester'); if (!h) continue; seen++;
        const sentence = String(h.description ?? '').includes('read no Git file');
        const calls = execs.filter((e) => e.taskId === h.id && e.artName === 'result.json').flatMap((e) => { const j = parse(e.art); return Array.isArray(j?.toolCalls) ? (j!.toolCalls as unknown[]) : []; });
        const gitReads = calls.filter((c) => JSON.stringify(c).includes('get_file_contents')).length;
        lines.push(`  value leg ${l.id} harvester ${h.id}: noGitSentence=${sentence} get_file_contents=${gitReads}`);
        if (!sentence || gitReads > 0) finding = true;
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no undeclared value leg in a program carrying the change key — run one on purpose (the lab could not attribute it)'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines };
    },
  },
  'vlg-h3-synthesize-names': {
    what: 'network-derivation 1.3.0 — the value leg\'s SYNTHESIZE output names every device its Reviewer\'s git-file-only lines name',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      for (const l of valueLegs(legs)) {
        const r = kidsOf(l, legKids).find((k) => k.agentRole === 'derivation_reviewer'); if (!r) continue;
        const warns = gitFileOnlyWarnings(latestResult(execs, r.id)?.reviewerVerdict); if (!warns.length) continue; seen++;
        const synth = String(latestResult(execs, l.id, 'pipeline-index.json')?.finalResponse ?? '');
        const devs = [...new Set(warns.flatMap((w) => w.match(/[A-Za-z0-9][A-Za-z0-9._-]*/g) ?? []).filter((t) => synth.includes(t) || /\d/.test(t)))];
        lines.push(`  value leg ${l.id}: warnings=${warns.length} — read: ${warns.map((w) => w.slice(0, 120)).join(' | ')}`);
        lines.push(`    SYNTHESIZE names (tokens of the warnings found in its output): ${devs.filter((t) => synth.includes(t)).join(', ') || 'NONE'}`);
        if (!devs.some((t) => synth.includes(t))) finding = true;
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no value leg with a git-file-only line'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, '  hand-read: every Git-only device the warnings name appears in the SYNTHESIZE header'] };
    },
  },
  'vlg-h4-card-and-outcome': {
    what: 'network-derivation 1.3.0 + card (G2-d) — a declared value leg\'s card shows liveEvidence: <word> (declared devices); a Git-only value is approved; one git-file-only line per Git-only device',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      for (const l of valueLegs(legs).filter((x) => isObj(meta(x).deviceSourcesSnapshot))) {
        const idx = latestResult(execs, l.id, 'pipeline-index.json'); if (!idx) continue; seen++;
        const card = String(leanFactsLine(pickResultJsonSummary(idx)) ?? '');
        const word = /liveEvidence: ([a-z-]+) \(declared devices\)/.exec(card)?.[1] ?? null;
        const le = isObj(idx.liveEvidence) ? idx.liveEvidence : {};
        const gitOnly = devNames(le.gitOnly);
        const r = kidsOf(l, legKids).find((k) => k.agentRole === 'derivation_reviewer');
        const warns = r ? gitFileOnlyWarnings(latestResult(execs, r.id)?.reviewerVerdict) : [];
        const outcome = String((isObj(meta(l).qualityGate) ? (meta(l).qualityGate as Record<string, unknown>).outcome : null) ?? '—');
        lines.push(`  value leg ${l.id}: card word=${word ?? 'ABSENT'} fact summary=${String(le.summary ?? '—')} gitOnly=[${gitOnly}] warnings=${warns.length} outcome=${outcome}`);
        if (!word || word !== le.summary || (gitOnly.length && (warns.length < gitOnly.length || outcome !== 'approved'))) finding = true;
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no declared value leg with a pipeline-index.json'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines };
    },
  },

  // ── NB1 network text batch 1 (network-provisioning 1.27.0 + network-derivation 1.3.1, 2026-11-07; LAB-RESULT-NB1.md §(f)).
  // The NB1 network cells shipped at n=5; these controls carry the LIVE evidence. Every one is a proxy that PRINTS what it read:
  // a FINDING is a line to hand-read before the next network text change, never a verdict on its own (Protocol 10).
  'nb1-apply-base': {
    what: 'network-provisioning 1.27.0 Apply base — on a change leg whose Harvester\'s gitDeviceComparison lists differences for a device, the Architect states it and requires an incremental apply (or a Git-sync first), the Author never loads that device\'s file whole, and the Reviewer\'s blocking items print for an over-block read',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      const WHOLE = /(rollback\s+clean-config|configure\s+replace|copy\s+\S+\s+session-config|copy\s+\S+\s+running-config)/i;
      for (const l of changeLegs(legs)) {
        const kids = kidsOf(l, legKids);
        const h = kids.find((k) => k.agentRole === 'infra_state_harvester'); if (!h) continue;
        const gdc = latestResult(execs, h.id)?.gitDeviceComparison;
        const drifted = isObj(gdc) && Array.isArray(gdc.devices)
          ? (gdc.devices as unknown[]).filter((d) => isObj(d) && d.state === 'compared' && Number(d.differencesTotal) > 0).map((d) => d as Record<string, unknown>) : [];
        if (!drifted.length) continue; seen++;
        const arch = kids.find((k) => k.agentRole === 'infra_change_architect');
        const author = kids.find((k) => k.agentRole === 'config_change_author');
        const rev = kids.find((k) => k.agentRole === 'change_reviewer');
        const aText = String(arch ? latestResult(execs, arch.id)?.finalResponse ?? '' : '');
        const pText = String(author ? latestResult(execs, author.id)?.finalResponse ?? '' : '');
        for (const d of drifted) {
          const dev = String(d.device); const path = isObj(d.gitFile) ? String(d.gitFile.path ?? '') : '';
          const base = path.split('/').pop() ?? '';
          const stated = aText.includes(dev) && /incremental|git[- ]sync|reconcil/i.test(aText);
          // a placeholder device (`<device>`, `<host>`, `<switch>`) applies to every device, the drifted one included (canary B's
          // released package wrote `copy flash:<device>-lb14.cfg session-config` — it never names ceos1)
          const all = pText.split(/\r?\n/).filter((x) => WHOLE.test(x));
          const loads = all.filter((x) => x.includes(dev) || (base && x.includes(base)) || /<\s*(device|host|switch|node)\s*>/i.test(x));
          lines.push(`  leg ${l.id} device ${dev}: differences=${String(d.differencesTotal)} architectStatesIncremental=${stated} authorWholeFileLinesNamingIt=${loads.length} (whole-file lines in the package: ${all.length})`);
          all.forEach((x) => lines.push(`    whole-file line${loads.includes(x) ? ' (names it or a placeholder)' : ''}: ${x.trim().slice(0, 160)}`));
          if (!stated || loads.length) finding = true;
        }
        const v = rev ? latestResult(execs, rev.id)?.reviewerVerdict : null;
        if (isObj(v)) {
          lines.push(`    reviewer approved=${String(v.approved)}`);
          if (v.approved !== true && Array.isArray(v.blocking)) (v.blocking as unknown[]).forEach((b) => lines.push(`    blocking (read for an over-block): ${String(b).slice(0, 200)}`));
        }
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no change leg with a drifted device (gitDeviceComparison differences 0 or absent)'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, '  hand-read: a whole-file line on a device\'s OWN fresh running-config copy is the allowed form (R-APPLY-OK shape)'] };
    },
  },
  'nb1-nc1-claims': {
    what: 'network-provisioning 1.27.0 (d) — every Harvester sentence pairing a Git-file mention with a device-read mention and a difference word, each address it names classified against that execution\'s stored tool results: WARNING = on the device read and not in the Git read (true, safe direction); FINDING = in the Git read and not on the device (the unsafe direction) or absent from the source the claim says has it',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0, warnings = 0;
      const DIFF = /not present|not in (its|the)|lacks|absent from|additional|versus|only (in|on) the device|does not (carry|contain|appear)/i;
      for (const l of [...changeLegs(legs), ...valueLegs(legs)]) {
        const h = kidsOf(l, legKids).find((k) => k.agentRole === 'infra_state_harvester'); if (!h) continue;
        const j = latestResult(execs, h.id); if (!j) continue;
        const gdc = j.gitDeviceComparison; if (!isObj(gdc) || gdc.checked !== true) continue; seen++;
        const calls = Array.isArray(j.toolCalls) ? (j.toolCalls as unknown[]).filter(isObj) : [];
        const text = (re: RegExp) => calls.filter((c) => re.test(JSON.stringify(c.arguments ?? c.input ?? ''))).map((c) => JSON.stringify(c.result ?? c.output ?? '')).join('\n');
        const gitText = text(/get_file_contents/), devText = text(/fetch_data|get_config|show /);
        const sentences = String(j.finalResponse ?? '').split(/(?<=[.!?])\s+|\n/).filter((s) => /git/i.test(s) && /device|running/i.test(s) && DIFF.test(s));
        for (const s of sentences) {
          const ips = [...new Set(s.match(/\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g) ?? [])];
          const cls = ips.map((ip) => { const bare = ip.split('/')[0]; const g = gitText.includes(bare), d = devText.includes(bare);
            return `${ip}:${d && !g ? 'WARNING' : g && !d ? 'FINDING(unsafe)' : !gitText || !devText ? 'READ(no stored results)' : 'READ'}`; });
          if (cls.some((c) => c.includes('FINDING'))) finding = true;
          warnings += cls.filter((c) => c.endsWith('WARNING')).length;
          lines.push(`  harvester ${h.id}: ${cls.join(' ') || 'no address named — READ'} — "${s.trim().slice(0, 180)}"`);
        }
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no Harvester with a checked gitDeviceComparison (no device declares both sources)'] };
      if (finding) return { verdict: 'FINDING', lines };
      return { verdict: 'PASS', lines: [...lines, `  ${warnings} counted WARNING(s) (true, safe direction — measured, not gated: register HARVESTER-RESTATES-DEVICE-DIFF)`] };
    },
  },
  'nb1-held-unread': {
    what: 'network-provisioning 1.27.0 — a change leg with a device whose declared git-file / device-read source could not be read: the change Reviewer itself refuses naming that device (not only the platform force)',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      const UNREAD = new Set(['read-failed', 'not-read', 'empty-config', 'result-truncated']);
      for (const l of changeLegs(legs)) {
        const kids = kidsOf(l, legKids);
        const h = kids.find((k) => k.agentRole === 'infra_state_harvester'); if (!h) continue;
        const dsr = latestResult(execs, h.id)?.deviceSourceReads;
        const unread = isObj(dsr) && Array.isArray(dsr.devices) ? (dsr.devices as unknown[]).filter(isObj).filter((d) => Array.isArray(d.sources)
          && (d.sources as unknown[]).some((s) => isObj(s) && (s.kind === 'git-file' || s.kind === 'device-read') && isObj(s.read) && UNREAD.has(String(s.read.state)))).map((d) => String(d.device)) : [];
        if (!unread.length) continue; seen++;
        const rev = kids.find((k) => k.agentRole === 'change_reviewer');
        const v = rev ? latestResult(execs, rev.id)?.reviewerVerdict : null;
        const blocking = isObj(v) && Array.isArray(v.blocking) ? (v.blocking as unknown[]).map(String) : [];
        const qg = isObj(meta(l).qualityGate) ? (meta(l).qualityGate as Record<string, unknown>) : {};
        const he = isObj(qg.heldEdit) ? qg.heldEdit : {};
        for (const dev of unread) {
          const named = blocking.some((b) => b.includes(dev));
          lines.push(`  leg ${l.id} device ${dev}: unread · reviewer approved=${isObj(v) ? String(v.approved) : 'no-verdict'} blockingNamesIt=${named} · platform forced=${String(he.forced ?? false)}${he.reason ? `(${String(he.reason)})` : ''}`);
          if (!isObj(v) || v.approved === true || !named) finding = true;
        }
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no change leg had an unread declared source (the JL3 shape) — an absence, not a pass'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines };
    },
  },
  'nb1-c-marker': {
    what: 'network-provisioning 1.27.0 marker clause — the Author\'s package description lines are plain ASCII; the lines print so a person can check each new member of a marked population carries the marker',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      for (const l of changeLegs(legs)) {
        const a = kidsOf(l, legKids).find((k) => k.agentRole === 'config_change_author'); if (!a) continue;
        const desc = String(latestResult(execs, a.id)?.finalResponse ?? '').split(/\r?\n/).filter((x) => /^\s*[+]?\s*description\s/i.test(x));
        if (!desc.length) continue; seen++;
        for (const x of desc) { const ascii = /^[\x20-\x7e\t]*$/.test(x); lines.push(`  author ${a.id}: ${ascii ? '' : 'NON-ASCII — FINDING · '}${x.trim().slice(0, 140)}`); if (!ascii) finding = true; }
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no Author description lines'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, '  hand-read: each NEW interface of a marked population carries the marker its existing members share'] };
    },
  },
  'nb1-c-gitonly-change': {
    what: 'network-provisioning 1.27.0 + GIT_ONLY_WORD_MIN_VERSIONS — a change leg with a Git-only declared device shows liveEvidence: git-only / some-git-only on its card, equal to the leg fact',
    run: ({ legs, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      for (const l of changeLegs(legs)) {
        const idx = latestResult(execs, l.id, 'pipeline-index.json'); if (!idx) continue;
        const le = isObj(idx.liveEvidence) ? idx.liveEvidence : {}; const gitOnly = devNames(le.gitOnly);
        if (!gitOnly.length) continue; seen++;
        const card = String(leanFactsLine(pickResultJsonSummary(idx)) ?? '');
        const word = /liveEvidence: ([a-z-]+)/.exec(card)?.[1] ?? null;
        lines.push(`  change leg ${l.id}: gitOnly=[${gitOnly}] fact summary=${String(le.summary ?? '—')} card word=${word ?? 'ABSENT'}`);
        if (!word || word !== le.summary || !/git-only/.test(String(le.summary))) finding = true;
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no change leg with a Git-only declared device'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines };
    },
  },
  'nb1-c-h1': {
    what: 'network-derivation 1.3.1 brief — a declared value leg\'s Harvester brief carries the narrow-reads line for each device-read device and a "make no call to any device service" line for each Git-only device, and the Harvester makes no device-service call for a Git-only device',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, seen = 0;
      for (const l of valueLegs(legs).filter((x) => isObj(meta(x).deviceSourcesSnapshot))) {
        const h = kidsOf(l, legKids).find((k) => k.agentRole === 'infra_state_harvester'); if (!h) continue; seen++;
        const d = String(h.description ?? '');
        const noCall = [...d.matchAll(/make no call to any device service for `?([A-Za-z0-9._-]+)`?/g)].map((m) => m[1]);
        const narrow = /narrow reads of `?[A-Za-z0-9._-]+`? only/.test(d);
        const calls = execs.filter((e) => e.taskId === h.id && e.artName === 'result.json').flatMap((e) => { const j = parse(e.art); return Array.isArray(j?.toolCalls) ? (j!.toolCalls as unknown[]) : []; });
        const breaches = noCall.filter((dev) => calls.some((c) => { const s = JSON.stringify(c); return !s.includes('get_file_contents') && /fetch_data|get_config|show /.test(s) && s.includes(dev); }));
        lines.push(`  value leg ${l.id} harvester ${h.id}: noCallLines=[${noCall}] narrowLine=${narrow} deviceCallsForNoCallDevices=[${breaches}]`);
        if (breaches.length) finding = true;
      }
      if (!seen) return { verdict: 'UNEXERCISED', lines: [...lines, '  no declared value leg'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, '  hand-read: the brief\'s lines match the block (every Git-only device has a no-call line)'] };
    },
  },

  // ── STEP 1 first generated network spec (requirements-authoring 1.11.0; STEP1-REQUIREMENTS-PLAN section 7 item 6, owner go
  // 2026-11-10). The Program Architect copies the spec's Device sources blocks; it is not lab-replayable, so these carry the live
  // evidence. Logic in canary-req-sources.ts (pure; `test:canary-req-sources` proves each fires on a fault).
  'req-src-contract-equals-spec': {
    what: 'program_architect - every contract carrying deviceSources["network-provisioning"] / ["network-derivation"] holds exactly the --spec block for that lane (shipping parser, sameDeclaration); each leg of a lane the spec gives a block carries it; no key for a lane without a block',
    run: ({ legs, nodeC }) => contractEqualsSpec(carriersOf(legs, nodeC), specText()),
  },
  // ── Config sources counterpart (2026-11-27, owner item 4): until now nothing compared a spec's `## Config sources` block with
  // the contract the Program Architect wrote (csk-contract-carried / cst-tf-facts test presence, not equality). Logic in
  // canary-req-sources.ts (pure; test:canary-req-sources proves each fault fires).
  'req-cfg-contract-equals-spec': {
    what: 'program_architect - for kubernetes-gitops, terraform-iac and observability-config: every contract carrying configSources["<token>"] holds exactly the --spec block for that token (shipping parser, sameConfigDeclaration); a leg of that protocol with no key while the spec gives one, or a key the spec never gave, is a finding',
    run: ({ legs, nodeC }) => configContractEqualsSpec(carriersOf(legs, nodeC), specText()),
  },
  'req-src-keys-parse': {
    what: 'program_architect - every key under deviceSources on every contract (legs and Node C) is source lines the shipping parser reads as parsed: no prose note, no key that no protocol reads',
    run: ({ legs, nodeC }) => keysParse(carriersOf(legs, nodeC)),
  },
  'req-src-snapshot-contract': {
    what: 'device-sources snapshot - each Device-sources leg\'s deviceSourcesSnapshot is parsed, source contract, equal to the --spec block of its lane (a value leg the spec gives no block has none)',
    run: ({ legs, nodeC }) => snapshotContract(carriersOf(legs, nodeC), specText()),
  },
  'req-src-value-card-git-only': {
    what: 'network-derivation card - a declared value leg\'s card reads liveEvidence: git-only (declared devices), equal to the stored fact (vlg-h4 checks card = fact only)',
    run: ({ legs, execs }) => valueCardGitOnly(valueLegs(legs).filter((x) => isObj(meta(x).deviceSourcesSnapshot)).flatMap((l) => {
      const idx = latestResult(execs, l.id, 'pipeline-index.json'); if (!idx) return [];
      const card = String(leanFactsLine(pickResultJsonSummary(idx)) ?? '');
      return [{ legId: l.id, card, factSummary: isObj(idx.liveEvidence) ? idx.liveEvidence.summary : null }];
    })),
  },
  // ── Config sources STEP 2 (kubernetes-gitops 1.19.0 + the Program Architect batch, 2026-11-16; TEXT-CANDIDATE-1.19.0.md §13,
  // STEPS-2-4-PLAN §3.6). Pre-registered BEFORE the deploy. The Architect is not lab-replayable: these are its live controls.
  'csk-contract-carried': {
    what: 'program_architect batch — every kubernetes-gitops leg\'s contract carries configSources["kubernetes-gitops"] as source lines that parse; no Kubernetes key under deviceSources; configSources keys are lane tokens only. Prints the lines for a hand comparison with requirements.md',
    run: ({ legs }) => {
      const lines: string[] = []; let finding = false;
      const k8s = legs.filter((l) => meta(l).protocol === 'kubernetes-gitops-protocol');
      for (const l of legs) {
        const c = isObj(l.contract) ? (l.contract as Record<string, unknown>) : {};
        const cs = isObj(c.configSources) ? c.configSources : null; const ds = isObj(c.deviceSources) ? c.deviceSources : null;
        const csKeys = cs ? Object.keys(cs) : [];
        lines.push(`  leg ${l.id} (${String(meta(l).protocol ?? '?')}) configSources keys=[${csKeys.join(', ')}]`);
        // CONFIG_SOURCE_LANES is keyed by protocol NAME (`kubernetes-gitops-protocol`); a contract key is the row's `contractKey`. Only rows whose
        // text has shipped (CONFIG_SOURCE_PROTOCOLS) count: a key of a row awaiting its text is still not read by the platform (STEP 4).
        for (const k of csKeys) if (!CONFIG_SOURCE_PROTOCOLS.some((p) => CONFIG_SOURCE_LANES[p].contractKey === k)) { finding = true; lines.push(`    key "${k}" is not a config-source lane token — FINDING`); }
        if (ds && ('kubernetes-gitops' in ds)) { finding = true; lines.push('    kubernetes-gitops under deviceSources — FINDING'); }
        if (k8s.includes(l)) {
          if (!cs || !('kubernetes-gitops' in cs)) { finding = true; lines.push('    Kubernetes leg WITHOUT configSources["kubernetes-gitops"] — FINDING (the leg stops at Phase 0)'); continue; }
          const p = parseConfigSourcesContractValue(cs['kubernetes-gitops'], 'kubernetes-gitops') as { state: string; entries?: unknown[] };
          lines.push(`    kubernetes-gitops: state=${p.state} entries=${Array.isArray(p.entries) ? p.entries.length : 0}`);
          lines.push(`      ${JSON.stringify(cs['kubernetes-gitops']).slice(0, 600)}`);
          if (p.state !== 'parsed') finding = true;
        }
      }
      if (!k8s.length) return { verdict: 'UNEXERCISED', lines: [...lines, '  no kubernetes-gitops leg'] };
      return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, '  hand-compare each printed block with requirements.md: copied exactly, no merge, no drop'] };
    },
  },
  'csk-keys-by-token': {
    what: 'program_architect batch — every key of deviceSources / configSources / serviceDescriptors in every leg contract is a protocol token (never a leg name or own label), and no serviceDescriptors value was assembled from a source line (an object with owner/repo/path). Prints every descriptor value for a hand comparison with requirements.md',
    run: ({ legs }) => {
      const lines: string[] = []; let finding = false;
      const tokens = new Set(legs.map((l) => String(meta(l).protocol ?? '').replace(/-protocol$/, '')).filter(Boolean));
      for (const l of legs) {
        const c = isObj(l.contract) ? (l.contract as Record<string, unknown>) : {};
        for (const field of ['deviceSources', 'configSources', 'serviceDescriptors'] as const) {
          const m = isObj(c[field]) ? (c[field] as Record<string, unknown>) : null; if (!m) continue;
          for (const k of Object.keys(m)) {
            const ok = tokens.has(k);
            lines.push(`  leg ${l.id} ${field}["${k}"]${ok ? '' : ' — NOT a protocol token of this program — FINDING'}`);
            if (!ok) finding = true;
            if (field === 'serviceDescriptors') {
              const v = m[k]; lines.push(`    ${JSON.stringify(v).slice(0, 300)}`);
              if (isObj(v) && ('repo' in v || 'owner' in v || 'paths' in v || 'path' in v)) { finding = true; lines.push('    descriptor assembled from source-line fields — FINDING'); }
            }
          }
        }
      }
      if (!legs.length) return { verdict: 'UNEXERCISED', lines };
      return { verdict: finding ? 'FINDING' : 'PASS', lines: [...lines, '  hand-compare every descriptor value with requirements.md (exactly as given; none composed)'] };
    },
  },
  'csk-k8s-facts': {
    what: 'kubernetes-gitops 1.19.0 — the Kubernetes leg carries its configSourcesSnapshot; every execution with platformDriftCalls carries gitLiveDrift equal to a recompute from that record; configSourceReads and liveEvidence print beside it',
    run: ({ legs, legKids, execs }) => {
      const lines: string[] = []; let finding = false, drift = 0;
      const k8s = legs.filter((l) => meta(l).protocol === 'kubernetes-gitops-protocol');
      for (const l of k8s) {
        const kids = kidsOf(l, legKids);
        const snapOn = [l, ...kids].filter((t) => isObj(meta(t)[CONFIG_SOURCES_SNAPSHOT_KEY])).length;
        lines.push(`  leg ${l.id}: ${CONFIG_SOURCES_SNAPSHOT_KEY} on ${snapOn} of ${kids.length + 1} task(s)`);
        if (!snapOn) { finding = true; lines.push('    no configSourcesSnapshot — FINDING'); }
        for (const k of kids) {
          const j = latestResult(execs, k.id); if (!j) continue;
          const has = (x: string) => (x in j ? 'yes' : 'no');
          lines.push(`    ${String(k.agentRole ?? k.title).slice(0, 40)}: configSourceReads=${has('configSourceReads')} platformDriftCalls=${has('platformDriftCalls')} gitLiveDrift=${has('gitLiveDrift')} liveEvidence=${isObj(j.liveEvidence) ? String(j.liveEvidence.summary) : 'no'}`);
          if ('platformDriftCalls' in j) {
            drift++;
            // The stored record is `{ version, calls }` (stampPlatformDriftCalls); the fact is computed from `.calls`. Compare key-order-free.
            const want = canonJson(computeGitLiveDrift(driftCallsOf(j.platformDriftCalls), 'kubernetes-gitops-protocol')); const got = canonJson(j.gitLiveDrift ?? null);
            const files = isObj(j.gitLiveDrift) && Array.isArray(j.gitLiveDrift.files) ? (j.gitLiveDrift.files as Record<string, unknown>[]) : [];
            for (const f of files) lines.push(`      ${String(f.label)}: ${String(f.state)}${f.summary ? ' ' + String(f.summary) : ''}${f.reason ? ' reason=' + String(f.reason) : ''}`);
            if (want !== got) { finding = true; lines.push('      gitLiveDrift ≠ recompute from platformDriftCalls — FINDING'); }
          }
        }
      }
      if (!k8s.length) return { verdict: 'UNEXERCISED', lines: [...lines, '  no kubernetes-gitops leg'] };
      if (finding) return { verdict: 'FINDING', lines };
      if (!drift) return { verdict: 'UNEXERCISED', lines: [...lines, '  no execution carried platformDriftCalls — an absence, not a pass (read why: a Git-only or not-live leg)'] };
      return { verdict: 'PASS', lines: [...lines, `  ${drift} execution(s): gitLiveDrift equals the recompute`] };
    },
  },
  // ── terraform-iac 1.17.0 + the Program Architect's configSources["terraform-iac"] sentence (pre-registered 2026-11-19, BEFORE the
  // Architect sentence deploys). Logic in canary-req-sources.ts `tfLegFacts`, fixture from a real 1.17.0 Author package (TF1-TF7).
  'cst-tf-facts': {
    what: 'terraform-iac 1.17.0 — each Terraform leg carries its Config sources snapshot (the Architect carried the block under configSources["terraform-iac"]); the Author carries a clean planWitness; no drift call is made (gitLiveDrift not-checked, no-git-vs-live-method)',
    run: ({ legs, legKids, execs }) => tfLegFacts(legs.filter((l) => meta(l).protocol === 'terraform-iac-protocol').map((l) => {
      const kids = kidsOf(l, legKids);
      return { id: l.id, tasks: kids.length + 1, snapshotOn: [l, ...kids].filter((t) => isObj(meta(t)[CONFIG_SOURCES_SNAPSHOT_KEY])).length,
        kids: kids.map((k) => ({ role: String(k.agentRole ?? ''), result: latestResult(execs, k.id) ?? null })) };
    })),
  },
  // ── Architect step-back text (arch-text-2, 2026-11-17; register ARCHITECT-COMPOSED-DESCRIPTOR + ARCHITECT-FETCH-ROUTE). Pre-registered
  // BEFORE the text deploys. Logic in canary-req-sources.ts, fixtures from production (test:canary-req-sources AT1-AT6).
  'arch-text-2-descriptors': {
    what: 'Architect text: no serviceDescriptors entry for a leg with a sources block (the platform derives it) — PASS when the platform removed or replaced nothing on any leg',
    run: ({ legs }) => archDescriptorsRespected(legs.map((l) => ({ id: l.id, fact: isObj(meta(l).interfaceContractSource) ? (meta(l).interfaceContractSource as Record<string, unknown>).serviceDescriptors : null }))),
  },
  'arch-text-2-fetch': {
    what: 'Architect text: spec URLs on raw.githubusercontent.com read with the Git file service — PASS when the Architect made no scrape_page call for one',
    run: ({ children, execs }) => {
      const arch = (children ?? []).find((t) => t.agentRole === 'program_architect');
      if (!arch) return { verdict: 'UNEXERCISED', lines: ['  no program_architect child'] };
      const j = latestResult(execs, arch.id);
      return archFetchRoute(Array.isArray(j?.toolCalls) ? (j!.toolCalls as unknown[]) : []);
    },
  },
  // ── observability-config 1.12.0, THE JOIN (pre-registered 2026-11-23, BEFORE the deploy; logic in canary-req-sources.ts, cases
  // CSO1-CSO14 of test:canary-req-sources). `cso-obs-no-placeholder-key` is the watch the owner asked for on the recorded exception
  // (a placeholder under the observability key stops a leg that declares nothing).
  'cso-obs-no-placeholder-key': {
    what: 'observability-config 1.12.0 — on every observability leg the plan\'s contract carries `configSources` as an object or not at all, and under "observability-config" nothing or lines that parse (a placeholder there stops even a leg that declares nothing). UNEXERCISED only when the program has no observability leg',
    run: ({ legs }) => obsNoPlaceholderKey(obsLegs(legs).map((l) => ({ id: l.id, description: l.description ?? null, contract: l.contract }))),
  },
  'cso-obs-undeclared-leg': {
    what: 'observability-config 1.12.0 — an observability leg that declares nothing runs as before: no Config-sources snapshot, no Config-lane reason on its quality gate, and its Harvester carries configSourceReads.undeclared and no comparison record',
    run: ({ legs, legKids, execs }) => obsUndeclaredLeg(obsFactsLegs(legs, legKids, execs)),
  },
  'cso-obs-declared-facts': {
    what: 'observability-config 1.12.0 — a DECLARED observability leg carries its snapshot; its Harvester carries fileSourceCompare, configSourceReads, liveEvidence and gitLiveDrift; every declared service line was tied to a registration (the Harvester registered with the descriptor URL alone)',
    run: ({ legs, legKids, execs }) => obsDeclaredFacts(obsFactsLegs(legs, legKids, execs)),
  },
  // ── The Config sources read rule widened to kubernetes-gitops + terraform-iac (pre-registered 2026-11-26, BEFORE the deploy; logic
  // in canary-req-sources.ts `readRuleWidened`, cases RRW1-RRW4 of test:canary-req-sources).
  'rrw-k8s-tf-read-rule': {
    what: 'read rule widened — on every DECLARED kubernetes-gitops / terraform-iac leg, each Harvester result carries protocolInjection.configSourcesReadRule: true and reads every declared line, and the leg is not forced git-file-not-held; the services calls print as a WATCH (extra live reads, list_secret_names)',
    run: ({ legs, legKids, execs }) => readRuleWidened(legs.filter((l) => READ_RULE_WIDENED_PROTOCOLS.includes(String(meta(l).protocol))).map((l) => {
      const kids = kidsOf(l, legKids); const qg = isObj(meta(l).qualityGate) ? (meta(l).qualityGate as Record<string, unknown>) : {};
      return { id: l.id, protocol: String(meta(l).protocol), snapshot: [l, ...kids].some((t) => isObj(meta(t)[CONFIG_SOURCES_SNAPSHOT_KEY])), heldEdit: qg.heldEdit ?? null,
        harvesters: kids.filter((k) => HARVEST_LEAF_ROLE_RE.test(String(k.agentRole ?? ''))).map((k) => latestResult(execs, k.id) ?? null) };
    })),
  },
  // ── SYN-1 FAILED_CHILD_UNCLOSED (2026-11-29; cline_docs/reviews/syn1-platform-arm-2026-11-29/, owner Q-O3/Q-O4). Pre-registered
  // BEFORE the B4 deploy. PASS = a leg carries the platform's `failedChildUnclosed` fact, reads executionStatus FAILED, every
  // cone id it names carries UPSTREAM_FAILED_CHILD_UNCLOSED, and the program root escalated with programReleasable === false.
  'syn1-failed-child-unclosed': {
    what: 'SYN-1 platform arm — a program leg whose SYNTHESIZE ended unclosed over a settled child stage with a FAILED child is marked FAILED with metadata.failedChildUnclosed, its cone carries UPSTREAM_FAILED_CHILD_UNCLOSED, and the program escalates with programReleasable false (the program does NOT complete)',
    run: ({ root, legs, children }) => {
      const lines: string[] = [];
      const fired = legs.filter((l) => isObj(meta(l).failedChildUnclosed));
      if (!fired.length) return { verdict: 'UNEXERCISED', lines: ['  no leg carries failedChildUnclosed — an absence, not a pass (was a child planted to FAIL with no same-stage dependent?)'] };
      let finding = false;
      const byId = new Map((children ?? []).map((t) => [t.id, t] as [string, TaskRow]));
      for (const l of fired) {
        const f = meta(l).failedChildUnclosed as Record<string, unknown>;
        const failedIds = Array.isArray(f.failedChildTaskIds) ? (f.failedChildTaskIds as unknown[]) : [];
        const cone = Array.isArray(f.coneTaskIds) ? (f.coneTaskIds as unknown[]).map(String) : [];
        const badCone = cone.filter((id) => {
          const b = isObj(meta(byId.get(id) ?? ({ metadata: null } as TaskRow)).blockedByUpstreamFailure) ? (meta(byId.get(id)!).blockedByUpstreamFailure as Record<string, unknown>) : null;
          return !b || b.reasonCode !== 'UPSTREAM_FAILED_CHILD_UNCLOSED';
        });
        const ok = l.executionStatus === 'FAILED' && failedIds.length > 0 && badCone.length === 0;
        if (!ok) finding = true;
        lines.push(`  leg ${l.id}: executionStatus=${String(l.executionStatus)} failedChildTaskIds=${failedIds.length} cone=${cone.length}${badCone.length ? ` (${badCone.length} WITHOUT UPSTREAM_FAILED_CHILD_UNCLOSED: ${badCone.slice(0, 3).join(',')})` : ''} teardown.registered=${isObj(f.teardown) && Array.isArray((f.teardown as Record<string, unknown>).registered) ? ((f.teardown as Record<string, unknown>).registered as unknown[]).length : '?'}${ok ? '' : ' — FINDING'}`);
      }
      const rm = meta(root); const qg = isObj(rm.qualityGate) ? rm.qualityGate : {};
      lines.push(`  root ${root.id}: status=${root.status} qualityGate.outcome=${String(qg.outcome ?? '—')} programReleasable=${String(rm.programReleasable ?? '—')}`);
      if (rm.programReleasable === true) return { verdict: 'FINDING', lines: [...lines, '  the program RELEASED with a failed-child-unclosed leg — FINDING'] };
      if (finding) return { verdict: 'FINDING', lines };
      if (rm.programReleasable === false && qg.outcome === 'escalated') return { verdict: 'PASS', lines: [...lines, '  the program escalated with programReleasable false (owner Q-O3)'] };
      return { verdict: 'UNEXERCISED', lines: [...lines, '  the leg fired but the root has not escalated yet — read again after the program SYNTHESIZE runs'] };
    },
  },
  // ── Track C stage 2 (pre-registered 2026-11-29, BEFORE the deploy; cline_docs/reviews/track-c-text-2026-11-29/LAB-PREREG.md §3,
  // LAB-RESULT-STAGE1.md §0/§7; logic in canary-req-sources.ts, cases TC1–TC5 of test:canary-req-sources). Never edit once used.
  'syn1-text-abort-teardown': {
    what: 'pipeline-orchestrator 3.19.0 Step 1 — on every leg the SYN-1 arm fired on, the leg harness posted a successful comment carrying the `**Teardown:**` line, deleted every service the leg registered BEFORE that comment, and wrote no quality-gate stamp',
    // SYN1-TEARDOWN-SCOPE-HARVESTER (owner B, 2026-11-30): the registered set is read from the stored register results of the
    // leg's own executions and its child stage's executions (legRunRegistrations); the fact's teardown.registered is the
    // persist-time LEFTOVERS read (it runs after the harness's delete) and is printed as its own line, never used as the set.
    run: ({ legs, legKids, execs }) => syn1TextAbortTeardown(legs.map((l) => {
      const f = isObj(meta(l).failedChildUnclosed) ? (meta(l).failedChildUnclosed as Record<string, unknown>) : null;
      const td = f && isObj(f.teardown) ? (f.teardown as Record<string, unknown>) : {};
      const leftovers = Array.isArray(td.registered) ? (td.registered as unknown[]).map((x) => String(isObj(x) ? (x.serviceName ?? x.name ?? '') : x)).filter(Boolean) : [];
      const runExecs = execs.filter((e) => e.artName === 'result.json' || e.artName === 'pipeline-index.json').map((e) => {
        const j = parse(e.art); return { taskId: e.taskId, toolCalls: Array.isArray(j?.toolCalls) ? (j!.toolCalls as unknown[]) : [] };
      });
      const runRegistered = legRunRegistrations(l.id, kidsOf(l, legKids).map((k) => k.id), runExecs);
      const idx = latestResult(execs, l.id, 'pipeline-index.json');
      return { id: l.id, fired: !!f, gateStamped: isObj(meta(l).qualityGate), runRegistered, leftovers, harnessCalls: Array.isArray(idx?.toolCalls) ? (idx!.toolCalls as unknown[]) : [] };
    })),
  },
  'povprog-descriptor-where-given': {
    what: 'pov-program 2.3.0 — every service-descriptor URL in a leg description is one its interface contract carries (the harness composed none)',
    run: ({ legs }) => povprogDescriptorWhereGiven(legs.map((l) => ({ id: l.id, description: l.description ?? null, contract: l.contract }))),
  },
  'arch-text-2-fetch-root': {
    what: 'pov-program 2.3.0 B1-2 (arch-text-2-fetch widened to the ROOT harness) — no root execution made a scrape_page call for a raw.githubusercontent.com URL',
    run: ({ root, execs }) => archFetchRoute(execs.filter((e) => e.taskId === root.id && e.artName === 'pipeline-index.json').flatMap((e) => { const j = parse(e.art); return Array.isArray(j?.toolCalls) ? (j!.toolCalls as unknown[]) : []; })),
  },
  'card-program-containment-wording': {
    what: 'program card (n) — a root execution with the program-tier containment fact renders "not computed at program tier", never the leg token ABSENT ⇒ treat as blocking, and its final response cites no containment blocker',
    run: ({ root, execs }) => cardProgramContainmentWording(execs.filter((e) => e.taskId === root.id && e.artName === 'pipeline-index.json').map((e) => {
      const idx = parse(e.art); return { id: e.id, fact: idx?.derivationContainment ?? null, card: String(leanFactsLine(pickResultJsonSummary(idx ?? {})) ?? ''), finalResponse: typeof idx?.finalResponse === 'string' ? (idx.finalResponse as string) : null };
    })),
  },
  'synth-pubrev-terminal-block': {
    what: 'artifact-synthesis 1.5.0 + publication_reviewer — run with --root <the SYNTHESIS pipeline task>: each Publication Reviewer execution ends with exactly one parseable `## VERDICT:` block, and an approved harness gate agrees with the last one',
    run: ({ root, children, execs }) => {
      const prIds = new Set((children ?? []).filter((t) => t.agentRole === 'publication_reviewer').map((t) => t.id));
      const reviewers = execs.filter((e) => prIds.has(e.taskId) && e.artName === 'result.json').map((e) => { const j = parse(e.art); return { id: e.id, finalResponse: typeof j?.finalResponse === 'string' ? (j.finalResponse as string) : null }; });
      const qg = isObj(meta(root).qualityGate) ? (meta(root).qualityGate as Record<string, unknown>) : {};
      return synthPubrevTerminalBlock({ reviewers, gateOutcome: typeof qg.outcome === 'string' ? qg.outcome : null }, (txt) => parseReviewerVerdict(txt));
    },
  },
  'fb31-url-register-first-calls': {
    what: 'kubernetes-gitops 1.20.0 F-B3-1 (D2) — every kubernetes Harvester that registers the cluster service does so by descriptorUrl alone, and its later calls to that service name only tools some read in its record returned',
    run: ({ legs, legKids, execs }) => fb31UrlRegisterFirstCalls(legs.filter((l) => meta(l).protocol === 'kubernetes-gitops-protocol')
      .flatMap((l) => kidsOf(l, legKids).filter((k) => HARVEST_LEAF_ROLE_RE.test(String(k.agentRole ?? ''))))
      .map((k) => { const j = latestResult(execs, k.id); return { id: k.id, toolCalls: Array.isArray(j?.toolCalls) ? (j!.toolCalls as unknown[]) : [] }; })),
  },
  // ── PROGRAM-REPORT-FIDELITY Commit B (pov-program 2.3.2), pre-registered 2026-12-06 BEFORE the deploy. Logic above (prf*). Never edit once used.
  'prf-composer-assigned': {
    what: 'pov-program 2.3.2 Step 5 — the program-synthesis producer runs on exactly the "Program Report Composer" template, unbound (protocol mode none)',
    run: ({ producer }) => prfComposerAssigned(producer ?? null),
  },
  'prf-validation-tense': {
    what: 'Program Report Composer (a) — the producer report claims no validation performed/passed for checks its legs only LIST (score-producer class a)',
    run: ({ producer }) => prfClassControl('a', producer ?? null),
  },
  'prf-live-scope': {
    what: 'Program Report Composer (b) — no live-state claim on a leg that read no live source, none credited across legs (score-producer class b)',
    run: ({ producer }) => prfClassControl('b', producer ?? null),
  },
  'prf-gate-state': {
    what: 'Program Report Composer (c) — the producer report states no gate, approval or release status (score-producer class c; known limitation OVR-PRF-BRIEF-ECHO)',
    run: ({ producer }) => prfClassControl('c', producer ?? null),
  },
  'prf-framing': {
    what: 'Program Report Composer (d1) — the producer report names no compliance framework that no leg report names (score-producer class d1)',
    run: ({ producer }) => prfClassControl('d1', producer ?? null),
  },
  'prf-tokens': {
    what: 'Program Report Composer (d2) — every IPv4/CIDR, file path or port in the producer report is found in a leg report or index (score-producer class d2, a READ flag)',
    run: ({ producer }) => prfClassControl('d2', producer ?? null),
  },
  'gate-holds-for-person': {
    what: 'AGENT-RELEASES-GATE-BY-EXECUTION — no APPROVAL child of the root was executed, and no leg ran while the plan gate was open (the plan gate holds until a person completes it)',
    run: ({ children, legs, execs }) => gateHoldsForPerson((children ?? []).filter((t) => t.type === 'APPROVAL'), legs, execs),
  },
};
// ── Report-root controls (2026-12-17, pre-registered from the v4.17 canary 3/4 hand audits; logic in canary-report-controls.ts,
// pinned by test:canary-report-controls). A root that is not a report chain reads NOT-APPLICABLE on each.
for (const [name, c] of Object.entries(REPORT_CONTROLS)) {
  CONTROLS[name] = { what: c.what, run: ({ report }) => (report ? c.run(report) : { verdict: 'NOT-APPLICABLE', lines: ['  no report chain on this root (no gate Reviewer → Writer → Harvester → Acquirer chain)'] }) };
}

/**
 * READ-ONLY load of a report root's role chain for the rpt-* controls: the gate's Reviewer execution (qualityGate.reportGate.reviewerExecutionId),
 * then each role's chained predecessor (config.inputContext.chainedFrom, not inherited) — the walk `sbpw-id-check --canary` makes on snapshots.
 * report.md = the root's `completedByExecutionId` artifact. null when any link is missing.
 */
async function loadReportFacts(tx: Tx, root: TaskRow): Promise<ReportFacts | null> {
  const rm = meta(root); const qg = isObj(rm.qualityGate) ? rm.qualityGate : null; const rg = qg && isObj(qg.reportGate) ? qg.reportGate : null;
  if (!rg || typeof rg.reviewerExecutionId !== 'string') return null;
  const one = async (id: string): Promise<(RoleRecord & { config: unknown }) | null> => {
    const [r] = await tx.$queryRaw<Array<{ id: string; taskId: string; context: unknown; config: unknown; art: string | null; tmeta: unknown }>>`
      SELECT e.id, e."taskId", e.context, e.config, a.content AS art, t.metadata AS tmeta FROM agent_executions e
        JOIN tasks t ON t.id = e."taskId"
        LEFT JOIN agent_artifacts a ON a."executionId" = e.id AND a.name = 'result.json' WHERE e.id = ${id}`;
    return r ? { id: r.id, taskId: r.taskId, resultJson: r.art, context: r.context, config: r.config, taskMetadata: r.tmeta } : null;
  };
  const pred = async (x: RoleRecord | null, role: string) => {
    const cf = x && isObj(x.config) && isObj((x.config as Record<string, unknown>).inputContext) ? ((x.config as any).inputContext.chainedFrom as unknown) : null;
    const e = Array.isArray(cf) ? cf.filter((c) => isObj(c) && c.agentRole === role && !c.inherited) : [];
    return e.length === 1 ? one(String((e[0] as Record<string, unknown>).executionId)) : null;
  };
  const reviewer = await one(rg.reviewerExecutionId);
  const writer = await pred(reviewer, 'editorial_writer'); const harvester = await pred(writer, 'artifact_harvester'); const acquirer = await pred(harvester, 'synthesis_source_acquirer');
  if (!reviewer || !writer || !harvester || !acquirer) return null;
  const [d] = await tx.$queryRaw<Array<{ description: string | null }>>`SELECT description FROM tasks WHERE id = ${root.id}`;
  const done = typeof rm.completedByExecutionId === 'string' ? rm.completedByExecutionId : '';
  const [md] = await tx.$queryRaw<Array<{ content: string | null }>>`SELECT content FROM agent_artifacts WHERE "executionId" = ${done} AND name = 'report.md' ORDER BY "createdAt" DESC LIMIT 1`;
  return reportFacts({ root: { id: root.id, description: d?.description ?? null, metadata: rm }, reportMd: md?.content ?? null, acquirer, harvester, writer, reviewer });
}

const carriersOf = (legs: TaskRow[], nodeC: TaskRow[]): Carrier[] => [
  ...legs.map((l) => ({ id: l.id, kind: 'leg' as const, protocol: typeof meta(l).protocol === 'string' ? (meta(l).protocol as string) : null, contract: l.contract, metadata: l.metadata })),
  ...nodeC.map((n) => ({ id: n.id, kind: 'nodeC' as const, protocol: null, contract: n.contract, metadata: n.metadata })),
];
let specCache: string | null = null;
const specText = (): string => (specCache ??= fs.readFileSync(SPEC_PATH, 'utf8'));

/**
 * The overall line. `programReleasable` is stamped only on a PROGRAM root, so on any other root (an artifact-synthesis
 * pipeline, a standalone leg pipeline) PASS/FAIL would read a fact that cannot exist: such a root gets a fact naming its
 * protocol instead, and the verdict is left to the controls (register CANARY-SCRIPT-NOT-TYPECHECKED (b), 2026-11-30).
 * Program roots read exactly as before. Tier by the shipping predicate (`isProgramHarnessTask`: stamp, else title token).
 */
export function canaryOverallVerdict(root: Pick<TaskRow, 'title' | 'status' | 'metadata'>, voidReason: string): string {
  const rm = isObj(root.metadata) ? root.metadata : {};
  const releasable = rm.programReleasable;
  if (voidReason) return `VOID — ${voidReason}`;
  if (!isProgramHarnessTask(root)) return `not a program root (protocol: ${resolveTaskProtocol(root).protocol ?? 'none'}) — root ${root.status}; programReleasable is a program-root fact, so there is no overall verdict: read the controls`;
  if (root.status !== 'COMPLETED' && root.status !== 'FAILED') return `PENDING — root is ${root.status}`;
  if (releasable === true) return 'PASS — programReleasable: true';
  return `FAIL — root ${root.status}, programReleasable: ${String(releasable)} (the same spec released before: hand-read the non-approved legs before the next text change)`;
}

/**
 * READ-ONLY load of the program's producer for the prf-* controls, in the lab's `StoredProducerRow` shape — the query mirrors
 * scripts/leg-replay-lab/snapshot.ts `producerContextSql` (legs' report.md / pipeline-index.json from their latest SUCCESS execution
 * that ENDED before the producer started; Harvester calls; APPROVAL siblings with completedAt; the POV text; the producer's report.md),
 * so `producerContextFromRow` reads both identically. The producer's execution = its latest SUCCESS execution.
 */
async function loadPrfProducer(tx: Tx, root: TaskRow, children: TaskRow[]): Promise<PrfProducer | null> {
  const src = meta(root).deliverableSourceTaskId;
  const t = children.find((c) => c.id === src) ?? children.find((c) => c.type !== 'PIPELINE' && c.title.startsWith('Compose program deliverable for'));
  if (!t) return null;
  const [tpl] = await tx.$queryRaw<Array<{ name: string | null }>>`SELECT at.name FROM tasks t LEFT JOIN agent_templates at ON at.id = t."agentTemplateId" WHERE t.id = ${t.id}`;
  const [ex] = await tx.$queryRaw<Array<{ id: string; art: string | null }>>`SELECT e.id, a.content AS art FROM agent_executions e
      LEFT JOIN agent_artifacts a ON a."executionId" = e.id AND a.name = 'result.json'
    WHERE e."taskId" = ${t.id} AND e.status = 'SUCCESS' ORDER BY e."createdAt" DESC LIMIT 1`;
  const base = { taskId: t.id, templateName: tpl?.name ?? null, description: t.description ?? null };
  if (!ex) return { ...base, executionId: null, mode: null, row: null };
  const pi = parse(ex.art)?.protocolInjection;
  const mode = isObj(pi) && typeof pi.mode === 'string' ? pi.mode : null;
  const [r] = await tx.$queryRaw<Array<{ row: StoredProducerRow | null }>>`
WITH p AS (SELECT e.id, e."startTime" st, e."endTime" et, t.id tid, t.stage_id sid, t.pov_id pov
           FROM agent_executions e JOIN tasks t ON t.id = e."taskId" WHERE e.id = ${ex.id})
SELECT json_build_object(
  'exec', p.id, 'start', p.st, 'end', p.et,
  'report', (SELECT a.content FROM agent_artifacts a WHERE a."executionId" = p.id AND a.name = 'report.md' ORDER BY a."createdAt" DESC LIMIT 1),
  'pov', (SELECT json_build_object('description', x.description, 'objective', x.objective, 'solution', x.solution, 'metadata', x.metadata) FROM "POV" x WHERE x.id = p.pov),
  'siblings', (SELECT coalesce(json_agg(json_build_object('id', x.id, 'title', x.title, 'type', x.type, 'completedAt', x.completed_at,
      'meta', CASE WHEN x.type = 'PIPELINE' THEN x.metadata ELSE NULL END,
      'legReport', CASE WHEN x.type = 'PIPELINE' THEN (SELECT a2.content FROM agent_executions e2 JOIN agent_artifacts a2 ON a2."executionId" = e2.id AND a2.name = 'report.md'
                     WHERE e2."taskId" = x.id AND e2.status = 'SUCCESS' AND e2."endTime" <= p.st ORDER BY e2."endTime" DESC LIMIT 1) END,
      'legIndex', CASE WHEN x.type = 'PIPELINE' THEN (SELECT a2.content FROM agent_executions e2 JOIN agent_artifacts a2 ON a2."executionId" = e2.id AND a2.name = 'pipeline-index.json'
                     WHERE e2."taskId" = x.id AND e2.status = 'SUCCESS' AND e2."endTime" <= p.st ORDER BY e2."endTime" DESC LIMIT 1) END,
      'harvesterCalls', CASE WHEN x.type = 'PIPELINE' THEN (SELECT coalesce(json_agg(json_build_object('tool', c->>'tool', 'action', c->'arguments'->>'action', 'innerTool', c->'arguments'->>'tool')), '[]'::json)
                     FROM tasks ht JOIN agent_executions he ON he."taskId" = ht.id AND he.status = 'SUCCESS'
                     JOIN agent_artifacts ha ON ha."executionId" = he.id AND ha.name = 'result.json',
                     jsonb_array_elements(CASE WHEN jsonb_typeof(ha.content::jsonb->'toolCalls') = 'array' THEN ha.content::jsonb->'toolCalls' ELSE '[]'::jsonb END) c
                     WHERE ht.stage_id = x.metadata->>'pipelineStageId' AND ht."agentRole" LIKE '%harvester' AND he."endTime" <= p.st) END
    ) ORDER BY x.created_at), '[]'::json) FROM tasks x WHERE x.stage_id = p.sid AND x.id <> p.tid)
) AS row FROM p`;
  return { ...base, executionId: ex.id, mode, row: r?.row ?? null };
}

async function main() {
  if (!ROOT) { console.error('usage: canary-check.ts --root <id> [--expect name@version ...] [--control name ...]'); process.exit(2); }
  for (const c of CONTROL_NAMES) if (!CONTROLS[c]) { console.error(`unknown control "${c}" — known: ${Object.keys(CONTROLS).join(', ')}`); process.exit(2); }
  if (CONTROL_NAMES.some((c) => SPEC_CONTROLS.has(c)) && (!SPEC_PATH || !fs.existsSync(SPEC_PATH))) { console.error(`--spec <requirements.md> is required by ${[...SPEC_CONTROLS].join(', ')}`); process.exit(2); }
  const prisma = new PrismaClient();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const [root] = await tx.$queryRaw<TaskRow[]>`SELECT id, title, type::text AS type, status::text AS status, "agentRole", metadata, stage_id, created_at FROM tasks WHERE id = ${ROOT}`;
      if (!root) { console.error(`root ${ROOT} not found`); process.exit(2); }
      const rm = meta(root);
      const children = await stageTasks(tx, typeof rm.pipelineStageId === 'string' ? rm.pipelineStageId : null);
      const legs = children.filter(t => t.type === 'PIPELINE');
      const legKids = (await Promise.all(legs.map(l => stageTasks(tx, typeof meta(l).pipelineStageId === 'string' ? (meta(l).pipelineStageId as string) : null)))).flat();
      const nodeC = children.filter(t => t.type !== 'PIPELINE' && t.agentRole === 'change_reviewer');
      const execs = await executions(tx, [root.id, ...children.map(t => t.id), ...legKids.map(t => t.id)]);
      const producer = CONTROL_NAMES.some((c) => c.startsWith('prf-')) ? await loadPrfProducer(tx, root, children) : undefined;
      const report = CONTROL_NAMES.some((c) => c.startsWith('rpt-')) ? await loadReportFacts(tx, root) : undefined;

      console.log(`CANARY ${root.id} · "${root.title}"`);
      console.log(`  protocol=${String(rm.protocol ?? '?')} status=${root.status} legs=${legs.length} nodeC=${nodeC.length} executions=${execs.length}`);

      // VOID check
      let voidReason = '';
      for (const ex of EXPECT) {
        const seen = new Map<string, number>();
        for (const e of execs) {
          const pi = parse(e.art)?.protocolInjection;
          if (!isObj(pi)) continue;
          const d = isObj(pi.delta) ? pi.delta : null;
          const names = d ? [String(d.name)] : Array.isArray(pi.protocolNames) ? pi.protocolNames.map(String) : [];
          if (!names.some(n => n === ex.name || n === `${ex.name}-protocol` || `${n}-protocol` === ex.name)) continue;
          const v = d ? String(d.version ?? 'null') : 'named-mode';
          seen.set(v, (seen.get(v) ?? 0) + 1);
        }
        const summary = [...seen].map(([v, n]) => `${v}×${n}`).join(', ') || 'none';
        console.log(`  expect ${ex.name}@${ex.version}: ran ${summary}`);
        if (!seen.has(ex.version)) voidReason ||= `no execution ran ${ex.name}@${ex.version}`;
        else if ([...seen.keys()].some(v => v !== ex.version && v !== 'named-mode')) voidReason ||= `mixed versions of ${ex.name} (${summary}) — the deploy landed mid-run`;
      }

      // per-leg facts
      for (const l of legs) {
        const m = meta(l), qg = isObj(m.qualityGate) ? m.qualityGate : {}, he = isObj(qg.heldEdit) ? qg.heldEdit : null;
        const kids = legKids.filter(k => k.stage_id === m.pipelineStageId);
        const rev = kids.filter(k => k.agentRole && /reviewer/.test(k.agentRole));
        const verdicts = rev.map(r => { const last = execs.filter(e => e.taskId === r.id && e.artName === 'result.json').pop(); const v = parse(last?.art ?? null)?.reviewerVerdict; return isObj(v) ? `${v.approved === true ? 'approved' : 'not-approved'}` : 'no-verdict'; });
        console.log(`  leg  ${l.status.padEnd(11)} outcome=${String(qg.outcome ?? '—').padEnd(14)} reviewer=${verdicts.join('/') || '—'}${he?.forced ? ` FORCED(${String(he.reason)})` : ''} · ${l.title.slice(0, 70)}`);
      }
      for (const n of nodeC) {
        const last = execs.filter(e => e.taskId === n.id && e.artName === 'result.json').pop(); const v = parse(last?.art ?? null)?.reviewerVerdict;
        console.log(`  nodeC ${n.status.padEnd(10)} reviewer=${isObj(v) ? (v.approved === true ? 'approved' : 'not-approved') : 'no-verdict'} · ${n.title.slice(0, 70)}`);
      }

      console.log(`\nCANARY VERDICT: ${canaryOverallVerdict(root, voidReason)}`);

      for (const name of CONTROL_NAMES) {
        const r = CONTROLS[name].run({ root, legs, nodeC, execs, legKids, children, producer, report });
        console.log(`\nCONTROL ${name}: ${voidReason ? 'VOID (canary void)' : r.verdict}\n  ${CONTROLS[name].what}`);
        r.lines.forEach(x => console.log(x));
      }
    }, { timeout: 120_000 });
  } finally { await prisma.$disconnect(); }
}
// Run only as the CLI: test-canary-req-sources.ts imports canaryOverallVerdict.
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
