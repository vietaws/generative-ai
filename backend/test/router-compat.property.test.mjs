import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { CATEGORIES, PRIORITIES, SLA_HOURS, STATUSES } from '../src/domain.mjs';
import { InMemoryCounterRepo, InMemoryTicketRepo } from '../src/repo.mjs';
import { createRouter } from '../src/router.mjs';

// Property 6: Existing ticket API behavior is preserved
// **Validates: Requirements 5.3, 5.7, 9.8**
//
// Independent regression oracle: every request is sent to the current router
// with a setup service and to the same router without one (the pre-feature
// wiring). Responses must be identical. Explicit assertions then pin the
// documented ticket semantics: identity, access, create-before-reservation,
// list filtering, aiSuggestion normalization and resolvedAt transitions.
// Module 04 (OneX Agent) added updatedBy, channel and updatedChannel to
// writes; the oracles below include them and both routers get the same
// client IDs, including the OneX connector, so existing tokens are shown to be
// unaffected by it.

const WEB_CLIENT_ID = 'web-client-id-for-router-compat';
const QUICK_CLIENT_ID = 'quick-client-id-for-router-compat';
const ONEX_CONNECTOR_CLIENT_ID = 'onex-connector-id-for-router-compat';
const CLIENTS = Object.freeze({
  web: WEB_CLIENT_ID,
  quick: QUICK_CLIENT_ID,
  onexConnector: ONEX_CONNECTOR_CLIENT_ID,
  onexScope: 'ticket-api/tickets'
});
const NOW = '2026-12-16T12:00:00.000Z';
const RUNS = { numRuns: 200 };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const email = fc.emailAddress();
const username = fc.stringMatching(/^[A-Za-z0-9_-]{1,24}$/);
const nonEmptyText = (maxLength) => fc.string({ minLength: 1, maxLength })
  .filter((value) => value.trim().length > 0);

const validCreate = fc.record({
  title: nonEmptyText(200),
  description: nonEmptyText(5000),
  category: fc.constantFrom(...CATEGORIES),
  priority: fc.constantFrom(...PRIORITIES)
});

const validPatch = fc.record({
  status: fc.constantFrom(...STATUSES),
  resolver: fc.oneof(fc.constant(''), email),
  resolverNote: fc.string({ maxLength: 2000 }),
  category: fc.constantFrom(...CATEGORIES),
  aiSuggestion: fc.string({ maxLength: 4000 })
}, { requiredKeys: [] }).filter((patch) => Object.keys(patch).length > 0);

// Tagged invalid patches. Responses are compared to the baseline router.
const invalidPatch = fc.oneof(
  fc.constant({}),
  fc.constant(null),
  fc.constant('text'),
  fc.record({ status: fc.string().filter((value) => !STATUSES.includes(value)) }),
  fc.record({ resolver: fc.string({ minLength: 1 }).filter((value) => !EMAIL_PATTERN.test(value)) }),
  fc.record({ resolverNote: fc.string({ minLength: 2001, maxLength: 2050 }) }),
  fc.record({ category: fc.string().filter((value) => !CATEGORIES.includes(value)) }),
  fc.record({ aiSuggestion: fc.integer() }),
  fc.record({ title: fc.string() })
);

const patchCase = fc.oneof(
  { weight: 8, arbitrary: validPatch.map((patch) => ({ patch, valid: true })) },
  { weight: 2, arbitrary: invalidPatch.map((patch) => ({ patch, valid: false })) }
);

// Claim profiles valid for Ticket_API before this feature.
const webIdClaims = fc.record({ email, username }).map(({ email: emailValue, username: usernameValue }) => ({
  kind: 'web-id',
  email: emailValue,
  username: usernameValue,
  claims: {
    token_use: 'id',
    aud: WEB_CLIENT_ID,
    email: emailValue,
    username: usernameValue,
    'cognito:username': usernameValue
  }
}));

const webAccessClaims = username.map((usernameValue) => ({
  kind: 'web-access',
  email: null,
  username: usernameValue,
  claims: {
    token_use: 'access',
    client_id: WEB_CLIENT_ID,
    username: usernameValue
  }
}));

const quickAccessClaims = username.map((usernameValue) => ({
  kind: 'quick-access',
  email: null,
  username: usernameValue,
  claims: {
    token_use: 'access',
    client_id: QUICK_CLIENT_ID,
    username: usernameValue
  }
}));

const usernameOnlyClaims = username.map((usernameValue) => ({
  kind: 'username-only',
  email: null,
  username: usernameValue,
  claims: { username: usernameValue }
}));

const claimProfile = fc.oneof(
  webIdClaims,
  webAccessClaims,
  quickAccessClaims,
  usernameOnlyClaims
);

// Arbitrary claim shapes for the identity rule: non-empty email wins,
// otherwise non-empty username, otherwise no caller identity.
const identityClaims = fc.record({
  email: fc.oneof(
    fc.constant(undefined),
    fc.constant(''),
    fc.emailAddress(),
    fc.string({ minLength: 1, maxLength: 24 })
  ),
  username: fc.oneof(
    fc.constant(undefined),
    fc.constant(''),
    fc.string({ minLength: 1, maxLength: 24 })
  ),
  token_use: fc.constantFrom('id', 'access', undefined),
  aud: fc.constantFrom(WEB_CLIENT_ID, QUICK_CLIENT_ID, undefined),
  client_id: fc.constantFrom(WEB_CLIENT_ID, QUICK_CLIENT_ID, undefined)
});

const isoTimestamp = fc.integer({
  min: Date.parse('2020-01-01T00:00:00.000Z'),
  max: Date.parse('2035-01-01T00:00:00.000Z')
}).map((value) => new Date(value).toISOString());

// Stored tickets may be legacy/seed items: aiSuggestion can be absent or
// non-string, and resolvedAt can be stale. Both must pass through unchanged
// except for the documented read-time normalization.
const storedTicketFields = fc.record({
  title: fc.string({ maxLength: 80 }),
  description: fc.string({ maxLength: 300 }),
  category: fc.constantFrom(...CATEGORIES),
  priority: fc.constantFrom(...PRIORITIES),
  status: fc.constantFrom(...STATUSES),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
  dueAt: isoTimestamp,
  createdBy: email,
  resolver: fc.oneof(fc.constant(''), email),
  resolverNote: fc.string({ maxLength: 200 }),
  source: fc.constantFrom('manual', 'seed'),
  aiSuggestion: fc.oneof(
    fc.string({ maxLength: 4000 }),
    fc.constant(''),
    fc.constant(null),
    fc.integer(),
    fc.constant(undefined)
  ),
  resolvedAt: fc.oneof(fc.constant(undefined), isoTimestamp)
});

function withoutUndefined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

const ticketsArbitrary = fc.array(storedTicketFields.map(withoutUndefined), { maxLength: 15 })
  .map((tickets) => tickets.map((ticket, index) => ({
    ...ticket,
    ticketId: `TK-${String(index + 1).padStart(6, '0')}`
  })));

function idArbitrary(tickets) {
  return fc.oneof(
    fc.constant(undefined),
    fc.constant('bad'),
    fc.constant('TK-999999'),
    tickets.length === 0
      ? fc.constant('TK-000001')
      : fc.constantFrom(...tickets.map((ticket) => ticket.ticketId))
  );
}

const listQuery = fc.oneof(
  fc.constant(undefined),
  fc.constant({}),
  fc.record({ status: fc.constantFrom(...STATUSES) }),
  fc.record({ limit: fc.integer({ min: 1, max: 100 }).map(String) }),
  fc.record({
    status: fc.constantFrom(...STATUSES),
    limit: fc.integer({ min: 1, max: 100 }).map(String)
  }),
  fc.record({ status: fc.constantFrom('bogus', 'DONE', '') }),
  fc.record({ limit: fc.constantFrom('0', '101', '999', '-1', '01', '1.5', 'abc', '') }),
  fc.record({ status: fc.constantFrom(...STATUSES), limit: fc.constantFrom('0', '101', 'abc') }),
  fc.constant({ status: 'bogus', limit: '0' })
);

function event(routeKey, { claims, body, id, query } = {}) {
  return {
    routeKey,
    body: body === undefined ? undefined : JSON.stringify(body),
    pathParameters: id === undefined ? undefined : { id },
    queryStringParameters: query,
    requestContext: { authorizer: { jwt: { claims } } }
  };
}

function payload(response) {
  assert.equal(response.headers['Content-Type'], 'application/json; charset=utf-8');
  return JSON.parse(response.body);
}

function assertSameResponse(actual, expected, label) {
  assert.equal(actual.statusCode, expected.statusCode, `${label}: status`);
  assert.deepEqual(actual.headers, expected.headers, `${label}: headers`);
  assert.deepEqual(payload(actual), payload(expected), `${label}: body`);
}

// The fake setup service must never be reached by a ticket route.
function setupService() {
  return {
    webClientId: WEB_CLIENT_ID,
    getPublicConfig() {
      throw new Error('ticket route reached setup service');
    },
    getOpenApiDocument() {
      throw new Error('ticket route reached setup service');
    },
    async getClientSecret() {
      throw new Error('ticket route reached setup service');
    }
  };
}

function makeRouters(tickets, now = NOW) {
  const baselineTickets = new InMemoryTicketRepo(tickets);
  const baselineCounters = new InMemoryCounterRepo();
  const baseline = createRouter({
    tickets: baselineTickets,
    counters: baselineCounters,
    clients: CLIENTS,
    clock: () => now
  });

  const actualTickets = new InMemoryTicketRepo(tickets);
  const actualCounters = new InMemoryCounterRepo();
  const actual = createRouter({
    tickets: actualTickets,
    counters: actualCounters,
    quickSetup: setupService(),
    webClientId: WEB_CLIENT_ID,
    clients: CLIENTS,
    clock: () => now
  });

  return {
    baseline,
    baselineTickets,
    baselineCounters,
    actual,
    actualTickets,
    actualCounters
  };
}

function ticketSequence(ticketId) {
  const match = /^TK-(\d+)$/.exec(ticketId);
  return match === null ? 0 : Number(match[1]);
}

function compareTickets(left, right) {
  const byCreatedAt = Date.parse(right.createdAt) - Date.parse(left.createdAt);
  if (byCreatedAt !== 0) return byCreatedAt;
  return ticketSequence(right.ticketId) - ticketSequence(left.ticketId);
}

function storedForId(tickets, id) {
  if (typeof id !== 'string') return null;
  const match = /^TK-(\d{6,})$/.exec(id);
  if (match === null) return null;
  const sequence = Number(match[1]);
  if (!Number.isSafeInteger(sequence) || sequence < 1) return null;
  const canonical = `TK-${String(sequence).padStart(6, '0')}`;
  return tickets.find((ticket) => ticket.ticketId === canonical) ?? null;
}

// Independent read model: every field passes through except aiSuggestion is
// normalized to a string and the computed isOverdue flag is added.
function normalizeTicket(ticket, now) {
  return {
    ...ticket,
    aiSuggestion: typeof ticket.aiSuggestion === 'string' ? ticket.aiSuggestion : '',
    isOverdue: ticket.status !== 'done' && Date.parse(now) > Date.parse(ticket.dueAt)
  };
}

function expectedListResponse(tickets, query, now) {
  const input = query ?? {};
  if (Object.hasOwn(input, 'status') && !STATUSES.includes(input.status)) {
    return { statusCode: 400, body: { error: 'INVALID_ENUM', field: 'status' } };
  }
  if (Object.hasOwn(input, 'limit')) {
    const limit = input.limit;
    if (typeof limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > 100) {
      return { statusCode: 400, body: { error: 'INVALID_LIMIT', field: 'limit' } };
    }
  }

  let items = [...tickets].sort(compareTickets);
  if (Object.hasOwn(input, 'status')) {
    items = items.filter((ticket) => ticket.status === input.status);
  }
  if (Object.hasOwn(input, 'limit')) {
    items = items.slice(0, Number(input.limit));
  }
  return { statusCode: 200, body: { items: items.map((ticket) => normalizeTicket(ticket, now)) } };
}

// Independent channel oracle: ID tokens name the client in aud, access tokens
// in client_id.
function expectedChannel(claims) {
  const clientId = claims?.token_use === 'id' ? claims?.aud : claims?.client_id;
  if (clientId === WEB_CLIENT_ID) return 'web';
  if (clientId === QUICK_CLIENT_ID) return 'quick';
  return 'unknown';
}

function expectedPatchedTicket(stored, patch, now, profile) {
  const updated = {
    ...stored,
    ...patch,
    updatedAt: now,
    updatedBy: profile.email ?? profile.username,
    updatedChannel: expectedChannel(profile.claims)
  };
  const nextStatus = patch.status ?? stored.status;
  if (nextStatus !== 'done') {
    delete updated.resolvedAt;
  } else if (stored.status !== 'done') {
    updated.resolvedAt = now;
  }
  return updated;
}

function expectedCreatedTicket(input, createdBy, now, channel) {
  return {
    ticketId: 'TK-000001',
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category,
    priority: input.priority,
    status: 'open',
    createdAt: now,
    updatedAt: now,
    dueAt: new Date(Date.parse(now) + SLA_HOURS[input.priority] * 3_600_000).toISOString(),
    createdBy,
    updatedBy: createdBy,
    resolver: '',
    resolverNote: '',
    aiSuggestion: '',
    source: 'manual',
    channel,
    isOverdue: false
  };
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

test('Property 6: caller identity uses email first, then username, and gates ticket routes', async () => {
  await fc.assert(fc.asyncProperty(identityClaims, validCreate, async (claims, input) => {
    const identityEmail = nonEmptyString(claims.email);
    const identityUsername = nonEmptyString(claims.username);
    const hasIdentity = identityEmail !== null || identityUsername !== null;
    const { baseline, actual, actualCounters } = makeRouters([]);

    const listRequest = () => event('GET /tickets', { claims });
    const list = await actual.handle(listRequest());
    assertSameResponse(list, await baseline.handle(listRequest()), 'GET /tickets');
    assert.equal(list.statusCode, hasIdentity ? 200 : 401);
    if (!hasIdentity) assert.deepEqual(payload(list), { error: 'UNAUTHORIZED' });

    const createRequest = () => event('POST /tickets', { claims, body: input });
    const created = await actual.handle(createRequest());
    assertSameResponse(created, await baseline.handle(createRequest()), 'POST /tickets');
    if (identityEmail === null) {
      assert.equal(created.statusCode, 401);
      assert.deepEqual(payload(created), { error: 'UNAUTHORIZED' });
      // Identity without email never reserves an ID.
      assert.deepEqual(await actualCounters.reserve(1), { first: 1, last: 1 });
    } else {
      assert.equal(created.statusCode, 201);
      assert.deepEqual(payload(created), expectedCreatedTicket(input, identityEmail, NOW, expectedChannel(claims)));
      assert.deepEqual(await actualCounters.reserve(1), { first: 2, last: 2 });
    }
  }), RUNS);
});

test('Property 6: list status, body and filtering are preserved for every token type', async () => {
  await fc.assert(fc.asyncProperty(ticketsArbitrary, claimProfile, listQuery, async (tickets, profile, query) => {
    const { baseline, actual } = makeRouters(tickets);
    const request = () => event('GET /tickets', { claims: profile.claims, query });
    const actualResponse = await actual.handle(request());
    const baselineResponse = await baseline.handle(request());

    assertSameResponse(actualResponse, baselineResponse, `${profile.kind} GET /tickets`);
    const expected = expectedListResponse(tickets, query, NOW);
    assert.equal(actualResponse.statusCode, expected.statusCode, `${profile.kind} list status`);
    assert.deepEqual(payload(actualResponse), expected.body, `${profile.kind} list body`);
    if (expected.statusCode === 200) {
      for (const item of payload(actualResponse).items) {
        assert.equal(typeof item.aiSuggestion, 'string');
      }
    }
  }), RUNS);
});

test('Property 6: GET by ID access and ticket payloads are preserved for every token type', async () => {
  const scenario = ticketsArbitrary.chain((tickets) => fc.record({
    tickets: fc.constant(tickets),
    id: idArbitrary(tickets)
  }));

  await fc.assert(fc.asyncProperty(scenario, claimProfile, async ({ tickets, id }, profile) => {
    const { baseline, actual } = makeRouters(tickets);
    const request = () => event('GET /tickets/{id}', { claims: profile.claims, id });
    const actualResponse = await actual.handle(request());
    const baselineResponse = await baseline.handle(request());

    assertSameResponse(actualResponse, baselineResponse, `${profile.kind} GET /tickets/{id}`);
    const stored = storedForId(tickets, id);
    if (stored === null) {
      assert.equal(actualResponse.statusCode, 404);
      assert.deepEqual(payload(actualResponse), { error: 'NOT_FOUND' });
      return;
    }
    assert.equal(actualResponse.statusCode, 200, `${profile.kind} must be able to GET`);
    assert.deepEqual(payload(actualResponse), normalizeTicket(stored, NOW));
    assert.equal(typeof payload(actualResponse).aiSuggestion, 'string');
  }), RUNS);
});

test('Property 6: PATCH access, aiSuggestion and resolvedAt behavior are preserved', async () => {
  const scenario = ticketsArbitrary.chain((tickets) => fc.record({
    tickets: fc.constant(tickets),
    id: idArbitrary(tickets),
    patchCase
  }));

  await fc.assert(fc.asyncProperty(scenario, claimProfile, async ({ tickets, id, patchCase: current }, profile) => {
    const { baseline, actual, actualTickets } = makeRouters(tickets);
    const request = () => event('PATCH /tickets/{id}', {
      claims: profile.claims,
      id,
      body: current.patch
    });
    const actualResponse = await actual.handle(request());
    const baselineResponse = await baseline.handle(request());

    assertSameResponse(actualResponse, baselineResponse, `${profile.kind} PATCH /tickets/{id}`);
    const stored = storedForId(tickets, id);

    if (!current.valid) {
      // Rejected patches never mutate the ticket.
      if (stored !== null) {
        assert.deepEqual(await actualTickets.get(stored.ticketId), stored);
      }
      return;
    }

    if (stored === null) {
      assert.equal(actualResponse.statusCode, 404);
      assert.deepEqual(payload(actualResponse), { error: 'NOT_FOUND' });
      return;
    }

    assert.equal(actualResponse.statusCode, 200, `${profile.kind} must be able to PATCH`);
    const expectedStored = expectedPatchedTicket(stored, current.patch, NOW, profile);
    const body = payload(actualResponse);
    assert.deepEqual(body, normalizeTicket(expectedStored, NOW));
    assert.deepEqual(await actualTickets.get(stored.ticketId), expectedStored);

    // Explicit resolvedAt transition rules.
    const nextStatus = current.patch.status ?? stored.status;
    if (nextStatus !== 'done') {
      assert.equal(Object.hasOwn(body, 'resolvedAt'), false);
    } else if (stored.status !== 'done') {
      assert.equal(body.resolvedAt, NOW);
    } else {
      assert.equal(body.resolvedAt, stored.resolvedAt);
    }
    assert.equal(typeof body.aiSuggestion, 'string');
    assert.equal(
      body.aiSuggestion,
      typeof expectedStored.aiSuggestion === 'string' ? expectedStored.aiSuggestion : ''
    );
  }), RUNS);
});

test('Property 6: POST requires email before ID reservation for every token type', async () => {
  await fc.assert(fc.asyncProperty(validCreate, claimProfile, async (input, profile) => {
    const { baseline, actual, actualTickets, actualCounters } = makeRouters([]);
    const request = () => event('POST /tickets', { claims: profile.claims, body: input });
    const actualResponse = await actual.handle(request());
    const baselineResponse = await baseline.handle(request());

    assertSameResponse(actualResponse, baselineResponse, `${profile.kind} POST /tickets`);

    if (profile.email === null) {
      assert.equal(actualResponse.statusCode, 401, `${profile.kind} must not create`);
      assert.deepEqual(payload(actualResponse), { error: 'UNAUTHORIZED' });
      assert.deepEqual(await actualCounters.reserve(1), { first: 1, last: 1 });
      assert.deepEqual(await actualTickets.list(), []);
      return;
    }

    assert.equal(actualResponse.statusCode, 201);
    const body = payload(actualResponse);
    assert.deepEqual(body, expectedCreatedTicket(input, profile.email, NOW, expectedChannel(profile.claims)));
    assert.equal(body.createdBy, profile.email);
    assert.notEqual(body.createdBy, profile.username);
    assert.equal(body.aiSuggestion, '');
    assert.deepEqual(await actualCounters.reserve(1), { first: 2, last: 2 });
    assert.deepEqual(await actualTickets.get('TK-000001'), {
      ticketId: body.ticketId,
      title: body.title,
      description: body.description,
      category: body.category,
      priority: body.priority,
      status: body.status,
      createdAt: body.createdAt,
      updatedAt: body.updatedAt,
      dueAt: body.dueAt,
      createdBy: body.createdBy,
      updatedBy: body.updatedBy,
      resolver: body.resolver,
      resolverNote: body.resolverNote,
      aiSuggestion: body.aiSuggestion,
      source: body.source,
      channel: body.channel
    });
  }), RUNS);
});