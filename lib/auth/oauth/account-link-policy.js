/**
 * ONE ACCOUNT, ONE SIGN-IN METHOD (2026-12-28, owner decision). Both sign-in paths (web: oauth-service.ts; MCP: mcp-oauth-validator.js)
 * ask this module what to do when a provider identity is not known yet but its email belongs to an existing account.
 *
 * Until now both paths linked the new identity to that account because the emails matched. A Microsoft tenant's administrator can give
 * any user of that tenant any `mail` value, so an email match proves nothing about who is signing in.
 *
 *   - The account already has a sign-in method (any provider, or another identity at the same one) ⇒ refused. Only a SUPER_ADMIN
 *     changes it, by setting the exact provider identity (`signInMethod` on PUT /api/admin/users), never by matching an email.
 *   - The account has none yet (created by an administrator, or with a password) ⇒ GitHub and Google may link on first sign-in, because
 *     they verify the address with its mailbox. Microsoft may not.
 *
 * The refusal shows the person their own provider identity (the "sign-in reference") to give to the administrator. It names no provider
 * and says nothing else about the existing account.
 */
const PROVIDERS_THAT_VERIFY_EMAIL = Object.freeze(['github', 'google']);

/**
 * @param {{ oauthProvider?: string | null, oauthProviderId?: string | null }} existing
 * @param {string} provider
 * @returns {{ link: true } | { link: false, reason: 'has-sign-in-method' | 'email-not-proof' }}
 */
function decideEmailLink(existing, provider) {
  if (existing.oauthProvider || existing.oauthProviderId) return { link: false, reason: 'has-sign-in-method' };
  if (!PROVIDERS_THAT_VERIFY_EMAIL.includes(provider)) return { link: false, reason: 'email-not-proof' };
  return { link: true };
}

class SignInMethodError extends Error {
  /** `refused` ({ accountId, reason }) is for the platform's own record; it is not in the message. */
  constructor(provider, providerUserId, refused = null) {
    const reference = `${provider}:${providerUserId}`;
    super(`SIGN_IN_METHOD_MISMATCH: an account with this email address already exists and cannot be opened with this sign-in. Sign in the way ` +
      `you did before, or ask your pAIchart super administrator to change it. Sign-in reference to give them: ${reference}`);
    this.name = 'SignInMethodError';
    this.code = 'SIGN_IN_METHOD_MISMATCH';
    this.reference = reference;
    Object.defineProperty(this, 'refused', { value: refused, enumerable: false });
  }
}

/**
 * Is this the refusal above? By code, not instanceof: the class can load twice (webpack bundle and bare Node).
 * @param {unknown} e
 * @returns {e is { code: 'SIGN_IN_METHOD_MISMATCH', reference: string, message: string }}
 */
function isSignInMethodError(e) {
  return !!e && typeof e === 'object' && e.code === 'SIGN_IN_METHOD_MISMATCH' && typeof e.reference === 'string';
}

/**
 * The address to use for a Microsoft account: `userPrincipalName` only. Its domain must be one the tenant has verified; `mail` is free
 * text. A guest's name in a foreign tenant (`#EXT#`) is not an address. Null ⇒ no usable address.
 */
function microsoftEmail(graphUser) {
  const upn = graphUser && typeof graphUser.userPrincipalName === 'string' ? graphUser.userPrincipalName.trim().toLowerCase() : '';
  return upn && !upn.includes('#ext#') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(upn) ? upn : null;
}

/** Google states whether it verified the address; use the address only when it says so (`verified_email`, or `email_verified` in OIDC). */
function googleEmail(googleUser) {
  const ok = googleUser && (googleUser.verified_email === true || googleUser.email_verified === true);
  return ok && typeof googleUser.email === 'string' && googleUser.email ? googleUser.email.trim().toLowerCase() : null;
}

/**
 * Record a refusal on the account it concerns. A SUPER_ADMIN's switch is accepted only for an identity recorded here (AdminUserService),
 * so a reference that somebody typed into a link or a message opens nothing. If it cannot be written, the switch is refused.
 */
const REFUSAL_ACTION = 'SIGN_IN_METHOD_REFUSED';
const REFUSAL_VALID_DAYS = 7;
async function recordSignInRefusal(db, userId, provider, providerUserId, reason, log) {
  try {
    await db.activity.create({ data: { userId, type: 'AUTHENTICATION', action: REFUSAL_ACTION, metadata: { provider, providerUserId, reason, timestamp: new Date().toISOString() } } });
  } catch (err) {
    // The person still sees the refusal; the switch will answer that none is recorded.
    if (log) log.error({ err, userId, provider }, 'Sign-in refusal could not be recorded');
  }
}
async function hasRecordedRefusal(db, userId, provider, providerUserId) {
  // Filtered in the query, so a flood of other refusals cannot hide this one.
  const row = await db.activity.findFirst({
    where: { userId, action: REFUSAL_ACTION, createdAt: { gt: new Date(Date.now() - REFUSAL_VALID_DAYS * 24 * 60 * 60 * 1000) },
      AND: [{ metadata: { path: ['provider'], equals: provider } }, { metadata: { path: ['providerUserId'], equals: providerUserId } }] },
    select: { id: true },
  });
  return !!row;
}

module.exports = { PROVIDERS_THAT_VERIFY_EMAIL, decideEmailLink, SignInMethodError, isSignInMethodError, microsoftEmail, googleEmail,
  recordSignInRefusal, hasRecordedRefusal, REFUSAL_VALID_DAYS };
