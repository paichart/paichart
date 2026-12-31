import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/auth/get-auth-user';
import { buildPOVAccessFilter } from '@/lib/pov/auth/pov-access-filter';
import { ApiKeyService } from '@/lib/services/apiKeyService';
import { isSet } from '@/lib/get-started/guides';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';

/** The finished run we like to show first (owner, 2026-12-31). Where it does not exist, the newest released demo project is shown instead. */
const FAVOURITE = 'Core Switch Telemetry Expansion';

/** GET /api/get-started: what the Get started panel needs: is an assistant connected, is there a key, and a finished run this user may open. */
export async function GET(request: NextRequest) {
  try {
    const user = await getAuthUser(request);
    if (!user) return NextResponse.json({ error: { message: 'Unauthorized', code: 'UNAUTHORIZED' } }, { status: 401 });
    const released = { AND: [buildPOVAccessFilter(user), { metadata: { path: ['isDemo'], equals: true } }, { tasks: { some: { metadata: { path: ['programReleasable'], equals: true } } } }] };
    const pick = (title?: string) => prisma.pOV.findFirst({ where: title ? { AND: [released, { title }] } : released, orderBy: { createdAt: 'desc' }, select: { id: true, title: true } });
    const [key, signIns, favourite, newest] = await Promise.all([
      ApiKeyService.getUserApiKey(user.userId),
      prisma.refreshToken.count({ where: { userId: user.userId, provider: 'mcp', expiresAt: { gt: new Date() } } }),
      pick(FAVOURITE), pick(),
    ]);
    const hasKey = !!key && ApiKeyService.getApiKeyStatus(key) === 'active';
    // Whether assistants can sign people in here. Yes or no only, never a value.
    const env = process.env;
    const state = isSet(env.OAUTH_STATE_SECRET);
    const signIn = { github: state && isSet(env.MCP_CLI_GITHUB_CLIENT_ID) && isSet(env.MCP_CLI_GITHUB_CLIENT_SECRET), microsoft: state && isSet(env.MICROSOFT_CLIENT_ID) && isSet(env.MICROSOFT_CLIENT_SECRET) };
    return NextResponse.json({ data: { signIn, hasKey, connected: hasKey || signIns > 0, example: favourite ?? newest } }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    logger.error({ err }, 'get started failed');
    return NextResponse.json({ error: { message: 'Could not be read', code: 'INTERNAL_ERROR' } }, { status: 500 });
  }
}
