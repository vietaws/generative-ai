import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentError, INVOKE_PATH, askAgent, buildInvokeRequest, newSessionId, pingAgent } from '../public/js/agent-client.js';

const CONFIG = { region: 'ap-southeast-1', runtimeArn: 'http://localhost:8080' };
const SESSION = 'onex-00000000-0000-4000-8000-000000000000';

function fakeFetch(status, body, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => { if (body === undefined) throw new Error('no json'); return body; } };
  };
}

test('session IDs satisfy the 33-character AgentCore minimum', () => {
  const id = newSessionId();
  assert.ok(id.length >= 33);
  assert.match(id, /^[A-Za-z0-9_-]+$/);
  assert.notEqual(id, newSessionId());
});

test('builds a JSON POST to the dev server', () => {
  const { url, init } = buildInvokeRequest(CONFIG, SESSION, { prompt: 'Xin chào' });
  assert.equal(url, INVOKE_PATH);
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(init.body), { ...CONFIG, sessionId: SESSION, payload: { prompt: 'Xin chào' } });
});

test('returns the agent result and sends ping payload', async () => {
  const calls = [];
  assert.equal((await askAgent(fakeFetch(200, { result: 'Chào bạn' }, calls), CONFIG, SESSION, 'hi')).result, 'Chào bạn');
  await pingAgent(fakeFetch(200, { result: 'pong' }, calls), CONFIG, SESSION);
  assert.deepEqual(JSON.parse(calls[1].init.body).payload, { action: 'ping' });
  assert.deepEqual(JSON.parse(calls[0].init.body).payload, { prompt: 'hi' });
});

test('sends the display name only to an agent with the memory feature, never with ping', async () => {
  const calls = [];
  const config = { ...CONFIG, userName: 'Viet Tran' };
  await askAgent(fakeFetch(200, { result: 'ok' }, calls), config, SESSION, 'Ticket của tôi?', new Set(['memory']));
  await askAgent(fakeFetch(200, { result: 'ok' }, calls), config, SESSION, 'Ticket của tôi?', new Set());
  await askAgent(fakeFetch(200, { result: 'ok' }, calls), config, SESSION, 'Ticket của tôi?');
  await askAgent(fakeFetch(200, { result: 'ok' }, calls), CONFIG, SESSION, 'Ticket của tôi?', new Set(['memory']));
  await pingAgent(fakeFetch(200, { result: 'pong' }, calls), config, SESSION);
  const payloads = calls.map((call) => JSON.parse(call.init.body).payload);
  assert.deepEqual(payloads[0], { prompt: 'Ticket của tôi?', userName: 'Viet Tran' });
  assert.deepEqual(payloads.slice(1, 4), Array(3).fill({ prompt: 'Ticket của tôi?' }));
  assert.deepEqual(payloads[4], { action: 'ping' });
});

test('maps HTTP, agent and network failures to AgentError codes', async () => {
  await assert.rejects(askAgent(fakeFetch(403, { error: 'AccessDeniedException', message: 'no' }), CONFIG, SESSION, 'x'),
    (e) => e instanceof AgentError && e.code === 'AccessDeniedException' && e.status === 403);
  await assert.rejects(askAgent(fakeFetch(500, undefined), CONFIG, SESSION, 'x'), (e) => e.code === 'HTTP_500');
  await assert.rejects(askAgent(fakeFetch(200, { error: 'prompt empty' }), CONFIG, SESSION, 'x'), (e) => e.code === 'AGENT_ERROR');
  await assert.rejects(askAgent(fakeFetch(200, {}), CONFIG, SESSION, 'x'), (e) => e.code === 'EMPTY_RESPONSE');
  await assert.rejects(askAgent(async () => { throw new TypeError('fail'); }, CONFIG, SESSION, 'x'), (e) => e.code === 'NETWORK');
});

// ── module 06: signed-in calls ──────────────────────────────────────────────
import { ID_TOKEN_HEADER, SESSION_HEADER, completeConnection, runtimeUrl } from '../public/js/agent-client.js';

const RUNTIME = { region: 'ap-southeast-1', runtimeArn: 'arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:runtime/agris-j5umK6F4eO' };
const AUTH = { accessToken: 'aaa.bbb.ccc', idToken: 'iii.jjj.kkk' };

function headerFetch(status, body, headers = {}, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, headers: { get: (n) => headers[n.toLowerCase()] ?? null }, json: async () => body };
  };
}

test('signed in: the browser calls the Runtime endpoint directly with both tokens', async () => {
  const calls = [];
  await askAgent(headerFetch(200, { result: 'ok' }, {}, calls), RUNTIME, SESSION, 'Xin chào', new Set(['memory', 'signIn']), AUTH,
    'https://onex.viet.vn/connect/callback');
  const [{ url, init }] = calls;
  assert.equal(url, runtimeUrl(RUNTIME.region, RUNTIME.runtimeArn));
  assert.equal(url, 'https://bedrock-agentcore.ap-southeast-1.amazonaws.com/runtimes/arn%3Aaws%3Abedrock-agentcore%3Aap-southeast-1%3A123456789012%3Aruntime%2Fagris-j5umK6F4eO/invocations?qualifier=DEFAULT');
  assert.equal(init.headers.Authorization, 'Bearer aaa.bbb.ccc');
  assert.equal(init.headers[ID_TOKEN_HEADER], 'iii.jjj.kkk');
  assert.equal(init.headers[SESSION_HEADER], SESSION);
  assert.deepEqual(JSON.parse(init.body), { prompt: 'Xin chào', returnUrl: 'https://onex.viet.vn/connect/callback' });
});

test('signed in with a local agent: dev server, token headers attached', async () => {
  const calls = [];
  await pingAgent(headerFetch(200, { result: 'pong' }, {}, calls), CONFIG, SESSION, AUTH);
  assert.equal(calls[0].url, INVOKE_PATH);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer aaa.bbb.ccc');
  assert.deepEqual(JSON.parse(calls[0].init.body).payload, { action: 'ping' });
});

test('with the signIn feature no display name is sent, even if one is saved', async () => {
  const calls = [];
  await askAgent(headerFetch(200, { result: 'ok' }, {}, calls), { ...RUNTIME, userName: 'Viet Tran' }, SESSION, 'x',
    new Set(['memory', 'signIn']), AUTH);
  assert.deepEqual(JSON.parse(calls[0].init.body), { prompt: 'x' });
});

test('complete_connection payload', async () => {
  const calls = [];
  await completeConnection(headerFetch(200, { result: 'connected' }, {}, calls), RUNTIME, SESSION, 'urn:ietf:params:oauth:request_uri:abc', AUTH);
  assert.deepEqual(JSON.parse(calls[0].init.body), { action: 'complete_connection', sessionUri: 'urn:ietf:params:oauth:request_uri:abc' });
});

test('Runtime and agent errors map to codes', async () => {
  await assert.rejects(pingAgent(headerFetch(403, { message: 'denied' }, { 'x-amzn-errortype': 'AccessDeniedException:http://internal' }), RUNTIME, SESSION, AUTH),
    (e) => e.code === 'AccessDeniedException' && e.status === 403);
  await assert.rejects(pingAgent(headerFetch(401, {}), RUNTIME, SESSION, AUTH), (e) => e.code === 'HTTP_401');
  await assert.rejects(pingAgent(async () => { throw new TypeError('cors'); }, RUNTIME, SESSION, AUTH), (e) => e.code === 'RUNTIME_UNREACHABLE');
  await assert.rejects(askAgent(headerFetch(200, { error: 'SIGN_IN_REQUIRED' }), RUNTIME, SESSION, 'x', new Set(), AUTH),
    (e) => e.code === 'SIGN_IN_REQUIRED');
  await assert.rejects(askAgent(headerFetch(200, { error: "'prompt' must be a non-empty string" }), RUNTIME, SESSION, 'x', new Set(), AUTH),
    (e) => e.code === 'AGENT_ERROR');
});
