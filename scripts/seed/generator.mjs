import { webcrypto } from 'node:crypto';
import {
  CATEGORIES,
  STATUSES,
  computeDueAt,
  formatTicketId,
  isValidEmail,
  validateCreate
} from '../../backend/src/domain.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const STATUS_WEIGHTS = [
  ['open', 0.35],
  ['in-progress', 0.35],
  ['done', 0.30]
];
const PRIORITY_WEIGHTS = [
  ['low', 0.30],
  ['medium', 0.45],
  ['high', 0.25]
];
const MAX_TITLE_ATTEMPTS = 1000;

function hashSeed(seed) {
  const text = String(seed);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function createRng(seed) {
  let state;
  if (seed === undefined) {
    state = webcrypto.getRandomValues(new Uint32Array(1))[0];
  } else if (typeof seed === 'number' && Number.isFinite(seed)) {
    state = seed >>> 0;
  } else {
    state = hashSeed(seed);
  }

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(values, rng) {
  return values[Math.floor(rng() * values.length)];
}

function weightedPick(weightedValues, rng) {
  const roll = rng();
  let cumulative = 0;
  for (const [value, weight] of weightedValues) {
    cumulative += weight;
    if (roll < cumulative) return value;
  }
  return weightedValues.at(-1)[0];
}

function shuffle(values, rng) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function buildPlan(count, values, requiredValues, weights, rng) {
  const plan = count >= requiredValues.length ? [...requiredValues] : [];
  while (plan.length < count) {
    plan.push(weights ? weightedPick(weights, rng) : pick(values, rng));
  }
  return shuffle(plan, rng);
}

function createSlotContext(template, slots, rng) {
  const context = {};
  for (const text of [template.title, template.description]) {
    for (const match of text.matchAll(/\{([a-zA-Z]+)\}/g)) {
      const slotName = match[1];
      if (!Object.hasOwn(context, slotName)) {
        context[slotName] = pick(slots[slotName], rng);
      }
    }
  }
  return context;
}

function fillTemplate(template, context) {
  return template.replace(/\{([a-zA-Z]+)\}/g, (placeholder, slotName) => context[slotName]);
}

function randomTimeBetween(startMs, endMs, rng) {
  return new Date(startMs + Math.floor(rng() * (endMs - startMs + 1))).toISOString();
}

function assertTemplates(templates) {
  if (!templates || typeof templates !== 'object') throw new TypeError('Templates are required');
  for (const category of CATEGORIES) {
    if (!Array.isArray(templates.categories?.[category]) || templates.categories[category].length === 0) {
      throw new Error(`Missing templates for category: ${category}`);
    }
    for (const template of templates.categories[category]) {
      for (const text of [template.title, template.description]) {
        if (typeof text !== 'string') throw new Error(`Invalid template in category: ${category}`);
        for (const match of text.matchAll(/\{([a-zA-Z]+)\}/g)) {
          const slotName = match[1];
          if (!Array.isArray(templates.slots?.[slotName]) || templates.slots[slotName].length === 0) {
            throw new Error(`Unknown or empty template slot: ${slotName}`);
          }
        }
      }
    }
  }
  for (const group of ['requesters', 'resolvers']) {
    if (!Array.isArray(templates.people?.[group]) || templates.people[group].length === 0) {
      throw new Error(`Missing fake people: ${group}`);
    }
    if (!templates.people[group].every(isValidEmail)) {
      throw new Error(`Invalid email in fake people: ${group}`);
    }
  }
  for (const group of ['inProgress', 'done']) {
    if (!Array.isArray(templates.notes?.[group]) || templates.notes[group].length === 0) {
      throw new Error(`Missing resolver notes: ${group}`);
    }
  }
}

export function generateTickets(count = 30, { now = new Date(), rng = createRng(), templates } = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 500) {
    throw new RangeError('Ticket count must be an integer from 1 to 500');
  }
  assertTemplates(templates);
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new RangeError('Invalid current time');
  const nowMs = nowDate.getTime();

  const categoryPlan = buildPlan(count, CATEGORIES, CATEGORIES, null, rng);
  const statusPlan = buildPlan(count, STATUSES, STATUSES, STATUS_WEIGHTS, rng);
  const usedTitles = new Set();
  const tickets = [];

  for (let index = 0; index < count; index += 1) {
    const category = categoryPlan[index];
    const status = statusPlan[index];
    const categoryTemplates = templates.categories[category];
    let title;
    let description;

    for (let attempt = 0; attempt < MAX_TITLE_ATTEMPTS; attempt += 1) {
      const template = pick(categoryTemplates, rng);
      const context = createSlotContext(template, templates.slots, rng);
      title = fillTemplate(template.title, context);
      if (!usedTitles.has(title)) {
        description = fillTemplate(template.description, context);
        break;
      }
      title = undefined;
    }
    if (title === undefined) {
      throw new Error(`Could not generate a unique title for category ${category} after ${MAX_TITLE_ATTEMPTS} attempts`);
    }
    usedTitles.add(title);

    const priority = weightedPick(PRIORITY_WEIGHTS, rng);
    const createdAt = randomTimeBetween(nowMs - 7 * DAY_MS, nowMs, rng);
    const dueAt = computeDueAt(createdAt, priority);
    const ticket = {
      title,
      description,
      category,
      priority,
      status,
      createdAt,
      updatedAt: createdAt,
      dueAt,
      createdBy: pick(templates.people.requesters, rng),
      resolver: '',
      resolverNote: '',
      source: 'seed'
    };

    if (status === 'in-progress' || status === 'done') {
      ticket.resolver = pick(templates.people.resolvers, rng);
      ticket.resolverNote = pick(status === 'done' ? templates.notes.done : templates.notes.inProgress, rng);
      ticket.updatedAt = randomTimeBetween(Date.parse(createdAt), nowMs, rng);
    }
    if (status === 'done') {
      ticket.resolvedAt = randomTimeBetween(Date.parse(createdAt), nowMs, rng);
      ticket.updatedAt = ticket.resolvedAt;
    }

    const validation = validateCreate(ticket);
    if (!validation.ok) {
      throw new Error(`Generated invalid ${category} ticket: ${validation.error} ${validation.field ?? ''}`.trim());
    }
    tickets.push(ticket);
  }

  return tickets;
}

export function assignIds(tickets, firstSeq) {
  if (!Number.isSafeInteger(firstSeq) || firstSeq < 1) {
    throw new RangeError('First ticket sequence must be a positive safe integer');
  }
  if (firstSeq + tickets.length - 1 > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Ticket sequence exhausted');
  }
  return tickets.map((ticket, index) => ({
    ...ticket,
    ticketId: formatTicketId(firstSeq + index)
  }));
}
