#!/usr/bin/env ts-node
/**
 * TEST: hub compute S3/S4 — `services.call` and the MCP `workflow.execute` with the flag ON (HUB-COMPUTE-SERVICE).
 * Design: cline_docs/reviews/hub-compute-service-2026-12-08/DESIGN-v0.2.md §4.2, §6.5, §7, §8, §9, §11, §12 (handler + surface).
 *
 * The flag is read ONCE at module load, so this file sets HUB_AGGREGATE_ENABLED=true BEFORE requiring anything and runs in its
 * own process. The flag-OFF contract is pinned in test:security-invariants §AGG. Real handler, real schema, real module, real
 * HubUtilities summary; stub Prisma / connection pool / upstream client. No DB, no network.
 *
 * Run: npm run test:hub-aggregate-call
 */
process.env.HUB_AGGREGATE_ENABLED = 'true';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://t:t@localhost:5432/t';
process.env.PAICHART_SKIP_DB_CONNECT = 'true';

const flag = require('../lib/mcp/server/config/aggregate-flag');
const A = require('../lib/mcp/server/utils/aggregate-spec');
const policy = require('../lib/mcp/server/config/aggregate-route-policy');
const { ServiceCallHandler } = require('../lib/mcp/server/tools/hub/service-call-handler');
const { HubUtilities, rateLimitCache } = require('../lib/mcp/server/tools/hub/hub-utilities');
const { wrapWithSchema } = require('../lib/mcp/server/tools/dispatchers/dispatch-with-schema');
const { ServicesDispatcher } = require('../lib/mcp/server/tools/dispatchers/services-dispatcher');
const { filterGatewayMeta } = require('../lib/services/mcp/gateway-meta');
const { EmbeddedMCPServer } = require('../lib/mcp/embedded-server');

let passed = 0;
let failed = 0;
function ok(cond: unknown, msg: string, detail = '') {
  if (cond) { passed++; console.log(`  ✅ ${msg}`); } else { failed++; console.log(`  ❌ ${msg}${detail ? ` — ${detail}` : ''}`); }
}
function section(t: string) { console.log(`\n── ${t}`); }
const textOf = (r: any) => String(r?.content?.[0]?.text || '');

// ── Fixture rows and upstream responses ──────────────────────────────────────────────────────────────────────────────
const IPS = ['192.0.2.10', '192.0.2.11', '198.51.100.7', '198.51.100.8', '203.0.113.5', '203.0.113.6', '203.0.113.7', '192.0.2.99', '198.51.100.200'];
const RECORDED = [true, false, true, true, false, true, false, true, false];
const internetdbBody = { results: IPS.map((ip, i) => ({ ip, checked: true, recorded: RECORDED[i], ports: [], vulns: [], tags: [], cpes: [], hostnames: [], source: 'shodan-internetdb', fromCache: false, fetchedAt: '2026-12-08T03:00:00.000Z' })), budget: { hourlyLimit: 100 } };
const row = (name: string, extra: any = {}) => ({
  id: `id-${name}`, name, status: 'ACTIVE',
  capabilities: { tools: [{ name: 'check_ips', inputSchema: { type: 'object', properties: { ips: { type: 'array' } }, required: ['ips'] } }, { name: 'takes_aggregate', inputSchema: { type: 'object', properties: { aggregate: { type: 'object' } } } }] },
  configuration: { endpoint: 'https://93.184.216.34/mcp', ownerId: 'u1', rateLimit: { requests: 2, windowMs: 60000 }, ...(extra.configuration || {}) },
  permissions: { publicAccess: false },
  successRate: 99,
  ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'configuration')),
});
const ROWS: Record<string, any> = {};
for (const r of [
  row('internetdb-service', { configuration: { aggregate: true } }),
  row('greynoise-service', { configuration: { aggregate: true } }),
  row('notopted-service'),
  row('github-service', { configuration: { aggregate: true, ownerId: undefined } }),
  row('declared-service', { configuration: { aggregate: true }, heldFiles: { files: [{ tool: 'check_ips' }] } }),
  row('observability-readonly', { configuration: { aggregate: true } }),
  { ...row('paichart-project-service', { configuration: { aggregate: true, type: 'internal', endpoint: 'internal://project' } }) },
]) { ROWS[r.name] = r; ROWS[r.id] = r; }
let upstream: any = { content: [{ type: 'text', text: JSON.stringify(internetdbBody) }] };
const forwarded: any[] = [];
const activities: any[] = [];
const interactions: any[] = [];
const prisma: any = {
  mCPTool: { findUnique: async ({ where }: any) => ROWS[where.id ?? where.name] || null, update: async () => ({}) },
  activity: { create: async ({ data }: any) => { activities.push(data); return {}; } },
  mCPInteraction: { create: async ({ data }: any) => { interactions.push(data); return {}; } },
  agentExecution: { findUnique: async () => null },
  $queryRaw: async () => [],
};
const utilities = new HubUtilities(prisma);
utilities.checkServiceAccess = async () => true;
utilities.updateServiceMetrics = async () => {};
const handler = new ServiceCallHandler(prisma, utilities);
const fakeClient = { callTool: async (params: any) => { forwarded.push(params); return typeof upstream === 'function' ? upstream() : upstream; } };
handler.connectionPool = { getOrCreateClient: async () => fakeClient, getPoolStats: () => ({ reuseRate: 0 }), logger: { info() {}, debug() {} }, stats: {}, evictConnection: async () => {} };
handler.internalRouter = { isInternalService: (r: any) => r?.configuration?.type === 'internal', routeCall: async () => { forwarded.push('internal'); return { result: { ok: 1 } }; } };
let userSeq = 0;
const ctx = () => ({ user: { id: `user-${++userSeq}`, email: 'u@example.invalid', role: 'ADMIN' }, authenticated: true });
const SPEC = { from: 'results[*]', where: [{ field: 'recorded', op: 'eq', value: true }], metrics: { ips: 'countDistinct:ip' } };
const call = (over: any = {}, c: any = ctx()) => handler.handle({ targetService: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: SPEC, ...over }, c);

async function main() {
  section('0. Flag');
  ok(flag.isAggregateEnabled() === true, 'HUB_AGGREGATE_ENABLED=true read at load in this process');

  section('1. Success path — known answer through the handler, one body representation (§4.2 steps 9-11)');
  forwarded.length = 0; interactions.length = 0; activities.length = 0;
  const r1 = await call();
  ok(r1.success === true && r1.result?.aggregate?.totals?.matchedItems === 5 && r1.result.aggregate.totals.ips === 5, 'run-3 InternetDB: 5 of 9 recorded:true, never 4', JSON.stringify(r1).slice(0, 200));
  ok(Object.keys(r1.result).sort().join() === '_aggregate,aggregate', 'result is the plain body { aggregate, _aggregate } — no MCP twin, no raw');
  ok(!JSON.stringify(r1).includes('shodan-internetdb') && !JSON.stringify(r1).includes('fetchedAt'), 'no raw item anywhere in the success envelope');
  ok(forwarded.length === 1 && !('aggregate' in forwarded[0]) && !('aggregate' in forwarded[0].arguments) && forwarded[0].arguments.ips.length === 9, '`aggregate` is never forwarded to the service (only `arguments`)');
  ok(r1.result._aggregate.copiedStringsFrom === 'internetdb-service' && r1.result._aggregate.inputSource === 'content[0].text', '_aggregate: copiedStringsFrom + inputSource');
  ok(A.printedEnvelopeLength(r1) <= A.LIMITS.ENVELOPE_PRINTED_MAX, `printed envelope ${A.printedEnvelopeLength(r1)} ≤ 7,500`);
  const server = new EmbeddedMCPServer({ logLevel: 'error' });
  const enh = (server as any).enhanceWithStructuredOutput(r1, 'services', { action: 'call' });
  const agentView = { content: enh.content || [], isError: enh.isError || false, _meta: { executionTime: 1765000000000, serverName: 'paichart-embedded-mcp', toolName: 'services' } };
  ok(JSON.stringify(agentView, null, 2).length === A.printedEnvelopeLength(r1), "the handler's measure equals what the loop prints for THIS result [A-2]");
  ok(JSON.stringify(agentView, null, 2).length < 8000, 'the aggregated result fits one 8,000-character window');
  const ix = interactions[0];
  ok(ix && ix.status === 'COMPLETED' && ix.response.success === true && ix.response.isError === false && ix.response.contentKinds.text === 1, 'interaction row: the SERVICE outcome from the pre-aggregate response (text 1, approxBytes of the raw)');
  ok(ix.response.approxBytes > 1000 && ix.response.aggregate?.outcome === 'ok' && ix.response.aggregate.inputItems === 9 && /^[0-9a-f]{64}$/.test(ix.response.aggregate.specSha256) && ix.response.aggregate.specVersion === 1, 'interaction summary carries { specVersion, specSha256, inputItems, outputChars, outcome } — no values');
  ok(ix.request.aggregate && ix.request.aggregate.from === 'results[*]' && !JSON.stringify(ix.response).includes('192.0.2'), 'request stores the canonical spec beside arguments; the response summary holds no input value');
  ok(activities.some((a: any) => a.action === 'SERVICE_CALL' && a.metadata.aggregate === true), 'Activity metadata aggregate: true');

  section('2. Pre-call refusals — no upstream call, no service rate-limit slot, callCompleted false');
  const preCases: Array<[string, any, string, string]> = [
    ['spec invalid', { aggregate: { from: 'results', bogus: 1 } }, 'AGGREGATE_SPEC_INVALID', ''],
    ['reserved metric name', { aggregate: { from: 'results', metrics: { totals: 'count' } } }, 'AGGREGATE_SPEC_INVALID', ''],
    ['object-form spec > 4 KB', { aggregate: { from: 'r', where: Array.from({ length: 10 }, (_, i) => ({ field: `f${i}`, op: 'in', value: Array.from({ length: 50 }, (_, j) => `v${j}xxxxx`) })) } }, 'AGGREGATE_SPEC_INVALID', ''],
    ['not opted in', { targetService: 'notopted-service' }, 'AGGREGATE_NOT_SUPPORTED', 'not-opted-in'],
    ['internal service', { targetService: 'paichart-project-service', tool: 'project' }, 'AGGREGATE_NOT_SUPPORTED', 'internal-service'],
    ['Git file source (platform github-service)', { targetService: 'github-service', tool: 'get_file_contents' }, 'AGGREGATE_NOT_SUPPORTED', 'git-file-source'],
    ['platform-only compare tool', { tool: 'compare_declared_fields' }, 'AGGREGATE_NOT_SUPPORTED', 'platform-drift'],
    ['registrant heldFiles declaration', { targetService: 'declared-service' }, 'AGGREGATE_NOT_SUPPORTED', 'declared-source'],
    ['platform descriptor service (observability-readonly)', { targetService: 'observability-readonly' }, 'AGGREGATE_NOT_SUPPORTED', 'declared-source'],
  ];
  for (const [label, over, code, reason] of preCases) {
    forwarded.length = 0;
    const c = ctx();
    const before = rateLimitCache.checkRateLimit(c.user.id, ROWS[over.targetService || 'internetdb-service'].id, 1000, 60000).remaining;
    const r = await call(over, c);
    const after = rateLimitCache.checkRateLimit(c.user.id, ROWS[over.targetService || 'internetdb-service'].id, 1000, 60000).remaining;
    const t = textOf(r);
    ok(r.isError === true && t.startsWith(`${code}: the service was not called.`) && (!reason || (r._meta.aggregateReason === reason && t.includes(`reason: ${reason}`))) && r._meta.callCompleted === false && r._meta.errorType === 'AGGREGATE',
      `${label} → ${code}${reason ? ` (${reason})` : ''}, callCompleted false`, t.slice(0, 160));
    ok(forwarded.length === 0, `${label}: no upstream call`);
    ok(after === before - 1, `${label}: no service rate-limit slot used (only this probe's own)`);
  }
  // service rate limit 2/min: two refused calls then two good calls must all pass the service limit
  { const c = ctx(); for (let i = 0; i < 3; i++) await call({ aggregate: { from: 'x', nope: 1 } }, c); forwarded.length = 0;
    const g1 = await call({}, c); const g2 = await call({}, c);
    ok(g1.success === true && g2.success === true && forwarded.length === 2, 'three refused specs then two valid calls: the service limit (2/min) still admits both'); }

  section('3. Misplaced spec, action scope, per-user aggregate limit (§4.2 steps 3, 5, 6)');
  forwarded.length = 0;
  const m1 = await handler.handle({ targetService: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS, aggregate: SPEC } }, ctx());
  ok(m1.isError === true && textOf(m1).startsWith('AGGREGATE_MISPLACED: the service was not called.') && forwarded.length === 0, 'a spec INSIDE arguments → AGGREGATE_MISPLACED, never forwarded');
  const m2 = await handler.handle({ targetService: 'internetdb-service', tool: 'takes_aggregate', arguments: { aggregate: { x: 1 } } }, ctx());
  ok(m2.success === true && forwarded.length === 1 && forwarded[0].arguments.aggregate?.x === 1, 'NEG: a tool that DECLARES an aggregate parameter receives it as before');
  const wrapped = wrapWithSchema('services', async () => ({ reached: true }));
  const sc = await wrapped({ action: 'discover', aggregate: SPEC }, {});
  ok(sc.isError === true && /aggregate applies to action 'call' only/.test(textOf(sc)), "L1: aggregate on action 'discover' refused (action scope)");
  const scOk = await wrapped({ action: 'call', targetService: 'x', tool: 'y', aggregate: SPEC }, {});
  ok(scOk.reached === true, "NEG: aggregate on action 'call' passes L1");
  const scBad = await wrapped({ action: 'call', targetService: 'x', tool: 'y', aggregate: { from: 'x', bogus: 1 } }, {});
  ok(scBad.isError === true && /AGGREGATE_SPEC_INVALID/.test(textOf(scBad)), 'L1 validates the spec with the shared schema');
  const disp = new ServicesDispatcher({ handleCallService: async () => ({ reached: true }) });
  ok((await disp.handle({ action: 'call', targetService: 'x', tool: 'y', aggregate: SPEC }, {})).reached === true, 'flag on: the dispatcher routes a call carrying aggregate (no flag-off refusal)');
  { const c = ctx(); let last: any; for (let i = 0; i < policy.AGGREGATE_RATE_LIMIT.requests + 1; i++) last = await call({}, c);
    ok(last.isError === true && textOf(last).startsWith('AGGREGATE_RATE_LIMITED: the service was not called.'), `per-user aggregate limit: call ${policy.AGGREGATE_RATE_LIMIT.requests + 1} in a minute → AGGREGATE_RATE_LIMITED`); }

  section('4. Post-call failures — callCompleted true, isError, never a service failure (§9)');
  const post = async (resp: any, spec: any = SPEC) => { upstream = resp; const r = await call({ aggregate: spec }); upstream = { content: [{ type: 'text', text: JSON.stringify(internetdbBody) }] }; return r; };
  interactions.length = 0;
  const p1 = await post({ content: [{ type: 'text', text: JSON.stringify(internetdbBody) }] }, { from: 'nope[*]' });
  ok(p1.isError === true && textOf(p1).startsWith('AGGREGATE_PATH_NOT_ARRAY: the service call completed;') && /\(input: content\[0\]\.text\)/.test(textOf(p1)) && /Top-level keys: results\(array 9\), budget\(object\)/.test(textOf(p1)), 'PATH_NOT_ARRAY: completed, inputSource, top-level key names + types (Q-3)');
  ok(!/192\.0\.2/.test(textOf(p1)) && p1._meta.callCompleted === true, 'post-call error text holds no response value; callCompleted true');
  ok(interactions[0]?.status === 'COMPLETED' && interactions[0].response.aggregate.outcome === 'AGGREGATE_PATH_NOT_ARRAY', 'the interaction records the SERVICE outcome (COMPLETED) with the aggregate outcome code');
  const p2 = await post({ content: [{ type: 'text', text: 'not json' }] });
  ok(textOf(p2).startsWith('AGGREGATE_NOT_JSON: the service call completed;'), 'NOT_JSON post-call');
  const p3 = await post({ content: [{ type: 'text', text: '{}' }, { type: 'text', text: '{}' }] });
  ok(textOf(p3).startsWith('AGGREGATE_AMBIGUOUS_INPUT: the service call completed;'), 'AMBIGUOUS_INPUT post-call');
  interactions.length = 0;
  const p4 = await post({ isError: true, content: [{ type: 'text', text: '{"results":[],"error":"rate limited upstream"}' }] });
  ok(p4.isError === true && textOf(p4).startsWith('The service returned an error; nothing was aggregated.') && /rate limited upstream/.test(textOf(p4)) && p4._meta.aggregateApplied === false && p4._meta.callCompleted === true && !p4._meta.aggregateError, "service isError passed through (no AGGREGATE_* code), aggregateApplied false — never a true-looking 0");
  ok(interactions[0]?.status === 'FAILED' && interactions[0].response.isError === true && interactions[0].response.aggregate.outcome === 'service-error', 'the interaction records the service failure as the service\'s real outcome');
  const big = { results: Array.from({ length: 50 }, (_, i) => ({ asn: `AS${'9'.repeat(120)}${i}`, ip: `10.0.0.${i}` })) };
  const p5 = await post({ content: [{ type: 'text', text: JSON.stringify(big) }] }, { from: 'results', groupBy: ['asn'], metrics: { ips: 'values:ip' }, limit: 50 });
  ok(p5.isError === true && textOf(p5).startsWith('AGGREGATE_OUTPUT_TOO_LARGE: the service call completed;') && /wrapper \d+, body \d+/.test(textOf(p5)), 'an envelope over 7,500 printed characters → OUTPUT_TOO_LARGE (wrapper/body split), never shrunk, never raw');
  // in-loop agent's view of an aggregate error (A-3): what mcpService builds, then what the loop prints
  const loopView = JSON.stringify({ content: p1.content || [], isError: p1.isError || false, _meta: { executionTime: 1, serverName: 'paichart-embedded-mcp', toolName: 'services' } }, null, 2);
  ok(/errorType: AGGREGATE/.test(loopView) && /aggregateError: AGGREGATE_PATH_NOT_ARRAY/.test(loopView) && /callCompleted: true/.test(loopView), "an in-loop agent's view of an aggregate error carries errorType, aggregateError, callCompleted (through the text)");
  const gm = filterGatewayMeta(p1._meta);
  ok(gm && gm.errorType === 'AGGREGATE' && gm.aggregateError === 'AGGREGATE_PATH_NOT_ARRAY' && gm.callCompleted === true && gm.targetService === 'internetdb-service', 'the stored operator record (gateway meta) keeps the same facts');
  // a planted password under a caller metric name (SO-F-2)
  const p6 = await post({ content: [{ type: 'text', text: JSON.stringify({ users: [{ name: 'a', password: 'Hunter2-Sup3r-S3cret!' }] }) }] }, { from: 'users', groupBy: [{ field: 'password', as: 'k' }] });
  ok(p6.success === true && p6.result.aggregate.rows[0].k === '<<REDACTED-SECRET>>' && !JSON.stringify(p6).includes('Hunter2'), 'a password-keyed field grouped under caller name `k` comes back redacted');

  section('5. held-grant and the calling leg\'s declared sources (refuse-list, fail closed)');
  const okRow = ROWS['internetdb-service'];
  ok((await policy.postAccessRefusal({ row: okRow, context: {}, grant: { povId: 'p1' }, deps: {} }))?.reason === 'held-grant', 'access through a held grant → held-grant');
  ok((await policy.postAccessRefusal({ row: okRow, context: {}, grant: null, deps: {} })) === null, 'NEG: an opted-in row, no grant, no run → allowed');
  // S5b (execution-facts refuse-list review): G3 — any CHANGE leg refuses (`change-leg`) before any declaration read; a report leg
  // passes. G4 — a missing calling-execution row fails closed. G2 — the endpoint route capture uses, plus a static endpoint refusal.
  const legDeps = (over: any) => ({
    prisma: { agentExecution: { findUnique: async () => ({ taskId: 't1' }) }, task: { findUnique: async () => ({ id: 't1', type: 'TASK', title: 'Harvest', metadata: {} }) } },
    resolveOwningLegProtocol: async () => ({ kind: 'leg', legId: 'L1', heldCapable: false, ownStageId: 's1' }),
    readLegRow: async () => ({ title: 'Synthesis', metadata: { protocol: 'artifact-synthesis' } }),
    readLegDeviceSources: async () => ({ state: 'not-device-source-leg' }),
    readLegConfigSources: async () => ({ state: 'not-config-source-leg' }),
    ...over,
  });
  const run = { callingExecutionId: 'e1' };
  const refuse = async (over: any, row: any = okRow) => (await policy.postAccessRefusal({ row, context: run, grant: null, deps: legDeps(over) }));
  ok((await refuse({})) === null, 'G3 NEG: an artifact-synthesis (report) leg calling an opted-in row → allowed');
  ok((await refuse({ resolveOwningLegProtocol: async () => ({ kind: 'leg', legId: 'L1', heldCapable: false, ownStageId: 's1', deviceSource: true }) }))?.reason === 'change-leg', 'G3: a Device-sources (network change) leg → change-leg');
  ok((await refuse({ resolveOwningLegProtocol: async () => ({ kind: 'leg', legId: 'L1', configSourceProtocol: 'kubernetes-gitops' }) }))?.reason === 'change-leg', 'G3: a k8s (Config sources) leg calling an opted-in row → change-leg');
  ok((await refuse({ resolveOwningLegProtocol: async () => ({ kind: 'leg', legId: 'L1', heldCapable: true }) }))?.reason === 'change-leg', 'G3: a held-capable leg → change-leg');
  ok((await refuse({ resolveOwningLegProtocol: async () => ({ kind: 'leg', legId: 'L1', gitFileSource: true }) }))?.reason === 'change-leg', 'G3: a Git-file-source leg → change-leg');
  ok((await refuse({ readLegRow: async () => ({ title: 'x', metadata: { protocol: 'network-derivation' } }) }))?.reason === 'change-leg', 'G3: a network-derivation value leg BEFORE its snapshot (no capture flag) → change-leg');
  ok((await refuse({ resolveOwningLegProtocol: async () => ({ kind: 'self', legId: 't1', heldCapable: false }), prisma: { agentExecution: { findUnique: async () => ({ taskId: 't1' }) }, task: { findUnique: async () => ({ id: 't1', type: 'PIPELINE', title: 'x', metadata: { protocol: 'artifact-synthesis' } }) } } })) === null, 'G3 NEG: a report leg running as itself (self) → allowed');
  ok((await refuse({ readLegRow: async () => null }))?.reason === 'declared-source', 'G3: a leg row that cannot be read fails CLOSED');
  ok((await refuse({ resolveOwningLegProtocol: async () => ({ kind: 'could-not-check' }) }))?.reason === 'declared-source', 'an owning leg that cannot be resolved fails CLOSED');
  ok((await refuse({ resolveOwningLegProtocol: async () => ({ kind: 'no-leg', reason: 'no-stage' }) })) === null, 'NEG: a run that is not a pipeline leg → allowed');
  ok((await refuse({ prisma: { agentExecution: { findUnique: async () => { throw new Error('db'); } } } }))?.reason === 'declared-source', 'a failed read of the calling execution fails CLOSED');
  ok((await refuse({ prisma: { agentExecution: { findUnique: async () => null } } }))?.reason === 'declared-source', 'G4: a calling execution row that is MISSING fails CLOSED');
  ok((await refuse({ prisma: { agentExecution: { findUnique: async () => ({ taskId: null }) } } })) === null, 'G4 NEG: an execution with no task is not a leg → allowed');
  // G2: a hand registration at a published descriptor's endpoint
  const K8S_URL = 'https://raw.githubusercontent.com/paichart/paichart/main/descriptors/k8s-readonly-descriptor.json';
  const handRow = { ...okRow, name: 'my-k8s', id: 'id-my-k8s', configuration: { ...okRow.configuration, endpoint: 'https://K8S-LAB.paichart.app/mcp/', aggregate: true } };
  ok(policy._internal.namesRow(K8S_URL, handRow) === true, 'G2 (a): a declared descriptor URL names a HAND-registered row at its endpoint (capture\'s endpoint route, normalised)');
  ok(policy._internal.namesRow(K8S_URL, okRow) === false, 'G2 (a) NEG: a row at another endpoint is not named by that URL');
  ok((await policy.postAccessRefusal({ row: handRow, context: {}, grant: null, deps: {} }))?.reason === 'declared-source', 'G2 (b): a row at a DECLARED_DESCRIPTOR_ENDPOINTS endpoint is refused statically — no run, no leg read');
  ok((await policy.postAccessRefusal({ row: okRow, context: {}, grant: null, deps: {} })) === null, 'G2 (b) NEG: an opted-in row at an ordinary endpoint → allowed');

  section('6. Surface pins');
  const { CONSOLIDATED_SCHEMAS } = require('../lib/mcp/server/config/tool-schemas');
  ok(Object.prototype.hasOwnProperty.call(CONSOLIDATED_SCHEMAS.services.inputSchema._def.schema._def.schema.shape, 'aggregate')
    && /call with aggregate:/.test(CONSOLIDATED_SCHEMAS.services.description) && /aggregate: \{ from: "results\[\*\]"/.test(CONSOLIDATED_SCHEMAS.services.description),
    'flag on (the negative control of §AGG9): the schema carries the aggregate field, one EXAMPLES line and one RETURNS line');
  ok(!/trusted/i.test(CONSOLIDATED_SCHEMAS.services.description), 'the description never calls the output "trusted" (SO-F-11)');
  // TA-F16: the parameter normaliser camelCases nested keys (measured: unique_ips → uniqueIps), so it must never run on a
  // services.call. Pinned on the real path end to end, plus a static pin that the call handler never invokes it.
  const named = await call({ aggregate: { from: 'results[*]', metrics: { unique_ips: 'countDistinct:ip' } } });
  ok(named.success === true && named.result.aggregate.totals.unique_ips === 9 && !('uniqueIps' in named.result.aggregate.totals), 'metric names are kept as sent through dispatcher-to-handler (unique_ips stays unique_ips, TA-F16)');
  const fs = require('fs');
  const sch = fs.readFileSync(require.resolve('../lib/mcp/server/tools/hub/service-call-handler.js'), 'utf8');
  ok(!/normalizeForTool\(/.test(sch), 'service-call-handler never runs the parameter normaliser (which would camelCase metric names)');
  const reg = fs.readFileSync(require.resolve('../lib/mcp/server/tools/hub/service-registration-handler.js'), 'utf8');
  const upd = fs.readFileSync(require.resolve('../lib/mcp/server/tools/hub/service-update-handler.js'), 'utf8');
  const confBlocks = [...reg.matchAll(/configuration: \{([\s\S]*?)\n\s{10,12}\},/g)].map((m) => m[1]);
  ok(confBlocks.length >= 2 && confBlocks.every((b) => !/aggregate|\.\.\.validatedArgs|\.\.\.args\b/.test(b)), 'registry register builds configuration from named fields only — it can never write configuration.aggregate (S0 T-6)');
  ok(/updateData\.configuration = \{\s*\.\.\.existingService\.configuration,\s*\.\.\.\(safeUpdates\.endpoint[\s\S]*?\.\.\.\(safeUpdates\.maxExecutionTime && \{ maxExecutionTime: safeUpdates\.maxExecutionTime \}\)\s*\};/.test(upd) && !/aggregate/.test(upd), 'registry update spreads only endpoint/category/healthCheckPath/rateLimit/maxExecutionTime — never configuration.aggregate');

  section('7. MCP workflow.execute steps (S4: §3, §8.2, §11)');
  const { WorkflowToolsHandler } = require('../lib/mcp/server/tools/hub/workflow-tools-handler');
  const { OrchestrationEngine } = require('../lib/services/workflow/core/orchestration-engine');
  const wfStore: any = { updates: [], steps: [] };
  const wprisma: any = {
    ...prisma,
    mCPWorkflow: { findFirst: async () => null },
    mCPWorkflowExecution: {
      count: async () => 0,
      create: async ({ data }: any) => ({ id: 'cexecaggregate0000000000001', ...data }),
      update: async ({ data }: any) => { wfStore.updates.push(data); if (Array.isArray(data.steps)) wfStore.steps = data.steps; return {}; },
      findUnique: async () => ({ steps: wfStore.steps, metadata: {} }),
    },
    teamMember: { findFirst: async () => null },
  };
  wprisma.$transaction = async (fn: any) => fn(wprisma);
  const wth = new WorkflowToolsHandler(wprisma, { routeCall: async () => ({ result: { ok: 1 } }) });
  wth.connectionPool = handler.connectionPool;
  const fresh = () => wth.createServiceCaller(ctx());
  const emailsBody = { results: [
    { ip: '192.0.2.1', contact: 'soc@example.com' }, { ip: '192.0.2.2', contact: 'soc@example.com' },
    { ip: '192.0.2.3', contact: 'noc@example.org' }, { ip: '192.0.2.3', contact: 'noc@example.org' }, { ip: '192.0.2.4' },
  ] };
  const emailSpec = { from: 'results', groupBy: ['contact'], metrics: { ips: 'countDistinct:ip', n: 'count' } };
  upstream = { content: [{ type: 'text', text: JSON.stringify(emailsBody) }] };
  forwarded.length = 0;
  const viaCall = await call({ aggregate: emailSpec });
  const viaStep = await fresh()({ service: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: emailSpec });
  ok(viaStep.success === true && viaStep.data?.aggregate && !('aggregate' in forwarded[1]) && forwarded.length === 2, 'a workflow step carrying aggregate is aggregated; the spec is never forwarded');
  const strip = (b: any) => ({ totals: { ...b.totals, skipped: b.totals.skipped }, counts: b.rows.map((r: any) => [r.missing, r.ips, r.n]), rest: b.rest });
  ok(JSON.stringify(strip(viaCall.result.aggregate)) === JSON.stringify(strip(viaStep.data.aggregate)), 'PARITY: services.call and the workflow step give identical counts and row structure for the same response');
  ok(viaCall.result.aggregate.rows.some((r: any) => r.contact === 'soc@example.com') && viaStep.data.aggregate.rows.every((r: any) => r.contact === null || r.contact === '[EMAIL-REDACTED]'), 'PARITY: copied strings differ only by the workflow route\'s existing email filter (run over the OUTPUT, never the input)');
  ok(viaStep.data.aggregate.totals.ips === 4, 'the filter ran AFTER counting: countDistinct:ip is 4, not collapsed by the email rewrite');
  const bigSum = { results: [{ ip: '192.0.2.1', bytes: 1234567890123456 }] };
  upstream = { content: [{ type: 'text', text: JSON.stringify(bigSum) }] };
  const sNum = await fresh()({ service: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: { from: 'results', where: [{ field: 'ip', op: 'ne', value: 'alice.secret@example.com' }], metrics: { s: 'sum:bytes' } } });
  ok(sNum.success === true && typeof sNum.data === 'object' && sNum.data.aggregate.totals.s === 1234567890123456, 'a 16-digit numeric metric survives the workflow filter (data stays an object; sec-ops S4 Finding B)');
  ok(sNum.data._aggregate.spec.where[0].value === 'alice.secret@example.com', "the spec echo in _aggregate is the spec that ran, unfiltered (sec-ops S4 Finding C)");
  upstream = { content: [{ type: 'text', text: JSON.stringify(internetdbBody) }] };
  const sFail = await fresh()({ service: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: { from: 'nope' } });
  ok(sFail.success === false && sFail.errorType === 'AGGREGATE' && sFail.aggregateError === 'AGGREGATE_PATH_NOT_ARRAY' && sFail.callCompleted === true && sFail.retryable === false, 'a post-call aggregate failure: errorType AGGREGATE, callCompleted true, retryable false (no retry spends the lookup budget)');
  const sInt = await fresh()({ service: 'paichart-project-service', tool: 'project', arguments: {}, aggregate: SPEC });
  ok(sInt.success === false && sInt.aggregateError === 'AGGREGATE_NOT_SUPPORTED' && /reason: internal-service/.test(sInt.error), 'an internal service as an aggregated step → NOT_SUPPORTED internal-service');
  const sNot = await fresh()({ service: 'notopted-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: SPEC });
  ok(sNot.success === false && /reason: not-opted-in/.test(sNot.error) && sNot.callCompleted === false, 'a row not opted in → NOT_SUPPORTED not-opted-in, before the call');
  const sBad = await fresh()({ service: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: { from: 'x', bogus: 1 } });
  ok(sBad.success === false && sBad.aggregateError === 'AGGREGATE_SPEC_INVALID', 'the step spec is re-validated in the handler (stored named workflows never pass L1)');
  upstream = { isError: true, content: [{ type: 'text', text: 'upstream quota exhausted' }] };
  const sSvc = await fresh()({ service: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: SPEC });
  ok(sSvc.success === false && sSvc.aggregateApplied === false && /^The service returned an error; nothing was aggregated\./.test(sSvc.error) && sSvc.retryable === false, "a service's own error is passed through, nothing aggregated");
  upstream = { content: [{ type: 'text', text: JSON.stringify(internetdbBody) }] };

  // chaining, static spec, aggregate before persist — the real engine and the real handleExecuteWorkflow
  const engine = new OrchestrationEngine({ maxConcurrent: 1 });
  const wctx = ctx();
  const caller = wth.createServiceCaller(wctx);
  const chained = await engine.execute({
    steps: [
      { service: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: SPEC },
      { service: 'internetdb-service', tool: 'takes_aggregate', arguments: { n: '{{step.0.output.aggregate.totals.matchedItems}}' },
        aggregate: { from: 'results', where: [{ field: 'ip', op: 'eq', value: '{{step.0.output.aggregate.totals.matchedItems}}' }] } },
    ], executionMode: 'sequential', failureStrategy: 'stop', timeout: 60000, maxTotalRetries: 10,
  }, caller, wctx);
  ok(chained.results[1] && forwarded[forwarded.length - 1].arguments.n === 5, 'chaining: {{step.0.output.aggregate.totals.matchedItems}} resolves to 5 in the next step\'s arguments');
  ok(chained.results[1].data._aggregate.spec.where[0].value === '{{step.0.output.aggregate.totals.matchedItems}}', 'the spec is NEVER variable-resolved (one service\'s output cannot rewrite the next step\'s spec)');
  wfStore.updates = []; wfStore.steps = [];
  const wr = await wth.handleExecuteWorkflow({ steps: [{ service: 'internetdb-service', tool: 'check_ips', arguments: { ips: IPS }, aggregate: SPEC }] }, ctx());
  ok(wr.success === true && wr.stepResults[0].data.aggregate.totals.matchedItems === 5, 'workflow.execute end to end: the step result carries the aggregate (5 of 9)');
  const persisted = JSON.stringify(wfStore.updates);
  ok(persisted.includes('"matchedItems":5') && !persisted.includes('shodan-internetdb') && !persisted.includes('fetchedAt'), 'aggregate BEFORE persist: the stored step output / steps hold the body, no raw item (what workflow.status reads)');
  ok(A.printedEnvelopeLength(wr) < 8000, `the workflow result with one aggregated step prints ${A.printedEnvelopeLength(wr)} characters`);
  const l1 = wrapWithSchema('services', async (a: any) => ({ got: a }));
  const kept = await l1({ action: 'workflow.execute', steps: [{ service: 's', tool: 't', aggregate: SPEC }] }, {});
  ok(kept.got?.steps?.[0]?.aggregate?.from === 'results[*]', 'flag on: L1 KEEPS steps[].aggregate (validated with the shared schema)');
  const keptBad = await l1({ action: 'workflow.execute', steps: [{ service: 's', tool: 't', aggregate: { from: 'x', bogus: 1 } }] }, {});
  ok(keptBad.isError === true && /AGGREGATE_SPEC_INVALID/.test(textOf(keptBad)), 'flag on: an invalid step spec is refused at L1');
  const { WorkflowStepSchema } = require('../lib/services/workflow/types/orchestration-params');
  ok(WorkflowStepSchema.safeParse({ service: 's', tool: 't', arguments: {}, aggregate: SPEC }).success && !WorkflowStepSchema.safeParse({ service: 's', tool: 't', arguments: {}, aggregate: { from: 'x', bogus: 1 } }).success, 'L2: the engine WorkflowStepSchema validates aggregate with the same schema');

  console.log(`\n${failed === 0 ? '✅' : '❌'} hub aggregate (flag on): ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch((e) => { console.error('❌ threw:', e); process.exit(1); });
