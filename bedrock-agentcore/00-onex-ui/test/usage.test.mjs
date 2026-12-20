import assert from 'node:assert/strict';
import test from 'node:test';
import { formatUsage, usageItems } from '../public/js/usage.js';

const USAGE = {
  modelId: 'global.amazon.ergo-1.0', inputTokens: 3134, outputTokens: 813, uncachedInputTokens: 8,
  cacheReadInputTokens: 2224, cacheWriteInputTokens: 902, latencyMs: 6300, costUsd: 0.003641
};

test('formats token in/out, round-trip latency and price', () => {
  assert.equal(formatUsage(USAGE, 6900), 'Token IN 3.134 · Token OUT 813 · Latency 6.9s · Cost $0.0036');
});

test('tooltips explain cache tokens, agent time and price basis', () => {
  const items = usageItems(USAGE, 6850);
  assert.match(items[0].title, /cache read 2\.224/);
  assert.match(items[2].title, /Agent time 6\.3s/);
  assert.match(items[3].title, /global\.amazon\.ergo-1\.0/);
});

test('unknown price and missing usage degrade gracefully', () => {
  assert.equal(formatUsage({ ...USAGE, costUsd: null }, 1000).endsWith('Cost N/A'), true);
  assert.equal(formatUsage(undefined, 1200), 'Latency 1.2s');
  assert.deepEqual(usageItems(undefined, undefined), []);
});

test('module 05 adds a Memory item with the facts used and the Memory calls', () => {
  const usage = { ...USAGE, memoryActorId: 'viet-tran', memoryFactsUsed: 1, memoryEvents: 2, memoryListEvents: 3, memoryRetrievals: 1 };
  assert.equal(formatUsage(usage, 6900).endsWith('Cost $0.0036 · Memory 1 fact'), true);
  const memory = usageItems(usage, 6900).at(-1);
  assert.match(memory.title, /Actor viet-tran; CreateEvent 2, ListEvents 3, RetrieveMemoryRecords 1/);
  assert.equal(usageItems({ ...usage, memoryFactsUsed: 0 }, 1).at(-1).value, '0 facts');
  assert.deepEqual(usageItems({ ...USAGE, memoryActorId: null, memoryError: 'MEMORY_NO_USER' }, 1).at(-1),
    { label: 'Memory', value: 'off', title: 'MEMORY_NO_USER' });
  assert.equal(usageItems(USAGE, 1).some((item) => item.label === 'Memory'), false);
});

test('module 07 adds a Policy item with the denials of this answer', () => {
  const usage = { ...USAGE, gatewayToolCalls: 2, policyDenials: 1 };
  const policy = usageItems(usage, 1).at(-1);
  assert.deepEqual(policy, {
    label: 'Policy', value: '1 denied',
    title: 'AgentCore Policy checked 2 Ticket App tool calls, denied 1 (billed per authorization request)'
  });
  assert.equal(usageItems({ ...usage, policyDenials: 0, gatewayToolCalls: 1 }, 1).at(-1).value, 'ok');
  assert.equal(usageItems(USAGE, 1).some((item) => item.label === 'Policy'), false);
});

test('module 08 adds a Browser item only when a session ran', () => {
  const usage = { ...USAGE, gatewayToolCalls: 2, policyDenials: 0, browserSessions: 1, browserSeconds: 23.46 };
  assert.deepEqual(usageItems(usage, 1).at(-1), {
    label: 'Browser', value: '23.5s',
    title: '1 AgentCore Browser session (billed per vCPU and memory time, not in Cost)'
  });
  assert.match(usageItems({ ...usage, browserError: 'NOT_FOUND' }, 1).at(-1).title, /; NOT_FOUND$/);
  const none = { ...USAGE, browserSessions: 0, browserSeconds: 0, browserError: 'BROWSER_NOT_CONFIGURED' };
  assert.equal(usageItems(none, 1).some((item) => item.label === 'Browser'), false);
  assert.equal(usageItems(USAGE, 1).some((item) => item.label === 'Browser'), false);
});
