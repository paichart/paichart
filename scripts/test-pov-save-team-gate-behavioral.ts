#!/usr/bin/env ts-node
/**
 * POV-SAVE-TEAM-ROLE-BYPASS (2026-12-07, owner Q2 a) — behavioural, real database (local dev DB; skipped without DATABASE_URL).
 * The POV editor save applies team fields only for a caller who may manage the team (owner / site admin / PROJECT_MANAGER —
 * canManageTeamMembers). For anyone else the team fields are ignored and the rest of the save proceeds.
 *
 *   T1  a plain member (SALES_ENGINEER) sends { title, teamMembers: [self as PM, a stranger as OWNER], replaceTeamMembers: true }
 *       → 200, title saved, team unchanged (no PM promotion, no new member, no removal).
 *   T2  the POV owner sends a team change → applied.
 *   T3  a plain member's save WITHOUT team fields → 200, the check is not reached.
 * Run: set -a; source .env; set +a; npx ts-node -r tsconfig-paths/register scripts/test-pov-save-team-gate-behavioral.ts
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
const HAVE_DB = !!process.env.DATABASE_URL;
import { NextRequest } from 'next/server';
import { prisma } from '../lib/prisma';
import { updatePoVHandler } from '../lib/pov/handlers/put';

let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }

async function main() {
  console.log('\n🧪 POV editor save — team fields only for a caller who can manage the team (behavioural)\n');
  if (!HAVE_DB) { console.log('  ⏭  no DATABASE_URL — skipped'); return; }
  const owner = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true, email: true, role: true } });
  const users = await prisma.user.findMany({ where: { role: 'USER' }, select: { id: true, email: true, role: true }, take: 2 });
  const country = await prisma.country.findFirst({ select: { id: true } });
  if (!owner || users.length < 2 || !country) { console.log('  ⏭  fixture needs an ADMIN, two USERs and a Country — skipped'); return; }
  const [member, stranger] = users;
  const now = new Date(); const future = new Date(now.getTime() + 30 * 86400000);
  const team = await prisma.team.create({ data: { name: `__test_team_gate_${Date.now()}`, members: { create: [
    { userId: owner.id, role: 'OWNER' }, { userId: member.id, role: 'SALES_ENGINEER' },
  ] } } });
  const pov = await prisma.pOV.create({ data: {
    title: `__test_pov_team_gate_${Date.now()}`, description: 'team gate fixture', ownerId: owner.id, teamId: team.id,
    status: 'PROJECTED', startDate: now, endDate: future, salesTheatre: 'NORTH_AMERICA', countryId: country.id,
  } });
  const teamState = async () => (await prisma.teamMember.findMany({ where: { teamId: team.id }, select: { userId: true, role: true }, orderBy: { userId: 'asc' } }))
    .map(m => `${m.userId}:${m.role}`).join(',');
  const put = async (u: { id: string; email: string; role: string }, body: Record<string, unknown>) => {
    const req = new NextRequest(`http://localhost/api/pov/${pov.id}`, { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const row = await prisma.pOV.findUnique({ where: { id: pov.id }, include: { team: { include: { members: true } } } });
    return updatePoVHandler(req, { params: { povId: pov.id }, user: { userId: u.id, email: u.email, role: u.role }, pov: row }) as any;
  };
  try {
    const before = await teamState();
    await test('T1 a plain member cannot change the team through the save; their other edits still save', async () => {
      const r = await put(member, {
        title: 'renamed by member',
        teamMembers: [{ userId: member.id, role: 'PROJECT_MANAGER' }, { userId: stranger.id, role: 'OWNER' }],
        replaceTeamMembers: true,
      });
      assert(r.status === 200, `status ${r.status}`);
      const p = await prisma.pOV.findUnique({ where: { id: pov.id }, select: { title: true } });
      assert(p?.title === 'renamed by member', `title not saved: ${p?.title}`);
      const after = await teamState();
      assert(after === before, `team changed: ${before} → ${after}`);
    });
    await test('T2 the POV owner can change the team through the save', async () => {
      // As the editor sends it (normalizer.ts: replaceTeamMembers=true on every save). Add-only with an existing member hits a
      // pre-existing duplicate-row error in applyTeamUpdate, unrelated to this gate (filed).
      const r = await put(owner, { teamMembers: [{ userId: member.id, role: 'TECHNICAL_TEAM' }], replaceTeamMembers: true });
      assert(r.status === 200, `status ${r.status}`);
      const after = await teamState();
      assert(after.includes(`${member.id}:TECHNICAL_TEAM`), `owner change not applied: ${after}`);
    });
    await test('T3 a plain member\'s save without team fields is unaffected', async () => {
      const r = await put(member, { description: 'edited by member' });
      assert(r.status === 200, `status ${r.status}`);
      const p = await prisma.pOV.findUnique({ where: { id: pov.id }, select: { description: true } });
      assert(p?.description === 'edited by member', 'description not saved');
    });
  } finally {
    await prisma.pOV.delete({ where: { id: pov.id } }).catch((e) => console.warn('cleanup pov failed', e));
    await prisma.team.delete({ where: { id: team.id } }).catch(() => {});
  }
  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
