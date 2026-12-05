/**
 * Response guards for EXTERNAL MCP services the hub calls (services.call, workflows, agent runs, registry tools — all
 * through service-connection-pool.js).
 *
 * Why (sec-ops review 2026-12-05, GHSA-mrhx-c7xc-m3w5): the MCP SDK validates a service's RESULT with zod's v4 engine,
 * which builds one issue object per failing array element, synchronously. A 40 KB response of 20,000 invalid `content`
 * items blocked the event loop for 7.8 s (+88 MB); 200 KB took 21 s (+428 MB) — on the shared paichart-mcp process,
 * whose call timeout cannot interrupt a synchronous parse. Upgrading zod does not bound it (4.6.7 caps only arrays whose
 * schema has .max(); the SDK's result schemas have none). Any signed-in user can register and call their own service.
 *
 * Two layers, both facts (Protocol 10), never verdicts:
 *   1. SHAPE GUARD — before the SDK sees a JSON-RPC response, the result arrays the SDK validates element by element are
 *      length-checked (O(1)). Over the limit, that ONE response is replaced by a JSON-RPC error for the same id:
 *      `RESPONSE_TOO_LARGE: result.content has 400000 items; limit 2000`. zod never runs on it; the connection stays.
 *   2. BYTE CAP — `cappedFetch` stops reading a response past SERVICE_RESPONSE_MAX_BYTES (16 MiB: the 5 MB held-file cap
 *      plus JSON escaping and text + structured copies). For text/event-stream the count is PER EVENT (reset at each
 *      blank line), so long-lived SSE streams are not cut off for total volume.
 */

const MAX_RESULT_ARRAY_ITEMS = positiveInt(process.env.SERVICE_RESPONSE_MAX_ARRAY_ITEMS, 2000);
const SERVICE_RESPONSE_MAX_BYTES = positiveInt(process.env.SERVICE_RESPONSE_MAX_BYTES, 16 * 1024 * 1024);
const HEALTH_PROBE_MAX_BYTES = 64 * 1024;
/** JSON-RPC server-error range (-32000..-32099); one code for both layers. */
const RESPONSE_TOO_LARGE_CODE = -32050;

/** Result arrays the SDK's result schemas validate element by element (CallTool, ListTools/Resources/Templates/Prompts,
 *  ReadResource, GetPrompt). `completion.values` is nested one level. */
const GUARDED_RESULT_ARRAYS = ['content', 'tools', 'resources', 'resourceTemplates', 'prompts', 'contents', 'messages'];

function positiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * Returns `null` when the message is fine, else `{ field, observed, limit }` for the first over-limit result array.
 * Only JSON-RPC responses carrying an object `result` are inspected; requests, notifications and errors pass.
 */
function checkResultShape(message, limit = MAX_RESULT_ARRAY_ITEMS) {
  if (!message || typeof message !== 'object' || !('id' in message)) return null;
  const result = message.result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  for (const field of GUARDED_RESULT_ARRAYS) {
    const v = result[field];
    if (Array.isArray(v) && v.length > limit) return { field: `result.${field}`, observed: v.length, limit };
  }
  const values = result.completion && typeof result.completion === 'object' ? result.completion.values : undefined;
  if (Array.isArray(values) && values.length > limit) return { field: 'result.completion.values', observed: values.length, limit };
  return null;
}

/** Largest guarded result-array length in a message (0 when none) — for the size census. */
function maxResultArrayLength(message) {
  const result = message && typeof message === 'object' ? message.result : undefined;
  if (!result || typeof result !== 'object' || Array.isArray(result)) return 0;
  let max = 0;
  for (const field of GUARDED_RESULT_ARRAYS) if (Array.isArray(result[field])) max = Math.max(max, result[field].length);
  const values = result.completion && typeof result.completion === 'object' ? result.completion.values : undefined;
  if (Array.isArray(values)) max = Math.max(max, values.length);
  return max;
}

function tooLargeArrayError(id, v) {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: RESPONSE_TOO_LARGE_CODE,
      message: `RESPONSE_TOO_LARGE: ${v.field} has ${v.observed} items; limit ${v.limit}`,
      data: { field: v.field, observed: v.observed, limit: v.limit },
    },
  };
}

/**
 * Wrap a CONNECTED transport's onmessage (Client.connect sets it — SDK 1.32.1 shared/protocol.js; re-check on every SDK
 * bump, Protocol 9). Over-limit responses are replaced before the SDK's result validation runs.
 * `onObserve(maxArrayLength)` (optional) receives the largest guarded array length of every response that passes.
 */
function guardTransport(transport, { onReject, onObserve, limit = MAX_RESULT_ARRAY_ITEMS } = {}) {
  const inner = transport.onmessage;
  if (typeof inner !== 'function') throw new Error('guardTransport: transport.onmessage is not set — call after client.connect()');
  transport.onmessage = (message, extra) => {
    const v = checkResultShape(message, limit);
    if (v) {
      if (onReject) onReject(v);
      return inner(tooLargeArrayError(message.id, v), extra);
    }
    if (onObserve) onObserve(maxResultArrayLength(message));
    return inner(message, extra);
  };
  transport.__paichartResponseGuard = true;
  return transport;
}

class ResponseTooLargeError extends Error {
  constructor(limit, observed) {
    super(`RESPONSE_TOO_LARGE: response body exceeds ${limit} bytes${observed ? ` (Content-Length ${observed})` : ''}; limit ${limit}`);
    this.name = 'ResponseTooLargeError';
    this.code = 'RESPONSE_TOO_LARGE';
    this.data = { limit, ...(observed ? { observed } : {}) };
  }
}

/**
 * A byte-counting stream. `perEvent` resets the count at every SSE event boundary (a blank line: LF LF or CRLF CRLF).
 */
function countingStream(maxBytes, { perEvent, onExceed, onBytes }) {
  let count = 0;
  let total = 0;
  let newlines = 0; // consecutive line ends seen (CR is transparent)
  return new TransformStream({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (perEvent) {
        for (let i = 0; i < chunk.length; i++) {
          const b = chunk[i];
          if (b === 10) {
            newlines += 1;
            if (newlines >= 2) { count = 0; continue; }
          } else if (b !== 13) {
            newlines = 0;
          }
          count += 1;
          if (count > maxBytes) break;
        }
      } else {
        count += chunk.byteLength;
      }
      if (count > maxBytes) {
        const err = new ResponseTooLargeError(maxBytes);
        if (onExceed) onExceed(err);
        controller.error(err);
        return;
      }
      controller.enqueue(chunk);
    },
    flush() { if (onBytes) onBytes(total); },
  });
}

/**
 * A fetch that refuses a declared Content-Length over `maxBytes` and stops reading past it.
 * `hooks.onExceed(err)` lets the caller close the connection so pending requests reject now (not at the timeout).
 */
function cappedFetch(maxBytes = SERVICE_RESPONSE_MAX_BYTES, hooks = {}, baseFetch = globalThis.fetch) {
  return async (url, init) => {
    const res = await baseFetch(url, init);
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      const err = new ResponseTooLargeError(maxBytes, declared);
      if (hooks.onExceed) hooks.onExceed(err);
      throw err;
    }
    if (!res.body) return res;
    const perEvent = (res.headers.get('content-type') || '').toLowerCase().includes('text/event-stream');
    const body = res.body.pipeThrough(countingStream(maxBytes, { perEvent, onExceed: hooks.onExceed, onBytes: hooks.onBytes }));
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

/** Read at most `maxBytes` of a fetch Response as text, then cancel the rest (health probes). */
async function readCappedText(response, maxBytes = HEALTH_PROBE_MAX_BYTES) {
  if (!response.body) return { text: '', truncated: false };
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = maxBytes - size;
    if (value.byteLength > room) {
      if (room > 0) chunks.push(value.subarray(0, room));
      size = maxBytes;
      truncated = true;
      try { await reader.cancel(); } catch { /* ignore */ }
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return { text: new TextDecoder().decode(buf), truncated };
}

module.exports = {
  MAX_RESULT_ARRAY_ITEMS,
  SERVICE_RESPONSE_MAX_BYTES,
  HEALTH_PROBE_MAX_BYTES,
  RESPONSE_TOO_LARGE_CODE,
  GUARDED_RESULT_ARRAYS,
  checkResultShape,
  maxResultArrayLength,
  guardTransport,
  cappedFetch,
  countingStream,
  readCappedText,
  ResponseTooLargeError,
};
