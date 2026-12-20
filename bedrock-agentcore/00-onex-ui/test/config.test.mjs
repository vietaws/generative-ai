import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CONFIG, STORAGE_KEY, fetchDefaults, isConfigured, isLocalEndpoint, loadConfig, saveConfig, signInConfigured, validateConfig
} from '../public/js/config.js';

const ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:runtime/onex_agent-AbCdEf1234';

class MemoryStorage {
  constructor(init = {}) { this.data = { ...init }; }
  getItem(key) { return Object.hasOwn(this.data, key) ? this.data[key] : null; }
  setItem(key, value) { this.data[key] = String(value); }
}

test('accepts a Runtime ARN in the same Region and trims input', () => {
  assert.deepEqual(validateConfig({ region: ' ap-southeast-1 ', runtimeArn: ` ${ARN} ` }),
    { ok: true, value: { region: 'ap-southeast-1', runtimeArn: ARN, userName: '', cognitoDomain: '', cognitoClientId: '' } });
});

test('accepts an optional display name and normalizes spaces', () => {
  const base = { region: 'ap-southeast-1', runtimeArn: ARN };
  assert.equal(validateConfig({ ...base, userName: '  Viet   Tran ' }).value.userName, 'Viet Tran');
  assert.equal(validateConfig({ ...base, userName: 'Trần Việt' }).value.userName, 'Trần Việt');
  assert.equal(validateConfig({ ...base, userName: "O'Neil-Smith Jr." }).ok, true);
  assert.equal(validateConfig({ ...base, userName: 42 }).value.userName, '');
  for (const bad of ['<b>Viet</b>', 'Viet_Tran', 'a'.repeat(65), 'Viet; DROP']) {
    assert.deepEqual(validateConfig({ ...base, userName: bad }).errors, { userName: 'invalidUserName' }, bad);
  }
});

test('accepts a local agent endpoint', () => {
  assert.equal(validateConfig({ region: 'ap-southeast-1', runtimeArn: 'http://localhost:8080' }).ok, true);
  assert.equal(isLocalEndpoint('http://127.0.0.1:8080/'), true);
  assert.equal(isLocalEndpoint('http://example.com:8080'), false);
  assert.equal(isLocalEndpoint('https://localhost:8080'), false);
});

test('rejects bad Region, missing or malformed ARN, and Region mismatch', () => {
  assert.deepEqual(validateConfig({ region: 'singapore', runtimeArn: ARN }).errors, { region: 'invalidRegion' });
  assert.deepEqual(validateConfig({ region: 'ap-southeast-1', runtimeArn: '' }).errors, { runtimeArn: 'requiredArn' });
  assert.deepEqual(validateConfig({ region: 'ap-southeast-1', runtimeArn: 'arn:aws:lambda:x' }).errors, { runtimeArn: 'invalidArn' });
  assert.deepEqual(validateConfig({ region: 'us-east-1', runtimeArn: ARN }).errors, { runtimeArn: 'regionMismatch' });
  assert.equal(validateConfig(null).ok, false);
});

test('load returns defaults for empty or corrupt storage', () => {
  assert.deepEqual(loadConfig(new MemoryStorage()), DEFAULT_CONFIG);
  assert.deepEqual(loadConfig(new MemoryStorage({ [STORAGE_KEY]: '{not json' })), DEFAULT_CONFIG);
  assert.deepEqual(loadConfig(undefined), DEFAULT_CONFIG);
});

test('save stores only valid config and round-trips', () => {
  const storage = new MemoryStorage();
  assert.equal(saveConfig(storage, { region: 'bad', runtimeArn: ARN }).ok, false);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(saveConfig(storage, { region: 'ap-southeast-1', runtimeArn: ARN, secret: 'x' }).ok, true);
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)),
    { region: 'ap-southeast-1', runtimeArn: ARN, userName: '', cognitoDomain: '', cognitoClientId: '' });
  saveConfig(storage, { region: 'ap-southeast-1', runtimeArn: ARN, userName: 'Viet Tran' });
  assert.equal(loadConfig(storage).userName, 'Viet Tran');
  assert.equal(isConfigured(loadConfig(storage)), true);
});

const DOMAIN = 'https://ticket-demo-123456789012.auth.ap-southeast-1.amazoncognito.com';
const CLIENT = '1234567890abcdefghijklmnop';

test('sign-in settings: both or neither, Cognito managed login domain only', () => {
  const base = { region: 'ap-southeast-1', runtimeArn: ARN };
  const ok = validateConfig({ ...base, cognitoDomain: `${DOMAIN}/`, cognitoClientId: ` ${CLIENT} ` });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.cognitoDomain, DOMAIN);
  assert.equal(signInConfigured(ok.value), true);
  assert.equal(signInConfigured({ ...base }), false);
  assert.deepEqual(validateConfig({ ...base, cognitoDomain: DOMAIN }).errors, { cognitoClientId: 'requiredClientId' });
  assert.deepEqual(validateConfig({ ...base, cognitoClientId: CLIENT }).errors, { cognitoDomain: 'requiredCognitoDomain' });
  for (const bad of ['http://x.auth.ap-southeast-1.amazoncognito.com', 'https://evil.example.com',
    'https://x.auth.ap-southeast-1.amazoncognito.com/oauth2', 'https://x.auth.ap-southeast-1.amazoncognito.com.evil.io']) {
    assert.equal(validateConfig({ ...base, cognitoDomain: bad, cognitoClientId: CLIENT }).errors.cognitoDomain, 'invalidCognitoDomain', bad);
  }
  assert.equal(validateConfig({ ...base, cognitoDomain: DOMAIN, cognitoClientId: 'Not An Id' }).errors.cognitoClientId, 'invalidClientId');
});

test('deployment defaults apply until the user saves settings', async () => {
  const defaults = { region: 'ap-southeast-1', runtimeArn: ARN, cognitoDomain: DOMAIN, cognitoClientId: CLIENT };
  assert.deepEqual(loadConfig(new MemoryStorage(), defaults), { ...DEFAULT_CONFIG, ...defaults });
  const saved = new MemoryStorage({ [STORAGE_KEY]: JSON.stringify({ region: 'ap-southeast-1', runtimeArn: 'http://localhost:8080' }) });
  const merged = loadConfig(saved, defaults);
  assert.equal(merged.runtimeArn, 'http://localhost:8080');
  assert.equal(merged.cognitoDomain, DOMAIN, 'fields the user never saved come from the defaults');

  const fetchOk = async () => ({ ok: true, json: async () => ({ ...defaults, secret: 1, region: 7 }) });
  assert.deepEqual(await fetchDefaults(fetchOk), { runtimeArn: ARN, cognitoDomain: DOMAIN, cognitoClientId: CLIENT });
  assert.deepEqual(await fetchDefaults(async () => ({ ok: false })), {});
  assert.deepEqual(await fetchDefaults(async () => { throw new TypeError('offline'); }), {});
  assert.deepEqual(await fetchDefaults(async () => ({ ok: true, json: async () => [1] })), {});
});
