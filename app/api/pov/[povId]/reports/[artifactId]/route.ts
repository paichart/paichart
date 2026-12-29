import { NextResponse } from 'next/server';
import { withPOVAccess } from '@/lib/auth/validate-pov-access';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { safeContentDisposition } from '@/lib/utils/sanitize-filename';
import { loadRunReports } from '@/lib/pov/services/run-reports-load';

/** GET /api/pov/[povId]/reports/[artifactId]: one listed report, byte for byte. Serves only what this project's own list names, never any other file. */
export const GET = withPOVAccess(async (request, { pov, params }) => {
  try {
    const report = (await loadRunReports(pov.id)).flatMap((r) => r.reports).find((r) => r.artifactId === params.artifactId);
    const file = report && await prisma.agentArtifact.findUnique({ where: { id: report.artifactId }, select: { content: true } });
    if (!report || !file) return NextResponse.json({ error: { message: 'Report not found', code: 'NOT_FOUND' } }, { status: 404 });
    const headers: Record<string, string> = { 'Content-Type': 'text/markdown; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' };
    if (request.nextUrl.searchParams.get('download') === '1') headers['Content-Disposition'] = safeContentDisposition(report.fileName, 'report.md');
    return new NextResponse(file.content, { headers });
  } catch (err) {
    logger.error({ err, povId: pov.id }, 'run report download failed');
    return NextResponse.json({ error: { message: 'The report could not be read', code: 'INTERNAL_ERROR' } }, { status: 500 });
  }
});
