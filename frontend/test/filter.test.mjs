import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { filterTickets, normalizeSearch } from '../public/js/filter.js';

const categories = ['technical', 'business', 'account', 'leave', 'device'];
const statuses = ['open', 'in-progress', 'done'];
const priorities = ['low', 'medium', 'high'];

// Property 17: Filtering returns only matching tickets — Validates: Requirements 8.5
test('Property 17: filtering returns only matching tickets', () => {
  const ticket = fc.record({
    ticketId: fc.constantFrom('TK-000001', 'TK-000002', 'TK-123456'),
    title: fc.constantFrom('Cảm biến kho lạnh', 'Đơn hàng gạo ST25', 'Nghỉ phép năm', 'Máy in nhãn'),
    description: fc.constantFrom('Nhiệt độ vượt ngưỡng', 'Xuất khẩu đi Nhật Bản', 'Đăng ký nghỉ ba ngày', 'Cần bảo trì'),
    category: fc.constantFrom(...categories),
    status: fc.constantFrom(...statuses),
    priority: fc.constantFrom(...priorities),
    isOverdue: fc.boolean()
  });
  const filter = fc.record({
    category: fc.constantFrom('all', ...categories),
    status: fc.constantFrom('all', ...statuses),
    priority: fc.constantFrom('all', ...priorities),
    overdueOnly: fc.boolean(),
    query: fc.constantFrom('', 'cam bien', 'Cảm', 'kho', 'TK-000001', 'nhat ban', 'không có')
  });
  fc.assert(fc.property(fc.array(ticket, { maxLength: 40 }), filter, (tickets, criteria) => {
    const expected = tickets.filter((item) => {
      if (criteria.category !== 'all' && item.category !== criteria.category) return false;
      if (criteria.status !== 'all' && item.status !== criteria.status) return false;
      if (criteria.priority !== 'all' && item.priority !== criteria.priority) return false;
      if (criteria.overdueOnly && item.isOverdue !== true) return false;
      const query = normalizeSearch(criteria.query.trim());
      if (query && !normalizeSearch(`${item.ticketId} ${item.title} ${item.description}`).includes(query)) return false;
      return true;
    });
    assert.deepEqual(filterTickets(tickets, criteria), expected);
  }), { numRuns: 200 });
});

test('search is case-insensitive and ignores Vietnamese diacritics', () => {
  const tickets = [
    { ticketId: 'TK-000001', title: 'Cảm biến kho lạnh', description: 'Nhiệt độ vượt ngưỡng', category: 'technical', status: 'open', priority: 'high', isOverdue: true },
    { ticketId: 'TK-000002', title: 'Đơn hàng gạo', description: 'Xuất khẩu đi Nhật Bản', category: 'business', status: 'done', priority: 'low', isOverdue: false }
  ];
  assert.deepEqual(filterTickets(tickets, { query: 'cam bien' }), [tickets[0]]);
  assert.deepEqual(filterTickets(tickets, { query: 'NHAT BAN' }), [tickets[1]]);
  assert.deepEqual(filterTickets(tickets, { category: 'technical', overdueOnly: true }), [tickets[0]]);
  assert.deepEqual(filterTickets(tickets, { category: 'business', priority: 'high' }), []);
});
