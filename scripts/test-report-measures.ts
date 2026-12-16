/**
 * test:report-measures — Plan A (2026-12-09): the report-pipeline measurement record (report-measures.json), the
 * derivedClaims check, the publication reviewer's verdict transcription, the run identity, the Acquirer-paired
 * quoteFidelity, and the pins that keep all of it away from every agent.
 *
 * ALL FIXTURE DATA IS SYNTHETIC: documentation addresses (RFC 5737), documentation ASNs (RFC 5398), invented rule ids. The
 * real runs these shapes came from are private security data kept outside git; they are measured with
 * scripts/measure-derived-claims.ts on the operator's machine, never committed.
 *
 * No DB: the enrichment runs against the authoritative-read stub plus a two-method task stub.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { computeDerivedClaims, proseSentences, DERIVED_CLAIMS_VERSION, type DerivedClaim } from '../lib/agents/harness/derived-claims';
import { reportBodyLines } from '../lib/agents/harness/report-body';
import { computeReportNumbers, REPORT_NUMBERS_VERSION } from '../lib/agents/harness/report-numbers';
import { extractServiceCallRecords, parseToolValue } from '../lib/agents/harness/raw-tool-witness';
import {
  REPORT_MEASURES_ARTIFACT_NAME, reportMeasuresPoint, briefSha256, buildRunIdentity, buildPublicationReviewerVerdict,
} from '../lib/agents/harness/report-measures';
import { computeReportMeasures } from '../lib/agents/harness/report-measures-enrichment';
import { REVIEWER_ROLES } from '../lib/agents/harness/parse-verdict';
import { MECHANICAL_NETS } from '../lib/agents/harness/mechanical-nets';
import { computeQuoteFidelity } from '../lib/agents/harness/quote-fidelity';
import { authoritativeReadStub } from './fixtures/authoritative-read-stub';

console.log('🧾 report-measures (Plan A) fixtures\n');

let passed = 0;
let failed = 0;
const pending: Array<Promise<void>> = [];
function test(description: string, fn: () => void | Promise<void>) {
  const ok = () => { console.log(`✅ ${description}`); passed++; };
  const bad = (e: unknown) => { console.error(`❌ ${description}`); if (e instanceof Error) console.error(`   Error: ${e.message}`); failed++; };
  try {
    const r = fn();
    if (r && typeof (r as Promise<void>).then === 'function') { pending.push((r as Promise<void>).then(ok, bad)); return; }
    ok();
  } catch (e) { bad(e); }
}
function eq(actual: unknown, expected: unknown, what = '') {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assert(cond: unknown, what: string) { if (!cond) throw new Error(what); }

// ── synthetic evidence ──────────────────────────────────────────────────────────────────────────────────────────────
const RULE = 'aa11bb22cc33dd44ee55ff6600112233';      // invented 32-hex rule id
const RULE2 = 'bb22cc33dd44ee55ff660011223344aa';
const payload = {
  totals: { events: 40, distinctIps: 6 },
  priorSummary: { notListedIps: ['192.0.2.10', '192.0.2.11', '192.0.2.12', '192.0.2.13', '192.0.2.14', '192.0.2.15', '192.0.2.16', '192.0.2.17'] },
  ips: [
    { ip: '192.0.2.1', asn: 64500, rules: [RULE], ports: [22, 80, 443], totalReports: 90, distinctPaths: 132, topPaths: ['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h'] },
    { ip: '192.0.2.2', asn: 64501, rules: [RULE], ports: [80], totalReports: 50, distinctPaths: 2, topPaths: ['/a', '/b'] },
    { ip: '192.0.2.3', asn: 64502, rules: [RULE], ports: [], totalReports: 20, distinctPaths: 1, topPaths: ['/a'] },
    { ip: '192.0.2.4', asn: 64502, rules: [RULE], ports: [443], totalReports: 5, distinctPaths: 1, topPaths: ['/a'] },
    { ip: '198.51.100.7', asn: 64510, rules: [RULE2], ports: [8080], totalReports: 3, distinctPaths: 1, topPaths: ['/x'] },
  ],
};
/** A services.call result in the stored envelope shape, its payload a JSON string held in a field of a JSON text (extraction defect e). */
function serviceCall(targetService: string, tool: string, value: unknown, nested = false) {
  return {
    tool: 'services', arguments: { action: 'call', targetService, tool, arguments: { code: 'const n = 7*24; // agent code is never evidence' } },
    result: { content: [{ type: 'data', data: { result: { content: [{ type: 'text', text: nested ? JSON.stringify({ payload: JSON.stringify(value) }) : JSON.stringify(value) }] } } }] },
  };
}
const ACQ_TOOLCALLS = [
  { tool: 'project', arguments: { action: 'task.list' }, result: { content: [{ type: 'text', text: '{"ips":[{"ip":"192.0.2.1","asn":1}]}' }] } },
  serviceCall('edge-service', 'execute', payload),
  serviceCall('intel-service', 'lookup', { hosts: [{ ip: '203.0.113.9', ports: [1, 2] }] }, true),
];
const ev = () => extractServiceCallRecords(ACQ_TOOLCALLS).sources.map((s) => ({ source: s.source, value: s.value }));
const one = (text: string, opts = {}): DerivedClaim[] => computeDerivedClaims(text, ev(), opts).claims;
const only = (text: string, opts = {}): DerivedClaim => {
  const c = one(text, opts).filter((x) => x.class !== 'sum');
  if (c.length !== 1) throw new Error(`expected exactly one claim, got ${JSON.stringify(c.map((x) => x.text))}`);
  return c[0];
};

// ── evidence extraction ─────────────────────────────────────────────────────────────────────────────────────────────
test('EV-1 only services.call results and project task.context are evidence (task.list and agent arguments are not)', () => {
  const r = extractServiceCallRecords(ACQ_TOOLCALLS);
  eq(r.calls, 2, 'calls'); eq(r.sources.map((s) => s.source), ['edge-service.execute', 'intel-service.lookup']);
  assert(!JSON.stringify(r.sources).includes('7*24'), 'agent code leaked into evidence');
});
test('EV-2 extraction defect (e): records nested in a JSON string inside a JSON string are parsed', () => {
  const v = extractServiceCallRecords(ACQ_TOOLCALLS).sources[1].value as { payload?: { hosts?: unknown } };
  assert(Array.isArray(v.payload?.hosts), 'records not parsed out of the nested JSON string');
  eq(only('203.0.113.9 is a 2-port host.').status, 'consistent'); // and an anchored check reaches them
});
test('EV-3 a persisted preview contributes no records and is counted', () => {
  const r = extractServiceCallRecords([{ tool: 'services', arguments: { action: 'call', targetService: 's', tool: 't' }, result: { truncated: true, preview: '{"ips":[' } }]);
  eq([r.calls, r.persistTruncatedCalls, r.sources.length], [1, 1, 0]);
});
test('EV-4 task.context results are evidence (prior records the platform holds)', () => {
  const r = extractServiceCallRecords([{ tool: 'project', arguments: JSON.stringify({ action: 'task.context' }), result: { content: [{ type: 'text', text: '{"a":1}' }] } }]);
  eq(r.sources, [{ call: 0, source: 'platform.task.context', value: { a: 1 } }]);
});
test('EV-5 parseToolValue leaves prose alone', () => { eq(parseToolValue('{not json'), '{not json'); });

// ── the two checked forms ───────────────────────────────────────────────────────────────────────────────────────────
test('DC-1 anchored distinct count CONTRADICTED, computed value carried (the "4 ASN entries", truth 3, shape)', () => {
  const c = only(`Rule \`${RULE}\` fired across \`4\` ASN entries.`);
  eq([c.class, c.status, c.claimed, c.computed], ['group-count', 'CONTRADICTED', 4, [3]]);
});
test('DC-2 the same claim with the right value reads consistent', () => {
  eq(only(`Rule \`${RULE}\` fired across 3 ASN entries.`).status, 'consistent');
});
test('DC-3 named-field superlative CONTRADICTED with the population max (the "highest … 1282" shape)', () => {
  const c = only('It carries the highest report volume in the entire batch (`totalReports: 50`).');
  eq([c.class, c.status, c.claimed, c.computed], ['superlative', 'CONTRADICTED', 50, [90]]);
});
test('DC-4 ordinal on a named field: 2nd highest (50) is consistent', () => {
  eq(only('192.0.2.2 ranks 2nd highest in `totalReports` (50) overall.').status, 'consistent');
});
test('DC-5 list length anchored by the IP: a 3-port host', () => {
  eq(only('192.0.2.1 is a 3-port exposed host.').status, 'consistent');
  eq(only('192.0.2.1 is a 9-port exposed host.').status, 'CONTRADICTED');
});

// ── the binding false positives (consult §Q2 + the Harvester measure of 2026-12-09) ────────────────────────────────
test('FP-1 scoped superlative ("in its cluster") is unbound, never ranked over the whole key', () => {
  const c = only('Despite the lowest `totalReports` (5) in its cluster, it was blocked.');
  eq([c.status, c.reason], ['unbound', 'scoped-superlative']);
});
test('FP-1b a scope word in the NEIGHBOURING clause does not scope this superlative', () => {
  const cs = one('Despite the lowest event count in its cluster, it carries the highest report volume in the entire batch (`totalReports: 50`).');
  const hi = cs.find((c) => c.text.toLowerCase() === 'highest')!;
  eq(hi.status, 'CONTRADICTED');
});
test('FP-2 remainder after a rule clause is a pointer (no set difference is computed)', () => {
  const c = only(`Under rule \`${RULE}\`, the remaining \`8\` IPs were unlisted.`);
  eq([c.class, c.status, c.reason], ['remainder', 'pointer', 'remainder-set-difference-not-checked']);
});
test('FP-3 a capped list does not contradict its count field: 132 distinct paths reads the field, not topPaths (8)', () => {
  const c = only('192.0.2.1 probed 132 distinct paths.');
  eq(c.status, 'consistent'); assert(c.basis.includes('distinctPaths'), `bound to ${c.basis}`);
});
test('FP-4 a count with no anchor is unbound in v1 (the prototype matched a wrong field by coincidence)', () => {
  const t = 'We found 8 checkable IPv4 IPs.';
  eq([only(t).status, only(t).reason], ['unbound', 'no-compatible-anchor']);
  eq(only(t, { bindings: 'prototype-v3' }).status, 'consistent'); // the coincidence the v1 rule removes
});
test('FP-5 set-difference complement ("the other 3") is a pointer, never confirmed by an arithmetic complement', () => {
  eq(only('The other 3 observed IPs were not checked.').status, 'pointer');
});
test('FP-6 composite cluster key (AS|source|rule…) is unbound, not bound to the rule alone', () => {
  const c = only('Clusters (AS64500|firewallManaged|aa11bb22... cluster, 12 events / 2 IPs).');
  eq([c.status, c.reason], ['unbound', 'composite-anchor']);
});

// ── extraction defects (NUMBER-CHECK §2) ────────────────────────────────────────────────────────────────────────────
test('XD-a a bracketed port list [22,123] is not the number 22,123', () => {
  assert(!one('192.0.2.1 has [22,123] ports open.').some((c) => c.claimed === 22123), '22,123 read as a count');
});
test('XD-b 100%/22 is not a count of 22', () => { assert(!one('Confidence 100%/22 ports.').some((c) => c.claimed === 22), '/22 read'); });
test('XD-c /twenty/twenty.php is not the count word twenty', () => {
  assert(!one('192.0.2.1 requested /twenty/twenty.php paths.').some((c) => c.claimed === 20), 'twenty read');
});
test('XD-d timestamps (+00:00, Z) make no claims', () => {
  const cs = one('Between 10:00Z and 11:00+00:00 the edge saw 4 IPs.').filter((c) => c.class !== 'sum');
  eq(cs.map((c) => c.claimed), [4]);
});

// ── never the SOURCE BLOCK, never a fence; truncation ───────────────────────────────────────────────────────────────
test('SB-1 (v2) prose under a "Source block" / "Source totals" heading and inside a NON-data fence IS read; a heading is not', () => {
  const md = `## Findings\n192.0.2.1 is a 3-port host.\n## SOURCE BLOCK\n192.0.2.1 is a 9-port host.\n## Next\n\`\`\`\n192.0.2.1 is a 9-port host.\n\`\`\`\n`;
  eq(proseSentences(md).map((s) => s.line), [2, 4, 7]);
});
test('SB-2 (v2) a DATA fence is skipped: ```json, and a bare fence whose first line opens a JSON value', () => {
  const md = `\`\`\`json\n{"note": "192.0.2.1 is a 9-port host."}\n\`\`\`\n\`\`\`\n[1, 2]\n192.0.2.1 is a 9-port host.\n\`\`\`\nAfter.\n`;
  eq(proseSentences(md).map((s) => s.line), [8]);
});
test('SB-3 (v2) run 3\'s shape: agent prose in a 4-backtick fence under "Source totals (as returned)" is read; the ```json inside it is not', () => {
  const md = ['## Source totals (as returned)', '', '\`\`\`\`', '- InternetDB: 4 of 9 IPs have `recorded:true`.', '', '\`\`\`json',
    '{"results": [{"ip": "192.0.2.1", "recorded": true}]}', '\`\`\`', 'Trailing prose 2 IPs.', '\`\`\`\`', 'Outside.'].join('\n');
  eq(proseSentences(md).map((s) => s.line), [4, 9, 11]);
  const fence = reportBodyLines(md);
  eq(fence.filter((l) => l.inData && !l.fenceLine).map((l) => l.line), [7]);
});
test('SB-V derivedClaims carries version 2 (the appendix rule changed what is read: a series cut keyed on `version`)', () => {
  eq([DERIVED_CLAIMS_VERSION, computeDerivedClaims('192.0.2.1 is a 3-port host.', ev()).version], [2, 2]);
});
test('TR-1 with a truncated source a would-be CONTRADICTED reads unbound (source-truncated), computed kept', () => {
  const c = only(`Rule \`${RULE}\` fired across \`4\` ASN entries.`, { sourceTruncated: true });
  eq([c.status, c.reason, c.computed], ['unbound', 'source-truncated', [3]]);
});
test('DC-0 no text / no evidence are named reasons', () => {
  eq(computeDerivedClaims('', ev()).reason, 'no-deliverable');
  eq(computeDerivedClaims('x 3 IPs', []).reason, 'no-evidence-records');
});

// ── population, identity, verdict ───────────────────────────────────────────────────────────────────────────────────
test('POP-1 written only for artifact-synthesis: the root by protocol, three leaf roles by exact match', () => {
  eq(reportMeasuresPoint({ type: 'PIPELINE', metadata: { protocol: 'artifact-synthesis-protocol' } }, null), 'root');
  for (const p of ['network-provisioning-protocol', 'pov-program-protocol', 'kubernetes-gitops-protocol', 'terraform-iac-protocol', 'observability-config-protocol', 'observability-config-held-protocol']) {
    eq(reportMeasuresPoint({ type: 'PIPELINE', metadata: { protocol: p } }, null), null, p);
  }
  for (const r of ['artifact_harvester', 'editorial_writer', 'publication_reviewer']) eq(reportMeasuresPoint({ type: 'ACTION', metadata: {} }, r), 'leaf', r);
  for (const r of ['synthesis_source_acquirer', 'config_change_author', 'change_reviewer', 'infra_state_harvester', 'derivation_architect', 'harvester', null]) {
    eq(reportMeasuresPoint({ type: 'ACTION', metadata: {} }, r as string | null), null, String(r));
  }
});
test('ID-1 briefSha256 is the sha256 of the UTF-8 bytes (multi-byte text, known vector)', () => {
  eq(briefSha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  eq(briefSha256('é — brief'), createHash('sha256').update(Buffer.from('é — brief', 'utf8')).digest('hex'));
  assert(briefSha256('é') !== createHash('sha256').update(Buffer.from('é', 'latin1')).digest('hex'), 'not UTF-8');
});
test('ID-2 first = final today (no revision round), named; a recorded first outcome wins when a round exists', () => {
  const a = buildRunIdentity('brief', { qualityGate: { outcome: 'needs-revision' } });
  eq([a.firstOutcome, a.finalOutcome, a.firstOutcomeSource, a.briefBytes], ['needs-revision', 'needs-revision', 'no-revision-round', 5]);
  const b = buildRunIdentity('brief', { qualityGate: { outcome: 'approved', revision: { firstOutcome: 'needs-revision' } } });
  eq([b.firstOutcome, b.finalOutcome, b.firstOutcomeSource], ['needs-revision', 'approved', 'qualityGate.revision.firstOutcome']);
  const c = buildRunIdentity(null, {});
  eq([c.briefSha256, c.briefReason, c.firstOutcomeSource], [null, 'no-description', 'no-quality-gate-yet']);
});
test('PV-1 the publication reviewer verdict is transcribed by the shipping parser; no block is a named reason', () => {
  const v = buildPublicationReviewerVerdict('Review...\n\n## VERDICT: NEEDS-REVISION\nBlocking issues:\n- "4 ASN entries" (truth 3)\n- ranking\n');
  eq([v.transcribed, v.approved, v.blockingCount], [true, false, 2]);
  eq(buildPublicationReviewerVerdict('no block here'), { transcribed: false, reason: 'no-verdict-block' });
  eq(buildPublicationReviewerVerdict(''), { transcribed: false, reason: 'no-deliverable' });
});
test('PV-2 publication_reviewer is NOT in REVIEWER_ROLES (that move is a later, lab-gated change)', () => {
  assert(!REVIEWER_ROLES.has('publication_reviewer'), 'publication_reviewer entered REVIEWER_ROLES');
});

// ── the enrichment, against stubs ───────────────────────────────────────────────────────────────────────────────────
const STAGE = 'stage-1';
function stubPrisma(extraTasks: Record<string, { stageId: string | null; description?: string; metadata?: unknown }>) {
  const base = authoritativeReadStub([
    { id: 'exec-acq', taskId: 'task-acq', createdAt: new Date('2026-12-09T00:00:00Z'), result: { finalResponse: 'acquired', toolCalls: ACQ_TOOLCALLS } },
  ]);
  const calls: string[] = [];
  return {
    calls,
    prisma: {
      ...base,
      task: {
        findUnique: async (args: { where: { id: string } }) => { calls.push(`task.findUnique:${args.where.id}`); return extraTasks[args.where.id] ?? null; },
        findMany: async (args: { where: { stageId: string; agentRole: string } }) => {
          calls.push(`task.findMany:${args.where.agentRole}`);
          return args.where.stageId === STAGE && args.where.agentRole === 'synthesis_source_acquirer' ? [{ id: 'task-acq' }] : [];
        },
      },
    },
  };
}
const WRITER_TEXT = `## Findings\nRule \`${RULE}\` fired across \`4\` ASN entries.\n`;

test('RM-0 a change-leg execution gets NO record and makes NO read', async () => {
  const s = stubPrisma({});
  const r = await computeReportMeasures(s.prisma as never, { task: { id: 't', type: 'ACTION', metadata: {} }, agentRole: 'config_change_author', finalResponse: 'x', executionId: 'e', resultJson: {} });
  eq([r, s.calls.length], [null, 0]);
  const p = await computeReportMeasures(s.prisma as never, { task: { id: 't', type: 'PIPELINE', metadata: { protocol: 'network-provisioning-protocol' } }, agentRole: null, finalResponse: 'x', executionId: 'e', resultJson: {} });
  eq([p, s.calls.length], [null, 0]);
});
test('RM-W the Writer is measured against the Acquirer\'s AUTHORITATIVE stored toolCalls', async () => {
  const s = stubPrisma({ 'task-w': { stageId: STAGE } });
  const r = await computeReportMeasures(s.prisma as never, { task: { id: 'task-w', type: 'ACTION', metadata: {} }, agentRole: 'editorial_writer', finalResponse: WRITER_TEXT, executionId: 'exec-w', resultJson: {} }) as Record<string, any>;
  eq([r.point, r.role, r.evidence.acquirerTaskId, r.evidence.acquirerExecutionId, r.evidence.records], ['leaf', 'editorial_writer', 'task-acq', 'exec-acq', 2]);
  eq(r.derivedClaims.counts.contradicted, 1);
  assert(!('quoteFidelityAcquirer' in r), 'a Writer gets no quoteFidelity pairing');
});
test('RM-RJ the enrichment never writes result.json: the registry stamps (incl. quoteFidelity) stay byte-identical', async () => {
  const s = stubPrisma({ 'task-h': { stageId: STAGE } });
  const resultJson = { agentRole: 'artifact_harvester', quoteFidelity: { checked: false, reason: 'no-raw-tool-results' }, toolCalls: [] };
  const before = JSON.stringify(resultJson);
  const r = await computeReportMeasures(s.prisma as never, { task: { id: 'task-h', type: 'ACTION', metadata: {} }, agentRole: 'artifact_harvester', finalResponse: WRITER_TEXT, executionId: 'exec-h', resultJson }) as Record<string, any>;
  eq(JSON.stringify(resultJson), before, 'resultJson mutated');
  eq([r.quoteFidelityAcquirer.pairedAgainst, r.quoteFidelityAcquirer.registryStampReason], ['synthesis_source_acquirer', 'no-raw-tool-results']);
  assert(r.quoteFidelityAcquirer.fact && typeof r.quoteFidelityAcquirer.fact.reason === 'string', 'no paired fact');
});
test('RM-NA no Acquirer child is a named reason on both parts', async () => {
  const s = stubPrisma({ 'task-h': { stageId: 'other-stage' } });
  const r = await computeReportMeasures(s.prisma as never, { task: { id: 'task-h', type: 'ACTION', metadata: {} }, agentRole: 'artifact_harvester', finalResponse: WRITER_TEXT, executionId: 'e', resultJson: {} }) as Record<string, any>;
  eq([r.evidence.reason, r.derivedClaims.reason, r.quoteFidelityAcquirer.reason], ['no-acquirer-child', 'no-acquirer-child', 'no-acquirer-child']);
});
test('RM-R the root reads its OWN stored description and qualityGate fresh', async () => {
  const s = stubPrisma({ root: { stageId: null, description: 'brief v2 — é', metadata: { protocol: 'artifact-synthesis-protocol', qualityGate: { outcome: 'approved' } } } });
  const r = await computeReportMeasures(s.prisma as never, { task: { id: 'root', type: 'PIPELINE', metadata: { protocol: 'artifact-synthesis-protocol' } }, agentRole: null, finalResponse: 'x', executionId: 'e', resultJson: {} }) as Record<string, any>;
  eq([r.point, r.runIdentity.briefSha256, r.runIdentity.finalOutcome], ['root', briefSha256('brief v2 — é'), 'approved']);
});
test('RM-ERR a failing read returns a named error record, never throws, never null', async () => {
  const r = await computeReportMeasures({ task: { findUnique: async () => { throw new Error('db down'); } } } as never,
    { task: { id: 'w', type: 'ACTION', metadata: {} }, agentRole: 'editorial_writer', finalResponse: 'x', executionId: 'e', resultJson: {} }) as Record<string, any>;
  eq(r.error, 'enrichment-error');
});

// ── QF pin: the registry quoteFidelity stamp is unchanged for every role ────────────────────────────────────────────
test('QF-PIN the registry quoteFidelity entry still computes from the execution\'s OWN toolCalls (change legs and reports alike)', async () => {
  const net = MECHANICAL_NETS.find((n) => n.name === 'quoteFidelity' && n.point === 'leaf-persist')!;
  const deliverable = '## Harvest\nVerbatim from the tool:\n```\nline one\nline two\n```\n';
  const toolCalls = [{ tool: 'services', arguments: { action: 'call', targetService: 's', tool: 't' }, result: { content: [{ type: 'text', text: 'line one\nline two\nline three' }] } }];
  for (const role of ['infra_state_harvester', 'artifact_harvester']) {
    const noDb = new Proxy({}, { get: () => { throw new Error('the harvest point read the DB'); } });
    const ctx = { prisma: noDb, task: { id: 't', type: 'ACTION', metadata: {}, inputContext: null }, agentRole: role, harnessMode: null,
      finalResponse: deliverable, stageId: null, programTier: false, toolCalls,
      children: async () => [], contractApplicability: async () => null } as never;
    assert(net.appliesTo(ctx), `quoteFidelity no longer applies to ${role}`);
    eq(JSON.stringify(await net.enrich(ctx)), JSON.stringify(computeQuoteFidelity({ point: 'harvest', deliverable, toolCalls })), role);
  }
  // The MEASURES (report-measures.json, hidden from agents) must never become registry nets. Keyed on their names, not on the word
  // "report": `reportDispositions` (DISPOSITIONS-AT-SOURCE slice 3a) is a deliberate report FACT on the Acquirer, meant for agents.
  assert(!MECHANICAL_NETS.some((n) => /^(reportMeasures|reportNumbers|derivedClaims|quoteFidelityAcquirer|runIdentity|publicationReviewerVerdict)$/.test(n.name)),
    'a report measure became a registry net (it would enter result.json)');
});

// ── the agent-exposure pins (source text: importing the handlers would need a DB client) ────────────────────────────
const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
test('RM-EXCL-1 agent.results excludes report-measures.json (lean AND verbose share this select)', () => {
  eq(REPORT_MEASURES_ARTIFACT_NAME, 'report-measures.json');
  const h = read('lib/mcp/tasks/action/handlers/agent/agent-results-handler.ts');
  assert(/export const REPORT_MEASURE_ARTIFACTS: readonly string\[\] = \[REPORT_MEASURES_ARTIFACT_NAME\]/.test(h), 'exclusion list changed');
  assert(h.includes('notIn: [...REQUIREMENTS_OPERATOR_ARTIFACTS, ...HELD_OPERATOR_ARTIFACTS, ...REPORT_MEASURE_ARTIFACTS]'), 'the select no longer excludes it');
});
test('RM-EXCL-2 the persist writes it only when there is a record, and keeps it out of createdArtifacts', () => {
  const p = read('lib/services/execution-terminal-persist.ts');
  assert(p.includes('if (input.reportMeasures) {'), 'unconditional write');
  assert(p.includes("where: { executionId, name: { not: REPORT_MEASURES_ARTIFACT_NAME } },"), 'createdArtifacts would list it (outputArtifacts, completion comment)');
});
test('RM-EXCL-3 agent.status selects no artifacts; the chainer reads artifacts by name only', () => {
  const st = read('lib/mcp/tasks/action/handlers/agent/agent-status-handler.ts');
  const sel = st.slice(st.indexOf('const STATUS_EXECUTION_SELECT'), st.indexOf('} satisfies Prisma.AgentExecutionSelect'));
  assert(!/artifacts/.test(sel), 'agent.status now selects artifacts');
  const ch = read('lib/agents/harness/context-chainer.ts');
  for (const m of ch.matchAll(/agentArtifact\.findFirst\(\{\s*where: \{([^}]*)\}/g)) assert(/name:/.test(m[1]), `chainer read without a name: ${m[1]}`);
});

// ── hub aggregate bodies (HUB-COMPUTE-SERVICE S4b, DESIGN-v0.2 §6.6 [A-5], BC-F9 / BC-F10, §6.7 [BC-Q3]) ────────────────
// Built WITH the hub module, stored in the shape the agent loop persists (content[].data = the hub envelope). Documentation
// IPs and ASNs only.
{
  const AGG = require('../lib/mcp/server/utils/aggregate-spec');
  const { evidenceOf, isAggregateBody, records } = require('../lib/agents/harness/derived-claims');
  const asns = ['AS64500', 'AS64500', 'AS64500', 'AS64501', 'AS64501', 'AS64502', 'AS64502', 'AS64502', 'AS64502'];
  const recorded = [true, false, true, true, false, true, false, true, false];
  const idb = { results: asns.map((asn, i) => ({ ip: `192.0.2.${10 + i}`, asn, recorded: recorded[i], ports: [22] })), total: 9 };
  const raw = { content: [{ type: 'text', text: JSON.stringify(idb) }] };
  const body = (spec: unknown) => {
    const v = AGG.validateAggregateSpec(spec); if (!v.ok) throw new Error(v.message);
    const r = AGG.aggregateCallResult(raw, v.spec, { serviceName: 'internetdb-service' }); if (r.outcome !== 'ok') throw new Error(r.text);
    return r.body;
  };
  const stored = (b: unknown) => ({
    tool: 'services', arguments: { action: 'call', targetService: 'internetdb-service', tool: 'check_ips', arguments: { ips: ['192.0.2.10'] } },
    result: { content: [{ type: 'data', data: { success: true, targetService: 'internetdb-service', tool: 'check_ips', result: b, _meta: { tool: 'services' } } }] },
  });
  const byAsn = body({ from: 'results[*]', groupBy: ['asn'], metrics: { ips: 'countDistinct:ip' }, sort: { by: 'ips', dir: 'desc' }, limit: 25 });
  const recordedOnly = body({ from: 'results[*]', where: [{ field: 'recorded', op: 'eq', value: true }], metrics: { ips: 'countDistinct:ip' } });
  const aggEv = () => extractServiceCallRecords([stored(byAsn), stored(recordedOnly)]).sources.map((s) => ({ source: s.source, value: s.value }));
  const aggOnly = (text: string): DerivedClaim => {
    const c = computeDerivedClaims(text, aggEv()).claims.filter((x) => x.class !== 'sum');
    if (c.length !== 1) throw new Error(`expected exactly one claim, got ${JSON.stringify(c.map((x) => x.text))}`);
    return c[0];
  };
  test('AGG-0 the fixture is a hub aggregate body, extracted as evidence from the stored envelope', () => {
    const src = extractServiceCallRecords([stored(byAsn)]).sources;
    eq(src.length, 1); assert(isAggregateBody(src[0].value), 'not recognised as an aggregate body');
    eq((recordedOnly as any).aggregate.totals.matchedItems, 5, 'run-3 known answer'); eq((recordedOnly as any).aggregate.totals.inputItems, 9);
  });
  test('AGG-1 `_aggregate` is never evidence: no record of the walk comes from it (spec echo, specVersion, inputChars, limit)', () => {
    const e = evidenceOf('internetdb-service.check_ips', byAsn);
    assert(e.recs.every((r: { path: string[] }) => r.path[0] !== '_aggregate'), '_aggregate walked');
    assert(!JSON.stringify(e.recs.map((r: { d: unknown }) => r.d)).includes('"specVersion"'), 'specVersion reachable');
    // NEGATIVE CONTROL: the same object that is NOT an aggregate body (no rows) IS walked whole — the split is what excludes it.
    const notBody = { aggregate: { totals: {} }, _aggregate: (byAsn as any)._aggregate };
    assert(records(notBody).some((r: { path: string[] }) => r.path[0] === '_aggregate'), 'negative control: a non-body would be walked');
  });
  test('AGG-2 a row claim binds to its group key: "AS64500 accounts for 3 IPs" is consistent (row asn AS64500, ips 3)', () => {
    const c = aggOnly('AS64500 accounts for 3 IPs.'); eq(c.status, 'consistent'); assert(/aggregate\/rows/.test(c.basis), c.basis);
  });
  test('AGG-3 a row claim that differs from the row is NOT contradicted (the spec may filter): unbound', () => {
    const c = aggOnly('AS64500 accounts for 2 IPs.'); eq(c.status, 'unbound');
  });
  test('AGG-4 a correct "N of M" from totals binds: "5 of 9 IPs were recorded" is consistent (matchedItems of inputItems)', () => {
    const c = aggOnly('Of the checked addresses, 5 of 9 IPs were recorded.'); eq(c.status, 'consistent'); assert(/totals\.(matchedItems|ips) of totals\.inputItems/.test(c.basis), c.basis);
  });
  test('AGG-5 run 3\'s "4 of 9" is unbound, never CONTRADICTED (the claim\'s predicate is not the spec\'s, §6.7)', () => {
    const c = aggOnly('Of the checked addresses, 4 of 9 IPs were recorded.'); eq(c.status, 'unbound'); eq(c.reason, 'aggregate-of-count-not-a-totals-field');
  });
  test('AGG-6 an echoed limit supports no claim: "3 of 25 IPs" is unbound (25 is only in _aggregate.spec)', () => {
    const c = aggOnly('Of the checked addresses, 3 of 25 IPs were recorded.'); eq(c.status, 'unbound'); eq(c.reason, 'aggregate-of-total-not-a-population-count');
  });
  test('AGG-7 a source `total` sibling is never M: a page of 9 from a source total of 20 does not make "5 of 20" consistent', () => {
    const page = { content: [{ type: 'text', text: JSON.stringify({ ...idb, total: 20, hasMore: true }) }] };
    const v = AGG.validateAggregateSpec({ from: 'results[*]', where: [{ field: 'recorded', op: 'eq', value: true }], metrics: { ips: 'countDistinct:ip' } });
    const b = AGG.aggregateCallResult(page, v.spec, { serviceName: 'internetdb-service' }).body;
    eq(b.aggregate.siblings.total, 20); eq(b.aggregate.siblings.hasMore, true);
    const ev2 = extractServiceCallRecords([stored(b)]).sources.map((s) => ({ source: s.source, value: s.value }));
    const c = computeDerivedClaims('Of the checked addresses, 5 of 20 IPs were recorded.', ev2).claims.filter((x) => x.class !== 'sum');
    eq(c.length, 1); eq(c[0].status, 'unbound');
    const ok9 = computeDerivedClaims('Of the checked addresses, 5 of 9 IPs were recorded.', ev2).claims.filter((x) => x.class !== 'sum');
    eq(ok9[0].status, 'consistent'); // NEGATIVE CONTROL: the same body binds the counts the hub actually computed
  });
  test('AGG-8 a claim about a record the spec did not aggregate is unbound, not CONTRADICTED', () => {
    const c = aggOnly('192.0.2.10 is a 2-port host.'); assert(c.status === 'unbound' || c.status === 'pointer', c.status);
  });
  test('AGG-9 evidence WITHOUT an aggregate body keeps the v1 rule: "N of M" stays a pointer (every stored fact unchanged)', () => {
    const c = only('Of the reviewed addresses, 2 of 5 IPs sit in AS64502.'); eq(c.status, 'pointer'); eq(c.reason, 'population-total-not-checked');
  });

  // G1 (execution-facts refuse-list review, 2026-12-10): the named superlative ranked `totals.<metric>` (the SUM, same name as the
  // rows' metric) and `rest.<metric>` as if they were items. Synthetic documentation IPs: one record per address, reports 42/30/20/8.
  const rep = { results: [42, 30, 20, 8].map((n, i) => ({ ip: `192.0.2.${10 + i}`, reports: n })) };
  const repRaw = { content: [{ type: 'text', text: JSON.stringify(rep) }] };
  const repBody = (limit: number) => {
    const v = AGG.validateAggregateSpec({ from: 'results[*]', groupBy: ['ip'], metrics: { reports: 'sum:reports' }, sort: { by: 'reports', dir: 'desc' }, limit });
    if (!v.ok) throw new Error(v.message);
    const r = AGG.aggregateCallResult(repRaw, v.spec, { serviceName: 'abuseipdb-service' }); if (r.outcome !== 'ok') throw new Error(r.text);
    return r.body;
  };
  const sup = (text: string, value: unknown): DerivedClaim => {
    const evs = extractServiceCallRecords([stored(value)]).sources.map((s) => ({ source: s.source, value: s.value }));
    const c = computeDerivedClaims(text, evs).claims.filter((x) => x.class === 'superlative');
    if (c.length !== 1) throw new Error(`expected exactly one superlative, got ${JSON.stringify(c.map((x) => x.text))}`);
    return c[0];
  };
  test('AGG-10 a named superlative never ranks totals / rest: "the highest `reports` (42)" is consistent over the 4 rows (totals.reports = 100)', () => {
    const b = repBody(25);
    eq(b.aggregate.totals.reports, 100, 'fixture: totals carries the metric under the rows\' name'); eq(b.aggregate.rest.restGroups, 0);
    const hi = sup('The address 192.0.2.10 has the highest `reports` (42) of the sources.', b);
    eq(hi.status, 'consistent'); eq(hi.basis, '`reports` rank 1 max over n=4');
    const lo = sup('The address 192.0.2.13 has the lowest `reports` (8) of the sources.', b);
    eq(lo.status, 'consistent'); eq(lo.basis, '`reports` rank 1 min over n=4');
    // NEGATIVE CONTROL: the check still DECIDES on an aggregate body — a wrong value reads CONTRADICTED against the rows (42, not 100).
    const bad = sup('The address 192.0.2.11 has the highest `reports` (30) of the sources.', b);
    eq(bad.status, 'CONTRADICTED'); eq(JSON.stringify(bad.computed), '[42]');
  });
  test('AGG-11 when `limit` cut groups (rest.restGroups > 0) a superlative over a row key is unbound `aggregate-rows-cut`, never decided', () => {
    const b = repBody(3);
    eq(b.aggregate.rest.restGroups, 1, 'fixture: one group past the limit');
    // The kept rows' min is 20; the true min (8) sits in the cut group. Neither verdict may be given from the top-N.
    for (const t of ['The address 192.0.2.12 has the lowest `reports` (20) of the sources.', 'The address 192.0.2.13 has the lowest `reports` (8) of the sources.',
      'The address 192.0.2.10 has the highest `reports` (42) of the sources.']) {
      const c = sup(t, b); eq(c.status, 'unbound', t); eq(c.reason, 'aggregate-rows-cut', t);
    }
    // NEGATIVE CONTROL: the SAME records unaggregated (raw, no body) are ranked whole — lowest 8 consistent, 20 CONTRADICTED.
    eq(sup('The address 192.0.2.13 has the lowest `reports` (8) of the sources.', rep).status, 'consistent');
    eq(sup('The address 192.0.2.12 has the lowest `reports` (20) of the sources.', rep).status, 'CONTRADICTED');
  });
}


// ── reportNumbers (REPORT-NUMBER-CHECK v1, 2026-12-11) ──────────────────────────────────────────────────────────────
const AGG_BODY = {
  aggregate: { rows: [{ observed: false, missing: false, ips: 7 }, { observed: true, missing: false, ips: 2 }], totals: { inputItems: 9, matchedItems: 9, ips: 9 }, rest: { restGroups: 0 }, siblings: {} },
  _aggregate: { specVersion: 1, spec: { from: 'results', groupBy: ['observed'], metrics: { ips: 'countDistinct:ip' }, limit: 25 } },
};
const rnEv = () => extractServiceCallRecords([...ACQ_TOOLCALLS, serviceCall('gn-service', 'check_ips', AGG_BODY)]).sources.map((s) => ({ source: s.source, value: s.value }));
const rn = (text: string, opts = {}) => computeReportNumbers(text, rnEv(), opts);

test('RN-1 a planted copy error in a cited field is listed: `totals.events: 41` (the field holds 40)', () => {
  const f = rn('The edge recorded `totals.events: 41` this week.');
  eq([f.counts.citedMismatch, f.mismatches.length, f.mismatches[0].field, f.mismatches[0].claimed, f.mismatches[0].citedBy], [1, 1, 'totals.events', 41, 'field']);
  assert(f.mismatches[0].fieldValues.sample.includes(40), 'the field\'s value is not carried');
});
test('RN-2 cited numbers that equal their field are never flagged (field, quoted value, JSON form, list)', () => {
  const f = rn('`totals.events: 40` from `distinctIps: 6`; `asn:"64501"`; `{"totalReports":90}`; `ports: [22,80,443]`.');
  eq([f.counts.cited.field, f.counts.citedMatch, f.counts.citedMismatch, f.counts.citedUnknownField, f.mismatches.length], [7, 7, 0, 0, 0]);
});
test('RN-3 uncited numbers are listed with their form (pair, word, percent, digit), never flagged as wrong', () => {
  const f = rn('Edge: 4 of 9 IPs recorded, two clusters, 85% of events, 12 requests.');
  eq(f.counts.uncited, { pair: 1, word: 1, percent: 1, digit: 1 });
  eq(f.uncited.map((u) => [u.form, u.raw]), [['pair', '4 of 9'], ['word', 'two'], ['percent', '85%'], ['digit', '12']]);
  eq([f.counts.citedMismatch, f.mismatches.length], [0, 0]);
});
test('RN-4 data blocks are skipped; run 3\'s prose in the 4-backtick "Source totals" fence is checked (the false-release shape)', () => {
  const md = ['## Source totals (as returned)', '\`\`\`\`', '- InternetDB: 4 of 9 IPs have `recorded:true`.', '\`\`\`json',
    '{"totals": {"events": 999}, "distinctIps": 77}', '\`\`\`', '\`\`\`\`'].join('\n');
  const f = rn(md);
  eq([f.counts.numbers, f.counts.uncited.pair, f.uncited[0].line, f.uncited[0].raw], [1, 1, 3, '4 of 9']);
});
test('RN-5 a cited field the evidence does not hold is listed as unknown-field', () => {
  const f = rn('We saw `madeUpField: 3` here.');
  eq([f.counts.citedUnknownField, f.unknownFields[0].field, f.unknownFields[0].claimed], [1, 'madeUpField', 3]);
});
test('RN-6 a table column whose header is a returned field cites its cells; a plain-English header does not', () => {
  const f = rn('| IP | `totalReports` |\n|---|---|\n| 192.0.2.1 | 90 |\n| 192.0.2.2 | 51 |\n\n| IP | Reports |\n|---|---|\n| 192.0.2.1 | 90 |');
  eq([f.counts.cited.column, f.counts.citedMatch, f.counts.citedMismatch, f.counts.uncited.digit], [2, 1, 1, 1]);
  eq([f.mismatches[0].citedBy, f.mismatches[0].field, f.mismatches[0].claimed], ['column', 'totalReports', 51]);
});
test('RN-7 an aggregate label binds the line\'s numbers to the run\'s aggregate rows: 7 matches; 8 is a label miss, never a mismatch (v2 mover)', () => {
  const ok = rn('GreyNoise (`A-GN-OBSERVED`): observed false covers 7 IPs.');
  eq([ok.counts.cited.label, ok.counts.citedMatch, ok.counts.citedLabelMiss], [1, 1, 0]);
  // NAMED MOVER v1 → v2 (REPORTNUMBERS-AGGREGATE-ROWS-BINDING): v1 read citedMismatch 1, field `aggregate-rows`. A label names no
  // field, so a value outside the run's aggregate values contradicts nothing: it is counted, not flagged.
  const bad = rn('GreyNoise (`A-GN-OBSERVED`): observed false covers 8 IPs.');
  eq([bad.counts.cited.label, bad.counts.citedMismatch, bad.counts.citedLabelMiss, bad.mismatches.length], [1, 0, 1, 0]);
});
test('RN-13 a correct quote of ANOTHER field on an aggregate-naming line is never a mismatch (the L-BRR crib shape)', () => {
  // totals.events is 40 in the edge source and 40 is no aggregate value: v1 bound it to the label and flagged it.
  const f = rn('`A-GN-OBSERVED` covers 7 IPs; the edge recorded totals.events 40 in the window.');
  eq([f.counts.cited.label, f.counts.citedMatch, f.counts.citedLabelMiss, f.counts.citedMismatch, f.mismatches.length], [2, 1, 1, 0, 0]);
  // the field path is untouched: a wrong value CITED by its field on the same line still flags
  const w = rn('`A-GN-OBSERVED` covers 7 IPs; the edge recorded `totals.events: 41`.');
  eq([w.counts.citedMismatch, w.mismatches[0].field, w.mismatches[0].citedBy, w.counts.citedLabelMiss], [1, 'totals.events', 'field', 0]);
});
test('RN-8 LIMIT, PINNED: a wrong value that another record holds under the same field reads `match` (key-only binding, never "verified")', () => {
  // 192.0.2.1 has totalReports 90; 50 belongs to 192.0.2.2 — the fact cannot tell, by design (corpus: 20% of seeded errors pass).
  eq(rn('192.0.2.1: `totalReports: 50`.').counts.citedMatch, 1);
});
test('RN-9 with a truncated source a would-be mismatch reads unbound (source-truncated), the field values kept', () => {
  const f = rn('`totals.events: 41`', { sourceTruncated: true });
  eq([f.counts.citedMismatch, f.counts.citedUnbound, f.mismatches[0].reason, f.sourceTruncated], [0, 1, 'source-truncated', true]);
});
test('RN-10 tokens and structure are never numbers: IPs, dates, rule ids, AS numbers, "(2a)", the Confidence line, the banner', () => {
  const f = rn(`> NOT RELEASED 2 of 3\n(2a) 192.0.2.1 at 2026-12-04T03:01:24Z under \`${RULE}\` from AS64500, /16 prefix.\nConfidence: 90`);
  eq(f.counts.numbers, 0);
});
test('RN-11 the hub\'s `_aggregate` spec echo is never evidence: `spec.limit: 25` is an unknown field, `limit: 25` never a match', () => {
  eq(rn('Capped at `spec.limit: 25` rows.').counts.citedUnknownField, 1);
  const plain = rn('Capped at `limit: 25` rows.');
  eq([plain.counts.citedMatch, plain.counts.uncited.digit], [0, 1]);
});
test('RN-12 named reasons: no text, no evidence; version key', () => {
  eq([rn('').reason, computeReportNumbers('x 3', []).reason, rn('nothing numeric here').reason, rn('a `totals.events: 40`').version], ['no-deliverable', 'no-evidence-records', 'no-numbers', REPORT_NUMBERS_VERSION]);
});
test('RN-W the WRITER record carries reportNumbers; the Harvester and the reviewer records do not', async () => {
  const s = stubPrisma({ 'task-w': { stageId: STAGE }, 'task-h': { stageId: STAGE } });
  const w = await computeReportMeasures(s.prisma as never, { task: { id: 'task-w', type: 'ACTION', metadata: {} }, agentRole: 'editorial_writer', finalResponse: 'Saw `totals.events: 41`.', executionId: 'exec-w', resultJson: {} }) as Record<string, any>;
  eq([w.reportNumbers.version, w.reportNumbers.counts.citedMismatch], [REPORT_NUMBERS_VERSION, 1]);
  const h = await computeReportMeasures(s.prisma as never, { task: { id: 'task-h', type: 'ACTION', metadata: {} }, agentRole: 'artifact_harvester', finalResponse: 'Saw `totals.events: 41`.', executionId: 'exec-h', resultJson: {} }) as Record<string, any>;
  assert(!('reportNumbers' in h), 'the Harvester got reportNumbers');
  const na = await computeReportMeasures(stubPrisma({ 'task-w': { stageId: 'other' } }).prisma as never, { task: { id: 'task-w', type: 'ACTION', metadata: {} }, agentRole: 'editorial_writer', finalResponse: 'x', executionId: 'e', resultJson: {} }) as Record<string, any>;
  eq(na.reportNumbers, { checked: false, reason: 'no-acquirer-child' });
});
test('RN-PIN reportNumbers is not a registry net and is read by no card, gate or render', () => {
  assert(!MECHANICAL_NETS.some((n: { name: string }) => /reportNumbers|report-numbers/.test(n.name)), 'reportNumbers became a registry net');
  for (const f of ['lib/mcp/server/tools/advanced/lean-card-facts.js', 'lib/services/execution-artifacts.ts', 'lib/services/execution-nets.ts']) {
    assert(!fs.readFileSync(path.join(__dirname, '..', f), 'utf8').includes('reportNumbers'), `${f} reads reportNumbers`);
  }
});

Promise.all(pending).then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
