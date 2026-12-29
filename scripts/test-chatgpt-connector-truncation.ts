#!/usr/bin/env ts-node
/**
 * TEST-Q2: ChatGPT connector fetch truncation signal (2026-06-08)
 *
 * Locks in the Q2 signal-design fix: the connector fetch truncation marker is an
 * honest FACT (characters, not "bytes"; no recovery tool baked in), recovery routing
 * lives in getNextStepsForResource()/`_meta.nextSteps`, the artifact case is an honest
 * dead-end (no false agent.results/search promise), and the resource cap is centralized.
 *
 * CI-safety: chatgpt-connector-handler.js transitively require()s lib/prisma. Stub
 * DATABASE_URL with obviously-fake creds BEFORE the require (the Prisma client is created
 * lazily — pure methods never query). See [[feedback_ci_database_url_transitive]].
 *
 * Run: npm run test:chatgpt-connector-truncation
 */

/* eslint-disable @typescript-eslint/no-require-imports */
process.env.DATABASE_URL = process.env.DATABASE_URL
  || 'postgresql://fake:fake@127.0.0.1:5432/fake_test_db?schema=public';

process.env.ARTIFACT_SIGNING_KEY = 'test-signing-key'; // before the download route is loaded: it reads the key once

import * as fs from 'fs';
import * as path from 'path';

const ChatGPTConnectorHandler = require('../lib/mcp/server/tools/chatgpt-connector-handler.js');

let passed = 0;
let failed = 0;
const failures: string[] = [];
const pass = (m: string) => { passed++; console.log(`  ✅ ${m}`); };
const fail = (m: string, d?: string) => { failed++; failures.push(d ? `${m} — ${d}` : m); console.log(`  ❌ ${m}${d ? ` — ${d}` : ''}`); };

const h = new ChatGPTConnectorHandler();

console.log('\n🔌 TEST-Q2 — connector fetch truncation signal\n');
console.log('── Part A: behavioral (pure methods) ──\n');

// A1 — under cap → no truncation, text unchanged
{
  const r = h._capContent('short body', 50000);
  if (r.text === 'short body' && r.truncation === null) pass('A1 under-cap → {text unchanged, truncation: null}');
  else fail('A1 under-cap wrong', JSON.stringify(r).slice(0, 120));
}

// A2 — over cap → honest fact, CHARACTERS (not bytes), NO tool name
{
  const big = 'x'.repeat(60000);
  const r = h._capContent(big, 50000);
  const t = r.truncation;
  const okFact = t && t.truncated === true && t.returnedChars === 50000 && t.totalChars === 60000;
  const okMarker = /returned 50000 of 60000 characters/.test(r.text);
  const noBytes = !/\bbytes\b/i.test(r.text);
  const noToolName = !/pov\.details|agent\.results|search\(/.test(r.text);
  if (okFact && okMarker && noBytes && noToolName) {
    pass('A2 over-cap → fact {returnedChars,totalChars}, marker says "characters", no "bytes", no tool name');
  } else {
    fail('A2 over-cap signal wrong', `fact=${okFact} marker=${okMarker} noBytes=${noBytes} noToolName=${noToolName}`);
  }
}

// A3 — per-type cap: artifact higher than summaries
{
  if (h._capForType('artifact') === 100000 && h._capForType('pov') === 50000 && h._capForType('task') === 50000) {
    pass('A3 _capForType: artifact=100000, others=50000');
  } else {
    fail('A3 cap values wrong', `artifact=${h._capForType('artifact')} pov=${h._capForType('pov')}`);
  }
}

// A4 — artifact: the hint shows ONLY when the body was cut, states the real counts and names the web app (2026-12-24)
{
  const cut = h.getNextStepsForResource('artifact', { id: 'a1', title: 'Big Report' },
    { truncated: true, returnedChars: 100000, totalChars: 120020 }).join(' ');
  const whole = h.getNextStepsForResource('artifact', { id: 'a1', title: 'Report' }, null).join(' ');
  const honest = /Returned 100000 of 120020 characters/.test(cut) && /web app/.test(cut);
  const noFalsePromise = !/agent\.results|pov\.details|search\(/.test(cut);
  const silent = !/characters|web app|truncat/i.test(whole);
  if (honest && noFalsePromise && silent) pass('A4 artifact hint: real counts + web app when cut; nothing when whole');
  else fail('A4 artifact case wrong', `honest=${honest} noFalsePromise=${noFalsePromise} silent=${silent} :: ${cut.slice(0, 160)}`);
}

// A5 — the correct per-type recoveries are unchanged
{
  const pov = h.getNextStepsForResource('pov', { id: 'p1', title: 'POV' }).join(' ');
  const exec = h.getNextStepsForResource('execution', { id: 'e1', title: 'Exec', metadata: { taskId: 't1' } }).join(' ');
  if (/pov\.details/.test(pov) && /agent\.results/.test(exec)) pass('A5 pov→pov.details, execution→agent.results (correct, unchanged)');
  else fail('A5 per-type recovery regressed', `pov=${/pov\.details/.test(pov)} exec=${/agent\.results/.test(exec)}`);
}

console.log('\n── Part B: static integration (centralized chokepoint) ──\n');
{
  const src = fs.readFileSync(path.join(__dirname, '../lib/mcp/server/tools/chatgpt-connector-handler.js'), 'utf8');

  // B1 — cap is applied ONCE, centrally, in handleFetch (not per compile* method)
  const central = /this\._capContent\(document\.text, this\._capForType\(type\)\)/.test(src);
  // only two _capContent references: the definition + the one central call
  const capRefs = (src.match(/_capContent\(/g) || []).length;
  if (central && capRefs === 2) pass(`B1 cap centralized in handleFetch (one call site; ${capRefs} total _capContent refs incl. def)`);
  else fail('B1 cap not centralized', `central=${central} _capContent refs=${capRefs} (expect 2)`);

  // B2 — _meta.truncation is emitted (the FACT channel)
  if (/\.\.\.\(truncation \? \{ truncation \} : \{\}\)/.test(src)) pass('B2 _meta.truncation emitted');
  else fail('B2 _meta.truncation not emitted');

  // B3 — the OLD misleading marker / pov.details-in-marker is gone
  if (!/Content truncated to 50KB/.test(src) && !/source-of-truth tool/.test(src)) pass('B3 old "Content truncated to 50KB / source-of-truth" marker removed');
  else fail('B3 old marker still present');
}

// Part C drives handleFetch itself: until 2026-12-24 a field sanitizer cut every body to 200 characters AFTER the cap,
// and Parts A/B stayed green because they never looked at the finished reply.
async function partC(): Promise<void> {
  console.log('\n── Part C: the finished reply (handleFetch, stubbed prisma) ──\n');
  const ID = `c${'a'.repeat(24)}`;
  type Stub = { reply: any; isError: boolean; contentReads: number; accessWhere: any };
  const drive = async (type: 'artifact' | 'task', row: Record<string, unknown>, opts: { allowed?: boolean; role?: string } = {}): Promise<Stub> => {
    const handler = new ChatGPTConnectorHandler();
    let contentReads = 0;
    let accessWhere: any = null;
    const model = {
      findFirst: async (q: any) => { accessWhere = q.where; return opts.allowed === false ? null : { id: ID }; },
      findUnique: async () => { contentReads++; return { id: ID, ...row }; },
    };
    handler.prisma = { agentArtifact: model, task: model, agentExecution: { findMany: async () => [] } };
    const user = { id: ID, userId: ID, role: opts.role || 'USER' };
    const r = await handler.handleFetch({ id: `${type}-${ID}` }, { user, userId: ID, role: user.role });
    return { reply: JSON.parse(r.content[0].text), isError: r.isError === true, contentReads, accessWhere };
  };
  const artifact = (content: string) => ({
    name: 'report.md', type: 'text/markdown', content, createdAt: new Date(0), executionId: ID,
    execution: { id: ID, taskId: ID, status: 'SUCCESS' },
  });
  const steps = (s: Stub) => (s.reply._meta?.nextSteps || []).join(' ');
  const line = `| a & b | <x> "y" 'z' |\n`;

  { // C1 — a whole report comes back exactly as stored
    const stored = `## Posture table\n${line.repeat(900)}`;
    const s = await drive('artifact', artifact(stored));
    if (stored.length > 19000 && s.reply.text === stored && !s.reply._meta.truncation && !/web app/.test(steps(s))) pass(`C1 ${stored.length}-char report returned exactly as stored, no truncation fact or hint`);
    else fail('C1 report altered or cut', `stored=${stored.length} returned=${s.reply.text?.length}`);
  }
  { // C2 — the validation banner goes in front; the stored text follows it unchanged
    const stored = `## Validation Steps\n${line.repeat(900)}`;
    const s = await drive('artifact', artifact(stored));
    if (s.reply.text.length > stored.length && s.reply.text.endsWith(stored) && s.reply.metadata.validationProvenance) pass('C2 banner + exact stored text');
    else fail('C2 banner case altered', `stored=${stored.length} returned=${s.reply.text?.length}`);
  }
  { // C3 — over the cap: the fact describes what was really returned
    const stored = 'x'.repeat(120020);
    const s = await drive('artifact', artifact(stored));
    const t = s.reply._meta.truncation;
    const body = String(s.reply.text).split('\n\n--- [Truncated')[0];
    if (t?.returnedChars === 100000 && t?.totalChars === 120020 && body.length === t.returnedChars && /Returned 100000 of 120020/.test(steps(s))) pass('C3 over-cap → true fact, hint shown');
    else fail('C3 over-cap fact is false', `fact=${JSON.stringify(t)} body=${body.length}`);
  }
  { // C4 — no access: not found, and the content was never read
    const s = await drive('artifact', artifact('secret body'), { allowed: false });
    if (s.isError && s.reply._meta.errorType === 'NOT_FOUND' && s.contentReads === 0 && !JSON.stringify(s.reply).includes('secret body')) pass('C4 denied → NOT_FOUND, content never queried');
    else fail('C4 denied caller', `isError=${s.isError} reads=${s.contentReads}`);
  }
  { // C5 — a demo user is held to the demo-aware project filter
    const s = await drive('artifact', artifact('secret body'), { allowed: false, role: 'DEMO_USER' });
    if (s.isError && s.contentReads === 0 && /isDemo/.test(JSON.stringify(s.accessWhere))) pass('C5 DEMO_USER denied through the isDemo-aware filter');
    else fail('C5 demo user', `isError=${s.isError} reads=${s.contentReads} where=${JSON.stringify(s.accessWhere)?.slice(0, 120)}`);
  }
  { // C6 — scope pin: other types keep today's field sanitizer (register: FETCH-BODY-CUT-OTHER-TYPES)
    const s = await drive('task', { title: 'T', description: '<script>alert(1)</script>', status: 'OPEN', priority: 'HIGH', agentExecutions: [], createdAt: new Date(0), updatedAt: new Date(0) });
    if (!s.isError && typeof s.reply.text === 'string' && !s.reply.text.includes('<script>')) pass('C6 task body still escaped');
    else fail('C6 task body', JSON.stringify(s.reply).slice(0, 200));
  }

  // C7-C10 (2026-12-29) — metadata.download: a link to the stored file, checked against the REAL download route.
  const { prisma } = require('../lib/prisma');
  const { NextRequest } = require('next/server');
  const route = require('../app/api/artifacts/[id]/public-download/route');
  const other = `c${'b'.repeat(24)}`;
  const download = async (url: string, id: string, content: string) => {
    const keep = prisma.agentArtifact.findUnique;
    prisma.agentArtifact.findUnique = async () => ({ id, name: 'report.md', type: 'text/markdown', content, execution: { task: { id: ID, pov: {} } } });
    try { const res = await route.GET(new NextRequest(url), { params: Promise.resolve({ id }) }); return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) }; }
    finally { prisma.agentArtifact.findUnique = keep; }
  };
  { // C7 — the link gives the stored bytes exactly: no banner, no cap, any character
    const stored = `## Validation Steps\n$(x) \${Y} ../ é 漢 🙂 \r\n${'z'.repeat(120000)}`;
    const s = await drive('artifact', artifact(stored)); const d = s.reply.metadata.download;
    const got = d ? await download(d.url, ID, stored) : { status: 0, bytes: Buffer.alloc(0) };
    const ttl = d ? new Date(d.expiresAt).getTime() - Date.now() : 0;
    if (got.status === 200 && got.bytes.equals(Buffer.from(stored, 'utf8')) && ttl > 3500e3 && ttl <= 3600e3 && /metadata\.download\.url/.test(steps(s))) pass('C7 the link returns the stored file byte for byte, past the cap, for one hour');
    else fail('C7 link', `status=${got.status} bytes=${got.bytes.length} ttl=${ttl}`);
  }
  { // C8 — it opens that one file only, and not after it expires
    const s = await drive('artifact', artifact('body')); const url: string = s.reply.metadata.download.url;
    const wrongFile = await download(url.replace(ID, other), other, 'body');
    const [id, , sig] = Buffer.from(new URL(url).searchParams.get('token') as string, 'base64url').toString().split(':');
    const later = Buffer.from(`${id}:${Date.now() + 9e9}:${sig}`).toString('base64url');
    const extended = await download(url.split('?')[0] + `?token=${later}`, ID, 'body');
    const now = Date.now; Date.now = () => now() + 3601e3; let expired; try { expired = await download(url, ID, 'body'); } finally { Date.now = now; }
    if (wrongFile.status === 401 && extended.status === 401 && expired.status === 401) pass('C8 the link is refused for another file, with a changed expiry, and after an hour');
    else fail('C8 link scope', `${wrongFile.status} ${extended.status} ${expired.status}`);
  }
  { // C9 — somebody without access gets no link; other types never carry one
    const denied = await drive('artifact', artifact('secret'), { allowed: false });
    const task = await drive('task', { title: 'T', description: 'd', status: 'OPEN', priority: 'HIGH', agentExecutions: [], createdAt: new Date(0), updatedAt: new Date(0) });
    if (!/public-download|download/.test(JSON.stringify(denied.reply)) && !task.reply.metadata?.download) pass('C9 no link without access, and none on other types');
    else fail('C9 link leaked', JSON.stringify(denied.reply).slice(0, 160));
  }
  { // C9b — the link comes before the text in the reply
    const s = await drive('artifact', artifact('BODY-TEXT')); const raw = JSON.stringify(s.reply);
    if (raw.indexOf('"download"') > 0 && raw.indexOf('"download"') < raw.indexOf('BODY-TEXT')) pass('C9b the link comes before the text'); else fail('C9b order', raw.slice(0, 120));
  }
  { // C10 — an install with no signing key: no link rather than one that cannot work
    const keep = { k: process.env.ARTIFACT_SIGNING_KEY, n: process.env.NODE_ENV }; delete process.env.ARTIFACT_SIGNING_KEY; (process.env as any).NODE_ENV = 'production';
    const s = await drive('artifact', artifact('body'));
    process.env.ARTIFACT_SIGNING_KEY = keep.k; if (keep.n === undefined) delete (process.env as any).NODE_ENV; else (process.env as any).NODE_ENV = keep.n;
    if (!s.isError && s.reply.text === 'body' && !s.reply.metadata.download) pass('C10 no signing key: the file is still returned, without a link');
    else fail('C10 no key', JSON.stringify(s.reply.metadata).slice(0, 160));
  }
}

partC().catch((e) => fail('Part C threw', String(e))).then(() => {
console.log(`\n${'─'.repeat(60)}`);
console.log(`Results: ✅ ${passed} passed, ${failed ? '❌ ' + failed + ' failed' : '0 failed'}`);
if (failed > 0) { console.log('\nFailures:\n  • ' + failures.join('\n  • ')); process.exit(1); }
console.log('✅ connector truncation-signal suite passed\n');
// Force a clean exit: the handler lazily created a Prisma pool (fake DATABASE_URL stub)
// whose async connect failure would otherwise dirty the exit code. Assertions are done.
process.exit(0);
});
