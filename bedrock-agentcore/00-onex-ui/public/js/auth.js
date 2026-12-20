// Ticket App sign-in for the OneX UI (module 06): OAuth 2.0 authorization
// code flow with PKCE against the Ticket App's Cognito user pool, app client
// onex-ui (public, no secret).
//
//   1. signIn()        redirect to <cognitoDomain>/oauth2/authorize with a
//                      PKCE challenge and a random state
//   2. Cognito         redirects back to <origin>/?code=...&state=...
//   3. completeSignIn  checks the state, exchanges the code (+ verifier) at
//                      /oauth2/token, keeps the tokens in sessionStorage
//   4. getTokens()     returns valid tokens, refreshing them when needed
//
// Tokens live in sessionStorage: only this tab, gone when it closes, and kept
// across the same-tab redirect of "Kết nối Ticket App". The UI reads the ID
// token's email for display only; the agent verifies both tokens.

export const AUTH_KEY = 'onex.auth.v1';
export const PKCE_KEY = 'onex.pkce.v1';
export const SCOPES = 'openid email profile';
export const PENDING_MAX_AGE_MS = 10 * 60 * 1000;
const REFRESH_MARGIN_MS = 60 * 1000;

export class AuthError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

export function base64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomString(cryptoImpl = globalThis.crypto, bytes = 32) {
  return base64url(cryptoImpl.getRandomValues(new Uint8Array(bytes)));
}

export async function pkceChallenge(verifier, cryptoImpl = globalThis.crypto) {
  const digest = await cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export function redirectUri(origin) {
  return `${origin}/`;
}

// Claims of a JWT for display. Not verified: the agent verifies the tokens.
export function decodeClaims(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = new TextDecoder().decode(Uint8Array.from(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')), (c) => c.charCodeAt(0)));
    const claims = JSON.parse(json);
    return claims && typeof claims === 'object' ? claims : {};
  } catch {
    return {};
  }
}

function read(storage, key) {
  try {
    const value = JSON.parse(storage?.getItem(key) ?? 'null');
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  if (value === null) storage?.removeItem(key);
  else storage?.setItem(key, JSON.stringify(value));
}

// Step 1: returns the authorize URL; the caller navigates to it.
export async function signInUrl(config, origin, storage, now = Date.now(), cryptoImpl = globalThis.crypto) {
  const verifier = randomString(cryptoImpl, 48);
  const state = randomString(cryptoImpl, 24);
  write(storage, PKCE_KEY, { verifier, state, createdAt: now, clientId: config.cognitoClientId });
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.cognitoClientId,
    redirect_uri: redirectUri(origin),
    scope: SCOPES,
    state,
    code_challenge: await pkceChallenge(verifier, cryptoImpl),
    code_challenge_method: 'S256'
  });
  return `${config.cognitoDomain}/oauth2/authorize?${params}`;
}

function storeTokens(storage, body, now, previous = {}) {
  if (typeof body?.access_token !== 'string' || typeof body?.id_token !== 'string') {
    throw new AuthError('TOKEN_RESPONSE_INVALID');
  }
  const tokens = {
    accessToken: body.access_token,
    idToken: body.id_token,
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : previous.refreshToken ?? '',
    expiresAt: now + Math.max(0, Number(body.expires_in) || 0) * 1000
  };
  write(storage, AUTH_KEY, tokens);
  return tokens;
}

async function tokenRequest(fetchImpl, config, form) {
  let response;
  try {
    response = await fetchImpl(`${config.cognitoDomain}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString()
    });
  } catch (error) {
    throw new AuthError('NETWORK', error?.message);
  }
  let body = {};
  try { body = await response.json(); } catch { body = {}; }
  if (!response.ok) throw new AuthError(typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
  return body;
}

// Step 3: url is location.href. Returns tokens, or null if this is not a sign-in callback.
export async function completeSignIn(fetchImpl, config, url, storage, now = Date.now()) {
  const params = new URL(url).searchParams;
  const code = params.get('code');
  const state = params.get('state');
  const error = params.get('error');
  if (!code && !error) return null;
  const pending = read(storage, PKCE_KEY);
  write(storage, PKCE_KEY, null); // one use only
  if (error) throw new AuthError('SIGN_IN_DENIED', error);
  if (!pending || !state || pending.state !== state || pending.clientId !== config.cognitoClientId) {
    throw new AuthError('STATE_MISMATCH');
  }
  if (now - pending.createdAt > PENDING_MAX_AGE_MS) throw new AuthError('SIGN_IN_EXPIRED');
  const body = await tokenRequest(fetchImpl, config, {
    grant_type: 'authorization_code',
    client_id: config.cognitoClientId,
    code,
    redirect_uri: redirectUri(new URL(url).origin),
    code_verifier: pending.verifier
  });
  return storeTokens(storage, body, now);
}

// Step 4: valid tokens, refreshed when close to expiry; null when signed out.
export async function getTokens(fetchImpl, config, storage, now = Date.now()) {
  const tokens = read(storage, AUTH_KEY);
  if (!tokens?.accessToken || !tokens?.idToken) return null;
  if (now < tokens.expiresAt - REFRESH_MARGIN_MS) return tokens;
  if (!tokens.refreshToken) { write(storage, AUTH_KEY, null); return null; }
  try {
    const body = await tokenRequest(fetchImpl, config, {
      grant_type: 'refresh_token', client_id: config.cognitoClientId, refresh_token: tokens.refreshToken
    });
    return storeTokens(storage, body, now, tokens);
  } catch (error) {
    if (error.code === 'NETWORK') throw error;
    write(storage, AUTH_KEY, null); // refresh token expired or revoked: sign in again
    return null;
  }
}

export function currentUser(storage) {
  const tokens = read(storage, AUTH_KEY);
  if (!tokens?.idToken) return null;
  const claims = decodeClaims(tokens.idToken);
  return typeof claims.sub === 'string' ? { sub: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' } : null;
}

// Clears the tokens and returns the Cognito logout URL (ends the managed login session too).
export function signOutUrl(config, origin, storage) {
  write(storage, AUTH_KEY, null);
  write(storage, PKCE_KEY, null);
  const params = new URLSearchParams({ client_id: config.cognitoClientId, logout_uri: redirectUri(origin) });
  return `${config.cognitoDomain}/logout?${params}`;
}
