#!/usr/bin/env ts-node
/**
 * SIGN-IN HARDENING (2026-12-28): one account, one sign-in method; tokens only for this server; anonymous registration proves nothing;
 * a disabled account's key and token stop at once. No database: Prisma and the network are stubbed.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://stub:stub@localhost:5432/stub?sslmode=disable';
import * as fs from 'fs';
import * as path from 'path';
let passed = 0; const failed: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed.push(name); console.log(`  ❌ ${name}\n     ${(e as Error).message}`); }
}
function assert(c: unknown, m: string) { if (!c) throw new Error(m); }
const ROOT = path.join(__dirname, '..');
const code = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/* eslint-disable @typescript-eslint/no-var-requires */
const policy = require('../lib/auth/oauth/account-link-policy');
const base = require('../lib/auth/public-base-url');
const { prisma } = require('../lib/prisma');

const GITHUB_ADMIN = { id: 'u-admin', email: 'boss@corp.example', role: 'ADMIN', status: 'ACTIVE', name: 'Boss', oauthProvider: 'github', oauthProviderId: '42', avatarUrl: null };
const NO_METHOD = { ...GITHUB_ADMIN, id: 'u-new', oauthProvider: null, oauthProviderId: null };

(async () => {
  console.log('\n🧪 Sign-in hardening\n');

  await test('S1 decision: an account with a method is never linked; one without links only from GitHub or Google', () => {
    for (const p of ['github', 'google', 'microsoft']) assert(policy.decideEmailLink(GITHUB_ADMIN, p).link === false, `has a method, ${p}`);
    assert(policy.decideEmailLink({ oauthProvider: null, oauthProviderId: 'x' }, 'github').link === false, 'half-set method');
    assert(policy.decideEmailLink(NO_METHOD, 'github').link && policy.decideEmailLink(NO_METHOD, 'google').link, 'verified providers');
    for (const p of ['microsoft', 'unknown', '', undefined]) assert(policy.decideEmailLink(NO_METHOD, p).link === false, `unverified: ${p}`);
  });

  await test('S2 a Microsoft address is userPrincipalName only, lower-cased; `mail` and guest names are never used', () => {
    assert(policy.microsoftEmail({ mail: 'boss@corp.example', userPrincipalName: 'Eve@Evil.example' }) === 'eve@evil.example', 'upn wins');
    for (const u of [{ mail: 'boss@corp.example' }, { mail: 'a@b.c', userPrincipalName: '' }, { userPrincipalName: 'boss_corp.example#EXT#@evil.example' }, { userPrincipalName: 'x' }, null])
      assert(policy.microsoftEmail(u) === null, JSON.stringify(u));
  });

  // Both real sign-in paths, with an attacker whose address matches an administrator's.
  const refusals: any[] = [];
  const activity = { create: async (a: any) => { refusals.push(a.data); return a.data; } };
  const stub = (byProvider: any, byEmail: any) => {
    const writes: string[] = [];
    const user = {
      findFirst: async () => byProvider,
      findUnique: async (a: any) => (a.where.email ? (byEmail && a.where.email === byEmail.email ? byEmail : null) : byProvider ?? byEmail),
      update: async (a: any) => { writes.push(`update:${a.where.id}`); return { ...(byProvider ?? byEmail), ...a.data }; },
      create: async (a: any) => { writes.push('create'); return { id: 'created', ...a.data }; },
      count: async () => 0,
    };
    return { user, writes };
  };
  const web = async (byProvider: any, byEmail: any, provider: string, email: string) => {
    const { EnterpriseOAuthService } = require('../lib/auth/oauth/oauth-service');
    const s = stub(byProvider, byEmail); const saved = { ...prisma.user };
    const keep: any = {}; for (const k of Object.keys(s.user)) { keep[k] = prisma.user[k]; prisma.user[k] = (s.user as any)[k]; } void saved; const keepAct = prisma.activity.create; prisma.activity.create = activity.create;
    let error: any = null;
    try { await (EnterpriseOAuthService.prototype as any).createOrUpdateUser.call({ cleanupExpiredTokens() {} }, { id: '7', email, name: 'x', provider, providerUserId: '7', roles: [] }, { accessToken: 't', expiresAt: new Date() }); }
    catch (e) { error = e; } finally { for (const k of Object.keys(keep)) prisma.user[k] = keep[k]; prisma.activity.create = keepAct; }
    return { error, writes: s.writes };
  };
  const mod = require('../lib/auth/oauth/mcp-oauth-validator');
  const Validator = mod.MCPOAuthValidator || mod.default || mod;
  const mcp = async (byProvider: any, byEmail: any, provider: string, email: string) => {
    const s = stub(byProvider, byEmail); const v: any = Object.create(Validator.prototype);
    v.logger = { info() {}, warn() {}, error() {}, debug() {} }; v.cleanupTemporarySession = () => {};
    v.prisma = { activity, $connect: async () => {}, $transaction: async (f: any) => f({ user: s.user }) };
    let error: any = null; try { await v.findOrCreateUser({ id: '7', email, name: 'x' }, provider); } catch (e) { error = e; }
    return { error, writes: s.writes };
  };

  for (const [name, run] of [['web', web], ['mcp', mcp]] as const) {
    await test(`S3 ${name}: a matching email never opens an account that has a sign-in method, from any provider`, async () => {
      for (const p of ['microsoft', 'google', 'github']) {
        const r = await run(null, GITHUB_ADMIN, p, GITHUB_ADMIN.email);
        assert(r.error?.code === 'SIGN_IN_METHOD_MISMATCH' && r.writes.length === 0, `${p}: ${r.error?.message} ${r.writes}`);
        const seen = refusals[refusals.length - 1]; assert(seen?.userId === 'u-admin' && seen.metadata.provider === p && seen.metadata.providerUserId === '7', 'refusal recorded on the account');
        assert(r.error.reference === `${p}:7` && !/github:42|Boss|ADMIN/.test(r.error.message), r.error.message);
      }
    });
    await test(`S4 ${name}: Microsoft does not claim an account that has no method yet; GitHub does`, async () => {
      const ms = await run(null, NO_METHOD, 'microsoft', NO_METHOD.email); assert(ms.error?.code === 'SIGN_IN_METHOD_MISMATCH' && !ms.writes.length, String(ms.error));
      const gh = await run(null, NO_METHOD, 'github', NO_METHOD.email); assert(!gh.error && gh.writes.join() === 'update:u-new', `${gh.error} ${gh.writes}`);
    });
    await test(`S5 ${name}: a known identity still signs in, and a new person still gets a new account`, async () => {
      const ms = { ...GITHUB_ADMIN, id: 'u-ms', oauthProvider: 'microsoft', oauthProviderId: '7' };
      const known = await run(ms, null, 'microsoft', ms.email); assert(!known.error && known.writes.join() === 'update:u-ms', `${known.error} ${known.writes}`);
      const fresh = await run(null, null, 'microsoft', 'new@corp.example'); assert(!fresh.error && fresh.writes.join() === 'create', `${fresh.error} ${fresh.writes}`);
    });
  }

  for (const [name, run] of [['web', web], ['mcp', mcp]] as const) {
    await test(`S5b ${name}: a SUSPENDED or INACTIVE account does not sign in`, async () => {
      for (const status of ['SUSPENDED', 'INACTIVE']) {
        const r = await run({ ...GITHUB_ADMIN, oauthProviderId: '7', status }, null, 'github', GITHUB_ADMIN.email);
        assert(/ACCOUNT_NOT_ACTIVE/.test(r.error?.message), `${status}: ${r.error?.message}`);
        if (name === 'web') assert(r.writes.length === 0, `touched: ${r.writes}`);
      }
    });
    await test(`S5c ${name}: a known Microsoft identity signs in without a usable address; an unknown one gets no account`, async () => {
      const ms = { ...GITHUB_ADMIN, id: 'u-ms', oauthProvider: 'microsoft', oauthProviderId: '7' };
      const known = await run(ms, null, 'microsoft', null as any); assert(!known.error, String(known.error));
      const fresh = await run(null, null, 'microsoft', null as any); assert(fresh.error && !fresh.writes.length, `${fresh.error} ${fresh.writes}`);
    });
  }
  await test('S5d Google addresses count only when Google verified them; the MCP path compares addresses in one letter case', async () => {
    assert(policy.googleEmail({ email: 'A@b.example', verified_email: true }) === 'a@b.example' && policy.googleEmail({ email: 'a@b.example', email_verified: true }), 'verified');
    for (const g of [{ email: 'a@b.example' }, { email: 'a@b.example', verified_email: false }, { email: 'a@b.example', verified_email: 'true' }, null]) assert(policy.googleEmail(g) === null, JSON.stringify(g));
    const r = await mcp(null, GITHUB_ADMIN, 'google', 'BOSS@Corp.example'); assert(r.error?.code === 'SIGN_IN_METHOD_MISMATCH', String(r.error));
  });
  await test('S5e web: the real callback shows its own page for a refusal', async () => {
    const { NextRequest } = require('next/server'); const route = require('../app/api/auth/oauth/callback/[provider]/route');
    const svc = require('../lib/auth/oauth/oauth-service'); const proto = svc.EnterpriseOAuthService.prototype; const keep = proto.handleOAuthCallback;
    // The inner function must let the refusal out …
    const inner = keep.toString(); assert(/isSignInMethodError/.test(inner), 'handleOAuthCallback rethrows it');
    // … and the route must turn it into the right page.
    proto.handleOAuthCallback = async () => { throw new policy.SignInMethodError('microsoft', '7'); };
    try {
      const res = await route.GET(new NextRequest('http://localhost/api/auth/oauth/callback/microsoft?code=c&state=s'), { params: { provider: 'microsoft' } });
      const to = new URL(res.headers.get('location')); assert(to.searchParams.get('error') === 'sign_in_method_mismatch' && /microsoft:7/.test(to.searchParams.get('details') || ''), String(to));
    } finally { proto.handleOAuthCallback = keep; }
  });

  await test('S6 mcp: the refusal reaches the callback (verifyOAuthToken rethrows it; other errors still try the next provider)', async () => {
    const v: any = Object.create(Validator.prototype); v.logger = { info() {}, warn() {}, error() {}, debug() {} };
    v.verifyGitHubToken = async () => { throw new Error('nope'); }; v.verifyGoogleToken = async () => null;
    v.verifyMicrosoftToken = async () => { throw new policy.SignInMethodError('microsoft', '7'); };
    let e: any = null; try { await v.verifyOAuthToken('t'); } catch (x) { e = x; }
    assert(e?.code === 'SIGN_IN_METHOD_MISMATCH', String(e));
    const src = code('lib/auth/oauth/mcp-oauth-validator.js');
    assert((src.match(/if \(isSignInMethodError\(error\)\) throw error;/g) || []).length === 4, 'three providers and the loop');
    assert(/isSignInMethodError\(error\)/.test(code('lib/mcp/server/routes/oauth-flow-routes.ts')) && /sign_in_method_mismatch/.test(code('app/api/auth/oauth/callback/[provider]/route.ts')), 'both callbacks explain it');
  });

  await test('S7 token audience: this server only', () => {
    const f = base.resolveRequestedResource; const front = base.MCP_FRONTDOOR_AUDIENCE;
    for (const v of [undefined, null, '', front, `${front}/`]) assert(f(v) === front, `front door: ${v}`);
    assert(f(base.API_AUDIENCE) === base.API_AUDIENCE, 'the API audience stays');
    for (const v of [`${front}/servicenow`, `${front}/snowflake-service`, 'https://evil.example', base.PUBLIC_BASE_URL, `${front}//`, [front], { a: 1 }, front.toUpperCase()]) assert(f(v) === null, `refused: ${JSON.stringify(v)}`);
  });

  await test('S8 every authorize leg and the mint use it, and refuse with invalid_target (source)', () => {
    const flow = code('lib/mcp/server/routes/oauth-flow-routes.ts'); const ms = code('mcp-server-http-clean.js');
    assert(/resolveRequestedResource\(req\.query\.resource\)/.test(flow) && /resolveRequestedResource\(storedAudience\)/.test(flow), 'github leg and mint');
    assert(/resolveRequestedResource\(resource\)/.test(ms) && /requestedResource: checkedResource,/.test(ms), 'microsoft leg');
    assert(!/requestedResource:\s*resource\b/.test(flow + ms), 'no unchecked leg');
    assert(flow.includes("'invalid_target'") && ms.includes("'invalid_target'"), 'refusal code');
  });

  await test('S9 registration: the anonymous route cannot create a verified account or set a provider', () => {
    const src = code('app/api/auth/register/route.ts');
    const insert = src.slice(src.indexOf('tx.user.create('), src.indexOf('select:', src.indexOf('tx.user.create(')));
    assert(insert.length > 50 && !/oauth/i.test(insert) && !/oauthData|isOAuthRegistration/.test(src), 'provider details are never written');
    assert(/isVerified: false/.test(src) && !/isVerified: true[,\s]*\n\s*verifiedAt/.test(src) && /if \(!mailProviderConfigured\(\)\)/.test(src), 'always unverified, always needs mail');
  });

  await test('S10 an API key works only for an ACTIVE account', async () => {
    const { ApiKeyService } = require('../lib/services/apiKeyService'); const keep = prisma.user.findUnique;
    try {
      for (const status of ['SUSPENDED', 'INACTIVE']) {
        prisma.user.findUnique = async () => ({ id: 'u', role: 'USER', status, settings: { settings: { apiKey: { jti: 'j' } } } });
        let e: any = null; try { await ApiKeyService.enforceActiveApiKey('u', 'j'); } catch (x) { e = x; }
        assert(/inactive or deleted/.test(e?.message), `${status}: ${e?.message}`);
      }
    } finally { prisma.user.findUnique = keep; }
    // Access tokens: tested against the real middleware in test-auth-manager.ts (suspended, inactive, deleted; both headers).
  });

  await test('S11 switching the sign-in: SUPER_ADMIN only, exact identity, never one that opens another account', async () => {
    const { UpdateUserSchema } = require('../lib/validation/admin-user-validation');
    assert(UpdateUserSchema.safeParse({ signInMethod: { provider: 'microsoft', providerUserId: 'a1b2-c3' } }).success, 'valid');
    for (const m of [{ provider: 'microsoft' }, { provider: 'x', providerUserId: '1' }, { provider: 'github', providerUserId: 'a@b.c' }, { provider: 'github', providerUserId: '1', email: 'x' }])
      assert(!UpdateUserSchema.safeParse({ signInMethod: m }).success, JSON.stringify(m));
    const { AdminUserService } = require('../lib/admin/services/user'); const { updateUserHandler } = require('../lib/admin/handlers/user');
    const { NextRequest } = require('next/server');
    const keep = { get: AdminUserService.getUserById, upd: AdminUserService.updateUser, sim: AdminUserService.getSignInMethod, tx: prisma.$transaction }; let calls = 0;
    AdminUserService.getSignInMethod = async () => ({ provider: 'github', providerUserId: '1' }); AdminUserService.getUserById = async () => ({ id: 'u', role: 'USER', email: 'u@x' }); AdminUserService.updateUser = async () => { calls++; return { id: 'u', role: 'USER', email: 'u@x' }; };
    const call = (role: string) => updateUserHandler(new NextRequest('http://localhost/api/admin/users?userId=u', { method: 'PUT', body: JSON.stringify({ signInMethod: { provider: 'microsoft', providerUserId: '7' } }) }), { params: {} }, { userId: 'me', role } as any);
    try {
      const a = await call('ADMIN'); assert(a.error?.code === 'FORBIDDEN' && calls === 0, `ADMIN: ${JSON.stringify(a)}`);
      const s = await call('SUPER_ADMIN'); assert(!s.error && calls === 1, `SUPER_ADMIN: ${JSON.stringify(s)}`);
      AdminUserService.updateUser = keep.upd; const log: string[] = [];
      const { ApiKeyService } = require('../lib/services/apiKeyService'); let seenRows: any[] = [];
      const tx = (holder: any) => { prisma.$transaction = async (f: any) => f({ activity: { findFirst: async (q: any) => { const [p, i] = q.where.AND.map((x: any) => x.metadata.equals); return seenRows.find((r) => r.metadata.provider === p && r.metadata.providerUserId === i) ?? null; } }, user: { findFirst: async () => holder, update: async (q: any) => { log.push(JSON.stringify(q.data)); throw new Error('STOP'); } }, refreshToken: { deleteMany: async () => ({ count: 0 }) } }); };
      tx({ id: 'other' }); let e: any = null; try { await AdminUserService.updateUser('u', { signInMethod: { provider: 'microsoft', providerUserId: '7' } }); } catch (x) { e = x; }
      assert(/SIGN_IN_METHOD_IN_USE/.test(e?.message) && !log.length, String(e));
      tx(null); e = null; seenRows = [{ metadata: { provider: 'microsoft', providerUserId: '8' } }];
      try { await AdminUserService.updateUser('u', { signInMethod: { provider: 'microsoft', providerUserId: '7' } }); } catch (x) { e = x; }
      assert(/SIGN_IN_METHOD_NOT_SEEN/.test(e?.message) && !log.length, `an identity nobody tried: ${e}`);
      seenRows = [{ metadata: { provider: 'microsoft', providerUserId: '7' } }]; void ApiKeyService;
      try { await AdminUserService.updateUser('u', { signInMethod: { provider: 'microsoft', providerUserId: '7' } }); } catch { /* STOP */ }
      assert(/"oauthProvider":"microsoft","oauthProviderId":"7","password":null/.test(log[0] || ''), log[0]);
      assert(/if \(data\.signInMethod\) await ApiKeyService\.revokeApiKeyIn\(tx, userId\)/.test(code('lib/admin/services/user.ts')), 'the old API key ends too');
    } finally { AdminUserService.getUserById = keep.get; AdminUserService.getSignInMethod = keep.sim; AdminUserService.updateUser = keep.upd; prisma.$transaction = keep.tx; }
  });

  await test('S12 an API key for somebody else: SUPER_ADMIN only; your own as before', async () => {
    const route = code('app/api/admin/users/[userId]/api-key/route.ts');
    const post = route.slice(route.indexOf('const generateApiKeyHandler'), route.indexOf('const revokeApiKeyHandler'));
    const gate = post.indexOf("if (!isOwnKey && user.role !== 'SUPER_ADMIN')"); assert(gate > 0 && gate < post.indexOf('ApiKeyService.generateApiKey('), 'checked before the key is made');
    assert(/!isOwnKey && user\.role !== 'SUPER_ADMIN' && \(targetUser\.role === 'ADMIN'/.test(route), 'revoking an administrator\'s key');
  });

  await test('S13 a stored audience for another service cannot renew itself; a disabled web session cannot either (source)', () => {
    const flow = code('lib/mcp/server/routes/oauth-flow-routes.ts');
    assert(/resolveRequestedResource\(refreshData\.audience\)/.test(flow) && !/audience: refreshData\.audience,/.test(flow) && (flow.match(/audience: refreshAudience,/g) || []).length === 2, 'refresh grant');
    const web = code('app/api/auth/refresh/route.ts'); const i = web.indexOf("user.status !== 'ACTIVE'"); assert(i > 0 && i < web.indexOf('signAccessToken(tokenPayload)'), 'web refresh, before any token');
  });

  await test('S14 registration never deletes an account somebody uses, or an administrator', async () => {
    const { NextRequest } = require('next/server'); const keep = { f: prisma.user.findUnique, d: prisma.user.deleteMany, tx: prisma.$transaction, k: process.env.BREVO_API_KEY };
    const { POST } = require('../app/api/auth/register/route'); let deleted = 0;
    prisma.user.deleteMany = async () => { deleted++; return { count: 1 }; }; prisma.$transaction = async () => { throw new Error('STOP'); }; process.env.BREVO_API_KEY = 'test';
    const reg = async (row: any, n: number) => { prisma.user.findUnique = async () => ({ id: 'x', isVerified: false, oauthProvider: null, lastLoginAt: null, role: 'DEMO_USER', verificationToken: 'tok', ...row });
      return (await POST(new NextRequest('http://localhost/api/auth/register', { method: 'POST', headers: { 'x-forwarded-for': `10.9.8.${n}`, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'v@corp.example', name: 'V' }) }))).status; };
    try {
      let n = 1; for (const row of [{ oauthProvider: 'github' }, { lastLoginAt: new Date() }, { role: 'SUPER_ADMIN' }, { verificationToken: null }]) { const st = await reg(row, n++); assert(st === 400 && deleted === 0, `${JSON.stringify(row)}: ${st}, deleted ${deleted}`); }
      const st = await reg({}, n); assert(deleted === 1, `an abandoned registration is still replaced: ${st}, deleted ${deleted}`);
    } finally { prisma.user.findUnique = keep.f; prisma.user.deleteMany = keep.d; prisma.$transaction = keep.tx; if (keep.k === undefined) delete process.env.BREVO_API_KEY; else process.env.BREVO_API_KEY = keep.k; }
  });

  console.log(`\n📊 Results: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
