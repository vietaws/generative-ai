import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SLA_HOURS,
  applyPatch,
  buildNewTicket,
  computeDueAt,
  formatTicketId,
  isOverdue,
  parseTicketId,
  sortByCreatedDesc,
  validateCreate,
  validateListQuery,
  validatePatch,
  withComputed
} from '../src/domain.mjs';

const validInput = {
  title: '  Cảm biến kho lạnh báo động  ',
  description: '  Nhiệt độ kho lạnh cao hơn mức cài đặt.  ',
  category: 'technical',
  priority: 'high'
};

test('SLA values and due times use calendar hours', () => {
  assert.deepEqual(SLA_HOURS, { high: 4, medium: 24, low: 72 });
  assert.equal(computeDueAt('2026-12-16T00:00:00.000Z', 'high'), '2026-12-16T04:00:00.000Z');
  assert.equal(computeDueAt('2026-12-16T00:00:00.000Z', 'medium'), '2026-12-17T00:00:00.000Z');
  assert.equal(computeDueAt('2026-12-16T00:00:00.000Z', 'low'), '2026-12-19T00:00:00.000Z');
});

test('overdue starts strictly after the due time and never applies to done tickets', () => {
  const dueAt = '2026-12-16T04:00:00.000Z';
  assert.equal(isOverdue({ status: 'open', dueAt }, Date.parse(dueAt)), false);
  assert.equal(isOverdue({ status: 'open', dueAt }, Date.parse(dueAt) + 1), true);
  assert.equal(isOverdue({ status: 'done', dueAt }, Date.parse(dueAt) + 1), false);
});

test('ticket ID formatting and parsing support six digits and larger values', () => {
  assert.equal(formatTicketId(1), 'TK-000001');
  assert.equal(formatTicketId(1234567), 'TK-1234567');
  assert.equal(parseTicketId('TK-000123'), 123);
  assert.equal(parseTicketId('TK-00000'), null);
  assert.equal(parseTicketId('TK-000000'), null);
  assert.equal(parseTicketId('invalid'), null);
});

test('create validation trims text and enforces length boundaries', () => {
  const result = validateCreate(validInput);
  assert.deepEqual(result, {
    ok: true,
    value: {
      title: 'Cảm biến kho lạnh báo động',
      description: 'Nhiệt độ kho lạnh cao hơn mức cài đặt.',
      category: 'technical',
      priority: 'high'
    }
  });
  assert.equal(validateCreate({ ...validInput, title: 'a'.repeat(200) }).ok, true);
  assert.deepEqual(validateCreate({ ...validInput, title: 'a'.repeat(201) }), { ok: false, error: 'TOO_LONG', field: 'title' });
  assert.equal(validateCreate({ ...validInput, description: 'a'.repeat(5000) }).ok, true);
  assert.deepEqual(validateCreate({ ...validInput, description: 'a'.repeat(5001) }), { ok: false, error: 'TOO_LONG', field: 'description' });
  assert.deepEqual(validateCreate({ ...validInput, title: '   ' }), { ok: false, error: 'REQUIRED', field: 'title' });
});

test('new tickets ignore client controlled fields', () => {
  const now = '2026-12-16T01:00:00.000Z';
  const ticket = buildNewTicket({
    seq: 42,
    input: {
      ...validInput,
      ticketId: 'TK-999999',
      status: 'done',
      createdAt: '2000-01-01T00:00:00.000Z',
      createdBy: 'attacker@example.com',
      aiSuggestion: 'Category: technical | Confidence: high',
      source: 'seed'
    },
    createdBy: 'user@example.com',
    now,
    source: 'manual'
  });
  assert.equal(ticket.ticketId, 'TK-000042');
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.createdAt, now);
  assert.equal(ticket.updatedAt, now);
  assert.equal(ticket.dueAt, '2026-12-16T05:00:00.000Z');
  assert.equal(ticket.createdBy, 'user@example.com');
  assert.equal(ticket.resolver, '');
  assert.equal(ticket.resolverNote, '');
  assert.equal(ticket.aiSuggestion, '');
  assert.equal(ticket.source, 'manual');
});

test('computed tickets normalize a missing aiSuggestion to an empty string', () => {
  const oldTicket = {
    ticketId: 'TK-000001',
    status: 'open',
    dueAt: '2026-12-16T04:00:00.000Z'
  };
  const computed = withComputed(oldTicket, '2026-12-16T00:00:00.000Z');
  assert.equal(computed.aiSuggestion, '');
});

test('patch validation accepts allowed fields and rejects unknown or invalid fields', () => {
  assert.deepEqual(validatePatch({ status: 'done' }), { ok: true, value: { status: 'done' } });
  assert.deepEqual(validatePatch({}), { ok: false, error: 'EMPTY_PATCH' });
  assert.deepEqual(validatePatch({ title: 'new' }), { ok: false, error: 'UNKNOWN_FIELD', field: 'title' });
  assert.deepEqual(validatePatch({ status: 'closed' }), { ok: false, error: 'INVALID_ENUM', field: 'status' });
  assert.deepEqual(validatePatch({ resolver: 'invalid' }), { ok: false, error: 'INVALID_EMAIL', field: 'resolver' });
  assert.equal(validatePatch({ resolver: '' }).ok, true);
  assert.equal(validatePatch({ resolver: 'resolver@demo.local' }).ok, true);
  assert.deepEqual(validatePatch({ resolverNote: 'a'.repeat(2001) }), { ok: false, error: 'TOO_LONG', field: 'resolverNote' });
});

test('patch validation accepts every category and rejects an unknown category', () => {
  for (const category of ['technical', 'business', 'account', 'leave', 'device']) {
    assert.deepEqual(validatePatch({ category }), { ok: true, value: { category } });
  }
  assert.deepEqual(validatePatch({ category: 'unknown' }), { ok: false, error: 'INVALID_ENUM', field: 'category' });
});

test('patch validation accepts aiSuggestion at 4000 characters and rejects longer or non-string values', () => {
  assert.equal(validatePatch({ aiSuggestion: 'a'.repeat(4000) }).ok, true);
  assert.deepEqual(validatePatch({ aiSuggestion: 'a'.repeat(4001) }), { ok: false, error: 'TOO_LONG', field: 'aiSuggestion' });
  assert.deepEqual(validatePatch({ aiSuggestion: 42 }), { ok: false, error: 'TOO_LONG', field: 'aiSuggestion' });
});

test('patch application tracks resolvedAt and does not mutate its input', () => {
  const ticket = {
    ticketId: 'TK-000001',
    status: 'in-progress',
    resolver: 'resolver@demo.local',
    resolverNote: '',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    resolvedAt: undefined
  };
  const done = applyPatch(ticket, { status: 'done', resolverNote: 'Đã xử lý' }, '2026-12-16T02:00:00.000Z');
  assert.equal(done.resolvedAt, '2026-12-16T02:00:00.000Z');
  assert.equal(done.updatedAt, '2026-12-16T02:00:00.000Z');
  assert.equal(done.resolverNote, 'Đã xử lý');
  assert.equal(Object.hasOwn(ticket, 'resolvedAt'), true);
  const reopened = applyPatch(done, { status: 'open' }, '2026-12-16T03:00:00.000Z');
  assert.equal(Object.hasOwn(reopened, 'resolvedAt'), false);
});

test('list sorting is newest first and does not mutate the input array', () => {
  const tickets = [
    { ticketId: 'TK-000001', createdAt: '2026-12-15T00:00:00.000Z' },
    { ticketId: 'TK-000002', createdAt: '2026-12-16T00:00:00.000Z' }
  ];
  const sorted = sortByCreatedDesc(tickets);
  assert.deepEqual(sorted.map((ticket) => ticket.ticketId), ['TK-000002', 'TK-000001']);
  assert.deepEqual(tickets.map((ticket) => ticket.ticketId), ['TK-000001', 'TK-000002']);
});

test('list query validation accepts every status and rejects an invalid status', () => {
  for (const status of ['open', 'in-progress', 'done']) {
    assert.deepEqual(validateListQuery({ status }), { ok: true, value: { status } });
  }
  assert.deepEqual(validateListQuery({ status: 'closed' }), { ok: false, error: 'INVALID_ENUM', field: 'status' });
});

test('list query validation enforces limit as a decimal string from 1 to 100', () => {
  assert.deepEqual(validateListQuery({ limit: '1' }), { ok: true, value: { limit: 1 } });
  assert.deepEqual(validateListQuery({ limit: '100' }), { ok: true, value: { limit: 100 } });
  for (const limit of ['0', '101', '01', '1.5', 'abc', 1]) {
    assert.deepEqual(validateListQuery({ limit }), { ok: false, error: 'INVALID_LIMIT', field: 'limit' });
  }
});
