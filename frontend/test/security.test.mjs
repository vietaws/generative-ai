import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { TEXT } from '../public/js/i18n.js';

test('frontend JavaScript never uses HTML injection APIs', () => {
  const directory = new URL('../public/js/', import.meta.url);
  const files = readdirSync(directory).filter((file) => file.endsWith('.js'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const source = readFileSync(new URL(file, directory), 'utf8');
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML/, `${file} must render text with safe DOM APIs`);
  }
});

class TestNode {
  constructor(nodeType, tagName, text = '') {
    this.nodeType = nodeType;
    this.tagName = tagName;
    this.data = text;
    this.childNodes = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this.hidden = false;
    this.open = false;
  }

  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }

  get textContent() {
    if (this.nodeType === 3) return this.data;
    return this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value) {
    if (this.nodeType === 3) {
      this.data = String(value);
      return;
    }
    const text = String(value);
    this.childNodes = text === '' ? [] : [new TestNode(3, '#text', text)];
  }

  appendChild(node) {
    this.childNodes.push(node);
    return node;
  }

  replaceChildren(...nodes) {
    this.childNodes = nodes;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }

  dispatchEvent(type) {
    for (const listener of this.listeners[type] ?? []) {
      listener({ type, target: this, preventDefault() {} });
    }
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
  }
}

function replaceGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

async function waitFor(read, description) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const result = read();
    if (result) return result;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`Timed out waiting for ${description}`);
}

test('AI suggestion renders as text and empty or missing values use the placeholder', async (t) => {
  const payload = '<img src=x onerror=alert(1)>';
  const baseTicket = {
    ticketId: 'TK-000001',
    title: 'Cảm biến kho lạnh',
    description: 'Nhiệt độ vượt ngưỡng',
    category: 'technical',
    priority: 'high',
    status: 'open',
    createdAt: '2026-12-16T01:00:00.000Z',
    dueAt: '2026-12-16T05:00:00.000Z',
    updatedAt: '2026-12-16T01:00:00.000Z',
    resolvedAt: null,
    createdBy: 'owner@example.com',
    resolver: '',
    resolverNote: '',
    source: 'manual',
    isOverdue: false
  };
  let servedTicket = { ...baseTicket };

  const nodes = new Map();
  const document = {
    title: '',
    createElement: (tag) => new TestNode(1, tag.toUpperCase()),
    createTextNode: (text) => new TestNode(3, '#text', String(text)),
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, new TestNode(1, 'div'));
      return nodes.get(id);
    }
  };
  const token = `header.${Buffer.from(JSON.stringify({ email: 'user@example.com' })).toString('base64url')}.signature`;

  replaceGlobal(t, 'document', document);
  replaceGlobal(t, 'window', { addEventListener() {} });
  replaceGlobal(t, 'sessionStorage', {
    getItem: (key) => key === 'ticket-demo.tokens' ? JSON.stringify({ idToken: token }) : null,
    setItem() {},
    removeItem() {}
  });
  replaceGlobal(t, 'fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    const method = options.method ?? 'GET';
    let body;
    if (method === 'GET' && path === '/tickets') body = { items: [servedTicket] };
    else if (method === 'GET' && path === `/tickets/${servedTicket.ticketId}`) body = servedTicket;
    else throw new Error(`Unexpected request: ${method} ${path}`);
    return {
      ok: true,
      status: 200,
      json: async () => body
    };
  });

  await import('../public/js/app.js');

  const list = document.getElementById('ticket-list');
  const card = await waitFor(() => list.children[0], 'the rendered ticket card');
  const fields = document.getElementById('detail-fields');

  async function renderSuggestion(ticket, expected) {
    servedTicket = { ...baseTicket, ...ticket };
    card.dispatchEvent('click');
    return waitFor(() => {
      const item = fields.children.find((child) =>
        child.children[0]?.textContent === TEXT.fields.aiSuggestion);
      const value = item?.children[1];
      return value?.textContent === expected ? item : null;
    }, `AI suggestion ${JSON.stringify(expected)}`);
  }

  const payloadItem = await renderSuggestion({ aiSuggestion: payload }, payload);
  const payloadValue = payloadItem.children[1];
  assert.equal(payloadItem.children[0].textContent, 'Gợi ý AI');
  assert.equal(payloadValue.tagName, 'DD');
  assert.equal(payloadValue.textContent, payload);
  assert.ok(payloadValue.childNodes.length > 0);
  assert.ok(payloadValue.childNodes.every((node) => node.nodeType === 3));
  assert.equal(payloadValue.children.length, 0);

  const emptyItem = await renderSuggestion({ aiSuggestion: '' }, TEXT.list.noSuggestion);
  assert.equal(emptyItem.children[1].textContent, 'Chưa có gợi ý');

  const missingItem = await renderSuggestion({}, TEXT.list.noSuggestion);
  assert.equal(missingItem.children[1].textContent, 'Chưa có gợi ý');
});

test('Quick setup never persists secrets or logs diagnostic values', () => {
  const directory = new URL('../public/js/', import.meta.url);
  const setupSource = readFileSync(new URL('quick-setup.js', directory), 'utf8');
  assert.doesNotMatch(setupSource, /\b(?:localStorage|sessionStorage|indexedDB)\b/);
  assert.doesNotMatch(setupSource, /document\s*\.\s*cookie/);
  assert.doesNotMatch(setupSource, /\bhistory\s*\.\s*(?:pushState|replaceState)/);
  assert.doesNotMatch(setupSource, /\bnavigator\s*\.\s*sendBeacon/);
  assert.doesNotMatch(setupSource, /\bconsole\s*\.\s*(?:log|debug|info|warn|error)/);
});

test('Quick setup secret input and markup carry no static secret or inline handlers', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const secretInput = html.match(/<input id="quick-secret"[^>]*>/)?.[0] ?? '';
  assert.notEqual(secretInput, '');
  assert.match(secretInput, /type="password"/);
  assert.match(secretInput, /autocomplete="off"/);
  assert.doesNotMatch(secretInput, /\bvalue\s*=/);
  assert.doesNotMatch(secretInput, /data-(?:client-)?secret/);

  const start = html.indexOf('id="quick-setup-view"');
  const end = html.indexOf('<dialog id="create-dialog"');
  assert.ok(start >= 0 && end > start);
  const setup = html.slice(start, end);
  assert.doesNotMatch(setup, /\son[a-z]+\s*=/i);
});
