// Email lookup for user access tokens (OneX Agent module 06, PLAN.md L4).
//
// Cognito access tokens carry no email claim. In this user pool the username
// is the user's sub (a UUID), so a ticket created with such a token would be
// recorded as a UUID. For tokens of the OneX user connector (AgentCore
// Gateway calling the API with the signed-in user's own token) the router
// resolves the email with AdminGetUser. The username comes from a token that
// API Gateway has already verified, never from the request body.
//
// Results are cached per Lambda instance for a short time, so one prompt that
// makes several tool calls costs one Cognito call. Lookups that fail are not
// cached.

export const EMAIL_CACHE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CACHE_MAX_ENTRIES = 500;

function emailAttribute(user) {
  const attributes = Array.isArray(user?.UserAttributes) ? user.UserAttributes : [];
  const email = attributes.find((attribute) => attribute?.Name === 'email')?.Value;
  return typeof email === 'string' && email.length > 0 ? email : null;
}

export function createEmailLookup({
  adminGetUser,
  userPoolId,
  ttlMs = EMAIL_CACHE_TTL_MS,
  maxEntries = EMAIL_CACHE_MAX_ENTRIES,
  now = () => Date.now()
}) {
  const cache = new Map();

  return async function lookupEmail(username) {
    if (typeof username !== 'string' || username.length === 0) return null;
    if (typeof userPoolId !== 'string' || userPoolId.length === 0) return null;

    const cached = cache.get(username);
    if (cached && cached.expiresAt > now()) return cached.email;

    const email = emailAttribute(await adminGetUser({ UserPoolId: userPoolId, Username: username }));
    if (email !== null) {
      if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
      cache.set(username, { email, expiresAt: now() + ttlMs });
    }
    return email;
  };
}
