import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import test from 'node:test';
import {
  AUTH_KEY, PKCE_KEY, completeSignIn, currentUser, decodeClaims, getTokens, pkceChallenge, signInUrl, signOutUrl
} from '../public/js/auth.js';

class MemoryStorage {
  constructor(init = {}) { this.data = { ...init }; }
  getItem(key) { return Object.hasOwn(this.data, key) ? this.data[key] : null; }
  setItem(key, value) { this.data[key] = String(value); }
  removeItem(key) { delete this.data[key]; }
}

const CONFIG = {
  region: 'ap-southeast-1', runtimeArn: 'http://localhost:8080',
  cognitoDomain: 'https://ticket-demo-123456789012.auth.ap-southeast-1.amazoncognito.com',
  cognitoClientId: '1234567890abcdefghijklmnop'
};
const ORIGIN = 'https://onex.viet.vn';
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims) => `${b64({ alg: 'RS256' })}.${b64(claims)}.sig`;
const ID_TOKEN = jwt({ sub: 'd93a453c-9041-708f-b0d0-e839d14fe55e', email: 'hello@viet.vn', 'cognito:username': 'x' });

function tokenFetch(status, body, calls = []) {
  return async (url, init) => { calls.push({ url, init }); return { ok: status === 200, status, json: async () => body }; };
}

test('PKCE challenge is base64url(SHA-256(verifier)) (RFC 7636 example)', async () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  assert.equal(await pkceChallenge(verifier, webcrypto), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(await pkceChallenge('abc', webcrypto), createHash('sha256').update('abc').digest('base64url'));
});

test('sign-in URL uses code + S256 + state and remembers the verifier', async () => {
  const storage = new MemoryStorage();
  const url = new URL(await signInUrl(CONFIG, ORIGIN, storage, 1000, webcrypto));
  assert.equal(url.origin + url.pathname, `${CONFIG.cognitoDomain}/oauth2/authorize`);
  const p = url.searchParams;
  assert.equal(p.get('response_type'), 'code');
  assert.equal(p.get('client_id'), CONFIG.cognitoClientId);
  assert.equal(p.get('redirect_uri'), 'https://onex.viet.vn/');
  assert.equal(p.get('code_challenge_method'), 'S256');
  assert.equal(p.get('scope'), 'openid email profile');
  const pending = JSON.parse(storage.getItem(PKCE_KEY));
  assert.equal(pending.state, p.get('state'));
  assert.equal(await pkceChallenge(pending.verifier, webcrypto), p.get('code_challenge'));
  assert.ok(pending.verifier.length >= 43);
});

test('callback exchanges the code once and stores the tokens', async () => {
  const storage = new MemoryStorage();
  await signInUrl(CONFIG, ORIGIN, storage, 1000, webcrypto);
  const { state, verifier } = JSON.parse(storage.getItem(PKCE_KEY));
  const calls = [];
  const tokens = await completeSignIn(tokenFetch(200, { access_token: 'a.b.c', id_token: ID_TOKEN, refresh_token: 'r', expires_in: 3600 }, calls),
    CONFIG, `${ORIGIN}/?code=CODE&state=${state}`, storage, 2000);
  assert.equal(tokens.accessToken, 'a.b.c');
  assert.equal(tokens.expiresAt, 2000 + 3600 * 1000);
  const form = new URLSearchParams(calls[0].init.body);
  assert.equal(calls[0].url, `${CONFIG.cognitoDomain}/oauth2/token`);
  assert.deepEqual(Object.fromEntries(form), {
    grant_type: 'authorization_code', client_id: CONFIG.cognitoClientId, code: 'CODE',
    redirect_uri: 'https://onex.viet.vn/', code_verifier: verifier
  });
  assert.equal(storage.getItem(PKCE_KEY), null, 'the verifier is single use');
  assert.deepEqual(currentUser(storage), { sub: 'd93a453c-9041-708f-b0d0-e839d14fe55e', email: 'hello@viet.vn' });
});

test('callback rejects a wrong or old state, errors, and is a no-op without a code', async () => {
  const storage = new MemoryStorage();
  assert.equal(await completeSignIn(tokenFetch(200, {}), CONFIG, `${ORIGIN}/`, storage), null);
  await signInUrl(CONFIG, ORIGIN, storage, 1000, webcrypto);
  await assert.rejects(completeSignIn(tokenFetch(200, {}), CONFIG, `${ORIGIN}/?code=C&state=forged`, storage, 2000), { code: 'STATE_MISMATCH' });
  await signInUrl(CONFIG, ORIGIN, storage, 1000, webcrypto);
  const { state } = JSON.parse(storage.getItem(PKCE_KEY));
  await assert.rejects(completeSignIn(tokenFetch(200, {}), CONFIG, `${ORIGIN}/?code=C&state=${state}`, storage, 1000 + 11 * 60 * 1000), { code: 'SIGN_IN_EXPIRED' });
  await assert.rejects(completeSignIn(tokenFetch(200, {}), CONFIG, `${ORIGIN}/?error=access_denied`, storage), { code: 'SIGN_IN_DENIED' });
  await signInUrl(CONFIG, ORIGIN, storage, 1000, webcrypto);
  const fresh = JSON.parse(storage.getItem(PKCE_KEY)).state;
  await assert.rejects(completeSignIn(tokenFetch(400, { error: 'invalid_grant' }), CONFIG, `${ORIGIN}/?code=C&state=${fresh}`, storage, 2000), { code: 'invalid_grant' });
  assert.equal(storage.getItem(AUTH_KEY), null);
});

test('tokens are refreshed near expiry and dropped when the refresh fails', async () => {
  const storage = new MemoryStorage({ [AUTH_KEY]: JSON.stringify({ accessToken: 'old.a.b', idToken: ID_TOKEN, refreshToken: 'r1', expiresAt: 100_000 }) });
  assert.equal((await getTokens(tokenFetch(500, {}), CONFIG, storage, 10_000)).accessToken, 'old.a.b');
  const calls = [];
  const refreshed = await getTokens(tokenFetch(200, { access_token: 'new.a.b', id_token: ID_TOKEN, expires_in: 3600 }, calls), CONFIG, storage, 90_000);
  assert.equal(refreshed.accessToken, 'new.a.b');
  assert.equal(refreshed.refreshToken, 'r1', 'Cognito does not return a new refresh token');
  assert.equal(new URLSearchParams(calls[0].init.body).get('grant_type'), 'refresh_token');
  const expired = new MemoryStorage({ [AUTH_KEY]: JSON.stringify({ accessToken: 'a.b.c', idToken: ID_TOKEN, refreshToken: 'r', expiresAt: 0 }) });
  assert.equal(await getTokens(tokenFetch(400, { error: 'invalid_grant' }), CONFIG, expired, 1), null);
  assert.equal(expired.getItem(AUTH_KEY), null);
  assert.equal(await getTokens(tokenFetch(200, {}), CONFIG, new MemoryStorage(), 1), null);
});

test('sign-out clears the tokens and ends the managed login session', () => {
  const storage = new MemoryStorage({ [AUTH_KEY]: '{}', [PKCE_KEY]: '{}' });
  const url = new URL(signOutUrl(CONFIG, ORIGIN, storage));
  assert.equal(url.pathname, '/logout');
  assert.equal(url.searchParams.get('logout_uri'), 'https://onex.viet.vn/');
  assert.equal(storage.getItem(AUTH_KEY), null);
});

test('decodeClaims is display-only and tolerant', () => {
  assert.equal(decodeClaims(ID_TOKEN).email, 'hello@viet.vn');
  assert.deepEqual(decodeClaims('garbage'), {});
  assert.equal(currentUser(new MemoryStorage()), null);
});
