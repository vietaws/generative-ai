import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG } from '../public/config.js';
import {
  ApiError,
  createTicket,
  downloadOpenApi,
  getQuickConfig,
  getQuickSecret,
  getTicket,
  listTickets,
  updateTicket
} from '../public/js/api.js';

// Validates: Requirements 3.2, 3.7, 4.4
const STORAGE_KEY = 'ticket-demo.tokens';
const COGNITO_ENDPOINT = `https://cognito-idp.${CONFIG.region}.amazonaws.com/`;

function replaceGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

function mockSessionStorage(t, tokens) {
  let stored = tokens === undefined ? null : JSON.stringify(tokens);
  const storage = {
    getItem(key) {
      return key === STORAGE_KEY ? stored : null;
    },
    setItem(key, value) {
      if (key === STORAGE_KEY) stored = String(value);
    },
    removeItem(key) {
      if (key === STORAGE_KEY) stored = null;
    },
    readTokens() {
      return stored ? JSON.parse(stored) : null;
    }
  };
  replaceGlobal(t, 'sessionStorage', storage);
  return storage;
}

function recordFetch(t, handler) {
  const calls = [];
  replaceGlobal(t, 'fetch', async (url, options = {}) => {
    const call = { url: String(url), options };
    calls.push(call);
    return handler(call.url, options);
  });
  return calls;
}

function idTokenFor(email) {
  return `header.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.signature`;
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

function apiPath(url) {
  return new URL(url).pathname;
}

test('setup config and secret requests send the ID token in the Authorization header', async (t) => {
  const idToken = idTokenFor('user@example.com');
  const config = {
    baseUrl: 'https://api.example.com',
    clientId: 'quick-client-id',
    domainUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com',
    authorizationUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
    tokenUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
    redirectUrls: ['https://localhost/quick-placeholder']
  };
  mockSessionStorage(t, { idToken, accessToken: 'access-token', refreshToken: 'refresh-token' });
  const calls = recordFetch(t, (url) => {
    const path = apiPath(url);
    if (path === '/quick/config') return jsonResponse(config);
    if (path === '/quick/config/secret') return jsonResponse({ clientSecret: 'runtime-secret' });
    throw new Error(`Unexpected request: ${url}`);
  });

  assert.deepEqual(await getQuickConfig(), config);
  assert.deepEqual(await getQuickSecret(), { clientSecret: 'runtime-secret' });

  assert.deepEqual(calls.map((call) => apiPath(call.url)), [
    '/quick/config',
    '/quick/config/secret'
  ]);
  for (const call of calls) {
    assert.equal(call.options.method ?? 'GET', 'GET');
    assert.equal(call.options.headers.Authorization, `Bearer ${idToken}`);
    assert.equal(call.options.body, undefined);
  }
});

test('setup requests never put the ID token, refresh token or client secret in a URL', async (t) => {
  const idToken = 'id-token-that-must-stay-out-of-urls';
  const refreshToken = 'refresh-token-that-must-stay-out-of-urls';
  const clientSecret = 'client-secret-that-must-stay-out-of-urls';
  mockSessionStorage(t, { idToken, accessToken: 'access-token', refreshToken });
  const calls = recordFetch(t, (url) => {
    const path = apiPath(url);
    if (path === '/quick/config') return jsonResponse({ redirectUrls: [] });
    if (path === '/quick/config/secret') return jsonResponse({ clientSecret });
    if (path === '/quick/openapi.json') {
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob(['{}'], { type: 'application/json' })
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  });

  await getQuickConfig();
  await getQuickSecret();
  await downloadOpenApi();

  assert.deepEqual(calls.map((call) => call.url), [
    `${CONFIG.apiUrl}/quick/config`,
    `${CONFIG.apiUrl}/quick/config/secret`,
    `${CONFIG.apiUrl}/quick/openapi.json`
  ]);
  for (const call of calls) {
    assert.equal(new URL(call.url).search, '');
    assert.ok(!call.url.includes(idToken));
    assert.ok(!call.url.includes(refreshToken));
    assert.ok(!call.url.includes(clientSecret));
  }
});

test('a 401 response refreshes once and retries the setup request with the new ID token', async (t) => {
  const expiredIdToken = idTokenFor('expired@example.com');
  const freshIdToken = idTokenFor('user@example.com');
  const storage = mockSessionStorage(t, {
    idToken: expiredIdToken,
    accessToken: 'expired-access-token',
    refreshToken: 'refresh-token'
  });
  const config = { baseUrl: 'https://api.example.com', redirectUrls: [] };
  const calls = recordFetch(t, (url, options) => {
    if (url === COGNITO_ENDPOINT) {
      const payload = JSON.parse(options.body);
      assert.equal(payload.ClientId, CONFIG.userPoolClientId);
      assert.equal(payload.AuthFlow, 'REFRESH_TOKEN_AUTH');
      assert.deepEqual(payload.AuthParameters, { REFRESH_TOKEN: 'refresh-token' });
      return jsonResponse({
        AuthenticationResult: {
          IdToken: freshIdToken,
          AccessToken: 'fresh-access-token',
          RefreshToken: 'fresh-refresh-token'
        }
      });
    }

    assert.equal(apiPath(url), '/quick/config');
    if (options.headers.Authorization === `Bearer ${expiredIdToken}`) {
      return jsonResponse({ error: 'UNAUTHORIZED' }, 401);
    }
    assert.equal(options.headers.Authorization, `Bearer ${freshIdToken}`);
    return jsonResponse(config);
  });

  assert.deepEqual(await getQuickConfig(), config);

  const apiCalls = calls.filter((call) => call.url !== COGNITO_ENDPOINT);
  const refreshCalls = calls.filter((call) => call.url === COGNITO_ENDPOINT);
  assert.equal(refreshCalls.length, 1);
  assert.equal(apiCalls.length, 2);
  assert.equal(apiCalls[0].options.headers.Authorization, `Bearer ${expiredIdToken}`);
  assert.equal(apiCalls[1].options.headers.Authorization, `Bearer ${freshIdToken}`);
  assert.equal(storage.readTokens().idToken, freshIdToken);
  assert.equal(storage.readTokens().accessToken, 'fresh-access-token');
  assert.equal(storage.readTokens().refreshToken, 'fresh-refresh-token');
});

test('OpenAPI download returns the successful response as a Blob', async (t) => {
  const idToken = idTokenFor('user@example.com');
  const document = JSON.stringify({ openapi: '3.0.1', info: { title: 'Ticket API' } });
  let blobCalls = 0;
  mockSessionStorage(t, { idToken, accessToken: 'access-token', refreshToken: 'refresh-token' });
  const calls = recordFetch(t, (url) => {
    assert.equal(apiPath(url), '/quick/openapi.json');
    return {
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('A successful download must use blob(), not json()');
      },
      blob: async () => {
        blobCalls += 1;
        return new Blob([document], { type: 'application/json' });
      }
    };
  });

  const result = await downloadOpenApi();

  assert.ok(result instanceof Blob);
  assert.equal(result.type, 'application/json');
  assert.equal(await result.text(), document);
  assert.equal(blobCalls, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${idToken}`);
});

test('a non-OK OpenAPI download throws the API error and never returns a Blob', async (t) => {
  mockSessionStorage(t, {
    idToken: idTokenFor('user@example.com'),
    accessToken: 'access-token',
    refreshToken: 'refresh-token'
  });
  let blobCalls = 0;
  recordFetch(t, (url) => {
    assert.equal(apiPath(url), '/quick/openapi.json');
    return {
      ok: false,
      status: 503,
      json: async () => ({ error: 'SECRET_UNAVAILABLE' }),
      blob: async () => {
        blobCalls += 1;
        return new Blob(['<html>error</html>'], { type: 'text/html' });
      }
    };
  });

  await assert.rejects(downloadOpenApi(), (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.name, 'ApiError');
    assert.equal(error.code, 'SECRET_UNAVAILABLE');
    assert.equal(error.status, 503);
    return true;
  });
  assert.equal(blobCalls, 0);
});

test('existing ticket API signatures, request behavior and errors are unchanged', async (t) => {
  const idToken = idTokenFor('user@example.com');
  const ticketId = 'TK/001';
  const encodedPath = `/tickets/${encodeURIComponent(ticketId)}`;
  const ticket = { ticketId, title: 'Existing ticket' };
  const createInput = { title: 'New ticket', category: 'technical', priority: 'high' };
  const patch = { status: 'done' };
  mockSessionStorage(t, { idToken, accessToken: 'access-token', refreshToken: 'refresh-token' });
  const calls = recordFetch(t, (url, options) => {
    const method = options.method ?? 'GET';
    if (apiPath(url) === '/tickets' && method === 'GET') return jsonResponse({ items: [ticket] });
    if (apiPath(url) === encodedPath && method === 'GET') return jsonResponse(ticket);
    if (apiPath(url) === '/tickets' && method === 'POST') {
      const input = JSON.parse(options.body);
      if (input.title === '') return jsonResponse({ error: 'REQUIRED', field: 'title' }, 400);
      return jsonResponse({ ...ticket, ...input }, 201);
    }
    if (apiPath(url) === encodedPath && method === 'PATCH') {
      return jsonResponse({ ...ticket, ...JSON.parse(options.body) });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  });

  assert.equal(listTickets.length, 0);
  assert.equal(getTicket.length, 1);
  assert.equal(createTicket.length, 1);
  assert.equal(updateTicket.length, 2);

  assert.deepEqual(await listTickets(), { items: [ticket] });
  assert.deepEqual(await getTicket(ticketId), ticket);
  assert.deepEqual(await createTicket(createInput), { ...ticket, ...createInput });
  assert.deepEqual(await updateTicket(ticketId, patch), { ...ticket, ...patch });

  assert.deepEqual(calls.map((call) => [call.options.method ?? 'GET', apiPath(call.url)]), [
    ['GET', '/tickets'],
    ['GET', encodedPath],
    ['POST', '/tickets'],
    ['PATCH', encodedPath]
  ]);
  for (const call of calls) {
    assert.equal(call.options.headers.Authorization, `Bearer ${idToken}`);
    assert.equal(call.url.includes(idToken), false);
    if (call.options.body !== undefined) {
      assert.equal(call.options.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(call.options.body), call.options.method === 'POST' ? createInput : patch);
    }
  }

  await assert.rejects(createTicket({ title: '' }), (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, 'REQUIRED');
    assert.equal(error.status, 400);
    assert.equal(error.field, 'title');
    return true;
  });
});