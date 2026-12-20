import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { InMemoryCounterRepo, InMemoryTicketRepo } from '../src/repo.mjs';
import { AGENT_ACTOR, channelFor, createRouter } from '../src/router.mjs';

// OneX Agent (bedrock-agentcore/04-gateway) calls the Ticket API through
// AgentCore Gateway with an M2M token of the onex-connector client. These
// tests pin how that token is recognised and what the legacy app records,
// and that web and Quick tokens keep working next to it (PLAN.md L3, L5, L6).

const WEB_CLIENT_ID = 'web-client-id-for-onex-test';
const QUICK_CLIENT_ID = 'quick-client-id-for-onex-test';
const ONEX_CLIENT_ID = 'onex-connector-id-for-onex-test';
const ONEX_SCOPE = 'ticket-api/tickets';
const CLIENTS = Object.freeze({
  web: WEB_CLIENT_ID,
  quick: QUICK_CLIENT_ID,
  onexConnector: ONEX_CLIENT_ID,
  onexScope: ONEX_SCOPE
});
const NOW = '2026-12-17T03:00:00.000Z';
const NEW_TICKET = Object.freeze({
  title: 'Cảm biến kho lạnh Bình Dương vượt ngưỡng',
  description: 'Cảm biến nhiệt độ kho lạnh Bình Dương báo vượt ngưỡng bảo quản.',
  category: 'technical',
  priority: 'high'
});

// Claims of a Cognito client credentials access token: no email, no username.
function agentClaims(overrides = {}) {
  return {
    token_use: 'access',
    client_id: ONEX_CLIENT_ID,
    sub: ONEX_CLIENT_ID,
    scope: ONEX_SCOPE,
    ...overrides
  };
}

function webClaims() {
  return { token_use: 'id', aud: WEB_CLIENT_ID, email: 'viet.tran@demo.local', username: 'viet' };
}

function quickClaims() {
  return { token_use: 'access', client_id: QUICK_CLIENT_ID, username: 'quick-user-uuid' };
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
    category: 'technical',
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

// The counter starts after the stored tickets, as it does in DynamoDB.
async function setup({ clients = CLIENTS, tickets = [] } = {}) {
  const ticketRepo = new InMemoryTicketRepo(tickets);
  const counters = new InMemoryCounterRepo();
  if (tickets.length > 0) await counters.reserve(tickets.length);
  const quickSetup = { webClientId: WEB_CLIENT_ID };
  const router = createRouter({ tickets: ticketRepo, counters, quickSetup, webClientId: WEB_CLIENT_ID, clients, clock: () => NOW });
  return { router, tickets: ticketRepo, counters };
}

const body = (response) => JSON.parse(response.body);

test('OneX Agent M2M token can list, read, create and update tickets', async () => {
  const { router, tickets } = await setup({ tickets: [storedTicket()] });

  const list = await router.handle(event('GET /tickets', agentClaims()));
  assert.equal(list.statusCode, 200);
  assert.equal(body(list).items.length, 1);

  const one = await router.handle(event('GET /tickets/{id}', agentClaims(), { id: 'TK-000001' }));
  assert.equal(one.statusCode, 200);

  const created = await router.handle(event('POST /tickets', agentClaims(), { body: NEW_TICKET }));
  assert.equal(created.statusCode, 201);
  const ticket = body(created);
  assert.equal(ticket.ticketId, 'TK-000002');
  assert.equal(ticket.createdBy, AGENT_ACTOR);
  assert.equal(ticket.updatedBy, AGENT_ACTOR);
  assert.equal(ticket.source, 'agent');
  assert.equal(ticket.channel, 'onex');
  assert.equal(ticket.dueAt, '2026-12-17T07:00:00.000Z'); // high = 4 hours

  const patched = await router.handle(event('PATCH /tickets/{id}', agentClaims(), {
    id: 'TK-000001',
    body: { status: 'in-progress', resolver: 'viet.tran@demo.local' }
  }));
  assert.equal(patched.statusCode, 200);
  const saved = await tickets.get('TK-000001');
  assert.equal(saved.updatedBy, AGENT_ACTOR);
  assert.equal(saved.updatedChannel, 'onex');
  assert.equal(saved.status, 'in-progress');
});

test('agent token needs the configured client_id and scope', async () => {
  const cases = [
    ['wrong scope', agentClaims({ scope: 'ticket-api/other' }), CLIENTS],
    ['no scope', agentClaims({ scope: undefined }), CLIENTS],
    ['scope prefix only', agentClaims({ scope: 'ticket-api/tickets.extra' }), CLIENTS],
    ['other client', agentClaims({ client_id: 'someone-else' }), CLIENTS],
    ['ID token', agentClaims({ token_use: 'id' }), CLIENTS],
    ['connector not configured', agentClaims(), { web: WEB_CLIENT_ID, quick: QUICK_CLIENT_ID }],
    ['scope not configured', agentClaims(), { ...CLIENTS, onexScope: '' }],
    ['undefined client matches undefined config', { token_use: 'access', scope: ONEX_SCOPE }, { onexScope: ONEX_SCOPE }]
  ];
  for (const [label, claims, clients] of cases) {
    const { router, counters } = await setup({ clients });
    const list = await router.handle(event('GET /tickets', claims));
    assert.equal(list.statusCode, 401, label);
    const create = await router.handle(event('POST /tickets', claims, { body: NEW_TICKET }));
    assert.equal(create.statusCode, 401, label);
    assert.deepEqual(await counters.reserve(1), { first: 1, last: 1 }, `${label}: no ID reserved`);
  }
});

test('a scope list that contains the agent scope is accepted', async () => {
  const { router } = await setup();
  const response = await router.handle(event('GET /tickets', agentClaims({ scope: `openid ${ONEX_SCOPE}` })));
  assert.equal(response.statusCode, 200);
});

test('agent token cannot use the Quick setup routes', async () => {
  const { router } = await setup();
  for (const routeKey of ['GET /quick/config', 'GET /quick/openapi.json', 'GET /quick/config/secret']) {
    const response = await router.handle(event(routeKey, agentClaims()));
    assert.equal(response.statusCode, 403, routeKey);
  }
});

test('the request body cannot set actor, source or channel', async () => {
  const { router } = await setup();
  const created = await router.handle(event('POST /tickets', agentClaims(), {
    body: { ...NEW_TICKET, createdBy: 'boss@demo.local', updatedBy: 'boss@demo.local', source: 'manual', channel: 'web' }
  }));
  const ticket = body(created);
  assert.equal(ticket.createdBy, AGENT_ACTOR);
  assert.equal(ticket.updatedBy, AGENT_ACTOR);
  assert.equal(ticket.source, 'agent');
  assert.equal(ticket.channel, 'onex');

  const patch = await router.handle(event('PATCH /tickets/{id}', agentClaims(), {
    id: 'TK-000001',
    body: { updatedBy: 'boss@demo.local' }
  }));
  assert.equal(patch.statusCode, 400);
  assert.deepEqual(body(patch), { error: 'UNKNOWN_FIELD', field: 'updatedBy' });
});

test('priority is not patchable by the agent (same rule as everyone)', async () => {
  const { router, tickets } = await setup({ tickets: [storedTicket()] });
  const response = await router.handle(event('PATCH /tickets/{id}', agentClaims(), {
    id: 'TK-000001',
    body: { priority: 'low' }
  }));
  assert.equal(response.statusCode, 400);
  assert.deepEqual(body(response), { error: 'UNKNOWN_FIELD', field: 'priority' });
  assert.equal((await tickets.get('TK-000001')).priority, 'medium');
});

test('web tickets record the user and the web channel', async () => {
  const { router, tickets } = await setup({ tickets: [storedTicket()] });
  const created = body(await router.handle(event('POST /tickets', webClaims(), { body: NEW_TICKET })));
  assert.equal(created.createdBy, 'viet.tran@demo.local');
  assert.equal(created.updatedBy, 'viet.tran@demo.local');
  assert.equal(created.source, 'manual');
  assert.equal(created.channel, 'web');

  await router.handle(event('PATCH /tickets/{id}', webClaims(), { id: 'TK-000001', body: { status: 'done' } }));
  const saved = await tickets.get('TK-000001');
  assert.equal(saved.updatedBy, 'viet.tran@demo.local');
  assert.equal(saved.updatedChannel, 'web');
  assert.equal(saved.createdBy, 'pham.thu.ha@demo.local'); // creator never changes
  assert.equal(Object.hasOwn(saved, 'channel'), false); // creation channel of a seed ticket stays unknown
});

test('Quick tokens keep their behaviour: read and update, no create without email', async () => {
  const { router, tickets, counters } = await setup({ tickets: [storedTicket()] });
  assert.equal((await router.handle(event('GET /tickets', quickClaims()))).statusCode, 200);

  const create = await router.handle(event('POST /tickets', quickClaims(), { body: NEW_TICKET }));
  assert.equal(create.statusCode, 401);
  assert.deepEqual(await counters.reserve(1), { first: 2, last: 2 }); // no ID reserved

  const patch = await router.handle(event('PATCH /tickets/{id}', quickClaims(), {
    id: 'TK-000001',
    body: { category: 'device', aiSuggestion: 'Danh mục: device' }
  }));
  assert.equal(patch.statusCode, 200);
  const saved = await tickets.get('TK-000001');
  assert.equal(saved.updatedChannel, 'quick');
  assert.equal(saved.updatedBy, 'quick-user-uuid'); // email lookup arrives in module 06 (L4)
  assert.equal(saved.category, 'device');
});

test('an M2M connector token with a username is a user without email, not the agent', async () => {
  // Only onex-user-connector tokens get the email lookup (module 06, L4).
  const { router } = await setup();
  const claims = agentClaims({ username: 'viet-uuid' });
  const create = await router.handle(event('POST /tickets', claims, { body: NEW_TICKET }));
  assert.equal(create.statusCode, 401);
});

test('channelFor reads aud for ID tokens and client_id for access tokens', () => {
  assert.equal(channelFor({ token_use: 'id', aud: WEB_CLIENT_ID, client_id: QUICK_CLIENT_ID }, CLIENTS), 'web');
  assert.equal(channelFor({ token_use: 'access', client_id: QUICK_CLIENT_ID }, CLIENTS), 'quick');
  assert.equal(channelFor({ token_use: 'access', client_id: ONEX_CLIENT_ID }, CLIENTS), 'onex');
  assert.equal(channelFor({ token_use: 'access', client_id: 'other' }, CLIENTS), 'unknown');
  assert.equal(channelFor({}, CLIENTS), 'unknown');
  assert.equal(channelFor(undefined, undefined), 'unknown');
});

test('DynamoDB update saves every patchable field and the actor (L6)', async () => {
  const { UpdateCommand } = await import('@aws-sdk/lib-dynamodb');
  const { DynamoTicketRepo } = await import('../src/repo-dynamodb.mjs');
  const sent = [];
  const client = { async send(command) { sent.push(command); return { Attributes: {} }; } };
  const repo = new DynamoTicketRepo({ client, tableName: 'Tickets' });

  await repo.update('TK-000001', storedTicket({
    category: 'device',
    aiSuggestion: 'Danh mục: device',
    updatedAt: NOW,
    updatedBy: AGENT_ACTOR,
    updatedChannel: 'onex'
  }));
  const [command] = sent;
  assert.ok(command instanceof UpdateCommand);
  for (const field of ['status', 'resolver', 'resolverNote', 'category', 'aiSuggestion', 'updatedAt', 'updatedBy', 'updatedChannel']) {
    assert.match(command.input.UpdateExpression, new RegExp(`#${field} = :${field}`), field);
  }
  assert.equal(command.input.ExpressionAttributeValues[':category'], 'device');
  assert.equal(command.input.ExpressionAttributeValues[':updatedBy'], AGENT_ACTOR);
  // Immutable fields are never written by an update.
  for (const field of ['title', 'description', 'priority', 'createdBy', 'createdAt', 'dueAt', 'source', 'channel']) {
    assert.doesNotMatch(command.input.UpdateExpression, new RegExp(`#${field} =`), field);
  }

  const legacy = storedTicket();
  delete legacy.aiSuggestion;
  await repo.update('TK-000001', legacy);
  const second = sent[1];
  assert.doesNotMatch(second.input.UpdateExpression, /aiSuggestion|updatedBy/);
  assert.equal(Object.values(second.input.ExpressionAttributeValues).includes(undefined), false);
});

test('infra keeps the web and Quick clients and adds the connector without route scopes', () => {
  const template = readFileSync(new URL('../../infra/template.yaml', import.meta.url), 'utf8');
  assert.match(template, /^ {2}UserPoolClient:$/m);
  assert.match(template, /^ {2}QuickUserPoolClient:$/m);
  assert.match(template, /^ {2}OneXConnectorClient:$/m);
  const audience = template.slice(template.indexOf('        Audience:'), template.indexOf('        Issuer:'));
  for (const client of ['UserPoolClient', 'QuickUserPoolClient', 'OneXConnectorClient']) {
    assert.match(audience, new RegExp(`- !Ref ${client}$`, 'm'), client);
  }
  assert.doesNotMatch(template, /AuthorizationScopes/);
  assert.match(template, /ONEX_CONNECTOR_CLIENT_ID: !Ref OneXConnectorClient/);
  assert.match(template, /ONEX_AGENT_SCOPE: ticket-api\/tickets/);
});
