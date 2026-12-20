import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { ConflictError, InMemoryCounterRepo, InMemoryTicketRepo, NotFoundError } from '../src/repo.mjs';

const ticket = { ticketId: 'TK-000001', title: 'Ticket', createdAt: '2026-12-16T00:00:00.000Z' };

test('in-memory ticket repository enforces create and update existence', async () => {
  const repo = new InMemoryTicketRepo();
  assert.equal(await repo.get(ticket.ticketId), null);
  await repo.create(ticket);
  await assert.rejects(repo.create(ticket), ConflictError);
  assert.deepEqual(await repo.get(ticket.ticketId), ticket);
  await repo.update(ticket.ticketId, { ...ticket, title: 'Updated' });
  assert.equal((await repo.get(ticket.ticketId)).title, 'Updated');
  await assert.rejects(repo.update('TK-999999', ticket), NotFoundError);
});

// Property 9: Counter reservations never overlap — Validates: Requirements 5.3, 5.4, 5.5
test('Property 9: counter reservations never overlap', async () => {
  const counts = fc.array(fc.integer({ min: 1, max: 25 }), { minLength: 1, maxLength: 20 });
  await fc.assert(fc.asyncProperty(counts, async (reservations) => {
    for (const concurrent of [false, true]) {
      const repo = new InMemoryCounterRepo();
      const ranges = concurrent
        ? await Promise.all(reservations.map((count) => repo.reserve(count)))
        : await reservations.reduce(async (promise, count) => [...await promise, await repo.reserve(count)], Promise.resolve([]));
      let expectedFirst = 1;
      let total = 0;
      for (let index = 0; index < reservations.length; index += 1) {
        const count = reservations[index];
        const range = ranges[index];
        assert.equal(range.first, expectedFirst);
        assert.equal(range.last - range.first + 1, count);
        expectedFirst = range.last + 1;
        total += count;
      }
      assert.equal(total, reservations.reduce((sum, count) => sum + count, 0));
      const issued = ranges.flatMap(({ first, last }) => Array.from({ length: last - first + 1 }, (_, index) => first + index));
      assert.equal(new Set(issued).size, issued.length);
      assert.equal(issued.length, total);
    }
  }), { numRuns: 100 });
});

test('DynamoDB ticket repository uses conditional writes and paginates scans', async () => {
  const { GetCommand, PutCommand, ScanCommand, UpdateCommand } = await import('@aws-sdk/lib-dynamodb');
  const { DynamoTicketRepo } = await import('../src/repo-dynamodb.mjs');
  const calls = [];
  let scanPage = 0;
  const client = {
    async send(command) {
      calls.push(command);
      if (command instanceof ScanCommand) {
        scanPage += 1;
        return scanPage === 1
          ? { Items: [ticket], LastEvaluatedKey: { ticketId: 'TK-000001' } }
          : { Items: [{ ...ticket, ticketId: 'TK-000002' }] };
      }
      if (command instanceof GetCommand) return { Item: ticket };
      if (command instanceof UpdateCommand) return { Attributes: { ...ticket, status: 'done' } };
      return {};
    }
  };
  const repo = new DynamoTicketRepo({ client, tableName: 'Tickets' });
  const items = await repo.list();
  assert.deepEqual(items.map((item) => item.ticketId), ['TK-000001', 'TK-000002']);
  const scans = calls.filter((command) => command instanceof ScanCommand);
  assert.equal(scans.length, 2);
  assert.deepEqual(scans[1].input.ExclusiveStartKey, { ticketId: 'TK-000001' });

  await repo.create(ticket);
  const put = calls.find((command) => command instanceof PutCommand);
  assert.equal(put.input.ConditionExpression, 'attribute_not_exists(ticketId)');
  assert.deepEqual(put.input.Item, ticket);

  await repo.update(ticket.ticketId, { ...ticket, status: 'done', resolvedAt: '2026-12-16T01:00:00.000Z' });
  let update = calls.filter((command) => command instanceof UpdateCommand).at(-1);
  assert.equal(update.input.ConditionExpression, 'attribute_exists(ticketId)');
  assert.equal(update.input.ReturnValues, 'ALL_NEW');
  assert.match(update.input.UpdateExpression, /SET .*#resolvedAt = :resolvedAt/);
  assert.doesNotMatch(update.input.UpdateExpression, /REMOVE/);

  const withoutResolvedAt = { ...ticket, status: 'open' };
  await repo.update(ticket.ticketId, withoutResolvedAt);
  update = calls.filter((command) => command instanceof UpdateCommand).at(-1);
  assert.match(update.input.UpdateExpression, /REMOVE #resolvedAt/);
  assert.equal(update.input.ExpressionAttributeValues[':resolvedAt'], undefined);
});

test('DynamoDB repositories map conditional failures and reserve counters atomically', async () => {
  const { UpdateCommand } = await import('@aws-sdk/lib-dynamodb');
  const { DynamoCounterRepo, DynamoTicketRepo } = await import('../src/repo-dynamodb.mjs');
  const conditional = new Error('conditional');
  conditional.name = 'ConditionalCheckFailedException';
  const failing = { send: async () => { throw conditional; } };
  await assert.rejects(
    new DynamoTicketRepo({ client: failing, tableName: 'Tickets' }).create(ticket),
    ConflictError
  );
  await assert.rejects(
    new DynamoTicketRepo({ client: failing, tableName: 'Tickets' }).update(ticket.ticketId, ticket),
    NotFoundError
  );

  let received;
  const counters = new DynamoCounterRepo({
    client: { send: async (command) => { received = command; return { Attributes: { seq: 55 } }; } },
    tableName: 'Counters'
  });
  assert.deepEqual(await counters.reserve(25), { first: 31, last: 55 });
  assert.ok(received instanceof UpdateCommand);
  assert.equal(received.input.UpdateExpression, 'ADD seq :count');
  assert.deepEqual(received.input.Key, { name: 'ticket' });
  assert.deepEqual(received.input.ExpressionAttributeValues, { ':count': 25 });
  assert.equal(received.input.ReturnValues, 'UPDATED_NEW');
});
