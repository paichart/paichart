#!/usr/bin/env ts-node
/**
 * gate-check.ts — print what to check before releasing a program GATE, from stored facts. READ-ONLY.
 *
 *   npm run report:gate -- <gate task id>
 *   npm run report:gate -- <gate task id> --spec <requirements.md>     # PLAN gate: also compare the spec's sources blocks with the plan's contract
 *
 * The operator runbook (`docs/OPERATING.md` Step 3) lists what to check at each gate; this prints those
 * checks with the facts behind them, so anyone can release a gate with the same evidence the coordinator uses. It decides nothing:
 * every line is a stored fact (Protocol 10), marked ✓ / ✗ / · (informational) against the runbook's check, and the last line says the
 * release is the person's decision. Gate type is derived from what the gate depends on:
 *   PLAN gate   — depends on the Program Architect (non-PIPELINE): the legs, their types, the contract each holds, the plan's
 *                 "Assumptions & Open Questions" (the defaults that apply if you release);
 *   VALUE gate  — depends on a value leg (network-derivation): its outcome, the derived values, containment, the reviewer;
 *   CHANGE gate — depends on a change leg: outcome, the kept-file receipt, what the reviewer saw, consumed vs upstream, the reviewer.
 *
 * `--spec <requirements.md>` (Config sources STEP 3 slice P4, plan W11): at a PLAN gate, also print — per protocol token — whether the
 * spec declares a sources block and whether the plan's stored contract carries that token's key, with the differing tokens marked ✗
 * (scripts/gate-check-spec.ts). A block the planner dropped stops a Kubernetes, Terraform or network change leg by name, but an
 * observability leg (from 1.12.0) would RUN without its declared sources; this line is where a person sees it before releasing. Like
 * every other line it stops nothing and changes no exit code. Without the option the output is unchanged.
 *
 * Every query runs inside ONE transaction set READ ONLY. Point DATABASE_URL at production from the server (`cd current && source
 * .env.production`) or at a read-only connection.
 */
import 'dotenv/config';
import * as fs from 'fs';
import { PrismaClient, Prisma } from '@prisma/client';
import { DEVICE_SOURCE_LANES, deviceSourceContractKeyOf } from '../lib/agents/harness/held-bytes/variant';
import { configSourcesReadKeys } from '../lib/agents/harness/plan-spawn-carry';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { isNoAuthorStandaloneReportStamp } = require('../lib/mcp/server/tools/advanced/lean-card-facts');
import { planningStillRunning, PLANNING_RUNNING_LINE } from './gate-check-planning';
import { compareSpecToContract, printable } from './gate-check-spec';
import { contractFilesOf } from './gate-check-contract-files';

type Tx = Prisma.TransactionClient;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const parse = (s: string | null | undefined): Record<string, unknown> | null => { if (!s || s[0] !== '{') return null; try { const j = JSON.parse(s); return isObj(j) ? j : null; } catch { return null; } };
interface T { id: string; title: string; type: string; status: string; agentRole: string | null; metadata: unknown; inputContext: unknown; stage_id: string | null }
const meta = (t: T) => (isObj(t.metadata) ? t.metadata : {});
let holds = 0, fails = 0;
let unfinished = 0;
const line = (ok: boolean | null, s: string) => { if (ok === true) holds++; if (ok === false) fails++; console.log(`  ${ok === true ? '✓' : ok === false ? '✗' : '·'} ${printable(s)}`); };

async function task(tx: Tx, id: string): Promise<T | undefined> {
  return (await tx.$queryRaw<T[]>`SELECT id, title, type::text AS type, status::text AS status, "agentRole", metadata, "inputContext", stage_id FROM tasks WHERE id = ${id}`)[0];
}
async function stageTasks(tx: Tx, stageId: unknown): Promise<T[]> {
  if (typeof stageId !== 'string') return [];
  return tx.$queryRaw<T[]>`SELECT id, title, type::text AS type, status::text AS status, "agentRole", metadata, "inputContext", stage_id FROM tasks WHERE stage_id = ${stageId} ORDER BY created_at`;
}
async function latestArtifact(tx: Tx, taskId: string, name: string): Promise<string | null> {
  const r = await tx.$queryRaw<Array<{ content: string | null }>>`SELECT a.content FROM agent_executions e JOIN agent_artifacts a ON a."executionId" = e.id AND a.name = ${name}
    WHERE e."taskId" = ${taskId} AND e.status = 'SUCCESS' ORDER BY e."createdAt" DESC LIMIT 1`;
  return r[0]?.content ?? null;
}
const tokenOf = (title: string) => (title.match(/\(protocol:\s*([a-z0-9-]+)\)/i)?.[1] ?? '?');

async function planGate(tx: Tx, gate: T, architect: T, spec: { path: string; text: string } | null) {
  console.log(`PLAN gate — the Architect's plan (${architect.id})`);
  // GATE-CHECK-DURING-PLAN-SPAWN (2026-12-07): the program root owns this stage; while its execution is still active it may still be
  // creating legs and gates, so a count read now can be short ("1 leg(s) created" on a 2-leg plan). Say so, count nothing, stop.
  const rootExec = await tx.$queryRaw<Array<{ status: string }>>`SELECT e.status FROM agent_executions e JOIN tasks r ON r.id = e."taskId"
    WHERE r.metadata->>'pipelineStageId' = ${gate.stage_id}`;
  if (planningStillRunning(rootExec.map((r) => r.status))) {
    unfinished++;
    line(null, PLANNING_RUNNING_LINE);
    return;
  }
  const siblings = await stageTasks(tx, gate.stage_id);
  const legs = siblings.filter(t => t.type === 'PIPELINE');
  line(legs.length > 0, `${legs.length} leg(s) created (check: one per system you expected)`);
  // Device sources keys (ARCHITECT-CONTRACT-KEY-BY-LEG, 2026-11-12): the platform reads `deviceSources` ONLY at a protocol key
  // (DEVICE_SOURCE_LANES). A plan that keys it by leg name or anything else leaves every leg reading no Device sources, silently.
  const knownKeys = Object.values(DEVICE_SOURCE_LANES).map(x => x.contractKey);
  const contractOf = (l: T) => (isObj(l.inputContext) && isObj((l.inputContext as Record<string, unknown>).interfaceContract) ? (l.inputContext as Record<string, Record<string, unknown>>).interfaceContract : null);
  const anyDs = legs.map(contractOf).find(c => c && c.deviceSources !== undefined)?.deviceSources;
  if (anyDs !== undefined) {
    if (!isObj(anyDs)) line(false, `the contract's deviceSources is not an object keyed by protocol token — no leg will read Device sources from it`);
    else {
      const unknown = Object.keys(anyDs).filter(k => !knownKeys.includes(k));
      line(unknown.length === 0, `the contract's deviceSources keys: ${Object.keys(anyDs).join(', ') || 'none'}${unknown.length ? ` — NOT read by the platform: ${unknown.join(', ')} (it reads only ${knownKeys.join(', ')})` : ''}`);
    }
  }
  // Config sources (STEP 2, owner decision (b) 2026-11-15): a SEPARATE field with its OWN keys. A network token under configSources,
  // or a Config-sources token under deviceSources (caught above), is a key the platform does not read.
  const anyCs = legs.map(contractOf).find(c => c && c.configSources !== undefined)?.configSources;
  if (anyCs !== undefined) {
    if (!isObj(anyCs)) line(false, `the contract's configSources is not an object keyed by protocol token — no leg will read Config sources from it`);
    else {
      const unknown = Object.keys(anyCs).filter(k => !configSourcesReadKeys().includes(k));
      line(unknown.length === 0, `the contract's configSources keys: ${Object.keys(anyCs).join(', ') || 'none'}${unknown.length ? ` — NOT read by the platform: ${unknown.join(', ')} (it reads only ${configSourcesReadKeys().join(', ') || 'none yet'})` : ''}`);
    }
  }
  for (const l of legs) {
    const tok = tokenOf(l.title), m = meta(l), src = isObj(m.interfaceContractSource) ? m.interfaceContractSource : {};
    const ic = isObj(l.inputContext) && isObj((l.inputContext as Record<string, unknown>).interfaceContract) ? (l.inputContext as Record<string, Record<string, unknown>>).interfaceContract : null;
    // the contract carries every domain's entry; show only THIS leg's (keyed by its protocol token)
    const named = contractFilesOf(tok, ic);
    const kind = tok.includes('derivation') ? 'VALUE' : 'CHANGE';
    console.log(`    leg ${l.id}  ${kind}  (protocol: ${tok})  ${l.title.slice(0, 70)}`);
    line(m.requiresInterfaceContract === true && !!ic, `      holds the interface contract (source: ${String(src.source ?? src.arm ?? '—')})`);
    const dsKey = deviceSourceContractKeyOf(tok), ds = ic && isObj(ic.deviceSources) ? ic.deviceSources : null;
    if (dsKey && ds) line(ds[dsKey] !== undefined || null, `      Device sources for this leg (key ${dsKey}): ${ds[dsKey] !== undefined ? 'present' : 'none — the leg reads no Git file or device by declaration; check that is intended'}`);
    // ARCHITECT-COMPOSED-DESCRIPTOR (2026-11-17): what the platform did to the plan's serviceDescriptors when it stored this leg's
    // contract (resolver v5+). A FACT: derived = taken from the declared read line; removed / replaced = the plan's value was not one.
    const sdf = isObj(src.serviceDescriptors) ? (src.serviceDescriptors as Record<string, unknown>) : null;
    if (sdf) {
      const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => (isObj(x) ? `${String(x.token)} (${String(x.reason)})` : String(x))).join(', ') : '') || 'none';
      const unk = Array.isArray(sdf.unknownKeys) && sdf.unknownKeys.length > 0;
      line(sdf.failed === true || unk ? false : null, `      service descriptors (platform-derived): from the read lines ${list(sdf.derived)} · replaced ${list(sdf.replaced)} · removed ${list(sdf.removed)}`
        + `${unk ? ` · NOT a protocol name, left as written: ${list(sdf.unknownKeys)}` : ''}${sdf.failed === true ? ' · derivation FAILED — the plan\'s values were stored as written' : ''}`);
    }
    if (kind === 'CHANGE') {
      for (const pr of named.problems) line(false, `      ${pr}`);
      line(named.files.length > 0 || null, `      config files named in its contract: ${named.files.length ? named.files.join(' · ') : 'none (no configRepo, no Git-file or kept line under this leg\'s Device or Config sources key)'}`);
    }
  }
  if (spec) {
    // Plan W11 (warn, not block): the spec's sources blocks against the contract each leg holds. The legs' own task text is read too
    // (the platform reads a block there when the contract has none) — one more column, selected only on this option.
    const desc = legs.length ? await tx.$queryRaw<Array<{ id: string; description: string | null }>>`SELECT id, description FROM tasks WHERE id = ANY(${legs.map(l => l.id)})` : [];
    const cmp = compareSpecToContract({ spec: spec.text, legs: legs.map(l => ({ token: tokenOf(l.title), contract: contractOf(l), description: desc.find(d => d.id === l.id)?.description ?? null })) });
    console.log(printable(`  · the spec's sources blocks against the plan's contract (--spec ${spec.path}):`));
    for (const ln of cmp.lines) line(ln.mark, `    ${ln.text}`);
  }
  const deps = await tx.$queryRaw<Array<{ taskId: string; dependsOnId: string }>>`SELECT "taskId", "dependsOnId" FROM task_dependencies WHERE "taskId" = ANY(${siblings.map(s => s.id)})`;
  const legIds = new Set(legs.map(l => l.id)), gateIds = new Set(siblings.filter(s => s.type === 'APPROVAL').map(s => s.id));
  for (const t of siblings.filter(s => s.type === 'ACTION' && s.id !== architect.id)) {
    const d = deps.filter(x => x.taskId === t.id).map(x => x.dependsOnId);
    line(d.length > 0 && d.every(x => legIds.has(x)) && !d.some(x => gateIds.has(x)), `${t.title.slice(0, 60)} depends on the legs only (never a gate): ${d.length} dependencies`);
  }
  const report = await latestArtifact(tx, architect.id, 'report.md');
  const i = report ? report.search(/^#+\s*Assumptions\s*&\s*Open Questions/im) : -1;
  if (i >= 0 && report) {
    const rest = report.slice(i); const end = rest.slice(3).search(/\n#{1,2} /); const whole = end > 0 ? rest.slice(0, end + 3) : rest; const sec = whole.slice(0, 2500);
    console.log('  · the plan\'s Assumptions & Open Questions (the defaults that apply if you release):');
    sec.split('\n').slice(1).forEach(x => x.trim() && console.log(`      ${x}`));
    // devext fresh install 2026-11-13: the section was cut at 2,500 characters with no marker — say so, and where the rest is
    if (whole.length > sec.length) console.log(`      … TRIMMED here: ${whole.length - sec.length} more characters — read the rest in the Architect's report (agent.results on ${architect.id}, or the task's Artifacts in the web app)`);
  } else line(null, 'no "Assumptions & Open Questions" section found in the plan — read the Architect report directly');
}

async function legChecks(tx: Tx, leg: T, kind: 'VALUE' | 'CHANGE') {
  const m = meta(leg), qg = isObj(m.qualityGate) ? m.qualityGate : {}, he = isObj(qg.heldEdit) ? qg.heldEdit : null;
  // PROGRAM-GATE-FACTS-ON-REPORT-RUNS (2026-12-05): a gate after an artifact-synthesis report run is a REPORT gate, decided by the
  // SAME shared predicate the lean card uses (four exact stored conditions; anything else stays a CHANGE gate, as before). Its only
  // release input is the leg outcome; the change-pipeline checks (containment, kept-file edit, rollback) have nothing to check.
  const piEarly = (leg.status === 'OPEN' || leg.status === 'IN_PROGRESS') ? null : parse(await latestArtifact(tx, leg.id, 'pipeline-index.json'));
  const report = kind === 'CHANGE' && isNoAuthorStandaloneReportStamp(piEarly) === true;
  console.log(`${report ? 'REPORT' : kind} gate — leg ${leg.id} (protocol: ${tokenOf(leg.title)}) ${leg.title.slice(0, 70)}`);
  // devext fresh install 2026-11-28 (finding 37): run mid-leg, this printed "1 hold · 4 do not" — four ✗ that were only "not yet",
  // which a newcomer reads as failures. A leg that has not finished has no facts to check: say so, count nothing, stop.
  // BLOCKED is not "not yet" — it keeps the ✗ path below.
  if (leg.status === 'OPEN' || leg.status === 'IN_PROGRESS') {
    unfinished++;
    line(null, leg.status === 'OPEN'
      ? 'leg not started yet (status OPEN) — the gate before it has not been released, so there is nothing to check here yet'
      : 'leg still running (status IN_PROGRESS) — its facts are not stored yet; re-run this report when the leg completes');
    return;
  }
  line(leg.status === 'COMPLETED', `leg status ${leg.status}`);
  line(qg.outcome === 'approved', `leg outcome ${String(qg.outcome ?? '—')} (reviewer score ${String(qg.reviewerScore ?? '—')}) — a needs-revision can be the pipeline working: read why`);
  // devext fresh install 2026-11-13: run within seconds of the leg completing, this report read the leg's EARLIER pass (its final
  // execution was still persisting) and printed two false ✗. Say so instead of printing facts from the wrong pass.
  const busy = await tx.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM agent_executions WHERE "taskId" = ${leg.id} AND status IN ('PENDING', 'RUNNING')`;
  if (Number(busy[0]?.n ?? 0) > 0) line(null, 'the leg still has an execution running — its final facts are not stored yet; a ✗ below may be early. Re-run this in a minute.');
  const pi = piEarly ?? parse(await latestArtifact(tx, leg.id, 'pipeline-index.json'));
  const dc = isObj(pi?.derivationContainment) ? (pi!.derivationContainment as Record<string, unknown>) : null;
  const disp = dc && isObj(dc.containmentDisposition) ? (dc.containmentDisposition as Record<string, unknown>) : null;
  const viol = Array.isArray(dc?.violations) ? (dc!.violations as unknown[]).length : null;
  if (report) {
    // A real violation is still printed as ✗ (never hidden); otherwise one informational line says what was not checked and why.
    if ((viol ?? 0) > 0) line(false, `containment: ${viol} violation(s) — ${String(disp?.reason ?? '—')}`);
    line(null, 'containment and rollback: not checked — artifact-synthesis report run with no program parent, interface contract or Author stage when stamped; the release decision is the leg outcome above');
  } else if (kind === 'VALUE') {
    line(Array.isArray(dc?.derivedValues) && (dc!.derivedValues as unknown[]).length > 0, `derived value(s): ${JSON.stringify(dc?.derivedValues ?? null)}`);
    line(disp?.reason === 'checked-clean' && viol === 0, `containment: ${String(disp?.reason ?? '—')}, ${viol ?? '?'} violation(s)`);
  } else {
    // a consuming leg is checked against upstream, not recomputed, so it carries no violations list: only a real violation counts
    line((viol ?? 0) === 0 && disp?.disposition === 'benign', `containment: ${String(disp?.reason ?? '—')} (${String(disp?.disposition ?? '—')})${viol === null ? '' : `, ${viol} violation(s)`}`);
    // ROLLBACK-NO-AUTHOR-CHILD (2026-12-06): standing first-occurrence control (owner Q4). A change leg whose stage held NO Author
    // task is rare (4 of 278 program legs, last 2026-10-17) and its new card wording was never exercised live — say so loudly.
    const rcf = isObj(pi?.rollbackContainment) ? (pi!.rollbackContainment as Record<string, unknown>) : null;
    const rcd = rcf && isObj(rcf.rollbackDisposition) ? (rcf.rollbackDisposition as Record<string, unknown>) : null;
    if (rcf?.reason === 'no-author-child') {
      line(null, `⚠ no Author child in this leg's stage — no package, rollback not checked (stored: ${String(rcd?.disposition ?? '—')} (${String(rcd?.reason ?? '—')})). Before releasing, read the leg's objective: it must ask for evidence only. An objective that asks for a change means the Author is missing — do not release. First live occurrence since 2026-10-17: send the run to the maintainer (ROLLBACK-NO-AUTHOR-CHILD watch)`);
    }
    if (Array.isArray(dc?.consumedValues)) line(true, `consumed value(s): ${JSON.stringify(dc!.consumedValues)} — checked against upstream`);
    if (isObj(dc?.carriedInDerivedBlock)) line(null, `carriedInDerivedBlock: ${JSON.stringify(dc!.carriedInDerivedBlock)} (checked as consumed)`);
    if (he) {
      line(he.state === 'applied' || he.state === 'no-edits', `kept-file edit: state ${String(he.state)}, in scope ${String(he.inScope)}`);
      line(he.reviewerSaw === 'rendered' || he.state === 'no-edits', `the reviewer saw: ${String(he.reviewerSaw ?? '—')} (the platform's diff = rendered)`);
      line(he.forced !== true, `forced by the platform: ${he.forced === true ? `YES (${String(he.reason)})` : 'no'}`);
    } else line(null, 'no kept-file fact on this leg (a leg with no held file)');
  }
  const kids = await stageTasks(tx, m.pipelineStageId);
  const author = kids.find(k => k.agentRole === 'config_change_author');
  if (author) {
    const ea = parse(await latestArtifact(tx, author.id, 'result.json'))?.editApplication;
    if (isObj(ea)) line(ea.state === 'applied' && Number(ea.applied) === Number(ea.total), `edit receipt: ${String(ea.applied)}/${String(ea.total)} applied, refused ${JSON.stringify(ea.refused ?? {})}, files ${JSON.stringify(ea.files ?? [])}`);
  }
  for (const r of kids.filter(k => /reviewer/.test(k.agentRole ?? ''))) {
    const v = parse(await latestArtifact(tx, r.id, 'result.json'))?.reviewerVerdict;
    if (isObj(v)) {
      const eg = isObj(v.evidenceGrading) ? v.evidenceGrading : {};
      line(v.approved === true && Array.isArray(v.blocking) && v.blocking.length === 0, `${r.agentRole} verdict: ${v.approved === true ? 'APPROVED' : 'NOT approved'}, ${Array.isArray(v.blocking) ? v.blocking.length : '?'} blocking; findings verified ${String(eg.verifiedLines ?? '?')} / accepted on trust ${String(eg.acceptedLines ?? '?')}`);
      if (Array.isArray(v.blocking) && v.blocking.length) (v.blocking as unknown[]).forEach(b => console.log(`      blocking: ${String(b).slice(0, 200)}`));
    } else if (r.agentRole === 'publication_reviewer') {
      // The Publication Reviewer emits no verdict block by design (parse-verdict.ts REVIEWER_ROLES excludes it); its decision IS the
      // leg's qualityGate printed above. A ✗ here was false on every report gate (boundary-contract review 2026-12-05, F6).
      line(null, `${r.agentRole}: no verdict block by design — its decision is the leg outcome above`);
    } else line(false, `${r.agentRole}: no verdict found`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const si = argv.indexOf('--spec');
  const specPath = si >= 0 ? argv[si + 1] : undefined;
  const gateId = argv.find((a, i) => !a.startsWith('-') && !(si >= 0 && i === si + 1));
  if (!gateId || (si >= 0 && (!specPath || specPath.startsWith('-')))) { console.error('usage: gate-check.ts <gate task id> [--spec <requirements.md>]'); process.exit(2); }
  // Read BEFORE any query: an unreadable file is a usage error, never a report with the comparison silently missing.
  let spec: { path: string; text: string } | null = null;
  if (specPath) {
    try { spec = { path: specPath, text: fs.readFileSync(specPath, 'utf8') }; } catch (e) { console.error(`--spec ${specPath}: cannot read the file (${(e as Error).message})`); process.exit(2); }
  }
  let specUsed = false;
  const prisma = new PrismaClient();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const gate = await task(tx, gateId);
      if (!gate) { console.error(`task ${gateId} not found`); process.exit(2); }
      console.log(`GATE ${gate.id} [${gate.type}, ${gate.status}] ${gate.title.slice(0, 90)}`);
      if (gate.type !== 'APPROVAL') console.log('  · note: this task is not an APPROVAL task — reading it as a gate anyway');
      const dep = (await tx.$queryRaw<Array<{ dependsOnId: string }>>`SELECT "dependsOnId" FROM task_dependencies WHERE "taskId" = ${gateId}`).map(d => d.dependsOnId);
      if (!dep.length) { console.error('this gate depends on nothing — cannot tell what it gates'); process.exit(2); }
      for (const id of dep) {
        const up = await task(tx, id); if (!up) continue;
        if (up.type !== 'PIPELINE') { await planGate(tx, gate, up, spec); specUsed = true; }
        else await legChecks(tx, up, tokenOf(up.title).includes('derivation') ? 'VALUE' : 'CHANGE');
      }
      if (spec && !specUsed) console.log('  · --spec was given, but this is not a PLAN gate: the spec comparison is made at the plan gate only (nothing compared)');
      if (unfinished) console.log(`\n${unfinished} part(s) of the program not finished (planning or legs) — nothing to decide yet. Re-run this report when ${unfinished > 1 ? 'they complete' : 'it completes'}.`);
      else console.log(`\n${holds} check(s) hold · ${fails} do not${fails ? ' — read each ✗ before releasing' : ''}. Releasing is your decision (task.complete with a note of what you checked).`);
    }, { timeout: 120_000 });
  } finally { await prisma.$disconnect(); }
}
main().catch(e => { console.error(e); process.exit(1); });
