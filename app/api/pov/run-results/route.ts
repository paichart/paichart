import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/auth/get-auth-user';
import { buildPOVAccessFilter } from '@/lib/pov/auth/pov-access-filter';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { loadRunResults } from '@/lib/pov/services/run-reports-load';

const MAX_IDS = 100;   // the most projects one page of the list holds

/** GET /api/pov/run-results?ids=a,b: how the runs of these projects ended, for the page of the list on screen. A project this user may not see is left out. */
export async function GET(request: NextRequest) {
  try {
    const user = await getAuthUser(request);
    if (!user) return NextResponse.json({ error: { message: 'Unauthorized', code: 'UNAUTHORIZED' } }, { status: 401 });
    const ids = [...new Set((request.nextUrl.searchParams.get('ids') ?? '').split(',').filter(Boolean))];
    if (ids.length > MAX_IDS || ids.some((id) => !/^[a-z0-9]{10,40}$/.test(id))) return NextResponse.json({ error: { message: `Give at most ${MAX_IDS} project ids`, code: 'INVALID_REQUEST' } }, { status: 400 });
    const povs = ids.length ? await prisma.pOV.findMany({ where: { AND: [buildPOVAccessFilter(user), { id: { in: ids } }] }, select: { id: true }, take: MAX_IDS }) : [];
    const results = await loadRunResults(povs.map((p) => p.id));
    const data = Object.fromEntries([...results].filter(([, runs]) => runs.length).map(([povId, runs]) => [povId, { state: runs[0].state, isProgram: runs[0].isProgram, runs: runs.length, good: runs.filter((r) => r.state === 'released' || r.state === 'approved').length }]));
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    logger.error({ err }, 'run results failed');
    return NextResponse.json({ error: { message: 'The results could not be read', code: 'INTERNAL_ERROR' } }, { status: 500 });
  }
}
