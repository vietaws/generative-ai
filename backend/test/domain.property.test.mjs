import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import {
  CATEGORIES,
  PRIORITIES,
  SLA_HOURS,
  STATUSES,
  applyPatch,
  computeDueAt,
  formatTicketId,
  isOverdue,
  parseTicketId,
  validateCreate,
  validatePatch
} from '../src/domain.mjs';

const runs = { numRuns: 200 };
const timestamp = fc.integer({ min: Date.parse('2020-01-01T00:00:00.000Z'), max: Date.parse('2035-01-01T00:00:00.000Z') });
const isoTimestamp = timestamp.map((value) => new Date(value).toISOString());
const nonEmptyText = (maxLength) => fc.string({ minLength: 1, maxLength }).filter((value) => value.trim().length > 0);
const email = fc.tuple(
  fc.stringMatching(/^[a-z0-9]{1,12}$/),
  fc.stringMatching(/^[a-z0-9]{1,10}$/),
  fc.constantFrom('com', 'vn', 'local')
).map(([local, domain, suffix]) => `${local}@${domain}.${suffix}`);

const validCreate = fc.record({
  title: nonEmptyText(200),
  description: nonEmptyText(5000),
  category: fc.constantFrom(...CATEGORIES),
  priority: fc.constantFrom(...PRIORITIES)
});

const baseTicket = fc.record({
  ticketId: fc.constant('TK-000001'),
  title: nonEmptyText(200),
  description: nonEmptyText(5000),
  category: fc.constantFrom(...CATEGORIES),
  priority: fc.constantFrom(...PRIORITIES),
  status: fc.constantFrom(...STATUSES),
  createdAt: isoTimestamp,
  dueAt: isoTimestamp,
  createdBy: email,
  resolver: fc.oneof(fc.constant(''), email),
  resolverNote: fc.string({ maxLength: 2000 }),
  source: fc.constantFrom('manual', 'seed')
}).chain((ticket) => fc.record({
  ...Object.fromEntries(Object.entries(ticket).map(([key, arbitrary]) => [key, fc.constant(arbitrary)])),
  updatedAt: fc.constant(ticket.createdAt),
  resolvedAt: ticket.status === 'done' ? isoTimestamp : fc.constant(undefined)
}).map((complete) => {
  if (complete.resolvedAt === undefined) delete complete.resolvedAt;
  return complete;
}));

const validPatch = fc.record({
  status: fc.constantFrom(...STATUSES),
  resolver: fc.oneof(fc.constant(''), email),
  resolverNote: fc.string({ maxLength: 2000 }),
  category: fc.constantFrom(...CATEGORIES),
  aiSuggestion: fc.string({ maxLength: 4000 })
}, { requiredKeys: [] }).filter((patch) => Object.keys(patch).length > 0);

// Property 1: Due time follows SLA — Validates: Requirements 6.1
test('Property 1: due time follows SLA', () => {
  fc.assert(fc.property(isoTimestamp, fc.constantFrom(...PRIORITIES), (createdAt, priority) => {
    assert.equal(Date.parse(computeDueAt(createdAt, priority)) - Date.parse(createdAt), SLA_HOURS[priority] * 3_600_000);
  }), runs);
});

// Property 2: Overdue definition — Validates: Requirements 6.2
test('Property 2: overdue definition', () => {
  fc.assert(fc.property(baseTicket, timestamp, (ticket, now) => {
    assert.equal(isOverdue(ticket, now), ticket.status !== 'done' && now > Date.parse(ticket.dueAt));
  }), runs);
});

// Property 3: Ticket ID round trip — Validates: Requirements 5.2
test('Property 3: ticket ID round trip', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }), (sequence) => {
    const ticketId = formatTicketId(sequence);
    assert.match(ticketId, /^TK-\d{6,}$/);
    assert.equal(parseTicketId(ticketId), sequence);
  }), runs);
});

// Property 4: Create validation accepts exactly valid input — Validates: Requirements 7.4, 7.5, 15.6
test('Property 4: create validation accepts exactly valid input', () => {
  const arbitraryInput = fc.oneof(
    validCreate,
    fc.dictionary(fc.string(), fc.jsonValue()),
    fc.constantFrom(null, [], 'text', 42)
  );
  fc.assert(fc.property(arbitraryInput, (input) => {
    const result = validateCreate(input);
    const object = input !== null && typeof input === 'object' && !Array.isArray(input);
    const expected = object
      && typeof input.title === 'string' && input.title.trim().length >= 1 && input.title.trim().length <= 200
      && typeof input.description === 'string' && input.description.trim().length >= 1 && input.description.trim().length <= 5000
      && CATEGORIES.includes(input.category)
      && PRIORITIES.includes(input.priority);
    assert.equal(result.ok, expected);
    if (expected) {
      assert.deepEqual(result.value, {
        title: input.title.trim(),
        description: input.description.trim(),
        category: input.category,
        priority: input.priority
      });
    }
  }), runs);
});

// Property 6: Patch preserves immutable fields — Validates: Requirements 9.5, 9.10
test('Property 6: patch preserves immutable fields', () => {
  const immutable = ['ticketId', 'title', 'description', 'priority', 'createdAt', 'dueAt', 'createdBy', 'source'];
  const patchable = ['status', 'resolver', 'resolverNote', 'category', 'aiSuggestion'];
  fc.assert(fc.property(baseTicket, validPatch, isoTimestamp, (ticket, patch, now) => {
    const original = { ...ticket };
    const result = applyPatch(ticket, patch, now);
    for (const field of immutable) assert.deepEqual(result[field], original[field]);
    for (const field of patchable) {
      const expected = Object.hasOwn(patch, field) ? patch[field] : original[field];
      assert.deepEqual(result[field], expected);
    }
    assert.equal(result.updatedAt, now);
    assert.deepEqual({ ...ticket }, original);
  }), runs);
});

// Property 7: Resolved time tracks done status — Validates: Requirements 4.6, 9.6, 9.7
test('Property 7: resolved time tracks done status', () => {
  fc.assert(fc.property(baseTicket, validPatch, isoTimestamp, (ticket, patch, now) => {
    const result = applyPatch(ticket, patch, now);
    const nextStatus = patch.status ?? ticket.status;
    if (nextStatus !== 'done') {
      assert.equal(Object.hasOwn(result, 'resolvedAt'), false);
    } else if (ticket.status !== 'done') {
      assert.equal(result.resolvedAt, now);
    } else {
      assert.equal(result.resolvedAt, ticket.resolvedAt);
    }
  }), runs);
});

// Property 8: Patch validation rejects disallowed input — Validates: Requirements 9.3, 9.4
test('Property 8: patch validation rejects disallowed input', () => {
  const unknownField = fc.string({ minLength: 1 }).filter((key) => !['status', 'resolver', 'resolverNote', 'category', 'aiSuggestion'].includes(key));
  const invalidCases = fc.oneof(
    fc.record({ status: fc.string().filter((value) => !STATUSES.includes(value)) }),
    fc.record({ resolver: fc.string({ minLength: 1 }).filter((value) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) }),
    fc.record({ resolverNote: fc.string({ minLength: 2001, maxLength: 2500 }) }),
    unknownField.map((key) => ({ [key]: 'value' }))
  );
  fc.assert(fc.property(invalidCases, (input) => {
    assert.equal(validatePatch(input).ok, false);
  }), runs);
});
