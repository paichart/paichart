#!/usr/bin/env ts-node
/** npm run test:fetch-all-povs: the project list and pickers get every project, not only the first page (lib/pov/fetch-all-povs.ts). No database. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fetchAllPovs } from '../lib/pov/fetch-all-povs';

const server = (total: number, urls: string[] = [], shift = 0) => async (url: string) => {
  urls.push(url); const q = new URL(url, 'http://x').searchParams; const limit = Math.min(Number(q.get('limit') ?? 50), 100), offset = Number(q.get('offset') ?? 0) - (offsetShift(q) ? shift : 0);
  const data = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => ({ id: `p${offset + i}` })); return new Response(JSON.stringify({ data, pagination: { hasMore: offset + data.length < total } }));
};
const offsetShift = (q: URLSearchParams) => Number(q.get('offset')) > 0;
(async () => {
  let n = 0; const test = async (name: string, f: () => Promise<void>) => { await f(); n++; console.log(`✅ ${name}`); };
  for (const total of [0, 1, 50, 98, 100, 101, 250]) await test(`${total} projects: all of them, once each`, async () => { const got = await fetchAllPovs({}, server(total)); assert.equal(got.length, total); assert.equal(new Set(got.map((p) => p.id)).size, total); });
  await test('98 projects take one request', async () => { const urls: string[] = []; await fetchAllPovs({}, server(98, urls)); assert.equal(urls.length, 1); });
  await test('a filter goes with every page', async () => { const urls: string[] = []; await fetchAllPovs({ status: 'PROJECTED' }, server(150, urls)); assert.equal(urls.length, 2); assert.ok(urls.every((u) => u.includes('status=PROJECTED'))); });
  await test('a project created in between is not shown twice', async () => { const got = await fetchAllPovs({}, server(150, [], 1)); assert.equal(new Set(got.map((p) => p.id)).size, got.length); });
  await test('a page that fails is an error, never a short list', async () => { let k = 0; const s = server(150); await assert.rejects(fetchAllPovs({}, (u) => (k++ ? Promise.resolve(new Response('', { status: 500 })) : s(u)))); });
  await test('no list or picker asks for one page only', async () => { for (const f of ['lib/pov/hooks/usePOVList.ts', 'components/analytics/POVSelector.tsx', 'components/pov/SelectPovDialog.tsx']) { const s = readFileSync(f, 'utf8'); assert.match(s, /fetchAllPovs</); assert.doesNotMatch(s, /fetch\(['`]\/api\/pov['`?]/); } });
  console.log(`\n✅ all projects: ${n} passed`);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
