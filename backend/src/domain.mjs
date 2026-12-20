export const CATEGORIES = Object.freeze(['technical', 'business', 'account', 'leave', 'device']);
export const PRIORITIES = Object.freeze(['low', 'medium', 'high']);
export const STATUSES = Object.freeze(['open', 'in-progress', 'done']);
export const SLA_HOURS = Object.freeze({ high: 4, medium: 24, low: 72 });
export const LIMITS = Object.freeze({ title: 200, description: 5000, resolverNote: 2000, aiSuggestion: 4000 });
export const LIST_LIMIT_MAX = 100;

const CREATE_FIELDS = ['title', 'description', 'category', 'priority'];
const PATCH_FIELDS = ['status', 'resolver', 'resolverNote', 'category', 'aiSuggestion'];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function epochMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return Date.parse(value);
}

export function isValidEmail(value) {
  return typeof value === 'string' && EMAIL_PATTERN.test(value);
}

export function formatTicketId(sequence) {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new RangeError('Ticket sequence must be a positive safe integer');
  }
  return `TK-${String(sequence).padStart(6, '0')}`;
}

export function parseTicketId(ticketId) {
  if (typeof ticketId !== 'string') return null;
  const match = /^TK-(\d{6,})$/.exec(ticketId);
  if (!match) return null;
  const sequence = Number(match[1]);
  return Number.isSafeInteger(sequence) && sequence > 0 ? sequence : null;
}

export function computeDueAt(createdAtIso, priority) {
  if (!Object.hasOwn(SLA_HOURS, priority)) {
    throw new RangeError(`Unknown priority: ${priority}`);
  }
  const createdAt = Date.parse(createdAtIso);
  if (!Number.isFinite(createdAt)) {
    throw new RangeError('Invalid creation timestamp');
  }
  return new Date(createdAt + SLA_HOURS[priority] * 60 * 60 * 1000).toISOString();
}

export function isOverdue(ticket, now) {
  const current = epochMillis(now);
  const due = Date.parse(ticket.dueAt);
  return ticket.status !== 'done' && Number.isFinite(current) && current > due;
}

export function withComputed(ticket, now) {
  return {
    ...ticket,
    aiSuggestion: typeof ticket.aiSuggestion === 'string' ? ticket.aiSuggestion : '',
    isOverdue: isOverdue(ticket, now)
  };
}

export function sortByCreatedDesc(tickets) {
  return [...tickets].sort((left, right) => {
    const byCreatedAt = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    if (byCreatedAt !== 0) return byCreatedAt;
    return (parseTicketId(right.ticketId) ?? 0) - (parseTicketId(left.ticketId) ?? 0);
  });
}

export function validateCreate(input) {
  if (!isPlainObject(input)) {
    return { ok: false, error: 'INVALID_JSON' };
  }

  for (const field of CREATE_FIELDS) {
    if (typeof input[field] !== 'string' || input[field].trim().length === 0) {
      return { ok: false, error: 'REQUIRED', field };
    }
  }

  if (input.title.trim().length > LIMITS.title) {
    return { ok: false, error: 'TOO_LONG', field: 'title' };
  }
  if (input.description.trim().length > LIMITS.description) {
    return { ok: false, error: 'TOO_LONG', field: 'description' };
  }
  if (!CATEGORIES.includes(input.category)) {
    return { ok: false, error: 'INVALID_ENUM', field: 'category' };
  }
  if (!PRIORITIES.includes(input.priority)) {
    return { ok: false, error: 'INVALID_ENUM', field: 'priority' };
  }

  return {
    ok: true,
    value: {
      title: input.title.trim(),
      description: input.description.trim(),
      category: input.category,
      priority: input.priority
    }
  };
}

export function validatePatch(input) {
  if (!isPlainObject(input)) {
    return { ok: false, error: 'INVALID_JSON' };
  }

  const unknownField = Object.keys(input).find((field) => !PATCH_FIELDS.includes(field));
  if (unknownField !== undefined) {
    return { ok: false, error: 'UNKNOWN_FIELD', field: unknownField };
  }
  if (!PATCH_FIELDS.some((field) => Object.hasOwn(input, field))) {
    return { ok: false, error: 'EMPTY_PATCH' };
  }
  if (Object.hasOwn(input, 'status') && !STATUSES.includes(input.status)) {
    return { ok: false, error: 'INVALID_ENUM', field: 'status' };
  }
  if (Object.hasOwn(input, 'resolver') && (typeof input.resolver !== 'string' || (input.resolver !== '' && !isValidEmail(input.resolver)))) {
    return { ok: false, error: 'INVALID_EMAIL', field: 'resolver' };
  }
  if (Object.hasOwn(input, 'resolverNote') && (typeof input.resolverNote !== 'string' || input.resolverNote.length > LIMITS.resolverNote)) {
    return { ok: false, error: 'TOO_LONG', field: 'resolverNote' };
  }
  if (Object.hasOwn(input, 'category') && !CATEGORIES.includes(input.category)) {
    return { ok: false, error: 'INVALID_ENUM', field: 'category' };
  }
  if (Object.hasOwn(input, 'aiSuggestion') && (typeof input.aiSuggestion !== 'string' || input.aiSuggestion.length > LIMITS.aiSuggestion)) {
    return { ok: false, error: 'TOO_LONG', field: 'aiSuggestion' };
  }

  const value = {};
  for (const field of PATCH_FIELDS) {
    if (Object.hasOwn(input, field)) value[field] = input[field];
  }
  return { ok: true, value };
}

export function validateListQuery(query) {
  const input = query ?? {};

  if (Object.hasOwn(input, 'status') && !STATUSES.includes(input.status)) {
    return { ok: false, error: 'INVALID_ENUM', field: 'status' };
  }
  if (Object.hasOwn(input, 'limit')) {
    if (typeof input.limit !== 'string' || !/^[1-9][0-9]{0,2}$/.test(input.limit) || Number(input.limit) > LIST_LIMIT_MAX) {
      return { ok: false, error: 'INVALID_LIMIT', field: 'limit' };
    }
  }

  const value = {};
  if (Object.hasOwn(input, 'status')) value.status = input.status;
  if (Object.hasOwn(input, 'limit')) value.limit = Number(input.limit);
  return { ok: true, value };
}

export function filterTickets(sorted, { status, limit } = {}) {
  let filtered = status === undefined ? [...sorted] : sorted.filter((ticket) => ticket.status === status);
  if (limit !== undefined) filtered = filtered.slice(0, limit);
  return filtered;
}

// `channel` (web, quick or onex) is optional so older callers keep the
// original ticket shape; the router always passes it.
export function buildNewTicket({ seq, input, createdBy, now, source, channel }) {
  const validation = validateCreate(input);
  if (!validation.ok) {
    throw new TypeError(`Cannot build a ticket from invalid input: ${validation.error}`);
  }

  const ticket = {
    ticketId: formatTicketId(seq),
    ...validation.value,
    status: 'open',
    createdAt: now,
    updatedAt: now,
    dueAt: computeDueAt(now, validation.value.priority),
    createdBy,
    resolver: '',
    resolverNote: '',
    aiSuggestion: '',
    source
  };
  if (channel !== undefined) {
    ticket.updatedBy = createdBy;
    ticket.channel = channel;
  }
  return ticket;
}

// `actor` ({ updatedBy, updatedChannel }) is optional; when present it records
// who made this change and through which client.
export function applyPatch(ticket, patch, now, actor) {
  const updated = { ...ticket, ...patch, updatedAt: now };
  if (actor !== undefined) {
    updated.updatedBy = actor.updatedBy;
    updated.updatedChannel = actor.updatedChannel;
  }

  if (ticket.status !== 'done' && updated.status === 'done') {
    updated.resolvedAt = now;
  } else if (updated.status !== 'done') {
    delete updated.resolvedAt;
  }

  return updated;
}
