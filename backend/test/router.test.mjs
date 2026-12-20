import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { CATEGORIES, PRIORITIES } from '../src/domain.mjs';
import { InMemoryCounterRepo, InMemoryTicketRepo } from '../src/repo.mjs';
import { createRouter } from '../src/router.mjs';

const WEB_CLIENT_ID = 'web-client-id-for-router-test';
const QUICK_CLIENT_ID = 'quick-client-id-for-router-test';
const SETUP_ROUTE_KEYS = Object.freeze([
  'GET /quick/config',
  'GET /quick/openapi.json',
  'GET /quick/config/secret'
]);
const QUICK_CONFIG = Object.freeze({
  baseUrl: 'https://api.example.com',
  clientId: QUICK_CLIENT_ID,
  domainUrl: 'https://tickets.auth.ap-southeast-1.amazoncognito.com',
  authorizationUrl: 'https://tickets.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
  tokenUrl: 'https://tickets.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
  redirectUrls: ['https://localhost/quick-placeholder']
});
const OPENAPI_DOCUMENT = Object.freeze({
  openapi: '3.0.1',
  info: { title: 'Ticket API', version: '1.0.0' },
  paths: {
    '/tickets': {
      get: { operationId: 'listTickets' }
    },
    '/tickets/{id}': {
      get: { operationId: 'getTicket' },
      patch: { operationId: 'updateTicket' }
    }
  }
});

function webSessionClaims(overrides = {}) {
  return {
    token_use: 'id',
    aud: WEB_CLIENT_ID,
    client_id: WEB_CLIENT_ID,
    email: 'user@example.com',
    username: 'web-user',
    ...overrides
  };
}

function quickTokenClaims(overrides = {}) {
  return {
    token_use: 'access',
    aud: QUICK_CLIENT_ID,
    client_id: QUICK_CLIENT_ID,
    email: 'quick-user@example.com',
    username: 'quick-user',
    ...overrides
  };
}

function fakeQuickSetup({ config = QUICK_CONFIG, openApi = OPENAPI_DOCUMENT, secret = 'fake-router-client-secret' } = {}) {
  const calls = [];
  const result = (value) => {
    if (value instanceof Error) throw value;
    return value;
  };

  return {
    calls,
    getPublicConfig() {
      calls.push('getPublicConfig');
      return result(config);
    },
    getOpenApiDocument() {
      calls.push('getOpenApiDocument');
      return result(openApi);
    },
    async getClientSecret() {
      calls.push('getClientSecret');
      return result(secret);
    }
  };
}

function event(routeKey, { body, id, email = 'user@example.com', username, claims, query } = {}) {
  const tokenClaims = claims ?? {
    ...(email === null ? {} : { email }),
    ...(username === undefined ? {} : { username })
  };
  return {
    routeKey,
    body: body === undefined ? undefined : JSON.stringify(body),
    pathParameters: id === undefined ? undefined : { id },
    queryStringParameters: query,
    requestContext: { authorizer: { jwt: { claims: tokenClaims } } }
  };
}

function storedTicket(overrides = {}) {
  return {
    ticketId: 'TK-000001',
    title: 'Ticket',
    description: 'Description',
    category: 'technical',
    priority: 'medium',
    status: 'open',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    dueAt: '2026-12-17T00:00:00.000Z',
    createdBy: 'owner@example.com',
    resolver: '',
    resolverNote: '',
    aiSuggestion: '',
    source: 'manual',
    ...overrides
  };
}

function setup(now = '2026-12-16T01:00:00.000Z', { quickSetup, webClientId } = {}) {
  const tickets = new InMemoryTicketRepo();
  const counters = new InMemoryCounterRepo();
  const router = createRouter({ tickets, counters, quickSetup, webClientId, clock: () => now });
  return { tickets, counters, router, now };
}

function payload(response) {
  assert.equal(response.headers['Content-Type'], 'application/json; charset=utf-8');
  return JSON.parse(response.body);
}

// Validates: Requirements 2.1, 5.1
test('Quick config route returns exactly the six non-secret fields for a Web session', async () => {
  const quick = fakeQuickSetup();
  const { router } = setup(undefined, { quickSetup: quick, webClientId: WEB_CLIENT_ID });

  const response = await router.handle(event('GET /quick/config', {
    claims: webSessionClaims()
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.headers, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  const body = payload(response);
  assert.deepEqual(body, QUICK_CONFIG);
  assert.deepEqual(Object.keys(body).sort(), [
    'authorizationUrl',
    'baseUrl',
    'clientId',
    'domainUrl',
    'redirectUrls',
    'tokenUrl'
  ]);
  assert.equal(Object.hasOwn(body, 'clientSecret'), false);
  assert.deepEqual(quick.calls, ['getPublicConfig']);
});

// Validates: Requirement 3.3
test('Quick OpenAPI route returns the service document as a named JSON attachment', async () => {
  const quick = fakeQuickSetup();
  const { router } = setup(undefined, { quickSetup: quick, webClientId: WEB_CLIENT_ID });

  const response = await router.handle(event('GET /quick/openapi.json', {
    claims: webSessionClaims()
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.headers, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': 'attachment; filename="ticket-api.openapi.json"',
    'Cache-Control': 'no-store'
  });
  assert.equal(response.body, JSON.stringify(OPENAPI_DOCUMENT));
  assert.deepEqual(JSON.parse(response.body), OPENAPI_DOCUMENT);
  assert.equal(response.body.includes('clientSecret'), false);
  assert.deepEqual(quick.calls, ['getOpenApiDocument']);
});

// Validates: Requirements 4.4, 4.9, 5.1
test('Quick secret route returns only clientSecret with no-store caching', async () => {
  const secret = 'fake-runtime-client-secret';
  const quick = fakeQuickSetup({ secret });
  const { router } = setup(undefined, { quickSetup: quick, webClientId: WEB_CLIENT_ID });

  const response = await router.handle(event('GET /quick/config/secret', {
    claims: webSessionClaims()
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.headers, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  assert.deepEqual(payload(response), { clientSecret: secret });
  assert.deepEqual(Object.keys(payload(response)), ['clientSecret']);
  assert.deepEqual(quick.calls, ['getClientSecret']);
});

// Validates: Requirement 6.2
test('Quick secret route returns 503 when no current Cognito secret is available', async () => {
  const quick = fakeQuickSetup({ secret: null });
  const { router } = setup(undefined, { quickSetup: quick, webClientId: WEB_CLIENT_ID });

  const response = await router.handle(event('GET /quick/config/secret', {
    claims: webSessionClaims()
  }));

  assert.equal(response.statusCode, 503);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.deepEqual(payload(response), { error: 'SECRET_UNAVAILABLE' });
  assert.equal(response.body.includes('clientSecret'), false);
  assert.deepEqual(quick.calls, ['getClientSecret']);
});

// Validates: Requirements 4.3, 5.1
test('all Quick setup routes reject Quick access and Quick ID tokens with 403', async () => {
  const quick = fakeQuickSetup();
  const { router } = setup(undefined, { quickSetup: quick, webClientId: WEB_CLIENT_ID });
  const quickTokens = [
    quickTokenClaims(),
    quickTokenClaims({ token_use: 'id' })
  ];

  for (const routeKey of SETUP_ROUTE_KEYS) {
    for (const claims of quickTokens) {
      const response = await router.handle(event(routeKey, { claims }));
      assert.equal(response.statusCode, 403, `${routeKey} ${claims.token_use}`);
      assert.deepEqual(payload(response), { error: 'FORBIDDEN' }, routeKey);
      assert.equal(response.body.includes('clientSecret'), false);
    }
  }
  assert.deepEqual(quick.calls, []);
});

// Validates: Requirements 5.1, 4.3
test('all Quick setup routes reject anonymous requests with 401', async () => {
  const quick = fakeQuickSetup();
  const { router } = setup(undefined, { quickSetup: quick, webClientId: WEB_CLIENT_ID });
  const requests = SETUP_ROUTE_KEYS.map((routeKey) => event(routeKey, { claims: {} }));
  requests.push({ routeKey: 'GET /quick/config' });

  for (const request of requests) {
    const response = await router.handle(request);
    assert.equal(response.statusCode, 401, request.routeKey);
    assert.deepEqual(payload(response), { error: 'UNAUTHORIZED' }, request.routeKey);
  }
  assert.deepEqual(quick.calls, []);
});

// Validates: Requirements 4.9, 5.1
test('all Quick setup routes accept a Web ID token without privileged groups or roles', async () => {
  const quick = fakeQuickSetup();
  const { router } = setup(undefined, { quickSetup: quick, webClientId: WEB_CLIENT_ID });
  const claims = webSessionClaims({
    'cognito:groups': ['readers'],
    roles: ['reader']
  });

  for (const routeKey of SETUP_ROUTE_KEYS) {
    const response = await router.handle(event(routeKey, { claims }));
    assert.equal(response.statusCode, 200, routeKey);
  }
  assert.deepEqual(quick.calls, [
    'getPublicConfig',
    'getOpenApiDocument',
    'getClientSecret'
  ]);
});

// Validates: Requirements 5.3, 5.7
test('Quick setup failures do not alter existing ticket route responses', async () => {
  const failure = new Error('fake setup failure');
  const quick = fakeQuickSetup({ config: failure, openApi: failure, secret: null });
  const tickets = new InMemoryTicketRepo([storedTicket()]);
  const counters = new InMemoryCounterRepo();
  const clock = () => '2026-12-16T01:00:00.000Z';
  const router = createRouter({
    tickets,
    counters,
    quickSetup: quick,
    webClientId: WEB_CLIENT_ID,
    clock
  });
  const baselineRouter = createRouter({ tickets, counters, clock });

  // Exercise setup failures first, then compare existing ticket routes against
  // a router that has no Quick setup service at all.
  const original = console.error;
  let configFailure;
  let openApiFailure;
  let secretFailure;
  console.error = () => {};
  try {
    configFailure = await router.handle(event('GET /quick/config', {
      claims: webSessionClaims()
    }));
    openApiFailure = await router.handle(event('GET /quick/openapi.json', {
      claims: webSessionClaims()
    }));
    secretFailure = await router.handle(event('GET /quick/config/secret', {
      claims: webSessionClaims()
    }));
  } finally {
    console.error = original;
  }

  assert.equal(configFailure.statusCode, 500);
  assert.equal(openApiFailure.statusCode, 500);
  assert.equal(secretFailure.statusCode, 503);

  const ticketRequests = [
    event('GET /tickets', { claims: webSessionClaims() }),
    event('GET /tickets/{id}', { id: 'TK-000001', claims: webSessionClaims() }),
    event('GET /tickets', { claims: quickTokenClaims() }),
    event('GET /tickets/{id}', { id: 'TK-000001', claims: quickTokenClaims() }),
    event('GET /tickets', { claims: { username: 'quick-user' } }),
    event('GET /tickets/{id}', { id: 'TK-000001', claims: { username: 'quick-user' } })
  ];

  for (const request of ticketRequests) {
    const baseline = await baselineRouter.handle(request);
    const afterSetupFailure = await router.handle(request);
    assert.deepEqual(afterSetupFailure, baseline, request.routeKey);
  }
});

test('create, list, get, patch, complete and reopen flow', async () => {
  let now = '2026-12-16T01:00:00.000Z';
  const tickets = new InMemoryTicketRepo();
  const counters = new InMemoryCounterRepo();
  const router = createRouter({ tickets, counters, clock: () => now });

  const created = await router.handle(event('POST /tickets', {
    body: { title: 'Máy sấy lúa dừng', description: 'Máy dừng giữa ca sấy.', category: 'technical', priority: 'high' }
  }));
  assert.equal(created.statusCode, 201);
  assert.equal(payload(created).ticketId, 'TK-000001');
  assert.equal(payload(created).status, 'open');
  assert.equal(payload(created).isOverdue, false);

  const second = await router.handle(event('POST /tickets', {
    body: { title: 'Cần quyền ERP', description: 'Nhân viên mới cần tài khoản ERP.', category: 'account', priority: 'medium' }
  }));
  assert.equal(payload(second).ticketId, 'TK-000002');

  const list = await router.handle(event('GET /tickets'));
  assert.equal(list.statusCode, 200);
  assert.deepEqual(payload(list).items.map((ticket) => ticket.ticketId), ['TK-000002', 'TK-000001']);

  now = '2026-12-16T02:00:00.000Z';
  const patched = await router.handle(event('PATCH /tickets/{id}', {
    id: 'TK-000001',
    body: { status: 'in-progress', resolver: 'resolver@example.com', resolverNote: 'Đang kiểm tra' }
  }));
  assert.equal(patched.statusCode, 200);
  assert.equal(payload(patched).resolver, 'resolver@example.com');
  assert.equal(payload(patched).updatedAt, now);

  now = '2026-12-16T03:00:00.000Z';
  const done = await router.handle(event('PATCH /tickets/{id}', {
    id: 'TK-000001',
    body: { status: 'done', resolverNote: 'Đã thay cảm biến' }
  }));
  assert.equal(payload(done).resolvedAt, now);

  now = '2026-12-16T04:00:00.000Z';
  const reopened = await router.handle(event('PATCH /tickets/{id}', {
    id: 'TK-000001',
    body: { status: 'open' }
  }));
  assert.equal(Object.hasOwn(payload(reopened), 'resolvedAt'), false);

  const fetched = await router.handle(event('GET /tickets/{id}', { id: 'TK-000001' }));
  assert.equal(fetched.statusCode, 200);
  assert.equal(payload(fetched).ticketId, 'TK-000001');
});

test('router rejects malformed requests without exposing internals', async () => {
  const { router } = setup();
  const invalidJson = event('POST /tickets');
  invalidJson.body = '{bad json';
  assert.deepEqual(payload(await router.handle(invalidJson)), { error: 'INVALID_JSON' });
  assert.deepEqual(payload(await router.handle(event('POST /tickets', {
    body: { title: 'Ticket', description: 'Mô tả', category: 'unknown', priority: 'low' }
  }))), { error: 'INVALID_ENUM', field: 'category' });
  assert.deepEqual(payload(await router.handle(event('PATCH /tickets/{id}', {
    id: 'TK-000001', body: { title: 'not allowed' }
  }))), { error: 'UNKNOWN_FIELD', field: 'title' });
  assert.deepEqual(payload(await router.handle(event('PATCH /tickets/{id}', {
    id: 'TK-000001', body: {}
  }))), { error: 'EMPTY_PATCH' });

  const noEmail = await router.handle(event('GET /tickets', { email: null }));
  assert.equal(noEmail.statusCode, 401);
  assert.deepEqual(payload(noEmail), { error: 'UNAUTHORIZED' });
  assert.equal((await router.handle(event('GET /tickets/{id}', { id: 'TK-999999' }))).statusCode, 404);
  assert.equal((await router.handle(event('GET /tickets/{id}', { id: 'bad' }))).statusCode, 404);
  assert.equal((await router.handle({ routeKey: 'DELETE /tickets/{id}' })).statusCode, 401);
  assert.equal((await router.handle({ routeKey: 'DELETE /tickets/{id}', requestContext: { authorizer: { jwt: { claims: { email: 'a@b.com' } } } } })).statusCode, 404);
});

test('access-token username identity can list, get and patch tickets', async () => {
  const tickets = new InMemoryTicketRepo([storedTicket()]);
  const router = createRouter({ tickets, counters: new InMemoryCounterRepo(), clock: () => '2026-12-16T01:00:00.000Z' });
  const claims = { username: 'quick-user' };

  const list = await router.handle(event('GET /tickets', { claims }));
  assert.equal(list.statusCode, 200);
  assert.deepEqual(payload(list).items.map((ticket) => ticket.ticketId), ['TK-000001']);

  const fetched = await router.handle(event('GET /tickets/{id}', { id: 'TK-000001', claims }));
  assert.equal(fetched.statusCode, 200);
  assert.equal(payload(fetched).ticketId, 'TK-000001');

  const patched = await router.handle(event('PATCH /tickets/{id}', {
    id: 'TK-000001',
    claims,
    body: { category: 'device', status: 'in-progress' }
  }));
  assert.equal(patched.statusCode, 200);
  assert.equal(payload(patched).category, 'device');
  assert.equal((await tickets.get('TK-000001')).category, 'device');
});

test('access-token username identity cannot create or reserve a ticket ID', async () => {
  const counters = new InMemoryCounterRepo();
  const tickets = new InMemoryTicketRepo();
  const router = createRouter({ tickets, counters, clock: () => '2026-12-16T01:00:00.000Z' });

  const response = await router.handle(event('POST /tickets', {
    claims: { username: 'quick-user' },
    body: { title: 'Ticket', description: 'Description', category: 'technical', priority: 'high' }
  }));

  assert.equal(response.statusCode, 401);
  assert.deepEqual(payload(response), { error: 'UNAUTHORIZED' });
  assert.deepEqual(await counters.reserve(1), { first: 1, last: 1 });
  assert.deepEqual(await tickets.list(), []);
});

test('empty claims return 401 on every ticket route', async () => {
  const { router } = setup();
  const create = { title: 'Ticket', description: 'Description', category: 'technical', priority: 'high' };
  const requests = [
    event('GET /tickets', { claims: {} }),
    event('POST /tickets', { claims: {}, body: create }),
    event('GET /tickets/{id}', { id: 'TK-000001', claims: {} }),
    event('PATCH /tickets/{id}', { id: 'TK-000001', claims: {}, body: { category: 'device' } })
  ];

  for (const request of requests) {
    const response = await router.handle(request);
    assert.equal(response.statusCode, 401, request.routeKey);
    assert.deepEqual(payload(response), { error: 'UNAUTHORIZED' }, request.routeKey);
  }
});

test('an ID-token list request without query parameters returns the unfiltered ticket body', async () => {
  const tickets = new InMemoryTicketRepo([
    storedTicket({ ticketId: 'TK-000001', title: 'Older', createdAt: '2026-12-15T00:00:00.000Z' }),
    storedTicket({ ticketId: 'TK-000002', title: 'Newer', createdAt: '2026-12-16T00:00:00.000Z', category: 'account', priority: 'high' })
  ]);
  const router = createRouter({ tickets, counters: new InMemoryCounterRepo(), clock: () => '2026-12-16T01:00:00.000Z' });

  const response = await router.handle(event('GET /tickets', { email: 'user@example.com' }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(payload(response), {
    items: [
      {
        ticketId: 'TK-000002',
        title: 'Newer',
        description: 'Description',
        category: 'account',
        priority: 'high',
        status: 'open',
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
        dueAt: '2026-12-17T00:00:00.000Z',
        createdBy: 'owner@example.com',
        resolver: '',
        resolverNote: '',
        aiSuggestion: '',
        source: 'manual',
        isOverdue: false
      },
      {
        ticketId: 'TK-000001',
        title: 'Older',
        description: 'Description',
        category: 'technical',
        priority: 'medium',
        status: 'open',
        createdAt: '2026-12-15T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
        dueAt: '2026-12-17T00:00:00.000Z',
        createdBy: 'owner@example.com',
        resolver: '',
        resolverNote: '',
        aiSuggestion: '',
        source: 'manual',
        isOverdue: false
      }
    ]
  });
});

test('list filters by status before applying the limit', async () => {
  const tickets = new InMemoryTicketRepo([
    storedTicket({ ticketId: 'TK-000001', status: 'done', createdAt: '2026-12-16T05:00:00.000Z' }),
    storedTicket({ ticketId: 'TK-000002', status: 'open', createdAt: '2026-12-16T01:00:00.000Z' }),
    storedTicket({ ticketId: 'TK-000003', status: 'in-progress', createdAt: '2026-12-16T04:00:00.000Z' }),
    storedTicket({ ticketId: 'TK-000004', status: 'open', createdAt: '2026-12-16T03:00:00.000Z' }),
    storedTicket({ ticketId: 'TK-000005', status: 'open', createdAt: '2026-12-16T02:00:00.000Z' })
  ]);
  const router = createRouter({ tickets, counters: new InMemoryCounterRepo(), clock: () => '2026-12-16T06:00:00.000Z' });

  const response = await router.handle(event('GET /tickets', {
    query: { status: 'open', limit: '2' }
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(payload(response).items.map((ticket) => ticket.ticketId), ['TK-000004', 'TK-000005']);
});

test('list rejects a zero limit with INVALID_LIMIT', async () => {
  const { router } = setup();

  const response = await router.handle(event('GET /tickets', { query: { limit: '0' } }));

  assert.equal(response.statusCode, 400);
  assert.deepEqual(payload(response), { error: 'INVALID_LIMIT', field: 'limit' });
});

test('unexpected errors return a generic 500 response', async () => {
  const tickets = { list: async () => { throw new Error('secret database detail'); } };
  const router = createRouter({ tickets, counters: new InMemoryCounterRepo(), clock: () => '2026-12-16T01:00:00.000Z' });
  const original = console.error;
  console.error = () => {};
  try {
    const response = await router.handle(event('GET /tickets'));
    assert.equal(response.statusCode, 500);
    assert.deepEqual(payload(response), { error: 'INTERNAL' });
    assert.equal(response.body.includes('secret'), false);
  } finally {
    console.error = original;
  }
});

// Property 5: New tickets ignore client-controlled fields — Validates: Requirements 7.2, 7.3, 4.4, 4.5
test('Property 5: new tickets ignore client-controlled fields', async () => {
  const valid = fc.record({
    title: fc.string({ minLength: 1, maxLength: 30 }).filter((value) => value.trim().length > 0),
    description: fc.string({ minLength: 1, maxLength: 100 }).filter((value) => value.trim().length > 0),
    category: fc.constantFrom(...CATEGORIES),
    priority: fc.constantFrom(...PRIORITIES)
  });
  await fc.assert(fc.asyncProperty(valid, fc.jsonValue(), async (input, extra) => {
    const now = '2026-12-16T01:00:00.000Z';
    const { router } = setup(now);
    const response = await router.handle(event('POST /tickets', {
      body: {
        ...input,
        ticketId: 'TK-999999',
        status: 'done',
        createdAt: '2000-01-01T00:00:00.000Z',
        updatedAt: '2000-01-01T00:00:00.000Z',
        dueAt: '2000-01-01T00:00:00.000Z',
        resolvedAt: '2000-01-01T00:00:00.000Z',
        createdBy: 'attacker@example.com',
        resolver: 'attacker@example.com',
        resolverNote: 'injected',
        source: 'seed',
        extra
      }
    }));
    assert.equal(response.statusCode, 201);
    const ticket = payload(response);
    assert.match(ticket.ticketId, /^TK-\d{6,}$/);
    assert.notEqual(ticket.ticketId, 'TK-999999');
    assert.equal(ticket.status, 'open');
    assert.equal(ticket.source, 'manual');
    assert.equal(ticket.resolver, '');
    assert.equal(ticket.resolverNote, '');
    assert.equal(ticket.createdBy, 'user@example.com');
    assert.equal(ticket.createdAt, now);
    assert.equal(ticket.updatedAt, now);
  }), { numRuns: 100 });
});

// Property 10: Ticket list is sorted newest first — Validates: Requirements 8.2
test('Property 10: ticket list is sorted newest first', async () => {
  const ticketsArbitrary = fc.array(fc.record({
    ticketId: fc.integer({ min: 1, max: 1_000_000 }).map((value) => `TK-${String(value).padStart(6, '0')}`),
    title: fc.string(),
    createdAt: fc.integer({ min: 0, max: 4_000_000_000_000 }).map((value) => new Date(value).toISOString())
  }), { maxLength: 30 });
  await fc.assert(fc.asyncProperty(ticketsArbitrary, async (stored) => {
    const unique = [...new Map(stored.map((ticket) => [ticket.ticketId, ticket])).values()];
    const repo = new InMemoryTicketRepo(unique);
    const router = createRouter({ tickets: repo, counters: new InMemoryCounterRepo(), clock: () => '2026-12-16T01:00:00.000Z' });
    const response = await router.handle(event('GET /tickets'));
    const { items } = payload(response);
    assert.equal(items.length, unique.length);
    for (let index = 1; index < items.length; index += 1) {
      assert.ok(Date.parse(items[index - 1].createdAt) >= Date.parse(items[index].createdAt));
    }
  }), { numRuns: 100 });
});
