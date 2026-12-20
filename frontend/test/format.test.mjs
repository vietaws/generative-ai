import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { formatDateTime, formatRemaining } from '../public/js/format.js';

const now = Date.parse('2026-12-16T12:00:00.000Z');

// Property 15: Remaining-time text matches overdue state — Validates: Requirements 6.4
test('Property 15: remaining-time text matches overdue state', () => {
  const timestamp = fc.integer({ min: Date.parse('2020-01-01T00:00:00Z'), max: Date.parse('2035-01-01T00:00:00Z') });
  fc.assert(fc.property(timestamp, timestamp, (due, current) => {
    const result = formatRemaining(new Date(due).toISOString(), current);
    assert.ok(result.text.length > 0);
    assert.equal(result.overdue, current > due);
    assert.equal(result.text.startsWith('Quá hạn '), current > due);
    assert.equal(result.text.startsWith('Còn '), current <= due);
  }), { numRuns: 200 });
});

test('remaining time uses minutes, hours and days', () => {
  assert.deepEqual(formatRemaining(new Date(now + 45 * 60_000).toISOString(), now), { overdue: false, text: 'Còn 45 phút' });
  assert.deepEqual(formatRemaining(new Date(now + 3 * 3_600_000).toISOString(), now), { overdue: false, text: 'Còn 3 giờ' });
  assert.deepEqual(formatRemaining(new Date(now + 3 * 86_400_000).toISOString(), now), { overdue: false, text: 'Còn 3 ngày' });
  assert.deepEqual(formatRemaining(new Date(now - 45 * 60_000).toISOString(), now), { overdue: true, text: 'Quá hạn 45 phút' });
  assert.deepEqual(formatRemaining(new Date(now - 3 * 3_600_000).toISOString(), now), { overdue: true, text: 'Quá hạn 3 giờ' });
  assert.deepEqual(formatRemaining(new Date(now - 3 * 86_400_000).toISOString(), now), { overdue: true, text: 'Quá hạn 3 ngày' });
});

test('dates use the Vietnamese locale and Ho Chi Minh time zone', () => {
  const formatted = formatDateTime('2026-12-16T01:30:00.000Z');
  assert.match(formatted, /16\/12\/26/);
  assert.match(formatted, /08:30/);
});
