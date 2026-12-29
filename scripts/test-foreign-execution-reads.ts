#!/usr/bin/env ts-node
/**
 * FOREIGN-EXECUTION-READS (2026-12-29): five older routes that gave a signed-in stranger another project's content. The real handlers, with
 * the database client stubbed; the queries they send are captured and read. No database, no network.
 */
process.env.DATABASE_URL = 'postgresql://stub:stub@localhost:5432/stub?sslmode=disable';
let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => Promise<void>) { try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); } }
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const pov = (id: string, ownerId: string) => ({ id, ownerId, metadata: {}, team: { members: [] } });
const TASKS: any = { mine: { id: 'mine', status: 'OPEN', metadata: {}, pov: pov('p-mine', 'me') }, theirs: { id: 'theirs', status: 'OPEN', metadata: {}, pov: pov('p-theirs', 'them') } };
const EXECS: any = { 'x-mine': { id: 'x-mine', taskId: 'mine' }, 'x-theirs': { id: 'x-theirs', taskId: 'theirs' } };
const calls: { m: string; where: any }[] = [];
const answers: Record<string, (a: any) => any> = {
  'task.findUnique': (a) => TASKS[a.where.id] ?? null,
  'agentExecution.findUnique': (a) => { const e = EXECS[a.where.id]; return e ? { ...e, status: 'SUCCESS', startTime: new Date(), endTime: new Date(), createdAt: new Date(), task: { id: e.taskId, title: `TITLE-${e.taskId}` }, artifacts: [{ id: 'a', name: 'report.md', type: 'text/markdown', content: `SECRET-${e.taskId}`, createdAt: new Date() }] } : null; },
};
const model = (name: string) => new Proxy({}, { get: (_t, op: string) => async (a: any) => { calls.push({ m: `${name}.${op}`, where: a?.where }); const f = answers[`${name}.${op}`]; return f ? f(a) : op === 'count' ? 0 : /findMany|groupBy/.test(op) ? [] : null; } });
const prisma: any = new Proxy({}, { get: (_t, name: string) => (name === 'then' ? undefined : model(name)) });
const stub = (path: string, exports: any) => { const id = require.resolve(path); (require.cache as any)[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] }; };
let current: any = null;
stub('../lib/prisma', { prisma, default: prisma, __esModule: true });
const authLib = require('../lib/auth').default; authLib.tokens.verifyAccessToken = async () => current;   // the routes' own sign-in check, answered with the test's user
const me = { userId: 'me', email: 'm@example.com', role: 'USER' }; const demo = { ...me, role: 'DEMO_USER' }; const admin = { userId: 'root', email: 'r@example.com', role: 'ADMIN' };
const { handleAgentResults } = require('../lib/mcp/tasks/action/handlers/agent/agent-results-handler'); const { handleAgentStatus } = require('../lib/mcp/tasks/action/handlers/agent/agent-status-handler');
const FILTER = (u: any) => JSON.stringify(require('../lib/pov/auth/pov-access-filter').buildPOVAccessFilter(u));
let reply = '';
async function get(route: string, url: string, u: any) { current = u; calls.length = 0; const { NextRequest } = require('next/server'); const { GET } = require(route); const res = await GET(new NextRequest(`http://localhost${url}`, { headers: { authorization: 'Bearer test' } }), { params: Promise.resolve({}) }); reply = await res.text(); return calls.slice(); }

(async () => {
  console.log('\n🧪 foreign execution reads\n');
  for (const [name, h] of [['agent.results', handleAgentResults], ['agent.status', handleAgentStatus]] as [string, any][]) {
    await test(`F1 ${name}: my own task id does not open somebody else's run`, async () => {
      for (const u of [me, demo]) { let out = ''; try { out = JSON.stringify(await h({ taskId: 'mine', executionId: 'x-theirs' }, u, 'a')); } catch (e) { out = `refused: ${(e as Error).message}`; }
        assert(/^refused: /.test(out) && /access|denied|permission/i.test(out) && !/theirs/.test(out.replace(/x-theirs|p-theirs/g, '')), `${u.role}: ${out.slice(0, 200)}`); }
    });
    await test(`F2 ${name}: my own run still opens, with the run id alone or with both ids; an administrator opens either`, async () => {
      for (const [p, u, t] of [[{ executionId: 'x-mine' }, me, 'mine'], [{ taskId: 'mine', executionId: 'x-mine' }, me, 'mine'], [{ taskId: 'mine', executionId: 'x-theirs' }, admin, 'theirs']] as any[]) assert(JSON.stringify(await h(p, u, 'a')).includes(`TITLE-${t}`), JSON.stringify(p));
    });
  }
  await test('F3 GET /api/mcp/automations: runs of my projects and workflows I started, with any filter; an administrator is not limited', async () => {
    for (const q of ['', '?taskId=cabcdefghijklmnopqrstuvwx']) {
      const c = await get('../app/api/mcp/automations/route', `/api/mcp/automations${q}`, me); const runs = c.find((x) => x.m === 'agentExecution.findMany'); const wf = c.find((x) => x.m === 'mCPWorkflowExecution.findMany');
      assert(runs && JSON.stringify(runs.where.task?.pov) === FILTER(me), `runs ${q}: ${JSON.stringify(runs?.where)}`); assert(wf?.where.userId === 'me', `workflows ${q}: ${JSON.stringify(wf?.where)}`);
    }
    const a = await get('../app/api/mcp/automations/route', '/api/mcp/automations', admin); assert(!a.find((x) => x.m === 'agentExecution.findMany')!.where.task && !a.find((x) => x.m === 'mCPWorkflowExecution.findMany')!.where.userId, 'administrator');
  });
  await test('F4 GET /api/tasks/activities: every activity query is limited to my projects, in the list and in the summary', async () => {
    for (const q of ['', '?povId=p-theirs', '?taskId=theirs', '?userId=them', '?summary=true']) {
      const c = (await get('../app/api/tasks/activities/route', `/api/tasks/activities${q}`, me)).filter((x) => x.m.startsWith('taskActivity.'));
      assert(c.length >= 2 && c.every((x) => JSON.stringify(x.where.task?.pov) === FILTER(me)), `${q}: ${JSON.stringify(c.map((x) => x.where)).slice(0, 300)}`);
    }
    const a = await get('../app/api/tasks/activities/route', '/api/tasks/activities', admin); assert(a.filter((x) => x.m.startsWith('taskActivity.')).every((x) => !x.where.task), 'administrator');
  });
  await test("F5 a project's status history is read only after the project is checked", async () => {
    const no = await get('../app/api/tasks/activities/route', '/api/tasks/activities?povId=p-theirs', me); assert(!no.some((x) => x.m === 'activity.findMany'), 'read for a stranger');
    const check = no.find((x) => x.m === 'pOV.findFirst'); assert(check && JSON.stringify(check.where).includes('p-theirs') && JSON.stringify(check.where).includes('"ownerId":"me"'), JSON.stringify(check));
    answers['pOV.findFirst'] = () => ({ id: 'p-mine' }); const yes = await get('../app/api/tasks/activities/route', '/api/tasks/activities?povId=p-mine', me); delete answers['pOV.findFirst']; assert(yes.some((x) => x.m === 'activity.findMany'), 'not read for its owner');
  });
  await test('F6 GET /api/tasks/search?quick=true searches my projects only; an administrator is not limited', async () => {
    const c = (await get('../app/api/tasks/search/route', '/api/tasks/search?quick=true&q=report', me)).find((x) => x.m === 'task.findMany'); assert(c && JSON.stringify(c.where.pov) === FILTER(me), JSON.stringify(c?.where));
    const a = (await get('../app/api/tasks/search/route', '/api/tasks/search?quick=true&q=report', admin)).find((x) => x.m === 'task.findMany'); assert(a && !a.where.pov, 'administrator');
  });
  await test("F7 /api/mcp/tasks/recommendations: my own project id does not open somebody else's task, to read or to save", async () => {
    const R = '../app/api/mcp/tasks/recommendations/route'; answers['pOV.findUnique'] = () => pov('p-mine', 'me');
    const no = await get(R, '/api/mcp/tasks/recommendations?povId=p-mine&taskId=theirs', me); assert(/not found/i.test(reply) && !no.some((x) => x.m === 'mCPRecommendation.findMany'), reply.slice(0, 200));
    const yes = await get(R, '/api/mcp/tasks/recommendations?povId=p-mine&taskId=mine', me); assert(yes.some((x) => x.m === 'mCPRecommendation.findMany'), 'own task refused');
    const { NextRequest } = require('next/server'); const id = (c: string) => `c${c.repeat(24)}`; TASKS[id('t')] = TASKS.theirs; TASKS[id('m')] = TASKS.mine; answers['mCPRecommendation.create'] = () => ({ id: 'r' });
    for (const [t, ok] of [[id('t'), false], [id('m'), true]] as [string, boolean][]) {
      current = me; calls.length = 0; const body = { type: 'OPTIMIZATION', title: 'A title here', description: 'A description of it', confidence: 0.5, impact: 'LOW', effort: 'LOW', povId: id('p'), taskId: t };
      const res = await require(R).POST(new NextRequest('http://localhost/api/mcp/tasks/recommendations', { method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer test', 'content-type': 'application/json' } }), { params: Promise.resolve({}) });
      const text = await res.text(); assert(calls.some((x) => x.m === 'mCPRecommendation.create') === ok && (ok || /Task not found/.test(text)), `${ok}: ${text.slice(0, 250)}`);
    }
    delete answers['pOV.findUnique'];
  });
  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`); process.exit(failed.length ? 1 : 0);
})();
