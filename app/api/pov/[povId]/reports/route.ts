import { NextResponse } from 'next/server';
import { withPOVAccess } from '@/lib/auth/validate-pov-access';
import { logger } from '@/lib/logger';
import { loadRunReports } from '@/lib/pov/services/run-reports-load';

/** GET /api/pov/[povId]/reports: which files of each run a person needs, and whether they may be used. For anyone who may see the project. */
export const GET = withPOVAccess(async (_request, { pov }) => {
  try {
    const demo = (pov.metadata as Record<string, unknown> | null)?.isDemo === true;
    const runs = await loadRunReports(pov.id);
    return NextResponse.json({ data: demo ? runs.map((r) => ({ ...r, demo })) : runs }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    logger.error({ err, povId: pov.id }, 'run reports failed');
    return NextResponse.json({ error: { message: 'The reports could not be listed', code: 'INTERNAL_ERROR' } }, { status: 500 });
  }
});
