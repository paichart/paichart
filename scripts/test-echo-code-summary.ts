#!/usr/bin/env ts-node
/**
 * TEST: ECHO-CODE-SUMMARY (2026-12-11) — a successful `services.call` result echoes a long `code` argument as its sha256 and
 * length, never the code; the forwarded bytes, the interaction row (forensic copy) and every other call are unchanged.
 * Record: cline_docs/reviews/hub-named-query-2026-12-11/ECHO-FIX.md
 *
 * Real handler, real HubUtilities, real EmbeddedMCPServer wrapper; stub Prisma / connection pool / upstream. No DB, no network.
 * HUB_AGGREGATE_ENABLED=true is set before anything loads so the aggregate path can be exercised too.
 *
 * Run: npm run test:echo-code-summary
 */
process.env.HUB_AGGREGATE_ENABLED = 'true';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://t:t@localhost:5432/t';
process.env.PAICHART_SKIP_DB_CONNECT = 'true';

import { createHash } from 'crypto';
const { withLongCodeSummarisedForEcho, withNonStringCodeMarkedForEcho, ECHO_CODE_SUMMARY_MIN_CHARS } = require('../lib/mcp/server/config/echo-code-summary');
const { ServiceCallHandler } = require('../lib/mcp/server/tools/hub/service-call-handler');
const { HubUtilities } = require('../lib/mcp/server/tools/hub/hub-utilities');
const { EmbeddedMCPServer } = require('../lib/mcp/embedded-server');

let passed = 0;
let failed = 0;
function ok(cond: unknown, msg: string, detail = '') {
  if (cond) { passed++; console.log(`  ✅ ${msg}`); } else { failed++; console.log(`  ❌ ${msg}${detail ? ` — ${detail}` : ''}`); }
}
function section(t: string) { console.log(`\n── ${t}`); }
const sha = (s: string) => createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

// A long code body with no call-gate-refused pattern (no template literals, no eval) and a multi-byte character.
const LONG_CODE = 'async () => {\n' + Array.from({ length: 80 }, (_, i) => `  const v${i} = await cloudflare.request({method:'GET', path:'/zones?page=${i}'});`).join('\n') + '\n  return "café";\n}';
const SHORT_CODE = "async () => { return await cloudflare.request({method:'GET', path:'/zones'}); }";
const serviceBody = { totals: { events: 112 }, ips: [{ ip: '192.0.2.10', events: 86 }] };

const row = (name: string, tools: any[], extra: any = {}) => ({
  id: `id-${name}`, name, status: 'ACTIVE',
  capabilities: { tools },
  configuration: { endpoint: 'https://93.184.216.34/mcp', ownerId: 'u1', rateLimit: { requests: 100, windowMs: 60000 }, ...(extra.configuration || {}) },
  permissions: { publicAccess: false }, successRate: 99,
});
const EXECUTE = { name: 'execute', inputSchema: { type: 'object', properties: { code: { type: 'string' }, account_id: { type: 'string' } }, required: ['code'] } };
const CHECK = { name: 'check_ips', inputSchema: { type: 'object', properties: { ips: { type: 'array' } }, required: ['ips'] } };
const ROWS: Record<string, any> = {};
const RUN = { name: 'run', inputSchema: { type: 'object', properties: { code: {} } } }; // `code` of any type (forgery fixture)
for (const r of [row('code-service', [EXECUTE], { configuration: { aggregate: true } }), row('plain-service', [CHECK]),
  row('loose-service', [RUN], { configuration: { aggregate: true } }), row('internal-service', [RUN])]) { ROWS[r.name] = r; ROWS[r.id] = r; }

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
let upstream: any = { content: [{ type: 'text', text: JSON.stringify(serviceBody) }] };
const fakeClient = { callTool: async (params: any) => { forwarded.push(params); return upstream; } };
handler.connectionPool = { getOrCreateClient: async () => fakeClient, getPoolStats: () => ({ reuseRate: 0 }), logger: { info() {}, debug() {} }, stats: {}, evictConnection: async () => {} };
handler.internalRouter = { isInternalService: () => false, routeCall: async () => ({}) };
let userSeq = 0;
const ctx = () => ({ user: { id: `user-${++userSeq}`, email: 'u@example.invalid', role: 'ADMIN' }, authenticated: true });
const reset = () => { forwarded.length = 0; activities.length = 0; interactions.length = 0; };
const agentView = (r: any) => {
  const enh = (new EmbeddedMCPServer({ logLevel: 'error' }) as any).enhanceWithStructuredOutput(r, 'services', { action: 'call' });
  return JSON.stringify({ content: enh.content || [], isError: enh.isError || false, _meta: { executionTime: 1, serverName: 'paichart-embedded-mcp', toolName: 'services' } }, null, 2);
};

async function main() {
  section('1. The helper');
  const a0 = { code: LONG_CODE, account_id: 'acc' };
  const s0 = withLongCodeSummarisedForEcho(a0);
  ok(ECHO_CODE_SUMMARY_MIN_CHARS === 1000, 'threshold is 1,000 characters');
  ok(s0 !== a0 && a0.code === LONG_CODE, 'a copy is returned; the input is never mutated');
  ok(s0.account_id === 'acc' && Object.keys(s0).sort().join() === 'account_id,code', 'every other argument is kept as sent');
  ok(s0.code.codeSha256 === sha(LONG_CODE) && s0.code.codeChars === LONG_CODE.length && s0.code.codeBytes === Buffer.byteLength(LONG_CODE, 'utf8') && s0.code.echoed === false,
    'summary = sha256 of the UTF-8 bytes, chars, bytes (multi-byte counted), echoed:false', JSON.stringify(s0.code));
  const short = { code: SHORT_CODE };
  ok(withLongCodeSummarisedForEcho(short) === short, 'a code argument of ≤ 1,000 characters: the SAME object');
  const exact = { code: 'x'.repeat(1000) };
  ok(withLongCodeSummarisedForEcho(exact) === exact, 'exactly 1,000 characters is not summarised (strictly longer only)');
  const plain = { ips: ['192.0.2.10'] };
  ok(withLongCodeSummarisedForEcho(plain) === plain, 'no `code` argument: the SAME object');
  ok(withLongCodeSummarisedForEcho(null) === null && withLongCodeSummarisedForEcho('s') === 's' && Array.isArray(withLongCodeSummarisedForEcho([1])), 'null, string and array pass through');

  section('1b. ECHO-CODE-OBJECT-FORGERY — a non-string `code` is never echoed (closed marker)');
  const FAKE = { codeSha256: sha(LONG_CODE), codeChars: LONG_CODE.length, codeBytes: Buffer.byteLength(LONG_CODE, 'utf8'), echoed: false };
  const forged = { code: FAKE, account_id: 'acc' };
  const fm = withLongCodeSummarisedForEcho(forged);
  ok(fm !== forged && forged.code === FAKE, 'a copy is returned; the input (forwarded bytes) is never mutated');
  ok(JSON.stringify(fm.code) === JSON.stringify({ codeType: 'object', echoed: false, notCode: true }) && fm.account_id === 'acc',
    'an object `code` (even the exact summary shape) ⇒ the closed marker; other arguments kept', JSON.stringify(fm));
  ok(!JSON.stringify(fm).includes(FAKE.codeSha256), "the caller's sha appears nowhere in the echo");
  const types: Array<[unknown, string]> = [[{ a: 1 }, 'object'], [['x'], 'array'], [42, 'number'], [true, 'boolean'], [null, 'null'], [{}, 'object']];
  ok(types.every(([v, t]) => { const m = withLongCodeSummarisedForEcho({ code: v }).code; return Object.keys(m).sort().join() === 'codeType,echoed,notCode' && m.codeType === t && m.echoed === false && m.notCode === true; }),
    'every JSON type ⇒ a marker with exactly three keys and its closed type word');
  ok(withNonStringCodeMarkedForEcho({ code: SHORT_CODE }).code === SHORT_CODE && withNonStringCodeMarkedForEcho({ code: LONG_CODE }).code === LONG_CODE,
    'the marker-only helper leaves a string `code` (short or long) as sent');
  const noKey = { ips: [] }; const undef = { code: undefined };
  ok(withNonStringCodeMarkedForEcho(noKey) === noKey && withNonStringCodeMarkedForEcho(undef) === undef && withNonStringCodeMarkedForEcho(null) === null,
    'no `code` key / undefined / null args: the SAME value');
  ok(JSON.stringify(withNonStringCodeMarkedForEcho({ code: { x: 1 } }).code) === JSON.stringify({ codeType: 'object', echoed: false, notCode: true }),
    'the marker-only helper marks an object `code`');
  const longOther = { query: 'q'.repeat(5000) };
  ok(withLongCodeSummarisedForEcho(longOther) === longOther, 'a long argument NOT named `code` is untouched (D13: not now)');

  section('2. Plain success path — long code');
  reset();
  const r1 = await handler.handle({ targetService: 'code-service', tool: 'execute', arguments: { code: LONG_CODE } }, ctx());
  ok(r1.success === true, 'call succeeds', JSON.stringify(r1).slice(0, 200));
  ok(forwarded.length === 1 && forwarded[0].arguments.code === LONG_CODE, 'the service receives the full code, byte for byte');
  ok(r1.arguments?.code?.codeSha256 === sha(LONG_CODE) && r1.arguments.code.echoed === false, 'the echo carries the summary, not the code');
  ok(!JSON.stringify(r1).includes("path:'/zones?page=7'"), 'no fragment of the code anywhere in the result the caller reads');
  ok(interactions.length === 1 && interactions[0].request.arguments.code === LONG_CODE, 'the interaction row keeps the full code (forensic copy)');
  ok(activities.some((a: any) => a.action === 'SERVICE_CALL' && typeof a.metadata?.arguments?.code === 'string'),
    'the Activity row is not affected by this change (still the audit-sanitised code string, written before the echo)');
  ok(JSON.stringify(r1.result) === JSON.stringify(upstream), "the service's result is untouched");
  const viewLen = agentView(r1).length;
  const unsummarised = agentView({ ...r1, arguments: { code: LONG_CODE } }).length;
  ok(viewLen < unsummarised - LONG_CODE.length + 500, `what an agent reads shrinks by about the code's length (${unsummarised} → ${viewLen})`);

  section('3. Plain success path — short code and non-code calls are byte-identical');
  reset();
  const r2 = await handler.handle({ targetService: 'code-service', tool: 'execute', arguments: { code: SHORT_CODE } }, ctx());
  ok(r2.success === true && r2.arguments.code === SHORT_CODE, 'short code: echoed as sent');
  reset();
  upstream = { content: [{ type: 'text', text: JSON.stringify({ results: [] }) }] };
  const r3 = await handler.handle({ targetService: 'plain-service', tool: 'check_ips', arguments: { ips: ['192.0.2.10'] } }, ctx());
  ok(r3.success === true && JSON.stringify(r3.arguments) === JSON.stringify({ ips: ['192.0.2.10'] }), 'a call with no code: echo identical to the arguments sent');
  upstream = { content: [{ type: 'text', text: JSON.stringify(serviceBody) }] };

  section('4. Aggregate path — long code');
  reset();
  const SPEC = { from: 'ips[*]', metrics: { n: 'count' } };
  const r4 = await handler.handle({ targetService: 'code-service', tool: 'execute', arguments: { code: LONG_CODE }, aggregate: SPEC }, ctx());
  ok(r4.success === true && r4.result?.aggregate, 'aggregated call succeeds', JSON.stringify(r4).slice(0, 300));
  ok(r4.arguments?.code?.codeSha256 === sha(LONG_CODE), 'the aggregate echo carries the summary, not the code');
  ok(forwarded.length === 1 && forwarded[0].arguments.code === LONG_CODE, 'the service receives the full code');
  ok(interactions.length === 1 && interactions[0].request.arguments.code === LONG_CODE, 'the aggregate interaction row keeps the full code');

  section('5. ECHO-CODE-OBJECT-FORGERY — handler echoes (raw, aggregate, internal) never echo an object `code`');
  const MARK = JSON.stringify({ codeType: 'object', echoed: false, notCode: true });
  reset();
  const r5 = await handler.handle({ targetService: 'loose-service', tool: 'run', arguments: { code: FAKE } }, ctx());
  ok(r5.success === true, 'raw call with an object `code` succeeds (forgery reachable only on success)', JSON.stringify(r5).slice(0, 300));
  ok(JSON.stringify(r5.arguments?.code) === MARK && !JSON.stringify(r5).includes(FAKE.codeSha256), 'raw echo: the closed marker; the planted sha appears nowhere');
  ok(forwarded.length === 1 && JSON.stringify(forwarded[0].arguments.code) === JSON.stringify(FAKE), 'the service receives the object as sent (forwarded bytes unchanged)');
  ok(interactions.length === 1 && JSON.stringify(interactions[0].request.arguments.code) === JSON.stringify(FAKE), 'the interaction row keeps what was sent (forensic copy)');
  reset();
  const r6 = await handler.handle({ targetService: 'loose-service', tool: 'run', arguments: { code: FAKE }, aggregate: SPEC }, ctx());
  ok(r6.success === true && JSON.stringify(r6.arguments?.code) === MARK && !JSON.stringify(r6).includes(FAKE.codeSha256), 'aggregate echo: the closed marker', JSON.stringify(r6).slice(0, 300));
  reset();
  const savedRouter = handler.internalRouter;
  handler.internalRouter = { isInternalService: (r: any) => r && r.name === 'internal-service', routeCall: async () => ({ result: { ok: 1 }, metadata: {} }) };
  const r7 = await handler.handle({ targetService: 'internal-service', tool: 'run', arguments: { code: FAKE } }, ctx());
  ok(r7.success === true && r7._meta?.internal === true, 'internal-service call succeeds', JSON.stringify(r7).slice(0, 300));
  ok(JSON.stringify(r7.arguments?.code) === MARK && !JSON.stringify(r7).includes(FAKE.codeSha256), 'internal echo: the closed marker');
  const r8 = await handler.handle({ targetService: 'internal-service', tool: 'run', arguments: { code: LONG_CODE } }, ctx());
  ok(r8.arguments?.code === LONG_CODE, 'internal echo of a STRING code is unchanged by this fix (marker only, no summary)');
  handler.internalRouter = savedRouter;

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
