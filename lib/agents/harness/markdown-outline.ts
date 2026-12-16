/**
 * DISPOSITIONS-AT-SOURCE — the markdown OUTLINE a report placement needs (top-level blocks with offsets, every heading at any depth),
 * computed by the reference parser (mdast-util-from-markdown + GFM) inside a WORKER THREAD with a hard time budget (audit re-check
 * 2026-12-14: the parser is superlinear on some shapes — a 50 KB table takes ~6.5 s — and no input cap bounds it, so the parse never runs
 * on the server's event loop or inside the persist transaction).
 *
 * ONE source of the outline code (`OUTLINE_SRC`, plain JavaScript): the worker evaluates it in production; `outlineInProcess` evaluates
 * the SAME string in tests, so tests and production run identical code. Node 24 `require()`s the ESM parser packages directly.
 */
import { Worker } from 'worker_threads';

export interface OutlineKid { type: string; depth: number | null; start: number; text?: string }
export interface OutlineHeading { rootIndex: number; level: number; text: string; nested: boolean }
export interface Outline { kids: OutlineKid[]; heads: OutlineHeading[] }

export const OUTLINE_SRC = `
const { fromMarkdown } = require('mdast-util-from-markdown');
const { gfm } = require('micromark-extension-gfm');
const { gfmFromMarkdown } = require('mdast-util-gfm');
const { toString } = require('mdast-util-to-string');
const HTML_HEADING_RE = /<h([1-6])\\b[^>]*>([\\s\\S]*?)<\\/h\\1>/gi;
function outline(text) {
  const root = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const children = root.children || [];
  const kids = children.map((c) => ({ type: c.type, depth: c.depth || null, start: (c.position && c.position.start.offset) || 0,
    text: c.type === 'heading' ? toString(c) : undefined }));
  const heads = [];
  const stack = [];
  children.forEach((c, i) => stack.push({ n: c, rootIndex: i, nested: c.type !== 'heading' }));
  stack.reverse();
  while (stack.length) {
    const { n, rootIndex, nested } = stack.pop();
    if (n.type === 'heading') heads.push({ rootIndex, level: n.depth || 2, text: toString(n), nested });
    if (n.type === 'html' && typeof n.value === 'string') {
      for (const m of n.value.matchAll(HTML_HEADING_RE)) heads.push({ rootIndex, level: Number(m[1]), text: m[2].replace(/<[^>]*>/g, ''), nested: true });
    }
    const ks = n.children || [];
    for (let k = ks.length - 1; k >= 0; k--) stack.push({ n: ks[k], rootIndex, nested: true });
  }
  heads.sort((a, b) => a.rootIndex - b.rootIndex);
  return { kids, heads };
}
`;

const WORKER_SRC = `${OUTLINE_SRC}
const { parentPort } = require('worker_threads');
parentPort.on('message', (text) => {
  try { parentPort.postMessage({ ok: true, outline: outline(text) }); }
  catch (e) { parentPort.postMessage({ ok: false, error: String(e && e.name || 'error') }); }
});
`;

/** The outline function, evaluated from the same source in this thread (tests; never on a production persist path). */
let inProcess: ((text: string) => Outline) | null = null;
export function outlineInProcess(text: string): Outline {
  if (!inProcess) inProcess = new Function('require', `${OUTLINE_SRC}\nreturn outline;`)(require) as (t: string) => Outline;
  return inProcess(text);
}

export type OutlineSession = { outline(text: string): Promise<Outline> ; close(): void };

/**
 * A worker session with ONE hard budget for all its parses. A parse that runs past the budget terminates the worker and rejects
 * with `outline-timeout`; a parse error rejects with `outline-failed`. The caller always `close()`s.
 */
export function openOutlineSession(budgetMs: number): OutlineSession {
  const worker = new Worker(WORKER_SRC, { eval: true });
  worker.unref();
  const deadline = Date.now() + budgetMs;
  let dead = false;
  return {
    outline(text: string) {
      return new Promise<Outline>((resolve, reject) => {
        if (dead) return reject(new Error('outline-timeout'));
        const left = deadline - Date.now();
        if (left <= 0) { dead = true; void worker.terminate(); return reject(new Error('outline-timeout')); }
        const timer = setTimeout(() => { dead = true; void worker.terminate(); reject(new Error('outline-timeout')); }, left);
        worker.once('message', (m: { ok: boolean; outline?: Outline }) => {
          clearTimeout(timer);
          if (m.ok && m.outline) resolve(m.outline); else reject(new Error('outline-failed'));
        });
        worker.once('error', () => { clearTimeout(timer); dead = true; reject(new Error('outline-failed')); });
        worker.postMessage(text);
      });
    },
    close() { if (!dead) { dead = true; void worker.terminate(); } },
  };
}

// ── Move 1b, SOURCE-BLOCK COMPARE (2026-12-14, MOVE1B-SYNTHESIS.md D2/D3, sec-ops C6) ─────────────────────────────────────────────
// The SAME reference parser (OUTLINE_SRC's requires), asked a second question: every heading and every CODE node a reader sees, in
// document order, at any depth. A block in an HTML comment is not a code node (a reader does not see it); an indented or `~~~` block IS
// (a reader does). Values are returned so the caller can tokenise them; nothing here is logged.
export interface SourceBlockNode { kind: 'h' | 'c'; offset: number; level?: number; text?: string; lang?: string; value?: string; line?: number }
export const SOURCE_BLOCKS_SRC = `${OUTLINE_SRC}
function sourceBlocks(text) {
  const root = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const out = [];
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    const off = (n.position && n.position.start.offset) || 0;
    if (n.type === 'heading') out.push({ kind: 'h', offset: off, level: n.depth || 2, text: toString(n) });
    if (n.type === 'html' && typeof n.value === 'string') {
      for (const m of n.value.matchAll(HTML_HEADING_RE)) out.push({ kind: 'h', offset: off + (m.index || 0), level: Number(m[1]), text: m[2].replace(/<[^>]*>/g, '') });
    }
    if (n.type === 'code') out.push({ kind: 'c', offset: off, lang: n.lang || '', value: typeof n.value === 'string' ? n.value : '', line: (n.position && n.position.start.line) || 0 });
    const ks = n.children || [];
    for (let k = ks.length - 1; k >= 0; k--) stack.push(ks[k]);
  }
  out.sort((a, b) => a.offset - b.offset);
  return out;
}
`;
const SOURCE_BLOCKS_WORKER_SRC = `${SOURCE_BLOCKS_SRC}
const { parentPort } = require('worker_threads');
parentPort.on('message', (text) => {
  try { parentPort.postMessage({ ok: true, nodes: sourceBlocks(text) }); }
  catch (e) { parentPort.postMessage({ ok: false, error: String(e && e.name || 'error') }); }
});
`;

let blocksInProcess: ((text: string) => SourceBlockNode[]) | null = null;
/** Tests only (never on a persist path): the same source string, evaluated in this thread. */
export function sourceBlocksInProcess(text: string): SourceBlockNode[] {
  if (!blocksInProcess) blocksInProcess = new Function('require', `${SOURCE_BLOCKS_SRC}\nreturn sourceBlocks;`)(require) as (t: string) => SourceBlockNode[];
  return blocksInProcess(text);
}

/**
 * ONE parse in a worker with a hard budget — the DAS shape (openOutlineSession), for the source-block extraction. Rejects with
 * `outline-timeout` past the budget (the worker is terminated) or `outline-failed`. Never carries the input in an error.
 */
export function parseSourceBlocksInWorker(text: string, budgetMs: number): Promise<SourceBlockNode[]> {
  return new Promise<SourceBlockNode[]>((resolve, reject) => {
    const worker = new Worker(SOURCE_BLOCKS_WORKER_SRC, { eval: true });
    worker.unref();
    let settled = false;
    const done = (fn: () => void) => { if (settled) return; settled = true; clearTimeout(timer); void worker.terminate(); fn(); };
    const timer = setTimeout(() => done(() => reject(new Error('outline-timeout'))), budgetMs);
    worker.once('message', (m: { ok: boolean; nodes?: SourceBlockNode[] }) =>
      done(() => (m.ok && m.nodes ? resolve(m.nodes) : reject(new Error('outline-failed')))));
    worker.once('error', () => done(() => reject(new Error('outline-failed'))));
    worker.postMessage(text);
  });
}
