import assert from 'node:assert/strict';
import test from 'node:test';
import { CONNECT_KEY, readCallback, returnUrl, startConnection, validConnectUrl } from '../public/js/connect.js';

class MemoryStorage {
  constructor(init = {}) { this.data = { ...init }; }
  getItem(key) { return Object.hasOwn(this.data, key) ? this.data[key] : null; }
  setItem(key, value) { this.data[key] = String(value); }
  removeItem(key) { delete this.data[key]; }
}

const VIET = 'd93a453c-9041-708f-b0d0-e839d14fe55e';
const URI = 'urn:ietf:params:oauth:request_uri:AbC-123_x.y~z';
const CALLBACK = `https://onex.viet.vn/connect/callback?session_id=${encodeURIComponent(URI)}`;

test('connect URLs must be https and from AWS', () => {
  assert.ok(validConnectUrl('https://ticket-demo-1.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize?x=1'));
  assert.ok(validConnectUrl('https://bedrock-agentcore.ap-southeast-1.amazonaws.com/identities/oauth2/authorize?request_uri=x'));
  for (const bad of ['http://x.amazoncognito.com/', 'https://evil.example.com/', 'https://amazoncognito.com.evil.io/',
    'javascript:alert(1)', 'https://u:p@x.amazoncognito.com/', 42, '']) {
    assert.equal(validConnectUrl(bad), '', String(bad));
  }
  assert.equal(returnUrl('https://onex.viet.vn'), 'https://onex.viet.vn/connect/callback');
});

test('a callback completes only the connection this tab started, for the same user, within 10 minutes', () => {
  const storage = new MemoryStorage();
  startConnection(storage, { sessionId: 'onex-1', transcript: [{ role: 'user', text: 'hi' }], lastPrompt: 'hi', userSub: VIET }, 1000);
  const result = readCallback(CALLBACK, storage, VIET, 2000);
  assert.equal(result.sessionUri, URI);
  assert.equal(result.pending.sessionId, 'onex-1');
  assert.equal(result.pending.lastPrompt, 'hi');
  assert.equal(storage.getItem(CONNECT_KEY), null, 'single use');
  assert.equal(readCallback(CALLBACK, storage, VIET, 2000).pending, null, 'replaying the link does nothing');
});

test('unsolicited, stale or other-user callbacks are not completed', () => {
  assert.equal(readCallback(CALLBACK, new MemoryStorage(), VIET).pending, null);
  const stale = new MemoryStorage();
  startConnection(stale, { sessionId: 's', userSub: VIET }, 0);
  assert.equal(readCallback(CALLBACK, stale, VIET, 11 * 60 * 1000).pending, null);
  const other = new MemoryStorage();
  startConnection(other, { sessionId: 's', userSub: VIET }, 0);
  assert.equal(readCallback(CALLBACK, other, '699ab52c-6091-709b-5144-ea6cc31bb9db', 1).pending, null);
  const corrupt = new MemoryStorage({ [CONNECT_KEY]: '{bad' });
  assert.equal(readCallback(CALLBACK, corrupt, VIET).pending, null);
});

test('only /connect/callback is a callback, and the session URI is validated', () => {
  assert.equal(readCallback('https://onex.viet.vn/?session_id=x', new MemoryStorage(), VIET), null);
  const storage = new MemoryStorage();
  startConnection(storage, { sessionId: 's', userSub: VIET }, 0);
  assert.equal(readCallback('https://onex.viet.vn/connect/callback?session_id=https://evil', storage, VIET, 1).sessionUri, '');
});

test('the saved transcript is bounded', () => {
  const storage = new MemoryStorage();
  startConnection(storage, { sessionId: 's', userSub: VIET, transcript: Array.from({ length: 80 }, (_, i) => ({ role: 'user', text: `${i}` })) }, 0);
  assert.equal(JSON.parse(storage.getItem(CONNECT_KEY)).transcript.length, 50);
});
