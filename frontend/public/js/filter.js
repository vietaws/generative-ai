export function normalizeSearch(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function filterTickets(tickets, {
  category = 'all',
  status = 'all',
  priority = 'all',
  overdueOnly = false,
  query = ''
} = {}) {
  const normalizedQuery = normalizeSearch(query.trim());
  return tickets.filter((ticket) => {
    if (category !== 'all' && ticket.category !== category) return false;
    if (status !== 'all' && ticket.status !== status) return false;
    if (priority !== 'all' && ticket.priority !== priority) return false;
    if (overdueOnly && ticket.isOverdue !== true) return false;
    if (normalizedQuery) {
      const searchable = normalizeSearch(`${ticket.ticketId} ${ticket.title} ${ticket.description}`);
      if (!searchable.includes(normalizedQuery)) return false;
    }
    return true;
  });
}
