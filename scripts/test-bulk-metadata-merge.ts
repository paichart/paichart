#!/usr/bin/env ts-node
/**
 * BULK-COMPLETED-METADATA-REPLACE (2026-12-28): a bulk update never erases a task's stored metadata, whatever the task's status and
 * whether `metadata` is an object or null. No database: the real service runs over a stubbed client.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://stub:stub@localhost:5432/stub?sslmode=disable';
/* eslint-disable @typescript-eslint/no-var-requires */
const { prisma } = require('../lib/prisma');
const { TaskBulkService } = require('../lib/services/taskBulkService');
let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => Promise<void>) { try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); } }
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const STORED = { completedByExecutionId: 'e1', programReleasable: true, qualityGate: { outcome: 'approved' }, keep: 1 };

async function run(status: string, updates: Record<string, unknown>) {
  const order: string[] = []; const written: any[] = [];
  const db = {
    task: { findUnique: async () => ({ status, type: 'APPROVAL', metadata: STORED }), update: async (a: any) => { order.push('update'); written.push(a.data); return { id: 't1', ...a.data }; } },
    $queryRaw: async (q: TemplateStringsArray) => { order.push(q.join('?').includes('FOR UPDATE') ? 'lock' : 'read'); return [{ metadata: STORED }]; },
  };
  const keep = { f: prisma.task.findUnique, u: prisma.task.update, tx: prisma.$transaction };
  prisma.task.findUnique = db.task.findUnique; prisma.task.update = db.task.update; prisma.$transaction = async (f: any) => f(db);
  try { const r = await (TaskBulkService as any).processBatch(['t1'], updates, 'u1', false, 'op'); return { r, data: written[0], order }; }
  finally { prisma.task.findUnique = keep.f; prisma.task.update = keep.u; prisma.$transaction = keep.tx; }
}

(async () => {
  console.log('\n🧪 Bulk update keeps stored metadata\n');
  for (const [status, upd] of [['COMPLETED', { status: 'COMPLETED' }], ['IN_PROGRESS', { status: 'IN_PROGRESS' }], ['OPEN', { priority: 'HIGH' }]] as const) {
    await test(`B1 ${status}: an object is merged over what is stored, and the row is locked first`, async () => {
      const { data, order, r } = await run(status, { ...upd, metadata: { note: 'x', keep: 2 } });
      assert(r.failed.length === 0 && JSON.stringify(data.metadata) === JSON.stringify({ ...STORED, keep: 2, note: 'x' }), JSON.stringify({ data, e: r.errors }));
      assert(order.join() === 'lock,update', order.join());
    });
    await test(`B2 ${status}: null touches nothing; the other fields still apply`, async () => {
      const { data, r } = await run(status, { ...upd, priority: 'LOW', metadata: null });
      assert(r.failed.length === 0 && data && !('metadata' in data) && data.priority === 'LOW', JSON.stringify({ data, e: r.errors }));
    });
  }
  await test('B3 release flags are still dropped from a bulk write, so they can be neither set nor cleared', async () => {
    const { data } = await run('COMPLETED', { status: 'COMPLETED', metadata: { programReleasable: false, qualityGate: null, note: 'x' } });
    assert(data.metadata.programReleasable === true && data.metadata.qualityGate.outcome === 'approved' && data.metadata.note === 'x', JSON.stringify(data));
  });
  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
