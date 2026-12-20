import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import fc from 'fast-check';
import { CATEGORIES, STATUSES, computeDueAt, isValidEmail, validateCreate } from '../../../backend/src/domain.mjs';
import { assignIds, createRng, generateTickets } from '../generator.mjs';

const templates = JSON.parse(readFileSync(new URL('../templates.vi.json', import.meta.url), 'utf8'));
const now = new Date('2026-12-16T12:00:00.000Z');
const runs = { numRuns: 100 };

// Property 11: Generated tickets are valid and consistent — Validates: Requirements 11.5, 11.7, 11.8, 11.9, 11.10, 11.11, 12.5
test('Property 11: generated tickets are valid and consistent', () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 100 }),
    fc.oneof(fc.integer(), fc.string()),
    (count, seed) => {
      const tickets = generateTickets(count, { now, rng: createRng(seed), templates });
      assert.equal(tickets.length, count);
      assert.equal(new Set(tickets.map((ticket) => ticket.title)).size, count);
      for (const ticket of tickets) {
        assert.equal(validateCreate(ticket).ok, true);
        assert.equal(ticket.source, 'seed');
        assert.ok(ticket.createdBy.endsWith('@demo.local'));
        const createdAt = Date.parse(ticket.createdAt);
        const updatedAt = Date.parse(ticket.updatedAt);
        assert.ok(createdAt >= now.getTime() - 7 * 86_400_000 && createdAt <= now.getTime());
        assert.ok(updatedAt >= createdAt && updatedAt <= now.getTime());
        assert.equal(ticket.dueAt, computeDueAt(ticket.createdAt, ticket.priority));
        if (ticket.status === 'open') {
          assert.equal(ticket.resolver, '');
          assert.equal(ticket.resolverNote, '');
          assert.equal(Object.hasOwn(ticket, 'resolvedAt'), false);
        } else {
          assert.equal(isValidEmail(ticket.resolver), true);
          assert.ok(ticket.resolverNote.length > 0);
        }
        if (ticket.status === 'done') {
          const resolvedAt = Date.parse(ticket.resolvedAt);
          assert.ok(resolvedAt >= createdAt && resolvedAt <= now.getTime());
          assert.equal(ticket.updatedAt, ticket.resolvedAt);
        } else {
          assert.equal(Object.hasOwn(ticket, 'resolvedAt'), false);
        }
      }
      if (count === 30) {
        assert.deepEqual(new Set(tickets.map((ticket) => ticket.category)), new Set(CATEGORIES));
        assert.deepEqual(new Set(tickets.map((ticket) => ticket.status)), new Set(STATUSES));
      }
    }
  ), runs);
});

// Property 12: Different seeds produce different runs — Validates: Requirements 11.4
test('Property 12: different seeds produce different runs', () => {
  fc.assert(fc.property(
    fc.integer(),
    fc.integer(),
    (left, right) => {
      fc.pre(left !== right);
      const first = generateTickets(30, { now, rng: createRng(left), templates });
      const second = generateTickets(30, { now, rng: createRng(right), templates });
      assert.notDeepEqual(first, second);
    }
  ), runs);
});

// Property 13: Assigned IDs are consecutive — Validates: Requirements 5.4
test('Property 13: assigned IDs are consecutive', () => {
  const input = fc.array(fc.record({ title: fc.string(), value: fc.integer() }), { maxLength: 100 });
  fc.assert(fc.property(input, fc.integer({ min: 1, max: 1_000_000 }), (tickets, firstSeq) => {
    const assigned = assignIds(tickets, firstSeq);
    assert.equal(assigned.length, tickets.length);
    assigned.forEach((ticket, index) => {
      assert.equal(ticket.ticketId, `TK-${String(firstSeq + index).padStart(6, '0')}`);
      assert.equal(ticket.title, tickets[index].title);
      assert.equal(ticket.value, tickets[index].value);
    });
    assert.equal(tickets.every((ticket) => !Object.hasOwn(ticket, 'ticketId')), true);
  }), runs);
});
