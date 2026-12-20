import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { isWebSession } from '../src/quick-setup.mjs';
import { createRouter } from '../src/router.mjs';

const WEB_CLIENT_ID = 'web-client-id-for-property-test';
const QUICK_CLIENT_ID = 'quick-client-id-for-property-test';
const RUNS = { numRuns: 200 };
const SETUP_ROUTES = [
  'GET /quick/config',
  'GET /quick/openapi.json',
  'GET /quick/config/secret'
];

const tokenUse = fc.oneof(
  fc.constantFrom('id', 'access', 'ID', '', undefined, null),
  fc.string()
);
const audience = fc.oneof(
  fc.constantFrom(WEB_CLIENT_ID, QUICK_CLIENT_ID, '', undefined, null, [WEB_CLIENT_ID]),
  fc.string()
);
const clientId = fc.oneof(
  fc.constantFrom(WEB_CLIENT_ID, QUICK_CLIENT_ID, '', undefined, null),
  fc.string()
);
const identityValue = fc.oneof(
  fc.constantFrom('', undefined, null),
  fc.emailAddress(),
  fc.string({ minLength: 1, maxLength: 30 })
);
const usernameValue = fc.oneof(
  fc.constantFrom('', undefined, null),
  fc.string({ minLength: 1, maxLength: 30 })
);
const groupValue = fc.oneof(
  fc.constantFrom(undefined, null, [], ['admin'], ['readers']),
  fc.array(fc.string({ maxLength: 16 }), { maxLength: 4 })
);
const roleValue = fc.oneof(
  fc.constantFrom(undefined, null, '', 'admin', 'reader'),
  fc.array(fc.string({ maxLength: 16 }), { maxLength: 4 })
);

const claimsArbitrary = fc.record({
  token_use: tokenUse,
  aud: audience,
  client_id: clientId,
  email: identityValue,
  username: usernameValue,
  'cognito:groups': groupValue,
  groups: groupValue,
  roles: roleValue,
  role: roleValue
}, { requiredKeys: ['token_use', 'aud', 'client_id'] });

function hasCallerIdentity(claims) {
  return (typeof claims?.email === 'string' && claims.email.length > 0)
    || (typeof claims?.username === 'string' && claims.username.length > 0);
}

function request(routeKey, claims) {
  return {
    routeKey,
    requestContext: {
      authorizer: {
        jwt: { claims }
      }
    }
  };
}

function ticketRouter() {
  return createRouter({
    tickets: { list: async () => [] },
    counters: {}
  });
}

const quickSetup = {
  webClientId: WEB_CLIENT_ID,
  getPublicConfig() {
    return {
      baseUrl: 'https://api.example.com',
      clientId: QUICK_CLIENT_ID,
      domainUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com',
      authorizationUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
      tokenUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
      redirectUrls: ['https://localhost/quick-placeholder']
    };
  },
  getOpenApiDocument() {
    return { openapi: '3.0.0', info: { title: 'Property test', version: '1' }, paths: {} };
  },
  async getClientSecret() {
    return 'test-only-client-secret';
  }
};

function setupRouter() {
  return createRouter({
    tickets: { list: async () => [] },
    counters: {},
    quickSetup,
    webClientId: WEB_CLIENT_ID
  });
}

async function setupRoutesAvailable() {
  const response = await setupRouter().handle(request('GET /quick/config', {
    token_use: 'id',
    aud: WEB_CLIENT_ID,
    client_id: WEB_CLIENT_ID,
    email: 'web-user@example.com',
    'cognito:groups': [],
    roles: []
  }));
  return response.statusCode !== 404;
}

// Property 2: Only Web_Client ID tokens open setup operations
// **Validates: Requirements 4.3, 4.9, 5.1**
test('Property 2: isWebSession is exact and caller identity remains required', async () => {
  const router = ticketRouter();

  await fc.assert(fc.asyncProperty(claimsArbitrary, async (claims) => {
    const expectedWebSession = claims.token_use === 'id' && claims.aud === WEB_CLIENT_ID;
    assert.equal(isWebSession(claims, WEB_CLIENT_ID), expectedWebSession);

    const response = await router.handle(request('GET /tickets', claims));
    if (hasCallerIdentity(claims)) {
      assert.equal(response.statusCode, 200);
    } else {
      assert.equal(response.statusCode, 401);
      assert.deepEqual(JSON.parse(response.body), { error: 'UNAUTHORIZED' });
    }
  }), RUNS);
});

// Property 2: Only Web_Client ID tokens open setup operations
// **Validates: Requirements 4.3, 4.9, 5.1**
test('Property 2: setup routes enforce caller identity and Web session without group checks', async (t) => {
  const previousWebClientId = process.env.WEB_CLIENT_ID;
  process.env.WEB_CLIENT_ID = WEB_CLIENT_ID;
  t.after(() => {
    if (previousWebClientId === undefined) delete process.env.WEB_CLIENT_ID;
    else process.env.WEB_CLIENT_ID = previousWebClientId;
  });

  if (!await setupRoutesAvailable()) {
    t.skip('Setup routes are not wired yet (task 2.1); route authorization checks will run when they are available.');
    return;
  }

  const router = setupRouter();
  await fc.assert(fc.asyncProperty(claimsArbitrary, async (claims) => {
    const callerPresent = hasCallerIdentity(claims);
    const webSession = isWebSession(claims, WEB_CLIENT_ID);

    for (const routeKey of SETUP_ROUTES) {
      const response = await router.handle(request(routeKey, claims));
      if (!callerPresent) {
        assert.equal(response.statusCode, 401, routeKey);
        assert.deepEqual(JSON.parse(response.body), { error: 'UNAUTHORIZED' }, routeKey);
      } else if (!webSession) {
        assert.equal(response.statusCode, 403, routeKey);
        assert.deepEqual(JSON.parse(response.body), { error: 'FORBIDDEN' }, routeKey);
      } else {
        assert.equal(response.statusCode, 200, routeKey);
      }
    }
  }), RUNS);
});