/**
 * test:service-response-cap — the response guards on EXTERNAL MCP service connections (sec-ops 2026-12-05,
 * GHSA-mrhx-c7xc-m3w5; lib/mcp/server/utils/response-shape-guard.js, wired in service-connection-pool.js).
 *
 * Drives the REAL SDK Client through the REAL pool against a local fake MCP server (127.0.0.1, ephemeral port):
 *   - a tool result with 400,000 invalid `content` items is refused BEFORE the SDK's zod validation (fast, small heap);
 *   - 2,000 items pass, 2,001 are refused (the boundary);
 *   - a 17 MB valid response is cut by the byte cap; a normal call still works;
 *   - the SSE byte count is PER EVENT (many small events over the cap pass; one oversized event fails);
 *   - static pins: the pool wires both layers, the health probe reads a capped body; a pin over a mutated source fails.
 * Run with --expose-gc for the heap check: node --expose-gc -r ts-node/register ... (the npm script does this).
 */
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import type { AddressInfo } from 'net';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const guard = require('../lib/mcp/server/utils/response-shape-guard.js');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ServiceConnectionPool } = require('../lib/mcp/server/utils/service-connection-pool.js');

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, detail = ''): void {
  if (cond) { passed++; console.log(`✅ ${name}`); } else { failed++; console.log(`❌ ${name}${detail ? ` — ${detail}` : ''}`); }
}

// ── Layer 1, pure ───────────────────────────────────────────────────────────
const LIMIT = guard.MAX_RESULT_ARRAY_ITEMS;
const resp = (result: unknown) => ({ jsonrpc: '2.0', id: 7, result });
check('2,000-item content passes', guard.checkResultShape(resp({ content: new Array(LIMIT).fill(1) })) === null);
const over = guard.checkResultShape(resp({ content: new Array(LIMIT + 1).fill(1) }));
check('2,001-item content is refused with field/observed/limit', over && over.field === 'result.content' && over.observed === LIMIT + 1 && over.limit === LIMIT, JSON.stringify(over));
check('tools / resources / prompts / messages are guarded', ['tools', 'resources', 'resourceTemplates', 'prompts', 'contents', 'messages'].every((f) => guard.checkResultShape(resp({ [f]: new Array(LIMIT + 1).fill(1) }))?.field === `result.${f}`));
check('completion.values is guarded', guard.checkResultShape(resp({ completion: { values: new Array(LIMIT + 1).fill('x') } }))?.field === 'result.completion.values');
check('a request, a notification and an error response pass untouched', [
  { jsonrpc: '2.0', id: 1, method: 'x', params: { content: new Array(LIMIT + 1).fill(1) } },
  { jsonrpc: '2.0', method: 'notifications/x' },
  { jsonrpc: '2.0', id: 1, error: { code: 1, message: 'm' } },
].every((m) => guard.checkResultShape(m) === null));

{
  const seen: any[] = [];
  const t: any = { onmessage: (m: unknown) => seen.push(m) };
  guard.guardTransport(t);
  t.onmessage(resp({ content: new Array(400_000).fill(1) }));
  t.onmessage(resp({ content: [{ type: 'text', text: 'ok' }] }));
  check('guardTransport: the oversized message is replaced by an error for the SAME id', seen[0]?.id === 7 && seen[0]?.error?.code === guard.RESPONSE_TOO_LARGE_CODE && /^RESPONSE_TOO_LARGE: result\.content has 400000 items; limit 2000$/.test(seen[0]?.error?.message), JSON.stringify(seen[0]?.error));
  check('guardTransport: the original oversized result never reaches the inner handler', !seen.some((m) => Array.isArray(m?.result?.content) && m.result.content.length > LIMIT));
  check('guardTransport: a normal message passes unchanged', seen[1]?.result?.content?.[0]?.text === 'ok');
  let threw = false;
  try { guard.guardTransport({}); } catch { threw = true; }
  check('guardTransport refuses a transport that is not connected yet (no onmessage)', threw);
}

// ── fake MCP server ─────────────────────────────────────────────────────────
function rpc(res: http.ServerResponse, id: unknown, result: unknown): void {
  const body = JSON.stringify({ jsonrpc: '2.0', id, result });
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(body);
}
const BIG_TEXT = 'a'.repeat(17 * 1024 * 1024);
const server = http.createServer((req, res) => {
  if (req.url?.startsWith('/sse-ok') || req.url?.startsWith('/sse-big')) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const big = req.url.startsWith('/sse-big');
    const event = 'data: ' + 'x'.repeat(big ? 3000 : 200) + '\n\n';
    for (let i = 0; i < 50; i++) res.write(event);
    return void res.end();
  }
  if (req.method !== 'POST') { res.writeHead(405); return void res.end(); }
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const msg = JSON.parse(raw);
    if (msg.method === 'initialize') {
      return rpc(res, msg.id, { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } });
    }
    if (!('id' in msg)) { res.writeHead(202); return void res.end(); }
    if (msg.method === 'tools/call') {
      const name = msg.params.name;
      if (name === 'bomb') return rpc(res, msg.id, { content: new Array(400_000).fill(1) });
      if (name === 'edge-ok') return rpc(res, msg.id, { content: new Array(LIMIT).fill({ type: 'text', text: 'x' }) });
      if (name === 'edge-over') return rpc(res, msg.id, { content: new Array(LIMIT + 1).fill({ type: 'text', text: 'x' }) });
      if (name === 'huge') return rpc(res, msg.id, { content: [{ type: 'text', text: BIG_TEXT }] });
      return rpc(res, msg.id, { content: [{ type: 'text', text: 'pong' }] });
    }
    return rpc(res, msg.id, {});
  });
});

async function main(): Promise<void> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  // ── Layer 2, cappedFetch on SSE: per-event counting ───────────────────────
  {
    const f = guard.cappedFetch(1000);
    const ok = await f(`${base}/sse-ok`);
    const text = await ok.text();
    check('SSE: 50 events of ~208 bytes (10 KB total) pass a 1,000-byte PER-EVENT cap', text.length > 10_000, `${text.length}`);
    let err: any = null;
    try { await (await f(`${base}/sse-big`)).text(); } catch (e) { err = e; }
    check('SSE: one event of ~3 KB fails a 1,000-byte cap with RESPONSE_TOO_LARGE', err && /RESPONSE_TOO_LARGE/.test(String(err?.message ?? err?.cause?.message)), String(err));
  }

  // ── through the real pool + SDK client ────────────────────────────────────
  const pool = new ServiceConnectionPool({ maxConnections: 5 });
  const client = await pool.getOrCreateClient('fake-svc', `${base}/mcp`, 'http');

  const pong = await client.callTool({ name: 'ping', arguments: {} });
  check('a normal call through the guarded pool works', (pong as any)?.content?.[0]?.text === 'pong');

  const g: any = globalThis as any;
  if (g.gc) g.gc();
  const heap0 = process.memoryUsage().heapUsed;
  const t0 = Date.now();
  let bombErr: any = null;
  try { await client.callTool({ name: 'bomb', arguments: {} }); } catch (e) { bombErr = e; }
  const ms = Date.now() - t0;
  if (g.gc) g.gc();
  const heapMb = (process.memoryUsage().heapUsed - heap0) / 1048576;
  check('400,000 invalid items: refused with RESPONSE_TOO_LARGE', /RESPONSE_TOO_LARGE: result\.content has 400000 items; limit 2000/.test(String(bombErr?.message)), String(bombErr?.message));
  check(`400,000 invalid items: refused fast (${ms} ms < 3,000 ms; unguarded this blocks ~20 s)`, ms < 3000);
  if (g.gc) check(`400,000 invalid items: retained heap small (${heapMb.toFixed(1)} MB < 50 MB)`, heapMb < 50);
  else console.log('ℹ️  heap check skipped (run with --expose-gc)');

  const edgeOk = await client.callTool({ name: 'edge-ok', arguments: {} }).catch((e: any) => e);
  check('boundary: 2,000 valid items pass', Array.isArray((edgeOk as any)?.content) && (edgeOk as any).content.length === LIMIT, String((edgeOk as any)?.message));
  const edgeOver = await client.callTool({ name: 'edge-over', arguments: {} }).catch((e: any) => e);
  check('boundary: 2,001 valid items are refused', /RESPONSE_TOO_LARGE/.test(String((edgeOver as any)?.message)));

  const still = await client.callTool({ name: 'ping', arguments: {} }).catch((e: any) => e);
  check('the connection survives an item refusal (same client still answers)', (still as any)?.content?.[0]?.text === 'pong');

  const hugeErr = await client.callTool({ name: 'huge', arguments: {} }).then(() => null, (e: any) => e);
  check('17 MB response: cut by the 16 MiB byte cap with RESPONSE_TOO_LARGE', /RESPONSE_TOO_LARGE/.test(String(hugeErr?.message ?? hugeErr?.cause?.message)), String(hugeErr?.message));
  const stats = pool.getStats ? pool.getStats() : pool.stats;
  check('pool stats count the refusals (items ≥ 2, bytes ≥ 1)', stats.oversizeArrayRejections >= 2 && stats.oversizeByteRejections >= 1, JSON.stringify({ a: stats.oversizeArrayRejections, b: stats.oversizeByteRejections }));
  check('pool stats record the size census (max items 2,000)', stats.maxObservedResultArrayItems === LIMIT, `${stats.maxObservedResultArrayItems}`);

  await pool.closeAll?.();
  server.close();

  // ── static pins + negative control ────────────────────────────────────────
  const poolSrc = fs.readFileSync(path.join(__dirname, '../lib/mcp/server/utils/service-connection-pool.js'), 'utf8');
  const healthSrc = fs.readFileSync(path.join(__dirname, '../lib/mcp/server/tools/hub/service-health-handler.js'), 'utf8');
  const pin = (src: string) => /guardTransport\(transport,/.test(src)
    && /new SSEClientTransport\(url, \{ fetch \}\)/.test(src)
    && /new StreamableHTTPClientTransport\(url, \{ fetch \}\)/.test(src);
  check('pin: the pool wires the shape guard and the capped fetch on BOTH transports', pin(poolSrc));
  check('pin (negative control): the same pin FAILS on a source with the guard unwired', !pin(poolSrc.replace('guardTransport(transport,', 'void (transport,')));
  check('pin: the health probe reads a capped body, never response.text()', /readCappedText\(response, HEALTH_PROBE_MAX_BYTES\)/.test(healthSrc) && !/await response\.text\(\)/.test(healthSrc));

  console.log(`\n${failed === 0 ? '✅' : '❌'} service response cap: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
