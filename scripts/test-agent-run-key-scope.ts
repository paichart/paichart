#!/usr/bin/env ts-node
/**
 * RUN-KEYS-OWN-TASK (2026-12-07): from inside an agent run, platform run keys and `status` go only on the run's own task
 * (plus the two child-writable keys on a child in its own child stage), and only the run's own task may be completed.
 * Humans are untouched by that rule, but may not write the two release flags (H1-H6, RELEASE-FLAGS-NOT-BY-HAND 2026-12-28). Record: cline_docs/reviews/run-keys-own-task-2026-12-07/. No database: reads go through a stub.
 */
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://stub:stub@localhost:5432/stub?sslmode=disable';
}
import * as fs from 'fs';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const scope = require('@/lib/services/agent-run-key-scope') as typeof import('@/lib/services/agent-run-key-scope');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ptm = require('@/lib/tasks/services/protected-task-metadata') as typeof import('@/lib/tasks/services/protected-task-metadata');

let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const EXEC = 'cmexec00000000000000000001';
const OWN = 'cmtaskown0000000000000001';
const OWN_STAGE = 'cmstageown000000000000001';
const CHILD = 'cmtaskchild00000000000001';
const STRANGER = 'cmtaskstranger00000000001';
const GATE = 'cmtaskapprovalgate0000001';   // another program's APPROVAL gate
const NON_PIPELINE_EXEC = 'cmexecaction0000000000001';
const ORPHAN_EXEC = 'cmexecmissing000000000001';
const BROKEN_EXEC = 'cmexecbroken0000000000001';

/** Stub: EXEC runs OWN (PIPELINE, child stage OWN_STAGE); CHILD sits in OWN_STAGE; STRANGER/GATE elsewhere. Counts reads. */
function stubDb() {
  const reads = { calling: 0, stage: 0 };
  const db: import('@/lib/services/agent-run-key-scope').RunKeyScopeDb = {
    async callingTask(id) {
      reads.calling++;
      if (id === BROKEN_EXEC) throw new Error('connection reset');
      if (id === EXEC) return { taskId: OWN, type: 'PIPELINE', metadata: { pipelineStageId: OWN_STAGE } };
      if (id === NON_PIPELINE_EXEC) return { taskId: OWN, type: 'ACTION', metadata: { pipelineStageId: OWN_STAGE } };
      return null;
    },
    async taskStageId(id) {
      reads.stage++;
      if (id === CHILD) return OWN_STAGE;
      if (id === STRANGER || id === GATE) return 'cmstageother0000000000001';
      return null;
    },
  };
  return { db, reads };
}
function sink() { const lines: any[] = []; return { lines, log: { warn: (o: any, m: string) => lines.push({ ...o, m }) } }; }
async function outcome(p: Promise<void>) { try { await p; return null; } catch (e) { return e as any; } }
const upd = (db: any, log: any, taskId: string, a: { metadata?: unknown; status?: unknown; exec?: string }) =>
  outcome(scope.refuseAgentLoopForeignRunKeys(db, { taskId, metadata: a.metadata, status: a.status, callingExecutionId: a.exec ?? EXEC }, log));

(async () => {
  console.log('\n🧪 RUN-KEYS-OWN-TASK — agent runs write run keys and status only on their own task\n');

  await test('K1 CHILD_WRITABLE_RUN_KEYS is exactly the two measured keys, and both are run keys', () => {
    assert(JSON.stringify(ptm.CHILD_WRITABLE_RUN_KEYS) === JSON.stringify(['suppressDefaultReportMd', 'cannotRun']), String(ptm.CHILD_WRITABLE_RUN_KEYS));
    for (const k of ptm.CHILD_WRITABLE_RUN_KEYS) assert((ptm.PLATFORM_RUN_KEYS as readonly string[]).includes(k), `${k} not a run key`);
  });

  await test('K2 runKeysIn: own keys of a plain object only; non-objects and non-run keys give none', () => {
    assert(scope.runKeysIn({ qualityGate: {}, duplicateAcknowledged: [], foo: 1 }).join() === 'qualityGate', 'mixed');
    assert(scope.runKeysIn(null).length === 0 && scope.runKeysIn('x').length === 0 && scope.runKeysIn([1]).length === 0, 'non-object');
    assert(scope.runKeysIn(Object.create({ qualityGate: 1 })).length === 0, 'inherited key must not count');
  });

  const v = scope.runKeyScopeViolation;
  await test('K3 pure decision table', () => {
    const base = { callingTaskId: OWN, targetTaskId: OWN, callingOwnedStageId: OWN_STAGE as string | null, targetStageId: null as string | null, runKeys: ['qualityGate'], setsStatus: false };
    assert(v(base) === null, 'own task, gate key');
    assert(v({ ...base, setsStatus: true }) === null, 'own task, status');
    assert(v({ ...base, runKeys: [], targetTaskId: STRANGER }) === null, 'nothing to scope');
    assert(v({ ...base, callingTaskId: null })?.reason === 'calling-execution-unknown', 'fail closed');
    assert(v({ ...base, runKeys: [], setsStatus: true, targetTaskId: STRANGER })?.reason === 'status-not-own-task', 'status on stranger');
    assert(v({ ...base, runKeys: ['cannotRun'], setsStatus: true, targetTaskId: CHILD, targetStageId: OWN_STAGE })?.reason === 'status-not-own-task', 'status on own child is refused too');
    assert(v({ ...base, targetTaskId: CHILD, targetStageId: OWN_STAGE, runKeys: ['suppressDefaultReportMd'] }) === null, 'child key on owned child');
    assert(v({ ...base, targetTaskId: CHILD, targetStageId: OWN_STAGE, runKeys: ['cannotRun'] }) === null, 'cannotRun on owned child');
    assert(v({ ...base, targetTaskId: CHILD, targetStageId: OWN_STAGE, runKeys: ['qualityGate'] })?.reason === 'key-not-child-writable', 'gate key on child');
    const mixed = v({ ...base, targetTaskId: CHILD, targetStageId: OWN_STAGE, runKeys: ['cannotRun', 'programReleasable'] });
    assert(mixed?.reason === 'key-not-child-writable' && mixed.keys.join() === 'programReleasable', 'mixed names only the offending key');
    assert(v({ ...base, targetTaskId: STRANGER, targetStageId: 'x', runKeys: ['cannotRun'] })?.reason === 'not-a-child-of-this-run', 'child key on stranger');
    assert(v({ ...base, targetTaskId: STRANGER, targetStageId: null, runKeys: ['suppressDefaultReportMd'] })?.reason === 'not-a-child-of-this-run', 'target has no stage');
    assert(v({ ...base, callingOwnedStageId: null, targetTaskId: STRANGER, targetStageId: null, runKeys: ['cannotRun'] })?.reason === 'not-a-child-of-this-run', 'caller owns no stage: null must never equal null');
  });

  await test('K4 human caller (no callingExecutionId): never refused by the agent-run rule, no query — run keys AND status on any task', async () => {
    const { db, reads } = stubDb(); const s = sink();
    const e = await outcome(scope.refuseAgentLoopForeignRunKeys(db, { taskId: GATE, metadata: { programReleasable: true }, status: 'COMPLETED', callingExecutionId: undefined }, s.log));
    const c = await outcome(scope.refuseAgentLoopForeignComplete(db, { taskId: GATE, callingExecutionId: undefined }, s.log));
    assert(!e && !c && reads.calling === 0 && reads.stage === 0 && s.lines.length === 0, `e=${e?.message} c=${c?.message} reads=${JSON.stringify(reads)}`);
  });

  await test('K5 agent with no run key and no status: no query (comments, dependencies, duplicateAcknowledged stay free)', async () => {
    const { db, reads } = stubDb(); const s = sink();
    const e = await upd(db, s.log, STRANGER, { metadata: { duplicateAcknowledged: ['x'] } });
    assert(!e && reads.calling === 0, `e=${e?.message}`);
  });

  await test('K6 own task allowed with every run key and a status (the 1,645 measured calls)', async () => {
    const { db } = stubDb(); const s = sink();
    const all = Object.fromEntries(ptm.PLATFORM_RUN_KEYS.map(k => [k, 1]));
    assert(!(await upd(db, s.log, OWN, { metadata: all, status: 'COMPLETED' })), 'own refused');
  });

  await test('K7 owned child allowed for suppressDefaultReportMd / cannotRun (the 566 measured calls)', async () => {
    const { db } = stubDb(); const s = sink();
    for (const md of [{ suppressDefaultReportMd: true }, { cannotRun: { reason: 'superseded' } }]) {
      assert(!(await upd(db, s.log, CHILD, { metadata: md })), JSON.stringify(md));
    }
  });

  const refusals: Array<[string, string, { metadata?: unknown; status?: unknown; exec?: string }, string]> = [
    ['gate key on own child', CHILD, { metadata: { qualityGate: { outcome: 'approved' } } }, 'key-not-child-writable'],
    ['release flag on a stranger', STRANGER, { metadata: { programReleasable: true } }, 'key-not-child-writable'],
    ['cannotRun on a stranger', STRANGER, { metadata: { cannotRun: { reason: 'x' } } }, 'not-a-child-of-this-run'],
    ['unknown calling execution', OWN, { metadata: { qualityGate: {} }, exec: ORPHAN_EXEC }, 'calling-execution-unknown'],
    ['non-PIPELINE caller with a child key', CHILD, { metadata: { cannotRun: { reason: 'x' } }, exec: NON_PIPELINE_EXEC }, 'not-a-child-of-this-run'],
    ["COMPLETED on another program's APPROVAL gate (O1a)", GATE, { status: 'COMPLETED' }, 'status-not-own-task'],
    ['BLOCKED on a stranger (O1a)', STRANGER, { status: 'BLOCKED' }, 'status-not-own-task'],
    ['a status on its own child (O1a)', CHILD, { status: 'CANCELLED' }, 'status-not-own-task'],
    ['read error ⇒ could-not-check (fail closed, typed)', OWN, { status: 'COMPLETED', exec: BROKEN_EXEC }, 'could-not-check'],
  ];
  await test('K8 refusals: typed 400, reason in details, securityEvent (not on could-not-check), "Nothing was written", the rule stated', async () => {
    for (const [name, taskId, a, reason] of refusals) {
      const { db } = stubDb(); const s = sink();
      const e = await upd(db, s.log, taskId, a);
      assert(e?.code === 'AGENT_RUN_KEY_NOT_OWN_TASK' && e.statusCode === 400, `${name}: ${e?.code} ${e?.statusCode} ${e?.message}`);
      assert(e.details?.reason === reason, `${name}: reason ${e.details?.reason}`);
      assert(/Nothing was written\.$/.test(e.message) && e.message.includes(scope.RUN_KEY_SCOPE_RULE), `${name}: ${e.message}`);
      const tagged = reason !== 'could-not-check';   // a read fault is not an integrity violation (sec-ops re-read)
      assert(s.lines.length === 1 && (s.lines[0].securityEvent === true) === tagged && s.lines[0].reason === reason, `${name}: log ${JSON.stringify(s.lines)}`);
    }
  });

  await test('K9 task.complete: own allowed; child / stranger refused; unknown exec and read error refused', async () => {
    const { db } = stubDb(); const s = sink();
    assert(!(await outcome(scope.refuseAgentLoopForeignComplete(db, { taskId: OWN, callingExecutionId: EXEC }, s.log))), 'own refused');
    for (const [taskId, exec, reason] of [[CHILD, EXEC, 'not-own-task'], [GATE, EXEC, 'not-own-task'], [OWN, ORPHAN_EXEC, 'calling-execution-unknown'], [OWN, BROKEN_EXEC, 'could-not-check']]) {
      const e = await outcome(scope.refuseAgentLoopForeignComplete(db, { taskId, callingExecutionId: exec }, s.log));
      assert(e?.code === 'AGENT_RUN_KEY_NOT_OWN_TASK' && e.details?.reason === reason, `${taskId}/${exec}: ${e?.details?.reason} ${e?.message}`);
    }
  });

  await test('M1 every refusal text states the rule only: no pipelineStageId, no "not found"/404 (smart-recovery trigger)', () => {
    const texts = [scope.RUN_KEY_SCOPE_RULE, scope.RELEASE_FLAG_RULE.replace('metadata.runDisposition', ''), ...Object.values(scope.REASON_TEXT)];
    for (const t of texts) {
      assert(!/pipelineStageId|harnessTaskId|child stage/i.test(t), `names the ownership field: ${t}`);
      assert(!/400|404|bad request|invalid request|not found|does not exist/i.test(t), `smart-recovery trigger: ${t}`);
    }
    const src = read('lib/services/agent-run-key-scope.ts');
    const refuseFn = src.slice(src.indexOf('function refuse('), src.indexOf('async function callingTaskOf'));
    assert(refuseFn.length > 0 && !/pipelineStageId|not found/i.test(refuseFn), 'the message template names neither');
  });

  await test('W1 task.update: the check sits AFTER both metadata assignments and the status fold, BEFORE guard and tx (source)', () => {
    const src = read('lib/mcp/tasks/action/handlers/task/task-update-handler.ts');
    const i = src.indexOf('await refuseAgentLoopForeignRunKeys(');
    const iNested = src.indexOf('(updateData as any)._pendingMetadataMerge = updates.metadata;');
    const iTop = src.indexOf('(updateData as any)._pendingMetadataMerge = metadata;');
    const iStatus = src.indexOf('updateData.status = status;');
    const iNestedStatus = src.indexOf('updateData[field] = updates[field];');   // the updates.status fold
    const iGuard = src.indexOf('const pendingMergeForGuard');
    const iTx = src.indexOf('await withSerializationRetry(() => prisma.$transaction(');
    assert(iNested > 0 && iTop > 0 && iStatus > 0 && iNestedStatus > 0 && i > iNested && i > iTop && i > iStatus && i > iNestedStatus, `order: nested ${iNested} top ${iTop} status ${iStatus} check ${i}`);
    assert(iGuard > i && iTx > i, `check ${i}, guard ${iGuard}, tx ${iTx}`);
    const call = src.slice(i, src.indexOf('mcpLogger);', i));
    assert(/runKeyScopeDb\(prisma\)/.test(call) && /_pendingMetadataMerge/.test(call) && /status: updateData\.status/.test(call)
      && /callingExecutionId: routeOpts\?\.callingExecutionId/.test(call), call);
  });

  await test('W2 task.complete: after the POV check, BEFORE the completion core, typed adapter (source)', () => {
    const src = read('lib/mcp/tasks/action/handlers/task/task-complete-handler.ts');
    const iAuth = src.indexOf("logContext: 'Task Complete'");
    const i = src.indexOf('await refuseAgentLoopForeignComplete(runKeyScopeDb(prisma), { taskId, callingExecutionId: routeOpts?.callingExecutionId }');
    const iCore = src.indexOf('await completeTaskTerminally(');
    assert(iAuth > 0 && i > iAuth && iCore > i, `auth ${iAuth}, refusal ${i}, core ${iCore}`);
  });

  await test('W3 the module never reads the stage back-pointer or stage rows (a rebindable link must not widen an allowance)', () => {
    const code = read('lib/services/agent-run-key-scope.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert(!/harnessTaskId|\.stage\.findUnique|stage:\s*\{/.test(code), 'back-pointer or stage read in code');
  });

  await test('T1 agent texts (CODE-FORM prescriptions; prose ones are covered by the review, not parsed): every run key in a task.update on a task other than "your id" is child-writable', () => {
    const texts = ['scripts/seed-protocol-prompts.ts', 'scripts/seed-program-templates.ts'].filter(f => fs.existsSync(path.join(ROOT, f))).map(read).join('\n');
    const re = /task\.update", parameters: \{\s*taskId: "<([^>]+)>",?([\s\S]{0,400}?)\}\s*\)/g;
    const found: Array<{ target: string; keys: string[] }> = [];
    for (let m; (m = re.exec(texts)); ) {
      found.push({ target: m[1], keys: (ptm.PLATFORM_RUN_KEYS as readonly string[]).filter(k => new RegExp(`\\b${k}\\s*:`).test(m![2])) });
    }
    const foreign = found.filter(f => !/^your/i.test(f.target));
    // Non-vacuous: the two known child-key prescriptions must be among the matches (Step 5a leaf; pov-program supersession).
    assert(foreign.some(f => f.keys.includes('suppressDefaultReportMd')) && foreign.some(f => f.keys.includes('cannotRun')),
      `known prescriptions not matched (parser drift?): ${JSON.stringify(foreign)}`);
    const offenders = foreign.flatMap(f => f.keys.filter(k => !(ptm.CHILD_WRITABLE_RUN_KEYS as readonly string[]).includes(k)).map(k => `<${f.target}> ${k}`));
    assert(offenders.length === 0, `agent text prescribes a non-child-writable run key on another task: ${offenders.join(' | ')}`);
  });

  // ── RELEASE-FLAGS-NOT-BY-HAND (2026-12-28) ────────────────────────────────────────────────
  const byHand = (metadata: unknown, exec?: string, nestedMetadata?: unknown) => { const s = sink(); let err: any = null;
    try { scope.refuseReleaseFlagsByHand({ taskId: OWN, metadata, nestedMetadata, callingExecutionId: exec, userId: 'u1' }, s.log); } catch (e) { err = e; }
    return { err, lines: s.lines }; };

  await test('H1 HAND_REFUSED_RUN_KEYS is exactly the two release flags, both run keys, neither child-writable', () => {
    assert(JSON.stringify(ptm.HAND_REFUSED_RUN_KEYS) === JSON.stringify(['programReleasable', 'qualityGate']), String(ptm.HAND_REFUSED_RUN_KEYS));
    for (const k of ptm.HAND_REFUSED_RUN_KEYS) assert((ptm.PLATFORM_RUN_KEYS as readonly string[]).includes(k)
      && !(ptm.CHILD_WRITABLE_RUN_KEYS as readonly string[]).includes(k), k);
  });

  await test('H2 a person: refused for each flag and EVERY value (presence), typed 400, security log line, names only the flags', () => {
    for (const k of ptm.HAND_REFUSED_RUN_KEYS) for (const v of [true, false, null, undefined, '', 0, {}, { outcome: 'approved' }]) {
      const { err, lines } = byHand({ [k]: v, note: 'x' });
      assert(err?.code === 'RELEASE_FLAG_NOT_SET_BY_HAND' && err.statusCode === 400, `${k}=${JSON.stringify(v)}: ${err?.code} ${err?.statusCode}`);
      assert(err.details?.keys?.join() === k && lines.length === 1 && lines[0].securityEvent === true && lines[0].userId === 'u1', JSON.stringify(lines));
    }
    assert(byHand({ programReleasable: true, qualityGate: {} }).err?.details?.keys?.length === 2, 'both named');
    // Both channels sent: the handler writes only the top-level one, but a flag in the losing channel is refused, not dropped.
    assert(byHand({ a: 1 }, undefined, { qualityGate: {} }).err?.details?.keys?.join() === 'qualityGate', 'losing channel');
  });

  await test('H3 a person: every OTHER run key, runDisposition, tags and no metadata stay allowed (the repair channel)', () => {
    const others = Object.fromEntries(ptm.PLATFORM_RUN_KEYS.filter(k => !(ptm.HAND_REFUSED_RUN_KEYS as readonly string[]).includes(k)).map(k => [k, 1]));
    assert(Object.keys(others).length === ptm.PLATFORM_RUN_KEYS.length - 2, 'non-vacuous');
    for (const m of [others, { runDisposition: { state: 'superseded' } }, { tags: ['a'] }, { nested: { programReleasable: true } }, undefined, null, 'x', []]) {
      const r = byHand(m); assert(!r.err && r.lines.length === 0, `${JSON.stringify(m)}: ${r.err?.message}`);
    }
  });

  await test('H4 an agent run: this rule never fires (its own-task rule decides)', () => {
    for (const k of ptm.HAND_REFUSED_RUN_KEYS) assert(!byHand({ [k]: true }, EXEC).err, k);
  });

  await test('H5 the text states the rule, names the sanctioned act, and cannot trigger smart recovery', () => {
    const m: string = byHand({ programReleasable: true }).err.message;
    assert(/runDisposition/.test(m) && /launch a new run/.test(m) && !/withdraw/i.test(m) && /Nothing was written/.test(m), m);
    assert(!/400|404|bad request|invalid request|not found|does not exist|pipelineStageId/i.test(m), m);
  });

  await test('H6 task.update: called once, after both metadata channels fold, before the guard and the tx, with the server-set id (source)', () => {
    const src = read('lib/mcp/tasks/action/handlers/task/task-update-handler.ts');
    const i = src.indexOf('  refuseReleaseFlagsByHand({');
    assert(i > 0 && src.indexOf('  refuseReleaseFlagsByHand({', i + 5) < 0, 'exactly one call');
    assert(i > src.indexOf('(updateData as any)._pendingMetadataMerge = updates.metadata;') && i > src.indexOf('(updateData as any)._pendingMetadataMerge = metadata;'), 'after the folds');
    assert(i < src.indexOf('const pendingMergeForGuard') && i < src.indexOf('await withSerializationRetry(() => prisma.$transaction('), 'before the guard and the tx');
    const call = src.slice(i, src.indexOf('mcpLogger);', i));
    assert(/_pendingMetadataMerge/.test(call) && /nestedMetadata: updates\?\.metadata/.test(call) && /callingExecutionId: routeOpts\?\.callingExecutionId/.test(call), call);
  });

  await test('H7 the real task.update handler, stubbed client: a person\'s flag never reaches the transaction; a plain edit and an agent run do', async () => {
    const { prisma } = require('@/lib/prisma');
    const { handleTaskUpdate } = require('@/lib/mcp/tasks/action/handlers/task/task-update-handler');
    let tx = 0;
    const saved = { find: prisma.task.findUnique, exec: prisma.agentExecution.findUnique, tx: prisma.$transaction };
    prisma.task.findUnique = async () => ({ id: OWN, type: 'PIPELINE', status: 'IN_PROGRESS', stageId: OWN_STAGE, metadata: {}, dependencyIds: [],
      pov: { id: 'cmpov00000000000000000001', ownerId: 'u1', status: 'IN_PROGRESS', metadata: {}, team: { members: [] } } });
    prisma.agentExecution.findUnique = async () => ({ taskId: OWN, task: { type: 'PIPELINE', metadata: {} } });
    prisma.$transaction = async () => { tx++; throw new Error('TX_REACHED'); };
    const run = async (params: Record<string, unknown>, opts?: { callingExecutionId?: string }) => {
      tx = 0; const e = await outcome(handleTaskUpdate({ taskId: OWN, ...params }, { userId: 'u1', email: 'u1@x', role: 'USER' }, 'h7', opts));
      return { code: e?.code, message: String(e?.message), tx };
    };
    try {
      for (const p of [{ metadata: { programReleasable: true } }, { updates: { metadata: { qualityGate: {} } } }, { metadata: { a: 1 }, updates: { metadata: { qualityGate: {} } } },
        { metadata: { programReleasable: true }, status: 'COMPLETED', title: 'x' }, { metadata: { programReleasable: true }, callingExecutionId: EXEC }]) {
        const r = await run(p); assert(r.code === 'RELEASE_FLAG_NOT_SET_BY_HAND' && r.tx === 0, `${JSON.stringify(p)}: ${JSON.stringify(r)}`);
      }
      const plain = await run({ title: 'x' }); assert(plain.tx === 1 && plain.message === 'TX_REACHED', `plain edit: ${JSON.stringify(plain)}`);
      const agent = await run({ metadata: { programReleasable: true } }, { callingExecutionId: EXEC });
      assert(agent.tx === 1 && agent.message === 'TX_REACHED', `agent run: ${JSON.stringify(agent)}`);
    } finally { prisma.task.findUnique = saved.find; prisma.agentExecution.findUnique = saved.exec; prisma.$transaction = saved.tx; }
  });

  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
