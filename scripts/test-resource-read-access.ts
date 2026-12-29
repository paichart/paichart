#!/usr/bin/env ts-node
/**
 * RESOURCES-READ-PROJECT-CHECK (2026-12-29): MCP `resources/read` of an artifact or an execution is refused unless the caller may see its
 * project, whether or not the resource is in the server's cache. Real MCPCoreManager and SimpleResourceManager, stubbed client; no database.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://stub:stub@localhost:5432/stub?sslmode=disable';
process.env.ARTIFACT_SIGNING_KEY = 'test';
const { MCPCoreManager } = require('../lib/mcp/server/mcp-core');
const srm = require('../lib/mcp/simple-resource-manager.js'); const SimpleResourceManager = srm.SimpleResourceManager || srm.default || srm;
let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => Promise<void>) { try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); } }
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const ID = `c${'a'.repeat(24)}`; const OWNER = 'u-owner'; const SECRET = 'SECRET-PACKAGE-TEXT';
const MEMBER = 'u-member'; const OTHER_ID = `c${'b'.repeat(24)}`;
const makePov = (demo = false) => ({ id: 'p1', ownerId: OWNER, metadata: demo ? { isDemo: true } : {}, team: { members: [{ userId: MEMBER }] } });
/** Evaluates a project filter against a project, arm by arm. An unknown arm throws, so a changed rule cannot pass unread. */
function povMatches(f: any, p: any): boolean {
  if (!f || Object.keys(f).length === 0) return true;
  return Object.entries(f).every(([k, v]: [string, any]) => {
    if (k === 'OR') return v.some((x: any) => povMatches(x, p)); if (k === 'AND') return v.every((x: any) => povMatches(x, p));
    if (k === 'id' || k === 'ownerId') return v === undefined || p[k] === v;   // undefined matches everything, as Prisma does
    if (k === 'team') return p.team.members.some((m: any) => v.members.some.userId === undefined || m.userId === v.members.some.userId);
    if (k === 'metadata') { assert(v.path.join() === 'isDemo' && v.equals === true, 'demo arm'); return p.metadata.isDemo === true; }
    throw new Error(`unknown filter arm ${k}`);
  });
}
/** `mine`: a second file and run in a project the STRANGER owns, so a query that forgets the id finds something. */
function setup(opts: { broken?: boolean; demo?: boolean } = {}) {
  const p1 = makePov(opts.demo); const p2 = { id: 'p2', ownerId: 'u-other', metadata: {}, team: { members: [] } };
  const exec = (id: string, pov: any, title: string) => ({ id, taskId: `t-${pov.id}`, status: 'SUCCESS', createdAt: new Date(), endTime: new Date(), task: { id: `t-${pov.id}`, title, povId: pov.id, pov }, agentTemplate: null });
  const execs = [exec(OTHER_ID, p2, 'own'), exec(ID, p1, SECRET)];
  const arts = execs.map((e) => ({ id: e.id, name: 'report.md', type: 'text/markdown', content: e.task.title, createdAt: new Date(), executionId: e.id, execution: e }));
  const hit = (rows: any[], where: any, povOf: (r: any) => any, filterOf: (w: any) => any) => {
    if (opts.broken) throw new Error('database down');
    return rows.find((r) => (where.id === undefined || r.id === where.id) && povMatches(filterOf(where), povOf(r))) ?? null;
  };
  const db: any = {
    agentArtifact: { findUnique: async (a: any) => arts.find((r) => r.id === a.where.id) ?? null, findMany: async () => arts, findFirst: async (a: any) => hit(arts, a.where, (r) => r.execution.task.pov, (w) => w.execution?.task?.pov) },
    agentExecution: { findUnique: async (a: any) => execs.find((r) => r.id === a.where.id) ?? null, findMany: async () => execs, findFirst: async (a: any) => hit(execs, a.where, (r) => r.task.pov, (w) => w.task?.pov) },
  };
  const silent: any = { info() {}, warn() {}, error() {}, debug() {} };
  const rm = Object.create(SimpleResourceManager.prototype); Object.assign(rm, new SimpleResourceManager(db)); rm.prisma = db;
  const mgr = new MCPCoreManager({ logger: silent, prismaClient: db, sessionStore: {} as never }); (mgr as any)._mcpServer = { resourceManager: rm, setUserContext() {} };
  return { mgr, rm, p1 };
}
const read = async (mgr: any, uri: string, user: any) => JSON.stringify(await mgr.processRequest({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } }, user));
/** Refused by the project check, and not by some other failure that would also hide the text. */
const refused = (r: string) => !r.includes(SECRET) && /"code":-32602/.test(r) && /Resource not found/.test(r);
const stranger = { id: 'u-other', userId: 'u-other', role: 'USER' }; const owner = { id: OWNER, userId: OWNER, role: 'USER' };
const member = { id: MEMBER, userId: MEMBER, role: 'USER' }; const demoUser = { id: 'd', userId: 'd', role: 'DEMO_USER' };
const list = async (mgr: any, u: any) => JSON.stringify(await mgr.processRequest({ jsonrpc: '2.0', id: 1, method: 'resources/list', params: {} }, u));

(async () => {
  console.log('\n🧪 resources/read: project check\n');
  for (const uri of [`mcp://artifacts/${ID}`, `artifact://${ID}`]) {
    await test(`R1 ${uri.split(ID)[0]}: a stranger cannot read a file that is NOT in the cache`, async () => {
      const { mgr } = setup(); const r = await read(mgr, uri, stranger);
      assert(refused(r), r.slice(0, 200));
    });
  }
  await test('R2 nor on a second try, when the first has put it in the cache', async () => {
    const { mgr, rm } = setup(); await rm.getResource(`artifact-${ID}`, false);
    for (let i = 0; i < 2; i++) { const r = await read(mgr, `mcp://artifacts/${ID}`, stranger); assert(refused(r), r.slice(0, 200)); }
  });
  await test('R3 the owner, a team member and an administrator still read it', async () => {
    for (const u of [owner, member, { ...stranger, role: 'ADMIN' }]) { const { mgr } = setup(); const r = await read(mgr, `mcp://artifacts/${ID}`, u); assert(r.includes(SECRET), `${u.role}: ${r.slice(0, 200)}`); }
  });
  await test('R4 no user, a user with no role, a demo user and a failed check are all refused', async () => {
    for (const u of [null, undefined, { id: 'x' }, { id: 'd', userId: 'd', role: 'DEMO_USER' }]) { const { mgr } = setup(); const r = await read(mgr, `mcp://artifacts/${ID}`, u); assert(refused(r), `${JSON.stringify(u)}: ${r.slice(0, 160)}`); }
    const { mgr } = setup({ broken: true }); assert(refused(await read(mgr, `mcp://artifacts/${ID}`, owner)), 'database down');
  });
  await test('R6 no other address form reaches a file or an execution', async () => {
    for (const uri of [`mcp://x/artifact-${ID}`, `mcp://x/execution-${ID}`, `mcp://browser-workflows/artifact-${ID}`, `browser-workflow://${ID}`, `mcp://artifacts/${ID}/x?y=1`])
      for (const cached of [false, true]) { const { mgr, rm } = setup(); if (cached) await rm.getResource(`artifact-${ID}`, false); const r = await read(mgr, uri, stranger); assert(refused(r) && !/download/i.test(r), `${uri}: ${r.slice(0, 200)}`); }
  });
  await test('R7 the MCP list, however the items were loaded: a stranger sees nothing of the project, its people see it', async () => {
    for (const how of ['one at a time', 'discovered']) {
      const { mgr, rm } = setup();
      if (how === 'discovered') { await rm.discoverArtifactResources({ limit: 10 }); await rm.discoverExecutionResources({ limit: 10 }); }
      else { await rm.getResource(`artifact-${ID}`, false); await rm.getResource(`execution-${ID}`, false); }
      for (const u of [stranger, demoUser]) assert(!(await list(mgr, u)).includes(ID), `${how}: ${u.role} sees an id`);
      for (const u of [owner, member, { ...stranger, role: 'ADMIN' }]) { const r = await list(mgr, u); assert(r.includes(`mcp://artifacts/${ID}`) && r.includes(`mcp://executions/${ID}`), `${how}: ${u.id} ${r.slice(0, 200)}`); }
    }
  });
  await test('R9 a demo project: a demo user reads and lists it, an ordinary user does neither', async () => {
    for (const [u, ok] of [[demoUser, true], [stranger, false]] as [any, boolean][]) {
      const { mgr, rm } = setup({ demo: true }); await rm.getResource(`artifact-${ID}`, false);
      const r = await read(mgr, `mcp://artifacts/${ID}`, u); assert(ok ? r.includes(SECRET) : refused(r), `read ${u.role}: ${r.slice(0, 160)}`); assert((await list(mgr, u)).includes(ID) === ok, `list ${u.role}`);
    }
  });
  await test('R10 a person added to the project reads at once, and a person removed is refused at once, though the file is cached', async () => {
    const { mgr, rm, p1 } = setup(); await rm.getResource(`artifact-${ID}`, false); const late = { id: 'u-late', userId: 'u-late', role: 'USER' };
    assert(refused(await read(mgr, `mcp://artifacts/${ID}`, late)), 'before'); p1.team.members = [{ userId: 'u-late' }];
    assert((await read(mgr, `mcp://artifacts/${ID}`, late)).includes(SECRET), 'added'); assert(refused(await read(mgr, `mcp://artifacts/${ID}`, member)), 'removed');
  });
  await test('R8 the web list: a project item goes to its people only, and an item with no project recorded is dropped', async () => {
    const fs = require('fs'); const src = fs.readFileSync(require('path').join(__dirname, '../app/api/mcp/resources/route.ts'), 'utf8');
    const body = src.slice(src.indexOf('resources = resources.filter((r: any) => r.metadata?.povId'), src.indexOf('} else if (povId) {')); assert(body.length > 40, 'filter found');
    const f = new Function('resources', 'povIds', body.replace(/\(r: any\)/g, '(r)') + '; return resources;');
    const got = f([{ n: 'mine', metadata: { povId: 'a', artifactId: 1 } }, { n: 'theirs', metadata: { povId: 'b', artifactId: 1 } }, { n: 'unknown file', metadata: { artifactId: 1 } }, { n: 'unknown run', metadata: { executionId: 1 } }, { n: 'tool', metadata: {} }], ['a']).map((r: any) => r.n).join();
    assert(got === 'mine,tool', got);
    assert(/povId: artifact\.execution\?\.task\?\.povId/.test(fs.readFileSync(require('path').join(__dirname, '../lib/services/mcp/resourceManager.ts'), 'utf8')), 'artifacts carry their project');
  });
  await test('R5 an execution follows the same rule', async () => {
    for (const u of [owner, member, { ...stranger, role: 'ADMIN' }]) { const o = setup(); const ok = await read(o.mgr, `mcp://executions/${ID}`, u); assert(/"result"/.test(ok) && ok.includes(ID), `${u.role}: ${ok.slice(0, 160)}`); }
    const a = setup(); const r = await read(a.mgr, `mcp://executions/${ID}`, stranger); assert(refused(r), r.slice(0, 200));
  });
  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`); process.exit(failed.length ? 1 : 0);
})();
