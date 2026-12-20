import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CATEGORIES, validateCreate } from '../../../backend/src/domain.mjs';
import { createRng, generateTickets } from '../generator.mjs';

const templates = JSON.parse(readFileSync(new URL('../templates.vi.json', import.meta.url), 'utf8'));
const now = new Date('2026-12-16T12:00:00.000Z');

test('every category has at least eight templates and every placeholder has a slot', () => {
  for (const category of CATEGORIES) {
    assert.ok(templates.categories[category].length >= 8, `${category} needs eight templates`);
    for (const template of templates.categories[category]) {
      for (const text of [template.title, template.description]) {
        for (const match of text.matchAll(/\{([a-zA-Z]+)\}/g)) {
          assert.ok(Array.isArray(templates.slots[match[1]]), `${category} uses missing slot ${match[1]}`);
          assert.ok(templates.slots[match[1]].length > 0);
        }
      }
    }
  }
});

test('the default generation count is 30', () => {
  const tickets = generateTickets(undefined, { now, rng: createRng('default-count'), templates });
  assert.equal(tickets.length, 30);
});

test('30-ticket runs include all categories and statuses for many fixed seeds', () => {
  for (let seed = 0; seed < 20; seed += 1) {
    const tickets = generateTickets(30, { now, rng: createRng(seed), templates });
    assert.deepEqual(new Set(tickets.map((ticket) => ticket.category)), new Set(CATEGORIES));
    assert.deepEqual(new Set(tickets.map((ticket) => ticket.status)), new Set(['open', 'in-progress', 'done']));
    assert.equal(new Set(tickets.map((ticket) => ticket.title)).size, 30);
    assert.equal(tickets.every((ticket) => validateCreate(ticket).ok), true);
  }
});

test('seeded random sources are repeatable and distinct seeds are not fixed', () => {
  const first = createRng('repeatable');
  const second = createRng('repeatable');
  assert.deepEqual(Array.from({ length: 10 }, () => first()), Array.from({ length: 10 }, () => second()));
  const left = generateTickets(30, { now, rng: createRng('left'), templates });
  const right = generateTickets(30, { now, rng: createRng('right'), templates });
  assert.notDeepEqual(left, right);
});

test('unknown template slots fail fast', () => {
  const broken = structuredClone(templates);
  broken.categories.technical[0].title = 'Lỗi {missingSlot}';
  assert.throws(
    () => generateTickets(5, { now, rng: createRng(1), templates: broken }),
    /Unknown or empty template slot: missingSlot/
  );
});
test('title and description use the same slot values within a ticket', () => {
  const coherent = {
    slots: {
      product: ['gạo ST25', 'cà phê Robusta'],
      location: ['nhà máy Long An', 'xưởng đóng gói Cần Thơ']
    },
    categories: Object.fromEntries(CATEGORIES.map((category) => [category, [{
      title: 'Kiểm tra {product} tại {location}',
      description: 'Đề nghị kiểm tra lô {product} đang lưu tại {location}.'
    }]])),
    notes: { inProgress: ['Đang xử lý.'], done: ['Đã xử lý.'] },
    people: {
      requesters: ['requester@demo.local'],
      resolvers: ['resolver@demo.local']
    }
  };
  const tickets = generateTickets(4, { now, rng: createRng('coherent'), templates: coherent });
  for (const ticket of tickets) {
    const product = coherent.slots.product.find((value) => ticket.title.includes(value));
    const location = coherent.slots.location.find((value) => ticket.title.includes(value));
    assert.ok(product);
    assert.ok(location);
    assert.ok(ticket.description.includes(product));
    assert.ok(ticket.description.includes(location));
  }
});
