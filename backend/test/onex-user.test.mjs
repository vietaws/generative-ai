import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { InMemoryCounterRepo, InMemoryTicketRepo } from '../src/repo.mjs';
import { channelFor, createRouter } from '../src/router.mjs';
import { createEmailLookup } from '../src/user-directory.mjs';

// OneX Agent module 06 (bedrock-agentcore/06-identity): AgentCore Gateway
// calls the Ticket API with the signed-in user's own access token, issued to
// the onex-user-connector client (authorization code grant). These tests pin
// that such a token is recorded as the user (email looked up, L4) with
// source = agent and channel = onex, and that web, Quick and the module 04
// M2M token keep their behaviour.

const WEB_CLIENT_ID = 'web-client-id-for-user-test';
const QUICK_CLIENT_ID = 'quick-client-id-for-user-test';
const ONEX_CLIENT_ID = 'onex-connector-id-for-user-test';
const ONEX_USER_CLIENT_ID = 'onex-user-connector-id-for-user-test';
const ONEX_SCOPE = 'ticket-api/tickets';
const CLIENTS = Object.freeze({
  web: WEB_CLIENT_ID,
  quick: QUICK_CLIENT_ID,
  onexConnector: ONEX_CLIENT_ID,
  onexScope: ONEX_SCOPE,
  onexUserConnector: ONEX_USER_CLIENT_ID
});
const NOW = '2026-12-17T03:00:00.000Z';
const VIET_SUB = 'd93a453c-9041-708f-b0d0-e839d14fe55e';
const VIET_EMAIL = 'hello@viet.vn';
const NEW_TICKET = Object.freeze({
  title: 'Cảm biến kho lạnh Bình Dương vượt ngưỡng',
  description: 'Cảm biến nhiệt độ kho lạnh Bình Dương báo vượt ngưỡng bảo quản.',
  category: 'technical',
  priority: 'high'
});

// Claims of a Cognito access token from the authorization code grant: the
// username is the sub (email is the sign-in alias), and there is no email claim.
function userClaims(overrides = {}) {
  return {
    token_use: 'access',
    client_id: ONEX_USER_CLIENT_ID,
    sub: VIET_SUB,
    username: VIET_SUB,
    scope: 'openid email',
    ...overrides
  };
}

function event(routeKey, claims, { body, id } = {}) {
  return {
    routeKey,
    body: body === undefined ? undefined : JSON.stringify(body),
    pathParameters: id === undefined ? undefined : { id },
    requestContext: { authorizer: { jwt: { claims } } }
  };
}

function storedTicket(overrides = {}) {
  return {
    ticketId: 'TK-000001',
    title: 'Ticket',
    description: 'Mô tả',
    category: 'account',
    priority: 'medium',
    status: 'open',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    dueAt: '2026-12-17T00:00:00.000Z',
    createdBy: 'pham.thu.ha@demo.local',
    resolver: '',
    resolverNote: '',
    aiSuggestion: '',
    source: 'seed',
    ...overrides
  };
}

function directory(users = { [VIET_SUB]: VIET_EMAIL }) {
  const calls = [];
  const lookupEmail = async (username) => {
    calls.push(username);
    if (username === 'broken') throw new Error('Cognito is down');
    return users[username] ?? null;
  };
  return { lookupEmail, calls };
}

async function setup({ clients = CLIENTS, tickets = [], lookup = directory() } = {}) {
  const ticketRepo = new InMemoryTicketRepo(tickets);
  const counters = new InMemoryCounterRepo();
  if (tickets.length > 0) await counters.reserve(tickets.length);
  const router = createRouter({
    tickets: ticketRepo,
    counters,
    quickSetup: { webClientId: WEB_CLIENT_ID },
    webClientId: WEB_CLIENT_ID,
    clients,
    lookupEmail: lookup.lookupEmail,
    clock: () => NOW
  });
  return { router, tickets: ticketRepo, counters, lookup };
}

const body = (response) => JSON.parse(response.body);

test('a user-connector token creates and updates tickets as the signed-in user', async () => {
  const { router, tickets } = await setup({ tickets: [storedTicket()] });

  const created = await router.handle(event('POST /tickets', userClaims(), { body: NEW_TICKET }));
  assert.equal(created.statusCode, 201);
  const ticket = body(created);
  assert.equal(ticket.createdBy, VIET_EMAIL);
  assert.equal(ticket.updatedBy, VIET_EMAIL);
  assert.equal(ticket.source, 'agent');
  assert.equal(ticket.channel, 'onex');

  const patched = await router.handle(event('PATCH /tickets/{id}', userClaims(), {
    id: 'TK-000001',
    body: { status: 'in-progress', resolver: VIET_EMAIL }
  }));
  assert.equal(patched.statusCode, 200);
  const saved = await tickets.get('TK-000001');
  assert.equal(saved.updatedBy, VIET_EMAIL);
  assert.equal(saved.updatedChannel, 'onex');
  assert.equal(saved.createdBy, 'pham.thu.ha@demo.local');
});

test('the email comes from the verified username, never from the body', async () => {
  const { router, lookup } = await setup();
  const created = body(await router.handle(event('POST /tickets', userClaims(), {
    body: { ...NEW_TICKET, createdBy: 'boss@demo.local', source: 'manual', channel: 'web' }
  })));
  assert.equal(created.createdBy, VIET_EMAIL);
  assert.equal(created.source, 'agent');
  assert.equal(created.channel, 'onex');
  assert.deepEqual(lookup.calls, [VIET_SUB]);
});

test('an email claim in the token is used as is, without a lookup', async () => {
  const { router, lookup } = await setup();
  const created = body(await router.handle(event('POST /tickets', userClaims({ email: 'claim@viet.vn' }), { body: NEW_TICKET })));
  assert.equal(created.createdBy, 'claim@viet.vn');
  assert.deepEqual(lookup.calls, []);
});

test('without an email (unknown user or lookup failure) reads work and creates get 401', async () => {
  for (const username of ['unknown-user', 'broken']) {
    const { router, counters } = await setup({ tickets: [storedTicket()] });
    const claims = userClaims({ username, sub: username });
    assert.equal((await router.handle(event('GET /tickets', claims))).statusCode, 200, username);
    const create = await router.handle(event('POST /tickets', claims, { body: NEW_TICKET }));
    assert.equal(create.statusCode, 401, username);
    assert.deepEqual(await counters.reserve(1), { first: 2, last: 2 }, `${username}: no ID reserved`);
  }
});

test('only the user-connector client gets the lookup; Quick and the M2M token are unchanged', async () => {
  const { router, lookup } = await setup({ tickets: [storedTicket()] });

  const quick = { token_use: 'access', client_id: QUICK_CLIENT_ID, username: VIET_SUB };
  assert.equal((await router.handle(event('POST /tickets', quick, { body: NEW_TICKET }))).statusCode, 401);

  const otherClient = userClaims({ client_id: 'someone-else' });
  assert.equal((await router.handle(event('POST /tickets', otherClient, { body: NEW_TICKET }))).statusCode, 401);

  const idToken = userClaims({ token_use: 'id', aud: ONEX_USER_CLIENT_ID });
  assert.equal((await router.handle(event('POST /tickets', idToken, { body: NEW_TICKET }))).statusCode, 401);

  const m2m = { token_use: 'access', client_id: ONEX_CLIENT_ID, sub: ONEX_CLIENT_ID, scope: ONEX_SCOPE };
  const created = body(await router.handle(event('POST /tickets', m2m, { body: NEW_TICKET })));
  assert.equal(created.createdBy, 'onex-agent');

  assert.deepEqual(lookup.calls, []);
});

test('the user connector is not recognised when it is not configured', async () => {
  const { router, lookup } = await setup({ clients: { ...CLIENTS, onexUserConnector: undefined } });
  const create = await router.handle(event('POST /tickets', userClaims({ client_id: undefined }), { body: NEW_TICKET }));
  assert.equal(create.statusCode, 401);
  assert.deepEqual(lookup.calls, []);
});

test('a user-connector token cannot use the Quick setup routes', async () => {
  const { router } = await setup();
  for (const routeKey of ['GET /quick/config', 'GET /quick/openapi.json', 'GET /quick/config/secret']) {
    assert.equal((await router.handle(event(routeKey, userClaims()))).statusCode, 403, routeKey);
  }
});

test('channelFor maps the user connector to onex', () => {
  assert.equal(channelFor({ token_use: 'access', client_id: ONEX_USER_CLIENT_ID }, CLIENTS), 'onex');
  assert.equal(channelFor({ token_use: 'access', client_id: ONEX_USER_CLIENT_ID }, { ...CLIENTS, onexUserConnector: undefined }), 'unknown');
});

// ── email lookup ────────────────────────────────────────────────────────────

test('email lookup reads the email attribute and caches it per username', async () => {
  const requests = [];
  let clock = 0;
  const lookupEmail = createEmailLookup({
    userPoolId: 'ap-southeast-1_Example',
    now: () => clock,
    ttlMs: 1000,
    adminGetUser: async (input) => {
      requests.push(input);
      return { UserAttributes: [{ Name: 'sub', Value: VIET_SUB }, { Name: 'email', Value: VIET_EMAIL }] };
    }
  });
  assert.equal(await lookupEmail(VIET_SUB), VIET_EMAIL);
  assert.equal(await lookupEmail(VIET_SUB), VIET_EMAIL);
  assert.deepEqual(requests, [{ UserPoolId: 'ap-southeast-1_Example', Username: VIET_SUB }]);
  clock = 1001;
  assert.equal(await lookupEmail(VIET_SUB), VIET_EMAIL);
  assert.equal(requests.length, 2, 'expired entries are looked up again');
});

test('email lookup returns null without a pool, username or email, and does not cache misses', async () => {
  let calls = 0;
  const noEmail = createEmailLookup({ userPoolId: 'pool', adminGetUser: async () => { calls += 1; return { UserAttributes: [] }; } });
  assert.equal(await noEmail('user'), null);
  assert.equal(await noEmail('user'), null);
  assert.equal(calls, 2);
  assert.equal(await noEmail(''), null);
  assert.equal(await noEmail(undefined), null);
  const noPool = createEmailLookup({ userPoolId: '', adminGetUser: async () => { throw new Error('not called'); } });
  assert.equal(await noPool('user'), null);
});

test('email lookup cache is bounded', async () => {
  const lookupEmail = createEmailLookup({
    userPoolId: 'pool',
    maxEntries: 2,
    adminGetUser: async ({ Username }) => ({ UserAttributes: [{ Name: 'email', Value: `${Username}@viet.vn` }] })
  });
  for (const name of ['a', 'b', 'c']) assert.equal(await lookupEmail(name), `${name}@viet.vn`);
});

// ── infrastructure (L1, L2, L4) ─────────────────────────────────────────────

test('template adds the OneX clients, audience, lookup permission and env (additive)', () => {
  const template = readFileSync(new URL('../../infra/template.yaml', import.meta.url), 'utf8');
  for (const resource of ['UserPoolClient:', 'QuickUserPoolClient:', 'OneXConnectorClient:', 'OneXUserConnectorClient:', 'OneXUiClient:']) {
    assert.match(template, new RegExp(`^  ${resource}`, 'm'), resource);
  }
  const audience = template.slice(template.indexOf('Audience:'), template.indexOf('Issuer:'));
  for (const client of ['UserPoolClient', 'QuickUserPoolClient', 'OneXConnectorClient', 'OneXUserConnectorClient']) {
    assert.match(audience, new RegExp(`!Ref ${client}\\b`), client);
  }
  // Module 08 (L7) adds OneXUiClient to the audience: see onex-browser.test.mjs.
  assert.match(template, /cognito-idp:AdminGetUser/);
  assert.match(template, /ONEX_USER_CONNECTOR_CLIENT_ID: !Ref OneXUserConnectorClient/);
  assert.match(template, /^ {10}USER_POOL_ID: !Ref UserPool$/m);
  assert.doesNotMatch(template, /^\s+AuthorizationScopes:/m, 'no route authorizationScopes (would break web and Quick)');

  const userConnector = template.slice(template.indexOf('  OneXUserConnectorClient:'), template.indexOf('  OneXUiClient:'));
  assert.match(userConnector, /GenerateSecret: true/);
  assert.match(userConnector, /- code\n/);
  assert.doesNotMatch(userConnector, /client_credentials/, 'Cognito does not allow client_credentials next to code');
  const ui = template.slice(template.indexOf('  OneXUiClient:'), template.indexOf('  AmplifyApp:'));
  assert.match(ui, /GenerateSecret: false/);
  assert.match(ui, /- code\n/);
  assert.doesNotMatch(ui, /implicit/);
});
