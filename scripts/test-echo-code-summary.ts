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
const { withLongCodeSummarisedForEcho, ECHO_CODE_SUMMARY_MIN_CHARS } = require('../lib/mcp/server/config/echo-code-summary');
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
for (const r of [row('code-service', [EXECUTE], { configuration: { aggregate: true } }), row('plain-service', [CHECK])]) { ROWS[r.name] = r; ROWS[r.id] = r; }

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
  const nonString = { code: { already: 'object' } };
  ok(withLongCodeSummarisedForEcho(nonString) === nonString, 'a non-string `code`: the SAME object');
  ok(withLongCodeSummarisedForEcho(null) === null && withLongCodeSummarisedForEcho('s') === 's' && Array.isArray(withLongCodeSummarisedForEcho([1])), 'null, string and array pass through');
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

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
