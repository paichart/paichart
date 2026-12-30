#!/usr/bin/env ts-node
/**
 * npm run test:agent-token-forwarding: an agent run never carries a person's sign-in to a service (sec-ops 2026-12-30).
 * The REAL agent loop, embedded tool call, dispatcher and workflow handler run here; the database, the service connection and the signing key are made up. No network.
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

process.env.PAICHART_SKIP_DB_CONNECT = 'true'; process.env.LOG_LEVEL = 'silent'; process.env.DATABASE_URL = 'postgresql://x:x@127.0.0.1:9/none';
process.env.JWT_PRIVATE_KEY_BASE64 = Buffer.from(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).toString('base64');
const { WorkflowToolsHandler } = require('../lib/mcp/server/tools/hub/workflow-tools-handler.js');
const { ServicesDispatcher } = require('../lib/mcp/server/tools/dispatchers/services-dispatcher.js');
const { wrapWithSchema } = require('../lib/mcp/server/tools/dispatchers/dispatch-with-schema.js');
const { tokenForwardDecision } = require('../lib/services/workflow/security/trust-level.js');
const { mcpService } = require('../lib/services/mcp/mcpService');
const { embeddedMCPServer } = require('../lib/mcp/embedded-server');
const { executeToolTurn } = require('../lib/agents/harness/agentic-tool-loop');

const POV = 'cmaaaaaaaaaaaaaaaaaaaaaaa'; const PERSON = { id: 'u1', email: 'pat@example.test', role: 'USER' };
const service = (name: string, ownerId?: string) => ({ id: `id-${name}`, name, status: 'ACTIVE', capabilities: { tools: ['t'] }, configuration: { ownerId, endpoint: 'https://example.com/mcp' }, permissions: { publicAccess: true } });
const ROWS = [service('servicenow-service', 'u1'), service('foreign-service', 'u2'), service('notification-service')];
const step = (s: string) => ({ service: s, tool: 't', arguments: {} });
const find = async ({ where }: any) => ROWS.find((r) => r.id === where.id || r.name === where.name) ?? null;
let sent: any[] = [];
const db: any = {
  mCPTool: { findUnique: find, findFirst: find, update: async () => ({}) }, activity: { create: async (a: any) => { denials.push(a?.data?.type ?? a?.data?.action); return {}; } }, teamMember: { findFirst: async () => ({ id: 'tm' }) }, task: { findUnique: async () => null },
  pOV: { findFirst: async () => ({ id: POV, ownerId: 'u2' }), findUnique: async () => ({ id: POV, ownerId: 'u2', team: { members: [{ userId: 'u1' }] } }) },
  mCPWorkflowExecution: { count: async () => 0, create: async () => ({ id: 'w' }), update: async () => ({}), findUnique: async () => ({ steps: [] }) },
  mCPWorkflow: { findFirst: async () => ({ id: 'n', steps: { steps: [step('servicenow-service')] } }) }, $executeRaw: async () => 0, $queryRaw: async () => [],
};
db.$transaction = async (f: any) => f(db); const denials: string[] = [];
const handler = new WorkflowToolsHandler(db, { routeCall: async () => ({ result: {} }) });
handler.connectionPool = { getOrCreateClient: async () => ({ callTool: async (p: any) => { sent.push(p.arguments._context ?? null); return { content: [{ type: 'text', text: '{}' }] }; } }), getPoolStats: () => ({ reuseRate: 0 }), stats: {}, logger: { info() {}, debug() {} }, evictConnection: async () => {} };
const hub = { handleExecuteWorkflow: (a: any, c: any, o: any) => handler.handleExecuteWorkflow(a, c, o) };
const audience = (t: string) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).aud;

const embedded = embeddedMCPServer as any; embedded.isRunning = true; let marker: unknown;
const agent = async (args: any, transport: string | null = 'embedded') => {
  sent = []; const d = new ServicesDispatcher(hub, transport ? { transport } : {});
  embedded.toolImplementations.set('services', wrapWithSchema('services', async (a: any, c: any) => { marker = c?.callingExecutionId; return d.handle(a, { ...c, user: { ...c.user, ...PERSON } }); }));
  await executeToolTurn([{ id: 'x', name: 'services', arguments: JSON.stringify({ action: 'workflow.execute', ...args }) }], { getToolDefinition: async () => ({ serverName: 'p' }), executeToolOnServer: (_s: any, _t: any, a: any, o: any) => (mcpService as any).callEmbeddedTool('services', a, { ...o, userId: 'system' }), logger: { warn() {} } } as any, { executionId: 'exec-1', userId: 'u1', turn: 1 } as any);
  return sent;
};
const person = async (args: any, transport: string | null, extra: object = {}) => { sent = []; const d = new ServicesDispatcher(hub, transport ? { transport } : {}); const res = await d.handle({ action: 'workflow.execute', ...args }, { user: PERSON, ...extra }); return { sent, text: JSON.stringify(res) }; };

let n = 0; const test = async (name: string, f: () => Promise<void> | void) => { await f(); n++; console.log(`✅ ${name}`); };
(async () => {
  const shapes: Array<[string, any, number]> = [['one after another', { steps: [step('servicenow-service')] }, 1], ['side by side, an owned and a trusted service', { executionMode: 'parallel', steps: [step('servicenow-service'), step('notification-service')] }, 2], ['conditional', { executionMode: 'conditional', steps: [step('servicenow-service'), step('servicenow-service'), step('servicenow-service')] }, 1], ['a named workflow', { workflowName: 'n' }, 1]];
  for (const [name, args, least] of shapes) {
    await test(`a person carries their sign-in: ${name}`, async () => { const r = await person(args, 'http'); assert.ok(r.sent.length >= least); for (const c of r.sent) { assert.ok(c.token); assert.match(audience(c.token), /\/mcp\/(servicenow|notification)-service$/); } });
    await test(`an agent does not, and the call still goes ahead: ${name}`, async () => { const s = await agent(args); assert.equal(marker, 'exec-1'); assert.ok(s.length >= least); assert.ok(s.every((c) => !('token' in c)), JSON.stringify(s)); });
  }
  await test('a local stdio install counts as a person', async () => assert.ok((await person({ steps: [step('servicenow-service')] }, 'stdio')).sent[0].token));
  await test('the agent marker alone is enough, whatever the transport says', async () => assert.ok(!('token' in (await person({ steps: [step('servicenow-service')] }, 'http', { callingExecutionId: 'exec-1' })).sent[0])));
  await test('the embedded transport alone is enough, with the marker lost', async () => assert.ok(!('token' in (await person({ steps: [step('servicenow-service')] }, 'embedded')).sent[0])));
  await test('a caller that does not say how it came in is not taken for a person', async () => assert.ok(!('token' in (await person({ steps: [step('servicenow-service')] }, null)).sent[0])));
  await test('the result says why, and it is not recorded as a trust denial', async () => { denials.length = 0; const r = await person({ steps: [step('servicenow-service')] }, 'embedded'); assert.match(r.text, /tokenWithheldReason/); assert.match(r.text, /agent-caller/); assert.ok(!denials.some((d) => /DENIAL/i.test(String(d)))); });
  await test('the decision, case by case: team members and the admin route included', () => {
    const d = (trustLevel: string, transport: string | null, context: object = {}) => tokenForwardDecision({ trustLevel, transport, context });
    for (const t of ['OWNER', 'TEAM_MEMBER', 'TRUSTED']) { for (const via of ['http', 'stdio', 'admin-workflow-run']) assert.deepEqual(d(t, via), { forward: true, reason: null }); assert.equal(d(t, 'embedded').reason, 'agent-caller'); assert.equal(d(t, 'http', { callingExecutionId: 'e' }).reason, 'agent-caller'); assert.equal(d(t, null).reason, 'caller-unknown'); }
    assert.equal(d('ANONYMOUS', 'http').reason, 'trust-level');
  });
  await test('a sign-in is created for a service in two places only, each behind the one decision; both servers say how calls arrive', () => {
    // A plain walk, not git: the public copy is checked in a folder that is not a git repository.
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(`${dir}/${e.name}`)) : /\.(ts|tsx|js)$/.test(e.name) ? [`${dir}/${e.name}`] : []));
    const files = [...walk('lib'), ...walk('app'), 'mcp-server-v5.js'].filter((f) => readFileSync(f, 'utf8').includes("purpose: 'per-call-forward'")).sort();
    const OWN_API = 'lib/mcp/server/utils/api-client.js';   // pAIchart calling its own API; never a service
    assert.deepEqual(files, ['lib/mcp/server/tools/hub/workflow-tools-handler.js', OWN_API, 'lib/services/workflow/integrations/service-caller.ts']);
    for (const f of files.filter((x) => x !== OWN_API)) { const s = readFileSync(f, 'utf8'); assert.equal((s.match(/purpose: 'per-call-forward'/g) ?? []).length, 1); assert.ok(s.indexOf('tokenForwardDecision({') > 0 && s.indexOf('tokenForwardDecision({') < s.indexOf("purpose: 'per-call-forward'")); assert.ok(!s.includes('trustLevelReceivesToken(')); }
    assert.match(readFileSync('lib/mcp/embedded-server.ts', 'utf8'), /new ServicesDispatcher\(hubTools, \{ transport: 'embedded' \}\)/); assert.match(readFileSync('mcp-server-v5.js', 'utf8'), /new ServicesDispatcher\(this\.hubTools, \{ transport: this\.transport \}\)/);
  });
  console.log(`\n✅ agent token forwarding: ${n} passed`); process.exit(0);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
