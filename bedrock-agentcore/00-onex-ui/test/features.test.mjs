import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FEATURES_KEY, KNOWN_FEATURES, loadFeatures, parseFeatures, saveFeatures } from '../public/js/features.js';

class MemoryStorage {
  constructor(init = {}) { this.data = { ...init }; }
  getItem(key) { return Object.hasOwn(this.data, key) ? this.data[key] : null; }
  setItem(key, value) { this.data[key] = String(value); }
}

const M05 = { region: 'ap-southeast-1', runtimeArn: 'http://localhost:8080' };
const M04 = { region: 'ap-southeast-1', runtimeArn: 'arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:runtime/onex_agent-AbCdEf1234' };

test('modules without features in their ping get the plain UI', () => {
  assert.deepEqual([...parseFeatures({ result: 'pong', module: '04-gateway' })], []);
  assert.deepEqual([...parseFeatures(undefined)], []);
  assert.deepEqual([...parseFeatures({ features: 'memory' })], []);
});

test('known features are kept and unknown ones dropped', () => {
  assert.deepEqual([...parseFeatures({ features: ['memory', 'teleport', 7] })], ['memory']);
  assert.deepEqual(KNOWN_FEATURES, ['memory', 'signIn', 'policy', 'browser']);
  assert.deepEqual([...parseFeatures({ features: ['memory', 'signIn', 'policy', 'browser'] })], ['memory', 'signIn', 'policy', 'browser']);
});

test('features are cached per agent target', () => {
  const storage = new MemoryStorage();
  saveFeatures(storage, M05, new Set(['memory']));
  assert.deepEqual([...loadFeatures(storage, M05)], ['memory']);
  assert.deepEqual([...loadFeatures(storage, M04)], []);          // another Runtime: ping again first
  assert.deepEqual([...loadFeatures(storage, { ...M05, region: 'us-west-2' })], []);
});

test('corrupt or blocked storage means no features', () => {
  assert.deepEqual([...loadFeatures(new MemoryStorage({ [FEATURES_KEY]: '{bad' }), M05)], []);
  assert.deepEqual([...loadFeatures({ getItem() { throw new Error('blocked'); } }, M05)], []);
  assert.doesNotThrow(() => saveFeatures({ setItem() { throw new Error('blocked'); } }, M05, new Set()));
});

test('every feature-gated element in index.html names a known feature and starts hidden', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const gated = [...html.matchAll(/<[^>]*data-feature="([^"]+)"[^>]*>/g)];
  assert.ok(gated.length >= 1);
  for (const [tag, feature] of gated) {
    assert.ok(KNOWN_FEATURES.includes(feature), feature);
    assert.match(tag, /\shidden[\s>]/, `${feature} must be hidden until the agent reports it`);
  }
  assert.match(html, /data-feature="memory"[\s\S]*id="user-name"/);
  // Module 06: the typed name is replaced by the signed-in user.
  assert.match(html, /data-feature="memory" data-hide-feature="signIn"[\s\S]*id="user-name"/);
  for (const [, hidden] of html.matchAll(/data-hide-feature="([^"]+)"/g)) assert.ok(KNOWN_FEATURES.includes(hidden), hidden);
});
