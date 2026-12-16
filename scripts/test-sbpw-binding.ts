#!/usr/bin/env ts-node
/**
 * SBPW lane 2 — the release binding of the platform-written source data (2026-12-16; design
 * cline_docs/reviews/dispositions-at-source-2026-12-13/SBPW-LANE2-BINDING-DESIGN.md §9; owner decision 5 + R4).
 *
 *   A. the reserved key `sourceDataShown` (source text: agent-execution-create reaches prisma) + value-or-delete in buildExecutionContext
 *   B. the chained record is untouched: readChainedRecord / compareRecords / computeVerdictFreshness ignore the sibling key
 *   C. the belt: buildAgentPromptBodyWithFacts (text byte-identical; the fact re-hashes the emitted body) + withSourceDataRendered
 *   D. engine/stream parity (source text)
 *   E. reportReleaseBinding `source-data-not-bound` — every role × every failure kind, the opt-in negative controls, fail-closed reads
 *
 * CI-safe: no database. Every case with a failure direction has its negative control in the same block.
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { buildExecutionContext } from '../lib/services/execution-context-build';
import { readChainedRecord, compareRecords } from '../lib/agents/harness/chained-record';
import { buildAgentPromptBody, buildAgentPromptBodyWithFacts } from '../lib/agents/harness/build-agent-prompt-body';
import { withSourceDataRendered } from '../lib/services/execution-system-prompt';
import { sourceDataSha256 } from '../lib/agents/harness/source-data-sha';
import { reportReleaseBinding, type SourceDataBindingFailure } from '../lib/agents/harness/report-gate-carrier';

const ROOT_DIR = path.join(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
let passed = 0;
let failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); console.log(`✅ ${name}`); passed++; } catch (e) { console.error(`❌ ${name}\n   ${e instanceof Error ? e.message : String(e)}`); failed++; }
}
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error(m); }
const count = (s: string, needle: string) => s.split(needle).length - 1;

const BODY = '| service | answer |\n|---|---|\n| greynoise | {"ip":"203.0.113.1"} |\n';
const SHA = sourceDataSha256(BODY);
const SHOWN = (over: Record<string, unknown> = {}) => ({ version: 1, status: 'shown', sectionSha256: SHA, acquirerExecutionId: 'acq-1',
  renderVersion: 1, r9Version: 'x', carriedByExecutionId: 'c', ...over });

(async () => {
  console.log('SBPW lane 2 — source-data release binding\n');

  // ── A. reserved key ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('A1 sourceDataShown is a SERVER_RESERVED_CONTEXT_KEY (stripped at client ingress and at the non-reactor chokepoint)', () => {
    const src = read('lib/services/agent-execution-create.ts');
    const arr = src.slice(src.indexOf('export const SERVER_RESERVED_CONTEXT_KEYS = ['), src.indexOf('] as const;', src.indexOf('export const SERVER_RESERVED_CONTEXT_KEYS = [')));
    assert(/'sourceDataShown'/.test(arr), 'key missing from the reserved array');
    assert(/'chainedPredecessors'/.test(arr), 'sanity: chainedPredecessors still reserved');
  });
  await test('A2 createAgentExecution stamps sourceDataShown from prepare’s return, beside chainedPredecessors (one site)', () => {
    const src = read('lib/services/agent-execution-create.ts');
    assert(/\(\{ context: chainedInputContext, record: chainedPredecessors, sourceDataShown \} = await prepareTaskForExecutionWithRecord\(/.test(src), 'not destructured from prepare');
    assert(/reExecutionOfExecutionId, orchestratorReExecution, chainedPredecessors, sourceDataShown,\s*\}\)/.test(src), 'not passed to buildExecutionContext');
  });
  await test('A3 buildExecutionContext writes sourceDataShown VALUE-OR-DELETE (a forwarded copy never survives)', () => {
    const tb = { id: 'x', source: 'reactor-task-ready' } as never;
    const rec = { status: 'not-chained', reason: 'no-deps' } as never;
    const forged = { sourceDataShown: { status: 'shown', sectionSha256: 'f'.repeat(64) } };
    const noStamp = buildExecutionContext(forged, tb, { orchestratorReExecution: null, chainedPredecessors: rec });
    assert(!('sourceDataShown' in noStamp), 'forwarded copy survived without a stamp');
    const stamp = SHOWN() as never;
    const withStamp = buildExecutionContext(forged, tb, { orchestratorReExecution: null, chainedPredecessors: rec, sourceDataShown: stamp });
    assert(withStamp.sourceDataShown === stamp, 'stamp not written / forged copy won');
    const plain = buildExecutionContext({ a: 1 }, tb, { orchestratorReExecution: null, chainedPredecessors: rec });
    assert(!('sourceDataShown' in plain) && plain.a === 1, 'a non-opted context gained the key');
  });

  // ── B. the chained record does not move ───────────────────────────────────────────────────────────────────────────────────────
  await test('B1 readChainedRecord / compareRecords give the same answers with and without a sourceDataShown sibling', () => {
    const cp = { status: 'chained', ids: { w: 'we', h: 'he' } };
    const a = readChainedRecord({ context: { chainedPredecessors: cp }, config: {} });
    const b = readChainedRecord({ context: { chainedPredecessors: cp, sourceDataShown: SHOWN() }, config: {} });
    assert(JSON.stringify(a) === JSON.stringify(b), 'readChainedRecord moved');
    assert(compareRecords(a.record, b.record) === 'same', 'compareRecords moved');
  });
  await test('B2 the chained-record and freshness modules never mention the key (it can never leak into the comparison)', () => {
    for (const f of ['lib/agents/harness/chained-record.ts', 'lib/agents/harness/chained-predecessors.ts', 'lib/services/execution-selection.ts']) {
      assert(!/sourceDataShown/.test(read(f)), `${f} mentions sourceDataShown`);
    }
  });

  // ── C. the belt ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const carriedCtx = (stored: string) => ({ chainedFrom: [{ taskId: 'h', taskTitle: 'H', agentRole: 'artifact_harvester', finalResponse: 'harvest',
    sourceData: { carried: { body: BODY, sectionSha256: stored, sectionBytes: Buffer.byteLength(BODY), acquirerExecutionId: 'acq-1', hops: 1, renderVersion: 1, r9Version: 'x' } } }] });
  await test('C1 buildAgentPromptBodyWithFacts: ONE build call yields the text and the sha of the body it emitted; text equals buildAgentPromptBody modulo the per-render nonce (sec-ops S3)', () => {
    const task = { title: 'T', status: 'OPEN', inputContext: carriedCtx(SHA) };
    const w = buildAgentPromptBodyWithFacts(task, {}, {});
    const other = buildAgentPromptBody(task, {}, {});
    const noNonce = (t: string) => t.replace(/\[sd-[0-9a-f]{12}\]/g, '[sd-N]');
    assert(noNonce(w.text) === noNonce(other), 'text moved beyond the nonce');
    const N = 'a1b2c3d4e5f6';
    assert(buildAgentPromptBodyWithFacts(task, {}, {}, N).text === buildAgentPromptBody(task, {}, {}, undefined, N), 'with the test nonce seam the two builds are not byte-identical');
    assert(!buildAgentPromptBody(task, {}, { sourceDataNonce: N }).includes(`[sd-${N}]`), 'a context key set the nonce (it must not: context can carry caller fields)');
    assert(w.text !== other, 'two builds share a nonce (the S3 delimiter would be predictable)');
    // The sha names the bytes THIS text carries: the body between this text's own delimiter and the quarantine's close.
    const nonce = (/\[sd-([0-9a-f]{12})\] begins/.exec(w.text) ?? [])[1];
    assert(!!nonce && w.text.includes(`[sd-${nonce}]`), 'no delimiter in the emitted text');
    const after = w.text.slice(w.text.indexOf(`[sd-${nonce}] begins`));
    const emitted = after.slice(after.indexOf('\n\n') + 2, after.indexOf('\n</prior_output>'));
    assert(createHash('sha256').update(Buffer.from(emitted, 'utf8')).digest('hex') === w.sourceDataRendered.sectionSha256, 'the reported sha is not the emitted body\'s');
    assert(w.sourceDataRendered.status === 'shown' && w.sourceDataRendered.sectionSha256 === SHA, JSON.stringify(w.sourceDataRendered));
    assert(w.text.includes(BODY.trim().split('\n')[0]), 'the body is not in the emitted §6');
  });
  await test('C2 the belt RE-HASHES the emitted body: a stored sha that disagrees with its body is not trusted', () => {
    const w = buildAgentPromptBodyWithFacts({ title: 'T', status: 'OPEN', inputContext: carriedCtx('0'.repeat(64)) }, {}, {});
    assert(w.sourceDataRendered.sectionSha256 === SHA, 'stored sha trusted over the body');
  });
  await test('C3 a non-opted §6 reports `absent`, and withSourceDataRendered then returns the SAME object (no key, byte-identical)', () => {
    const w = buildAgentPromptBodyWithFacts({ title: 'T', status: 'OPEN', inputContext: { chainedFrom: [{ taskId: 'a', finalResponse: 'x' }] } }, {}, {});
    assert(w.sourceDataRendered.status === 'absent', JSON.stringify(w.sourceDataRendered));
    const pi = { mode: 'composed' };
    assert(withSourceDataRendered(pi, w.sourceDataRendered) === pi, 'absent changed the object');
    assert(withSourceDataRendered(pi, null) === pi && withSourceDataRendered(pi, undefined) === pi, 'null/undefined changed the object');
  });
  await test('C4 withSourceDataRendered adds the fact on shown / not-carried, and never drops it when there is no injection fact', () => {
    const pi = { mode: 'composed' };
    const s = withSourceDataRendered(pi, { status: 'shown', sectionSha256: SHA }) as Record<string, any>;
    assert(s !== pi && s.mode === 'composed' && s.sourceDataRendered.sectionSha256 === SHA && !('sourceDataRendered' in pi), 'shown not added immutably');
    const n = withSourceDataRendered(pi, { status: 'not-carried', sectionSha256: null, reason: 'over-cap' }) as Record<string, any>;
    assert(n.sourceDataRendered.status === 'not-carried' && n.sourceDataRendered.reason === 'over-cap', 'not-carried not recorded');
    const z = withSourceDataRendered(null, { status: 'shown', sectionSha256: SHA }) as Record<string, any>;
    assert(z && z.sourceDataRendered.sectionSha256 === SHA, 'dropped without an injection fact');
  });

  // ── D. parity ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('D1 BOTH adapters build the prompt with the belt and pass `sourceDataRendered` to the core; neither touches sourceDataShown', () => {
    const eng = read('lib/services/agentExecutionEngine.ts');
    const str = read('app/api/pov/agent/execute/stream/route.ts');
    assert(/const \{ text: prompt, sourceDataRendered \} = this\.buildAgentPrompt\(/.test(eng) && /return buildAgentPromptBodyWithFacts\(task, config, context\);/.test(eng), 'engine');
    assert(/\(\{ text: userPrompt, sourceDataRendered \} = buildAgentPromptBodyWithFacts\(promptTask,/.test(str), 'stream');
    for (const [n, s] of [['engine', eng], ['stream', str]] as const) {
      const call = s.slice(s.indexOf('await runExecutionCore({'), s.indexOf('await runExecutionCore({') + 1500);
      assert(/\n\s+sourceDataRendered,\n/.test(call), `${n} does not thread sourceDataRendered to the core`);
      assert(!/sourceDataShown/.test(s), `${n} mentions sourceDataShown`);
      assert(!/sourceDataRendered: \{/.test(s), `${n} writes a literal belt value`);
    }
  });
  await test('D2 ONE stamp site each: the core stamps the belt once; the context build stamps sourceDataShown once; ONE binding site', () => {
    const core = read('lib/services/execution-core.ts');
    assert(count(core, 'withSourceDataRendered(protocolInjection, input.sourceDataRendered)') === 1, 'core stamp count');
    assert(count(read('lib/services/execution-context-build.ts'), 'ctx.sourceDataShown = stamps.sourceDataShown') === 1, 'context stamp count');
    const per = read('lib/services/execution-terminal-persist.ts');
    assert(count(per, 'await reportReleaseBinding(tx,') === 1 && /sourceData: dispositionPlacement\?\.sourceData \?\? null,/.test(per), 'binding site / placement fact not passed');
  });

  // ── E. the binding ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const ROOT = { id: 'root', type: 'PIPELINE', title: 'r', metadata: { protocol: 'artifact-synthesis-protocol' } };
  const GATE = { outcome: 'approved', reportGate: { reviewerExecutionId: 'rv' } };
  const SRC = { taskId: 'w', executionId: 'we' };
  const PLACED = { placed: 'computed' as const, sectionSha256: SHA, acquirerExecutionId: 'acq-1', renderVersion: 1, r9Version: 'x', removed: 0, lookalikes: 0 };
  const SNAP = { sourceDataSnapshot: { version: 1, fromTaskId: 'root', allow: [], aggregateSpecs: [], step1CodeSha256: null } };
  const OPTED = 'Weekly triage.\nSOURCE DATA: platform-written\nMore brief.';
  type Fx = { ctx: Record<string, Record<string, unknown>>; rendered: Record<string, unknown>; rootDesc: string | null; rootMissing?: boolean;
    meta: Record<string, unknown>; harvesterRoles: Array<{ id: string; agentRole: string }>; boomTask?: boolean; reads: string[] };
  const fx = (o: Partial<Fx> = {}): Fx => ({
    ctx: {
      rv: { chainedPredecessors: { status: 'chained', ids: { w: 'we' } }, sourceDataShown: SHOWN() },
      we: { chainedPredecessors: { status: 'chained', ids: { h: 'he' } }, sourceDataShown: SHOWN() },
      he: { chainedPredecessors: { status: 'chained', ids: { a: 'acq-1' } }, sourceDataShown: SHOWN() },
    },
    rendered: { rv: { status: 'shown', sectionSha256: SHA }, we: { status: 'shown', sectionSha256: SHA }, he: { status: 'shown', sectionSha256: SHA } },
    rootDesc: OPTED,
    meta: { rt: SNAP, w: SNAP, h: SNAP },
    harvesterRoles: [{ id: 'h', agentRole: 'artifact_harvester' }],
    reads: [],
    ...o,
  });
  const dbOf = (f: Fx) => ({
    agentExecution: {
      findUnique: async (a: any) => { f.reads.push(`exec:${a.where.id}`);
        return f.ctx[a.where.id] ? { id: a.where.id, taskId: a.where.id === 'rv' ? 'rt' : 'x', context: f.ctx[a.where.id], config: {} } : null; },
      findMany: async () => [{ id: 'rv', status: 'SUCCESS', createdAt: new Date(5000), supersededById: null }],
      findFirst: async () => null,
    },
    agentArtifact: {
      findFirst: async (a: any) => {
        const id = typeof a?.where?.executionId === 'string' ? a.where.executionId : 'rv';
        const r = f.rendered[id];
        return { executionId: id, content: JSON.stringify({ finalResponse: 'x', ...(r ? { protocolInjection: { mode: 'composed', sourceDataRendered: r } } : {}) }) };
      },
    },
    task: {
      findUnique: async (a: any) => { f.reads.push(`task:${a.where.id}`); if (f.boomTask) throw new Error('db');
        if (a.where.id === 'root') return f.rootMissing ? null : { description: f.rootDesc };
        return { metadata: f.meta[a.where.id] ?? {} }; },
      findMany: async (a: any) => { f.reads.push('tasks');
        const ids = a.where.id.in as string[];
        return ids.map((id) => ({ id, agentRole: f.harvesterRoles.find((h) => h.id === id)?.agentRole ?? 'editorial_writer', metadata: f.meta[id] ?? {} }))
          .filter((t) => f.harvesterRoles.some((h) => h.id === t.id) || ['rt', 'w'].includes(t.id)); },
    },
  });
  const run = async (f: Fx, placed: typeof PLACED | null | Record<string, unknown> = PLACED, root: Record<string, unknown> = ROOT) => {
    let fail: SourceDataBindingFailure | null = null;
    const r = await reportReleaseBinding(dbOf(f) as never, root as never, GATE, SRC, { sourceData: placed as never, onSourceDataFailure: (x) => { fail = x; } });
    return { r, fail: fail as SourceDataBindingFailure | null };
  };

  await test('E1 all three roles shown the placed section (stamp + belt), same Acquirer ⇒ bound (null)', async () => {
    const { r } = await run(fx());
    assert(r === null, String(r));
  });
  for (const role of ['rv', 'we', 'he'] as const) {
    const name = { rv: 'reviewer', we: 'writer', he: 'harvester' }[role];
    const cases: Array<[string, (f: Fx) => void]> = [
      ['absent', (f) => { delete f.ctx[role].sourceDataShown; }],
      ['not-carried', (f) => { f.ctx[role].sourceDataShown = SHOWN({ status: 'not-carried', reason: 'over-cap', sectionSha256: null }); }],
      ['sha-differs', (f) => { f.ctx[role].sourceDataShown = SHOWN({ sectionSha256: 'e'.repeat(64) }); }],
      ['acquirer-differs', (f) => { f.ctx[role].sourceDataShown = SHOWN({ acquirerExecutionId: 'acq-2' }); }],
      ['rendered-absent', (f) => { delete f.rendered[role]; }],
      ['rendered-differs', (f) => { f.rendered[role] = { status: 'shown', sectionSha256: 'd'.repeat(64) }; }],
    ];
    for (const [how, mutate] of cases) {
      await test(`E2 ${name} ${how} ⇒ source-data-not-bound (role ${name}, how ${how})`, async () => {
        const f = fx(); mutate(f);
        const { r, fail } = await run(f);
        assert(r === 'source-data-not-bound' && fail?.role === name && fail?.how === how, JSON.stringify({ r, fail }));
      });
    }
  }
  await test('E3 the placement did not compute the section (not-carried / missing sha) ⇒ source-data-not-bound (placement)', async () => {
    const a = await run(fx(), { ...PLACED, placed: 'not-carried', reason: 'over-cap' });
    const b = await run(fx(), { ...PLACED, sectionSha256: undefined } as never);
    assert(a.r === 'source-data-not-bound' && a.fail?.role === 'placement' && b.r === 'source-data-not-bound', JSON.stringify([a, b]));
  });
  await test('E4 opted-in root but NO placement fact (pre-read failed / skipped) ⇒ source-data-not-bound — never fails open', async () => {
    const { r, fail } = await run(fx(), null);
    assert(r === 'source-data-not-bound' && fail?.role === 'placement' && fail?.how === 'not-computed', JSON.stringify({ r, fail }));
  });
  await test('E5 R-a: the marker DELETED from the root brief after capture (roles hold snapshots) ⇒ source-data-not-bound (root, opt-in-changed) — never "not opted in"', async () => {
    const f = fx({ rootDesc: 'Weekly triage, marker removed.' });
    for (const k of Object.keys(f.ctx)) f.ctx[k].sourceDataShown = SHOWN({ sectionSha256: 'e'.repeat(64) });
    f.rendered = {};
    const { r, fail } = await run(f, PLACED);
    assert(r === 'source-data-not-bound' && fail?.role === 'root' && fail?.how === 'opt-in-changed', JSON.stringify({ r, fail }));
    // Any ONE role's snapshot is enough — including only the Harvester's, and including an unavailable one.
    const g = fx({ rootDesc: 'no marker', meta: { h: SNAP } });
    const h = fx({ rootDesc: 'no marker', meta: { rt: { sourceDataSnapshot: { version: 1, unavailable: 'marker-repeated' } } } });
    const rg = await run(g, null), rh = await run(h, null);
    assert(rg.fail?.how === 'opt-in-changed' && rh.fail?.how === 'opt-in-changed', JSON.stringify([rg, rh]));
  });
  await test('E5b REVERSE CONTROL (the true non-opted case): no snapshot in the chain AND no marker ⇒ NO check — even with a placement fact and every stamp wrong', async () => {
    const f = fx({ rootDesc: 'Weekly triage, no marker.', meta: {} });
    for (const k of Object.keys(f.ctx)) f.ctx[k].sourceDataShown = SHOWN({ sectionSha256: 'e'.repeat(64) });
    f.rendered = {};
    const a = await run(f, PLACED);
    const b = await run(fx({ rootDesc: null, meta: {} }), null);
    assert(a.r === null && a.fail === null && b.r === null, JSON.stringify([a, b]));
  });
  await test('S5a opted-in root + the Writer’s snapshot capture FAILED (no snapshot) ⇒ source-data-not-bound (writer, snapshot-missing)', async () => {
    const f = fx(); delete f.meta.w;
    const { r, fail } = await run(f);
    assert(r === 'source-data-not-bound' && fail?.role === 'writer' && fail?.how === 'snapshot-missing', JSON.stringify({ r, fail }));
  });
  await test('S5b the Reviewer / Harvester snapshot missing, or any role’s snapshot invalid / unavailable ⇒ snapshot-missing for that role', async () => {
    const a = fx(); delete a.meta.rt;
    const b = fx(); delete b.meta.h;
    const c = fx(); c.meta.w = { sourceDataSnapshot: { version: 1, unavailable: 'marker-repeated' } };
    const d = fx(); d.meta.h = { sourceDataSnapshot: { version: 2 } };
    const ra = await run(a), rb = await run(b), rc = await run(c), rd = await run(d);
    assert(ra.fail?.role === 'reviewer' && ra.fail?.how === 'snapshot-missing', JSON.stringify(ra));
    assert(rb.fail?.role === 'harvester' && rb.fail?.how === 'snapshot-missing', JSON.stringify(rb));
    assert(rc.fail?.role === 'writer' && rc.fail?.how === 'snapshot-missing', JSON.stringify(rc));
    assert(rd.fail?.role === 'harvester' && rd.fail?.how === 'snapshot-missing', JSON.stringify(rd));
    for (const x of [ra, rb, rc, rd]) assert(x.r === 'source-data-not-bound', String(x.r));
  });
  await test('S5c the marker TWICE in the root brief ⇒ opted in but broken ⇒ source-data-not-bound (root, opt-in-repeated)', async () => {
    const { r, fail } = await run(fx({ rootDesc: OPTED + '\nSOURCE DATA: platform-written' }));
    assert(r === 'source-data-not-bound' && fail?.role === 'root' && fail?.how === 'opt-in-repeated', JSON.stringify({ r, fail }));
  });
  await test('S5d the marker must be its OWN line: an inline mention is no marker (no snapshots ⇒ no check; snapshots ⇒ opt-in-changed)', async () => {
    const inline = 'Note: we will later add `SOURCE DATA: platform-written` here.';
    const a = await run(fx({ rootDesc: inline, meta: {} }));
    const b = await run(fx({ rootDesc: inline }));
    assert(a.r === null && b.fail?.how === 'opt-in-changed', JSON.stringify([a, b]));
  });
  await test('S5e fail closed on the root read: no root id ⇒ could-not-check; root row missing ⇒ not-bound (root); read throws ⇒ could-not-check', async () => {
    const { id: _drop, ...noId } = ROOT;
    const a = await run(fx(), PLACED, noId);
    const b = await run(fx({ rootMissing: true }));
    const c = await run(fx({ boomTask: true }));
    assert(a.r === 'could-not-check' && b.r === 'source-data-not-bound' && b.fail?.role === 'root' && c.r === 'could-not-check', JSON.stringify([a, b, c]));
  });
  await test('S5f the opt-in is read from the ROOT row by id, fresh — the root passed in carries no description (the persist passes only id/type/title/metadata)', async () => {
    const f = fx();
    await run(f);
    assert(f.reads.includes('task:root'), f.reads.join(','));
    const per = read('lib/services/execution-terminal-persist.ts');
    assert(/await reportReleaseBinding\(tx, \{ id: task\.id, type: task\.type,/.test(per), 'persist does not pass the root id');
  });
  await test('E6 the Harvester is taken from the Writer’s RECORDED chain only: none / two ⇒ not-found / ambiguous', async () => {
    const a = await run(fx({ harvesterRoles: [] }));
    const f = fx({ harvesterRoles: [{ id: 'h', agentRole: 'artifact_harvester' }, { id: 'h2', agentRole: 'artifact_harvester' }] });
    (f.ctx.we.chainedPredecessors as any).ids.h2 = 'he2';
    const b = await run(f);
    assert(a.fail?.role === 'harvester' && a.fail?.how === 'not-found' && b.fail?.how === 'ambiguous', JSON.stringify([a, b]));
  });
  await test('E7 fail-closed: a read that throws ⇒ could-not-check; a throwing log hook never changes the outcome', async () => {
    const a = await run(fx({ boomTask: true }), null);
    assert(a.r === 'could-not-check', String(a.r));
    const f = fx(); delete f.ctx.we.sourceDataShown;
    const r = await reportReleaseBinding(dbOf(f) as never, ROOT, GATE, SRC, { sourceData: PLACED, onSourceDataFailure: () => { throw new Error('log'); } });
    assert(r === 'source-data-not-bound', String(r));
  });
  await test('E8 tighten-only: the existing C3 checks still run FIRST (another released draft ⇒ deliverable-not-reviewed, not the new reason)', async () => {
    const r = await reportReleaseBinding(dbOf(fx()) as never, ROOT, GATE, { taskId: 'w', executionId: 'other' }, { sourceData: PLACED });
    assert(r === 'deliverable-not-reviewed', String(r));
    const n = await reportReleaseBinding(dbOf(fx()) as never, ROOT, { outcome: 'needs-revision' }, SRC, { sourceData: PLACED });
    assert(n === null, 'a blocking outcome gained a binding reason');
    const leg = await reportReleaseBinding(dbOf(fx()) as never, { type: 'PIPELINE', metadata: { protocol: 'network-provisioning-protocol' } }, GATE, SRC, { sourceData: PLACED });
    assert(leg === null, 'a change leg was judged');
  });

  console.log(`\nSBPW lane 2 binding: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
