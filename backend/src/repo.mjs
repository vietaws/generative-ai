export class ConflictError extends Error {
  constructor(message = 'Ticket already exists') {
    super(message);
    this.name = 'ConflictError';
    this.code = 'CONFLICT';
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Ticket not found') {
    super(message);
    this.name = 'NotFoundError';
    this.code = 'NOT_FOUND';
  }
}

function copy(value) {
  return value === null ? null : structuredClone(value);
}

export class InMemoryTicketRepo {
  #tickets;

  constructor(initialTickets = []) {
    this.#tickets = new Map(initialTickets.map((ticket) => [ticket.ticketId, copy(ticket)]));
  }

  async list() {
    return [...this.#tickets.values()].map(copy);
  }

  async get(ticketId) {
    return copy(this.#tickets.get(ticketId) ?? null);
  }

  async create(ticket) {
    if (this.#tickets.has(ticket.ticketId)) {
      throw new ConflictError();
    }
    this.#tickets.set(ticket.ticketId, copy(ticket));
  }

  async update(ticketId, ticket) {
    if (!this.#tickets.has(ticketId)) {
      throw new NotFoundError();
    }
    this.#tickets.set(ticketId, copy(ticket));
    return copy(ticket);
  }
}

export class InMemoryCounterRepo {
  #sequence = 0;

  async reserve(count) {
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new RangeError('Counter reservation must be a positive integer');
    }
    if (this.#sequence + count > Number.MAX_SAFE_INTEGER) {
      throw new RangeError('Counter sequence exhausted');
    }
    const first = this.#sequence + 1;
    this.#sequence += count;
    return { first, last: this.#sequence };
  }
}
