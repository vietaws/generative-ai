import assert from 'node:assert/strict';
import test from 'node:test';
import { format } from 'node:util';
import fc from 'fast-check';
import {
  ConfigurationError,
  createQuickSetup
} from '../src/quick-setup.mjs';
import { createRouter } from '../src/router.mjs';

// Property 5: Secrets never escape through errors or diagnostics
// **Validates: Requirements 4.5, 5.6**
//
// This file is independent: it generates fake sentinel secrets/tokens and
// injected Cognito/configuration/OpenAPI failures, then checks serialized
// responses, bodies and captured console calls. No real AWS calls or secrets.

const RUNS = { numRuns: 200 };
const OVERSIZED_RUNS = { numRuns: 100 };
const WEB_CLIENT_ID = 'web-client-id-for-diagnostics-property';
const QUICK_CLIENT_ID = 'quick-client-id-for-diagnostics-property';
const SETUP_ROUTES = [
  'GET /quick/config',
  'GET /quick/openapi.json',
  'GET /quick/config/secret'
];
const ROUTE_METHOD = {
  'GET /quick/config': 'getPublicConfig',
  'GET /quick/openapi.json': 'getOpenApiDocument',
  'GET /quick/config/secret': 'getClientSecret'
};
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'];

const sentinelSecret = fc.stringMatching(/^FAKE_SECRET_[A-Za-z0-9]{16,48}$/);
const sentinelToken = fc.stringMatching(/^FAKE_TOKEN_[A-Za-z0-9]{16,48}$/);
const failureDetail = fc.string({ maxLength: 60 });
const errorKind = fc.constantFrom('Error', 'TypeError', 'RangeError', 'ConfigurationError');

const ERROR_TYPES = {
  Error: {
    create: (message) => new Error(message),
    logType: 'Error'
  },
  TypeError: {
    create: (message) => new TypeError(message),
    logType: 'TypeError'
  },
  RangeError: {
    create: (message) => new RangeError(message),
    logType: 'RangeError'
  },
  ConfigurationError: {
    create: (message) => new ConfigurationError(message),
    logType: 'ConfigurationError'
  }
};

function validEnv(overrides = {}) {
  return {
    QUICK_API_URL: 'https://api.example.com',
    QUICK_CLIENT_ID,
    COGNITO_DOMAIN_URL: 'https://example.auth.ap-southeast-1.amazoncognito.com',
    OAUTH_AUTHORIZE_URL: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
    OAUTH_TOKEN_URL: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
    QUICK_REDIRECT_URLS: 'https://localhost/quick-placeholder',
    QUICK_USER_POOL_ID: 'ap-southeast-1_FakePool',
    ...overrides
  };
}

function authorizationFor(token) {
  return `Bearer ${token}`;
}

function setupEvent(routeKey, { secret, token }) {
  return {
    routeKey,
    headers: {
      Authorization: authorizationFor(token),
      authorization: authorizationFor(token),
      'x-fake-client-secret': secret
    },
    requestContext: {
      authorizer: {
        jwt: {
          claims: {
            token_use: 'id',
            aud: WEB_CLIENT_ID,
            email: 'web-user@example.com'
          }
        }
      }
    }
  };
}

function ticketEvent(token, secret) {
  return {
    routeKey: 'GET /tickets',
    headers: {
      Authorization: authorizationFor(token),
      'x-fake-client-secret': secret
    },
    requestContext: {
      authorizer: {
        jwt: { claims: { email: 'web-user@example.com' } }
      }
    }
  };
}

function setupRouter(quickSetup) {
  return createRouter({
    tickets: { list: async () => [] },
    counters: {},
    quickSetup,
    webClientId: WEB_CLIENT_ID
  });
}

function failingQuickSetup(error) {
  return {
    getPublicConfig() {
      throw error;
    },
    getOpenApiDocument() {
      throw error;
    },
    async getClientSecret() {
      throw error;
    }
  };
}

function captureConsole() {
  const calls = [];
  const originals = new Map();

  for (const method of CONSOLE_METHODS) {
    originals.set(method, console[method]);
    console[method] = (...args) => {
      calls.push({ method, args, text: format(...args) });
    };
  }

  return {
    calls,
    text: () => calls.map((call) => call.text).join('\n'),
    restore() {
      for (const [method, original] of originals) {
        console[method] = original;
      }
    }
  };
}

function leakTargets({ secret, token }) {
  return {
    'sentinel secret': secret,
    'sentinel token': token,
    'authorization header': authorizationFor(token)
  };
}

function assertNoLeak(text, targets, context) {
  for (const [label, value] of Object.entries(targets)) {
    assert.equal(typeof value, 'string');
    assert.ok(value.length > 0);
    assert.equal(text.includes(value), false, `${context} must not contain ${label}`);
  }
}

function assertResponseAndLogsClean(response, capture, targets, context) {
  // The complete serialized response includes status, headers and body.
  assertNoLeak(JSON.stringify(response), targets, `${context} serialized response`);
  assertNoLeak(JSON.stringify(response.headers), targets, `${context} headers`);
  assertNoLeak(response.body, targets, `${context} body`);
  assertNoLeak(capture.text(), targets, `${context} log calls`);
}

function assertSanitizedErrorLogs(capture, expectedType, rawMessage, targets, context) {
  assert.ok(capture.calls.length > 0, `${context} should emit a diagnostic`);
  for (const call of capture.calls) {
    assert.equal(call.method, 'error', `${context} should use console.error`);
    assertNoLeak(call.text, targets, `${context} log call`);
    assert.equal(call.text.includes(rawMessage), false, `${context} must not log the raw error message`);
    for (const arg of call.args) {
      assert.equal(arg instanceof Error, false, `${context} must not log raw error objects`);
    }
  }
  assert.ok(capture.text().includes(expectedType), `${context} should log a fixed error category`);
}

// Property 5: Secrets never escape through errors or diagnostics
// **Validates: Requirements 4.5, 5.6**
test('Property 5: Cognito failures never expose sentinel secrets or authorization values', async () => {
  await fc.assert(fc.asyncProperty(sentinelSecret, sentinelToken, errorKind, failureDetail,
    async (secret, token, kind, detail) => {
      const authorization = authorizationFor(token);
      const message = `Cognito failed for secret ${secret}; authorization=${authorization}; ${detail}`;
      const service = createQuickSetup({
        env: validEnv(),
        describeUserPoolClient: async () => {
          throw ERROR_TYPES[kind].create(message);
        }
      });
      const router = setupRouter(service);
      const capture = captureConsole();

      try {
        const response = await router.handle(setupEvent('GET /quick/config/secret', { secret, token }));
        assert.equal(response.statusCode, 503);
        assert.deepEqual(JSON.parse(response.body), { error: 'SECRET_UNAVAILABLE' });
        assert.equal(response.headers['Cache-Control'], 'no-store');
        assertResponseAndLogsClean(response, capture, leakTargets({ secret, token }), 'Cognito failure');
      } finally {
        capture.restore();
      }
    }), RUNS);
});

// Property 5: Secrets never escape through errors or diagnostics
// **Validates: Requirements 4.5, 5.6**
test('Property 5: configuration failures never serialize environment secrets or auth tokens', async () => {
  await fc.assert(fc.asyncProperty(sentinelSecret, sentinelToken, async (secret, token) => {
    // The sentinel is the invalid environment value; the thrown configuration
    // error must not echo it back through the response or diagnostics.
    const service = createQuickSetup({
      env: validEnv({
        QUICK_API_URL: secret,
        QUICK_CLIENT_SECRET: secret
      })
    });
    const router = setupRouter(service);
    const targets = leakTargets({ secret, token });

    for (const routeKey of ['GET /quick/config', 'GET /quick/openapi.json']) {
      const capture = captureConsole();
      try {
        const response = await router.handle(setupEvent(routeKey, { secret, token }));
        assert.equal(response.statusCode, 500);
        assert.deepEqual(JSON.parse(response.body), { error: 'INTERNAL' });
        assertResponseAndLogsClean(response, capture, targets, `configuration failure on ${routeKey}`);
        assertSanitizedErrorLogs(
          capture,
          'ConfigurationError',
          'QUICK_API_URL must be a valid HTTPS URL',
          targets,
          `configuration failure on ${routeKey}`
        );
      } finally {
        capture.restore();
      }
    }
  }), RUNS);
});

// Property 5: Secrets never escape through errors or diagnostics
// **Validates: Requirements 4.5, 5.6**
test('Property 5: OpenAPI generation and validation failures do not return a secret-bearing document', async () => {
  await fc.assert(fc.asyncProperty(sentinelSecret, sentinelToken, async (secret, token) => {
    // The canonical generator produces the document, then the size validator
    // rejects it. The sentinel lives inside the rejected document's URL, so the
    // failure path must not serialize or log that document.
    const oversizedUrl = `https://api.example.com/${secret}/${'a'.repeat(1_100_000)}`;
    const service = createQuickSetup({
      env: validEnv({ QUICK_API_URL: oversizedUrl }),
      describeUserPoolClient: async () => ({ UserPoolClient: { ClientSecret: secret } })
    });
    const router = setupRouter(service);
    const capture = captureConsole();

    try {
      const response = await router.handle(setupEvent('GET /quick/openapi.json', { secret, token }));
      assert.equal(response.statusCode, 500);
      assert.deepEqual(JSON.parse(response.body), { error: 'INTERNAL' });
      assert.equal(Object.hasOwn(response.headers, 'Content-Disposition'), false);
      assertResponseAndLogsClean(response, capture, leakTargets({ secret, token }), 'OpenAPI validation failure');
      assertSanitizedErrorLogs(
        capture,
        'ConfigurationError',
        'Generated OpenAPI document failed validation',
        leakTargets({ secret, token }),
        'OpenAPI validation failure'
      );
    } finally {
      capture.restore();
    }
  }), OVERSIZED_RUNS);
});

// Property 5: Secrets never escape through errors or diagnostics
// **Validates: Requirements 4.5, 5.6**
test('Property 5: every setup route sanitizes injected failures and authorization headers', async () => {
  await fc.assert(fc.asyncProperty(
    sentinelSecret,
    sentinelToken,
    errorKind,
    failureDetail,
    fc.constantFrom(...SETUP_ROUTES),
    async (secret, token, kind, detail, routeKey) => {
      const authorization = authorizationFor(token);
      const message = `${ROUTE_METHOD[routeKey]} failed: secret=${secret}; authorization=${authorization}; ${detail}`;
      const error = ERROR_TYPES[kind].create(message);
      const router = setupRouter(failingQuickSetup(error));
      const capture = captureConsole();
      const targets = leakTargets({ secret, token });

      try {
        const response = await router.handle(setupEvent(routeKey, { secret, token }));
        assert.equal(response.statusCode, 500);
        assert.deepEqual(JSON.parse(response.body), { error: 'INTERNAL' });
        assertResponseAndLogsClean(response, capture, targets, `${routeKey} injected failure`);
        assertSanitizedErrorLogs(capture, ERROR_TYPES[kind].logType, message, targets, `${routeKey} injected failure`);
      } finally {
        capture.restore();
      }
    }
  ), RUNS);
});

// Property 5: Secrets never escape through errors or diagnostics
// **Validates: Requirements 4.5, 5.6**
test('Property 5: ticket route failures also sanitize authorization headers and diagnostics', async () => {
  await fc.assert(fc.asyncProperty(sentinelSecret, sentinelToken, errorKind, failureDetail,
    async (secret, token, kind, detail) => {
      const authorization = authorizationFor(token);
      const message = `ticket repository failed: secret=${secret}; authorization=${authorization}; ${detail}`;
      const router = createRouter({
        tickets: {
          list: async () => {
            throw ERROR_TYPES[kind].create(message);
          }
        },
        counters: {},
        webClientId: WEB_CLIENT_ID
      });
      const capture = captureConsole();
      const targets = leakTargets({ secret, token });

      try {
        const response = await router.handle(ticketEvent(token, secret));
        assert.equal(response.statusCode, 500);
        assert.deepEqual(JSON.parse(response.body), { error: 'INTERNAL' });
        assertResponseAndLogsClean(response, capture, targets, 'ticket route failure');
        assertSanitizedErrorLogs(capture, ERROR_TYPES[kind].logType, message, targets, 'ticket route failure');
      } finally {
        capture.restore();
      }
    }), RUNS);
});

// Property 5: Secrets never escape through errors or diagnostics
// **Validates: Requirements 4.5, 5.6**
test('Property 5: successful responses never log the secret or authorization values', async () => {
  await fc.assert(fc.asyncProperty(sentinelSecret, sentinelToken, async (secret, token) => {
    const service = createQuickSetup({
      // Poison an ignored environment property to prove it is not copied into
      // public configuration, OpenAPI output or diagnostics.
      env: validEnv({ QUICK_CLIENT_SECRET: secret }),
      describeUserPoolClient: async () => ({ UserPoolClient: { ClientSecret: secret } })
    });
    const router = setupRouter(service);
    const targets = leakTargets({ secret, token });

    for (const routeKey of SETUP_ROUTES) {
      const capture = captureConsole();
      try {
        const response = await router.handle(setupEvent(routeKey, { secret, token }));
        assert.equal(response.statusCode, 200);
        assert.equal(response.headers['Cache-Control'], 'no-store');

        if (routeKey === 'GET /quick/config/secret') {
          // The success response must contain the secret; only diagnostics and
          // authorization values must stay out of logs and transport metadata.
          assert.deepEqual(JSON.parse(response.body), { clientSecret: secret });
          assertNoLeak(JSON.stringify(response.headers), targets, 'secret response headers');
          assertNoLeak(capture.text(), targets, 'secret success logs');
        } else {
          assertResponseAndLogsClean(response, capture, targets, `${routeKey} success`);
        }
      } finally {
        capture.restore();
      }
    }
  }), RUNS);
});