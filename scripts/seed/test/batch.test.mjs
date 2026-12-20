import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { chunk, writeAll } from '../batch.mjs';
import { parseArgs, summarize } from '../seed.mjs';

// Property 14: Chunking keeps every item once — Validates: Requirements 11.12
test('Property 14: chunking keeps every item once', () => {
  fc.assert(fc.property(fc.array(fc.jsonValue(), { maxLength: 200 }), (items) => {
    const chunks = chunk(items, 25);
    assert.equal(chunks.every((part) => part.length >= 1 && part.length <= 25), true);
    assert.deepEqual(chunks.flat(), items);
  }), { numRuns: 200 });
});

test('batch writer retries unprocessed items and succeeds', async () => {
  const items = Array.from({ length: 3 }, (_, index) => ({ ticketId: `TK-${index}` }));
  const calls = [];
  const client = {
    async send(command) {
      calls.push(command);
      assert.ok(command instanceof BatchWriteCommand);
      if (calls.length === 1) return { UnprocessedItems: { Tickets: [{ PutRequest: { Item: items[2] } }] } };
      return { UnprocessedItems: {} };
    }
  };
  assert.equal(await writeAll(client, 'Tickets', items, { baseDelayMs: 0 }), 3);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].input.RequestItems.Tickets.length, 3);
  assert.equal(calls[1].input.RequestItems.Tickets.length, 1);
});

test('batch writer fails after maxAttempts with a clear remaining count', async () => {
  let calls = 0;
  const client = {
    async send() {
      calls += 1;
      return { UnprocessedItems: { Tickets: [{ PutRequest: { Item: { ticketId: 'TK-000001' } } }] } };
    }
  };
  await assert.rejects(
    writeAll(client, 'Tickets', [{ ticketId: 'TK-000001' }], { maxAttempts: 3, baseDelayMs: 0 }),
    /1 ticket\(s\).*3 attempts/
  );
  assert.equal(calls, 3);
});

test('CLI parses dry-run and validates count range', () => {
  assert.deepEqual(parseArgs(['--dry-run']), {
    ticketsTable: undefined,
    countersTable: undefined,
    region: 'ap-southeast-1',
    count: 30,
    dryRun: true,
    help: false
  });
  assert.equal(parseArgs(['--dry-run', '--count', '500']).count, 500);
  assert.throws(() => parseArgs(['--dry-run', '--count', '0']), /1 to 500/);
  assert.throws(() => parseArgs(['--dry-run', '--count', '501']), /1 to 500/);
  assert.throws(() => parseArgs(['--count', '30']), /required unless --dry-run/);
});

test('summary reports ID range and counts by status and category', () => {
  const summary = summarize([
    { ticketId: 'TK-000001', status: 'open', category: 'technical' },
    { ticketId: 'TK-000002', status: 'done', category: 'business' },
    { ticketId: 'TK-000003', status: 'done', category: 'business' }
  ]);
  assert.deepEqual(summary, {
    count: 3,
    firstId: 'TK-000001',
    lastId: 'TK-000003',
    status: { open: 1, done: 2 },
    category: { technical: 1, business: 2 }
  });
});
