import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { InMemoryCounterRepo, InMemoryTicketRepo } from '../src/repo.mjs';
import { channelFor, createRouter } from '../src/router.mjs';

// OneX Agent module 08 (bedrock-agentcore/08-browser), legacy change L7:
// the OneX Browser tools drive this website in AgentCore Browser with the
// signed-in user's ID token of the onex-ui client. The website sends that ID
// token to the Ticket API as it sends its own. These tests pin that such a
// token is recorded as the user (email from the token) with source = agent
// and channel = onex, and that web, Quick and the other OneX clients keep
// their behaviour.

const WEB_CLIENT_ID = 'web-client-id-for-browser-test';
const QUICK_CLIENT_ID = 'quick-client-id-for-browser-test';
const ONEX_CLIENT_ID = 'onex-connector-id-for-browser-test';
const ONEX_USER_CLIENT_ID = 'onex-user-connector-id-for-browser-test';
const ONEX_UI_CLIENT_ID = 'onex-ui-id-for-browser-test';
const CLIENTS = Object.freeze({
  web: WEB_CLIENT_ID,
  quick: QUICK_CLIENT_ID,
  onexConnector: ONEX_CLIENT_ID,
  onexScope: 'ticket-api/tickets',
  onexUserConnector: ONEX_USER_CLIENT_ID,
  onexUi: ONEX_UI_CLIENT_ID
});
const NOW = '2026-12-18T03:00:00.000Z';
const VIET_SUB = 'd93a453c-9041-708f-b0d0-e839d14fe55e';
const VIET_EMAIL = 'hello@viet.vn';
const NEW_TICKET = Object.freeze({
  title: 'Máy in nhãn Cần Thơ kẹt giấy',
  description: 'Máy in nhãn dây chuyền đóng gói Cần Thơ kẹt giấy liên tục từ sáng.',
  category: 'device',
  priority: 'medium'
});

// Claims of a Cognito ID token of the onex-ui client (what the website sends).
function idClaims(overrides = {}) {
  return {
    token_use: 'id',
    aud: ONEX_UI_CLIENT_ID,
    sub: VIET_SUB,
    email: VIET_EMAIL,
    email_verified: 'true',
    'cognito:username': VIET_SUB,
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

function storedTicket() {
  return {
    ticketId: 'TK-000001',
    title: 'Cảm biến kho lạnh Bình Dương vượt ngưỡng',
    description: 'Mô tả',
    category: 'technical',
    priority: 'high',
    status: 'in-progress',
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    dueAt: '2026-12-17T04:00:00.000Z',
    createdBy: 'pham.thu.ha@demo.local',
    resolver: VIET_EMAIL,
    resolverNote: '',
    aiSuggestion: '',
    source: 'seed'
  };
}

async function setup({ clients = CLIENTS } = {}) {
  const tickets = new InMemoryTicketRepo([storedTicket()]);
  const counters = new InMemoryCounterRepo();
  await counters.reserve(1);
  const lookups = [];
  const router = createRouter({
    tickets,
    counters,
    quickSetup: { webClientId: WEB_CLIENT_ID },
    webClientId: WEB_CLIENT_ID,
    clients,
    lookupEmail: async (username) => { lookups.push(username); return null; },
    clock: () => NOW
  });
  return { router, tickets, lookups };
}

const body = (response) => JSON.parse(response.body);

test('the website in AgentCore Browser creates tickets as the user, marked as the AI agent', async () => {
  const { router, lookups } = await setup();
  const created = await router.handle(event('POST /tickets', idClaims(), { body: NEW_TICKET }));
  assert.equal(created.statusCode, 201);
  const ticket = body(created);
  assert.equal(ticket.ticketId, 'TK-000002');
  assert.equal(ticket.createdBy, VIET_EMAIL);
  assert.equal(ticket.updatedBy, VIET_EMAIL);
  assert.equal(ticket.source, 'agent');
  assert.equal(ticket.channel, 'onex');
  assert.deepEqual(lookups, [], 'the ID token has the email; no lookup');
});

test('a note written on the website is recorded as the user through OneX', async () => {
  const { router, tickets } = await setup();
  const patched = await router.handle(event('PATCH /tickets/{id}', idClaims(), {
    id: 'TK-000001',
    body: { status: 'in-progress', resolverNote: 'Đã kiểm tra cảm biến, thay pin.' }
  }));
  assert.equal(patched.statusCode, 200);
  const saved = await tickets.get('TK-000001');
  assert.equal(saved.resolverNote, 'Đã kiểm tra cảm biến, thay pin.');
  assert.equal(saved.updatedBy, VIET_EMAIL);
  assert.equal(saved.updatedChannel, 'onex');
  assert.equal(saved.createdBy, 'pham.thu.ha@demo.local');
});

test('the body cannot choose the creator, source or channel', async () => {
  const { router } = await setup();
  const ticket = body(await router.handle(event('POST /tickets', idClaims(), {
    body: { ...NEW_TICKET, createdBy: 'boss@demo.local', source: 'manual', channel: 'web' }
  })));
  assert.equal(ticket.createdBy, VIET_EMAIL);
  assert.equal(ticket.source, 'agent');
  assert.equal(ticket.channel, 'onex');
});

test('web and Quick tokens keep their channel and source', async () => {
  const { router } = await setup();
  const web = body(await router.handle(event('POST /tickets', idClaims({ aud: WEB_CLIENT_ID }), { body: NEW_TICKET })));
  assert.equal(web.channel, 'web');
  assert.equal(web.source, 'manual');
  const quick = { token_use: 'access', client_id: QUICK_CLIENT_ID, username: VIET_EMAIL, email: VIET_EMAIL };
  const fromQuick = body(await router.handle(event('POST /tickets', quick, { body: NEW_TICKET })));
  assert.equal(fromQuick.channel, 'quick');
  assert.equal(fromQuick.source, 'manual');
});

test('an onex-ui access token (no email) can read but not create, and gets no email lookup', async () => {
  const { router, lookups } = await setup();
  const access = { token_use: 'access', client_id: ONEX_UI_CLIENT_ID, sub: VIET_SUB, username: VIET_SUB };
  assert.equal((await router.handle(event('GET /tickets', access))).statusCode, 200);
  assert.equal((await router.handle(event('POST /tickets', access, { body: NEW_TICKET }))).statusCode, 401);
  assert.deepEqual(lookups, [], 'the email lookup stays limited to the user connector (L4)');
});

test('an onex-ui token cannot use the Quick setup routes', async () => {
  const { router } = await setup();
  for (const routeKey of ['GET /quick/config', 'GET /quick/openapi.json', 'GET /quick/config/secret']) {
    assert.equal((await router.handle(event(routeKey, idClaims()))).statusCode, 403, routeKey);
  }
});

test('channelFor maps onex-ui to onex only when it is configured', () => {
  assert.equal(channelFor(idClaims(), CLIENTS), 'onex');
  assert.equal(channelFor({ token_use: 'access', client_id: ONEX_UI_CLIENT_ID }, CLIENTS), 'onex');
  assert.equal(channelFor(idClaims(), { ...CLIENTS, onexUi: undefined }), 'unknown');
});

test('template adds onex-ui to the API audience and the Lambda environment (L7, additive)', () => {
  const template = readFileSync(new URL('../../infra/template.yaml', import.meta.url), 'utf8');
  const audience = template.slice(template.indexOf('        Audience:'), template.indexOf('        Issuer:'));
  for (const client of ['UserPoolClient', 'QuickUserPoolClient', 'OneXConnectorClient', 'OneXUserConnectorClient', 'OneXUiClient']) {
    assert.match(audience, new RegExp(`- !Ref ${client}$`, 'm'), client);
  }
  assert.match(template, /^ {10}ONEX_UI_CLIENT_ID: !Ref OneXUiClient$/m);
  assert.doesNotMatch(template, /^\s+AuthorizationScopes:/m, 'no route authorizationScopes (would break web and Quick)');
  const index = readFileSync(new URL('../src/index.mjs', import.meta.url), 'utf8');
  assert.match(index, /onexUi: process\.env\.ONEX_UI_CLIENT_ID/);
});
