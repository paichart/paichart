/**
 * Hub compute S5 (HUB-COMPUTE-SERVICE, DESIGN-v0.2 §7.5, owner Q-4): the ONE writer of `configuration.aggregate` — an admin /
 * seed action. No hub tool writes the key (S0-TRACE T-6, pinned in test:hub-aggregate-call §6).
 *
 * v1 opts in ONLY the Detection Showcase enrichment rows, and only while each is an OWNERLESS platform row with no Git pin and
 * no held-file declaration (sec-ops S4 review D-1: an owner could otherwise repoint an opted-in row). Anything else is refused.
 * The flag (HUB_AGGREGATE_ENABLED) is separate: an opted-in row still refuses `aggregate` until the switch-on restart (S6).
 *
 *   npx ts-node -r tsconfig-paths/register scripts/seed-aggregate-opt-in.ts            # DRY RUN: prints what it would change
 *   npx ts-node -r tsconfig-paths/register scripts/seed-aggregate-opt-in.ts --apply    # writes (owner-approved deploys only)
 *   npx ts-node -r tsconfig-paths/register scripts/seed-aggregate-opt-in.ts --revoke --apply
 *
 * Read-only check on production, 2026-12-10: all three rows ACTIVE, ownerless, private, no heldFiles, no aggregate key.
 */
import { PrismaClient } from '@prisma/client';

export const AGGREGATE_OPT_IN_ROWS = Object.freeze(['greynoise-service', 'internetdb-service', 'abuseipdb-service']);

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const revoke = process.argv.includes('--revoke');
  const { gitPinForRow } = require('../lib/mcp/server/config/git-file-source-pin');
  const prisma = new PrismaClient();
  let refused = 0;
  try {
    for (const name of AGGREGATE_OPT_IN_ROWS) {
      const row = await prisma.mCPTool.findUnique({ where: { name } });
      if (!row) { console.log(`✗ ${name}: no such row`); refused++; continue; }
      const cfg = (row.configuration && typeof row.configuration === 'object' && !Array.isArray(row.configuration)) ? row.configuration as Record<string, unknown> : {};
      const why = typeof cfg.ownerId === 'string' && cfg.ownerId ? 'has an owner (opt in only platform rows)'
        : gitPinForRow(row) ? 'is a Git file source'
          : (row as unknown as { heldFiles?: unknown }).heldFiles ? 'declares held files' : null;
      if (why && !revoke) { console.log(`✗ ${name}: refused — the row ${why}`); refused++; continue; }
      const want = !revoke;
      if ((cfg.aggregate === true) === want) { console.log(`= ${name}: already ${want ? 'opted in' : 'not opted in'}`); continue; }
      console.log(`${apply ? '→' : '(dry run)'} ${name}: configuration.aggregate ${want ? 'true' : 'removed'}`);
      if (apply) {
        const next = { ...cfg };
        if (want) next.aggregate = true; else delete next.aggregate;
        await prisma.mCPTool.update({ where: { id: row.id }, data: { configuration: next as object } });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  if (refused) process.exit(1);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
