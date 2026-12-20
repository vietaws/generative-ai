import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ApiError } from '../public/js/api.js';
import { TEXT } from '../public/js/i18n.js';
import {
  PLACEHOLDER_REDIRECT,
  QUICK_SETUP_FILENAME,
  createQuickSetupView,
  saveBlob
} from '../public/js/quick-setup.js';

const CONFIG = Object.freeze({
  baseUrl: 'https://api.example.com',
  clientId: 'quick-client-id',
  domainUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com',
  authorizationUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
  tokenUrl: 'https://example.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
  redirectUrls: [PLACEHOLDER_REDIRECT]
});

const CONFIG_KEYS = ['baseUrl', 'clientId', 'domainUrl', 'authorizationUrl', 'tokenUrl'];
const STORAGE_KEY = 'ticket-demo.tokens';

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
    this.value = '';
    this.type = '';
    this.readOnly = false;
    this.disabled = false;
    this.checked = false;
    this.focused = false;
    this.selected = false;
    this.removed = false;
    this.clicked = 0;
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

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }

  removeEventListener(type, listener) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== listener);
  }

  dispatchEvent(type) {
    for (const listener of this.listeners[type] ?? []) {
      listener({ type, target: this, preventDefault() {} });
    }
  }

  focus() {
    this.focused = true;
  }

  select() {
    this.selected = true;
  }

  click() {
    this.clicked += 1;
    this.dispatchEvent('click');
  }

  remove() {
    this.removed = true;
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

function createDocument() {
  const nodes = new Map();
  const created = [];
  return {
    title: '',
    created,
    nodes,
    createElement(tag) {
      const node = new TestNode(1, tag.toUpperCase());
      created.push(node);
      return node;
    },
    createTextNode(text) {
      return new TestNode(3, '#text', String(text));
    },
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, new TestNode(1, 'DIV'));
      return nodes.get(id);
    }
  };
}

function createStorage(t, name, initial = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem(key) {
      return values.has(String(key)) ? values.get(String(key)) : null;
    },
    setItem(key, value) {
      values.set(String(key), String(value));
    },
    removeItem(key) {
      values.delete(String(key));
    },
    clear() {
      values.clear();
    },
    key(index) {
      return [...values.keys()][index] ?? null;
    },
    get length() {
      return values.size;
    },
    dump() {
      return Object.fromEntries(values);
    }
  };
  replaceGlobal(t, name, storage);
  return storage;
}

async function waitFor(read, description) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const result = read();
    if (result) return result;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`Timed out waiting for ${description}`);
}

function makeNode(tag = 'div') {
  return new TestNode(1, tag.toUpperCase());
}

function createHarness(t, {
  config = CONFIG,
  secret = 'runtime-secret',
  clipboard,
  save,
  getQuickConfig,
  getQuickSecret,
  downloadOpenApi
} = {}) {
  const document = createDocument();
  replaceGlobal(t, 'document', document);

  const nodes = {
    view: makeNode('section'),
    status: makeNode('p'),
    configError: makeNode('p'),
    retry: makeNode('button'),
    config: Object.fromEntries(CONFIG_KEYS.map((key) => [key, {
      input: makeNode('input'),
      copy: makeNode('button')
    }])),
    redirects: {
      list: makeNode('ol'),
      empty: makeNode('p'),
      placeholder: makeNode('p')
    },
    secret: {
      input: makeNode('input'),
      reveal: makeNode('button'),
      copy: makeNode('button'),
      hide: makeNode('button'),
      status: makeNode('p'),
      manual: makeNode('p'),
      unavailable: makeNode('div'),
      rotationLink: makeNode('a')
    },
    download: { button: makeNode('button') }
  };

  const calls = {
    config: 0,
    secret: 0,
    download: 0,
    expired: 0,
    clipboardWrites: [],
    saves: []
  };

  const api = {
    async getQuickConfig() {
      calls.config += 1;
      if (getQuickConfig) return getQuickConfig();
      if (config instanceof Error) throw config;
      return config;
    },
    async getQuickSecret() {
      calls.secret += 1;
      if (getQuickSecret) return getQuickSecret();
      if (secret instanceof Error) throw secret;
      return typeof secret === 'string' ? { clientSecret: secret } : secret;
    },
    async downloadOpenApi() {
      calls.download += 1;
      if (downloadOpenApi) return downloadOpenApi();
      return new Blob(['{"openapi":"3.0.1"}'], { type: 'application/json' });
    }
  };

  // app.js initializes these static messages before the view is opened.
  nodes.redirects.empty.textContent = TEXT.quickSetup.redirects.empty;
  nodes.redirects.placeholder.textContent = TEXT.quickSetup.redirects.placeholderOnly;
  nodes.secret.manual.textContent = TEXT.quickSetup.secret.manual;

  const clipboardApi = clipboard === undefined
    ? { writeText: async (text) => { calls.clipboardWrites.push(text); } }
    : clipboard;
  const saveBlob = save ?? ((...args) => { calls.saves.push(args); });
  const view = createQuickSetupView({
    api,
    clipboard: clipboardApi,
    saveBlob,
    elements: nodes,
    onSessionExpired: () => { calls.expired += 1; }
  });

  return { api, calls, document, nodes, view };
}

function allNodes(roots) {
  const result = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    result.push(node);
    for (const child of node.childNodes ?? []) visit(child);
  };
  for (const root of roots) visit(root);
  return result;
}

function assertNoSecretOutside(nodes, secret, allowedNode) {
  for (const node of allNodes(nodes)) {
    for (const [name, value] of Object.entries(node.attributes ?? {})) {
      assert.equal(
        String(value).includes(secret),
        false,
        `${node.tagName} ${name} attribute must not contain the secret`
      );
    }
    if (node === allowedNode) continue;
    if (node.nodeType === 3) {
      assert.equal(node.data.includes(secret), false, 'text node must not contain the secret');
    } else {
      assert.equal(String(node.value ?? '').includes(secret), false, `${node.tagName} value must not contain the secret`);
      assert.equal(node.textContent.includes(secret), false, `${node.tagName} text must not contain the secret`);
    }
  }
}

function assertStorageHasNoSecret(storages, secret) {
  for (const [name, storage] of storages) {
    assert.equal(
      JSON.stringify(storage.dump()).includes(secret),
      false,
      `${name} must not contain the secret`
    );
  }
}

function idTokenFor(email) {
  return `header.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.signature`;
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

// Validates: Requirements 2.2, 2.3, 2.5, 7.1, 7.2
test('setup opens with read-only config, copy actions and the placeholder warning', async (t) => {
  const harness = createHarness(t);
  const { calls, nodes, view } = harness;
  await view.open();

  assert.equal(nodes.view.hidden, false);
  for (const key of CONFIG_KEYS) {
    const field = nodes.config[key];
    assert.equal(field.input.value, CONFIG[key], `${key} renders its API value`);
    assert.equal(field.input.readOnly, true, `${key} is read-only`);
    assert.equal(field.copy.disabled, false, `${key} copy is available`);
  }

  assert.match(TEXT.quickSetup.publicClient, /Public OAuth client/);
  assert.match(TEXT.quickSetup.publicClientNote, /không chọn/);
  assert.match(TEXT.quickSetup.redirects.note, /không dán/);

  const redirectItems = nodes.redirects.list.children;
  assert.equal(redirectItems.length, 1);
  assert.equal(redirectItems[0].children[0].textContent, PLACEHOLDER_REDIRECT);
  assert.equal(
    redirectItems[0].children[1].textContent,
    TEXT.quickSetup.redirects.placeholderBadge
  );
  assert.equal(nodes.redirects.placeholder.hidden, false);
  assert.equal(
    nodes.redirects.placeholder.textContent,
    TEXT.quickSetup.redirects.placeholderOnly
  );
  assert.match(nodes.redirects.placeholder.textContent, /Chưa có callback thật/);
  assert.equal(nodes.redirects.empty.hidden, true);

  for (const [index, key] of CONFIG_KEYS.entries()) {
    nodes.config[key].copy.dispatchEvent('click');
    const expectedStatus = TEXT.quickSetup.status.copied(TEXT.quickSetup.fields[key]);
    await waitFor(
      () => calls.clipboardWrites.length === index + 1 && nodes.status.textContent === expectedStatus,
      `${key} clipboard copy`
    );
    assert.equal(calls.clipboardWrites[index], CONFIG[key]);
    assert.equal(nodes.status.textContent, expectedStatus);
    assert.equal(nodes.status.hidden, false);
    assert.match(nodes.status.className, /success/);
  }

  view.close();
  for (const key of CONFIG_KEYS) {
    assert.equal(nodes.config[key].input.value, '');
    assert.equal(nodes.config[key].copy.disabled, true);
  }
});

// Validates: Requirements 2.8, 7.2
test('a failed config load clears stale values, shows an actionable error and can retry', async (t) => {
  let fail = true;
  const harness = createHarness(t, {
    getQuickConfig: async () => {
      if (fail) throw new Error('configuration unavailable');
      return CONFIG;
    }
  });
  const { nodes, view } = harness;

  await view.open();
  await waitFor(() => nodes.configError.hidden === false, 'config error');

  assert.equal(nodes.configError.textContent, TEXT.quickSetup.configError);
  assert.match(nodes.configError.className, /error/);
  assert.equal(nodes.retry.hidden, false);
  for (const key of CONFIG_KEYS) {
    assert.equal(nodes.config[key].input.value, '', `${key} must not show stale values`);
    assert.equal(nodes.config[key].copy.disabled, true);
  }
  assert.equal(nodes.redirects.list.children.length, 0);

  fail = false;
  nodes.retry.dispatchEvent('click');
  await waitFor(
    () => nodes.config.baseUrl.input.value === CONFIG.baseUrl,
    'retried config'
  );
  assert.equal(nodes.configError.hidden, true);
  assert.equal(nodes.retry.hidden, true);
  for (const key of CONFIG_KEYS) {
    assert.equal(nodes.config[key].input.value, CONFIG[key]);
    assert.equal(nodes.config[key].copy.disabled, false);
  }
});

// Validates: Requirements 4.1, 4.5, 4.6, 7.3, 7.6
test('secret stays hidden until reveal, renders inertly and clears on hide, close and reset', async (t) => {
  const secret = '<img src=x onerror=alert(1)>-reveal-secret';
  const session = createStorage(t, 'sessionStorage', {
    [STORAGE_KEY]: JSON.stringify({ idToken: 'id-token', refreshToken: 'refresh-token' })
  });
  const local = createStorage(t, 'localStorage');
  const cookieWrites = [];
  const locationCalls = [];
  replaceGlobal(t, 'location', {
    href: 'https://app.example.com/',
    assign: (url) => locationCalls.push(String(url)),
    replace: (url) => locationCalls.push(String(url))
  });
  replaceGlobal(t, 'history', {
    pushState: (...args) => locationCalls.push(JSON.stringify(args)),
    replaceState: (...args) => locationCalls.push(JSON.stringify(args))
  });
  replaceGlobal(t, 'indexedDB', {
    open() {
      throw new Error('IndexedDB must not be used');
    }
  });

  const harness = createHarness(t, { secret });
  const { document, nodes, view } = harness;
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => '',
    set: (value) => cookieWrites.push(String(value))
  });
  await view.open();
  const input = nodes.secret.input;

  assert.equal(input.type, 'password');
  assert.equal(input.value, '');
  assert.equal(input.readOnly, true);
  assert.equal(nodes.secret.hide.hidden, true);
  assert.equal(nodes.secret.reveal.hidden, false);
  assert.equal(harness.calls.secret, 0, 'opening setup must not fetch the secret');

  nodes.secret.reveal.dispatchEvent('click');
  await waitFor(() => input.value === secret, 'revealed secret');

  assert.equal(input.type, 'text');
  assert.equal(input.value, secret);
  assert.equal(input.childNodes.length, 0, 'secret must be a value, not child markup');
  assert.equal(nodes.secret.reveal.hidden, true);
  assert.equal(nodes.secret.hide.hidden, false);
  assert.equal(nodes.secret.status.textContent, TEXT.quickSetup.secret.revealed);
  assert.equal(nodes.secret.status.textContent.includes(secret), false);
  assert.equal(nodes.status.textContent.includes(secret), false);
  assert.equal(document.title.includes(secret), false);
  assertNoSecretOutside(
    [nodes.view, nodes.status, nodes.secret.status, nodes.secret.manual, nodes.secret.unavailable],
    secret,
    input
  );
  assertStorageHasNoSecret([['sessionStorage', session], ['localStorage', local]], secret);
  assert.deepEqual(cookieWrites, []);
  assert.deepEqual(locationCalls, []);

  nodes.secret.hide.dispatchEvent('click');
  assert.equal(input.value, '');
  assert.equal(input.type, 'password');
  assert.equal(nodes.secret.hide.hidden, true);
  assert.equal(nodes.secret.reveal.hidden, false);
  assert.equal(nodes.status.textContent, TEXT.quickSetup.secret.hidden);
  assert.equal(harness.calls.secret, 1);

  nodes.secret.reveal.dispatchEvent('click');
  await waitFor(() => input.value === secret, 'second revealed secret');
  view.close();
  assert.equal(nodes.view.hidden, true);
  assert.equal(input.value, '');
  assert.equal(input.type, 'password');
  assert.equal(nodes.secret.status.hidden, true);

  await view.open();
  nodes.secret.reveal.dispatchEvent('click');
  await waitFor(() => input.value === secret, 'reopened revealed secret');
  view.clearSecret();
  assert.equal(input.value, '');
  assert.equal(input.type, 'password');
  assertStorageHasNoSecret([['sessionStorage', session], ['localStorage', local]], secret);
});

// Validates: Requirements 4.1, 4.5, 4.6, 7.2, 7.6
test('copy secret uses the clipboard without revealing it and clears on close', async (t) => {
  const secret = '<svg onload=alert(1)>-copy-secret';
  const session = createStorage(t, 'sessionStorage');
  const local = createStorage(t, 'localStorage');
  const harness = createHarness(t, { secret });
  const { calls, nodes, view } = harness;
  await view.open();

  nodes.secret.copy.dispatchEvent('click');
  await waitFor(() => calls.clipboardWrites.length === 1, 'secret clipboard copy');

  assert.equal(calls.clipboardWrites[0], secret);
  assert.equal(nodes.secret.input.value, '', 'copy must not reveal the secret');
  assert.equal(nodes.secret.input.type, 'password');
  assert.equal(nodes.secret.status.textContent, TEXT.quickSetup.secret.copied);
  assert.equal(nodes.status.textContent, TEXT.quickSetup.secret.copied);
  assert.equal(nodes.secret.status.textContent.includes(secret), false);
  assert.equal(nodes.status.textContent.includes(secret), false);
  assertStorageHasNoSecret([['sessionStorage', session], ['localStorage', local]], secret);

  nodes.secret.reveal.dispatchEvent('click');
  await waitFor(() => nodes.secret.input.value === secret, 'revealed before copy');
  nodes.secret.copy.dispatchEvent('click');
  await waitFor(() => calls.clipboardWrites.length === 2, 'visible secret clipboard copy');
  assert.equal(calls.clipboardWrites[1], secret);
  assert.equal(nodes.secret.input.value, secret);
  assert.equal(nodes.secret.input.type, 'text');

  view.close();
  assert.equal(nodes.secret.input.value, '');
  assert.equal(nodes.secret.input.type, 'password');
  assertStorageHasNoSecret([['sessionStorage', session], ['localStorage', local]], secret);
});

// Validates: Requirements 7.2, 7.5
test('clipboard failures expose manual-copy guidance instead of reporting success', async (t) => {
  const configHarness = createHarness(t, { clipboard: null });
  await configHarness.view.open();
  const baseInput = configHarness.nodes.config.baseUrl.input;
  configHarness.nodes.config.baseUrl.copy.dispatchEvent('click');
  await waitFor(
    () => configHarness.nodes.status.textContent
      === TEXT.quickSetup.status.copyManual(TEXT.quickSetup.fields.baseUrl),
    'config manual-copy status'
  );
  assert.equal(baseInput.focused, true);
  assert.equal(baseInput.selected, true);
  assert.match(configHarness.nodes.status.className, /error/);
  assert.equal(
    configHarness.nodes.status.textContent.includes(TEXT.quickSetup.status.copied('')),
    false
  );

  const secret = 'manual-copy-secret-<script>alert(1)</script>';
  const secretHarness = createHarness(t, {
    secret,
    clipboard: {
      async writeText() {
        throw new Error('clipboard denied');
      }
    }
  });
  await secretHarness.view.open();
  secretHarness.nodes.secret.copy.dispatchEvent('click');
  await waitFor(() => secretHarness.nodes.secret.manual.hidden === false, 'manual secret copy');

  const input = secretHarness.nodes.secret.input;
  assert.equal(input.value, secret);
  assert.equal(input.type, 'text');
  assert.equal(input.focused, true);
  assert.equal(input.selected, true);
  assert.equal(secretHarness.nodes.secret.manual.textContent, TEXT.quickSetup.secret.manual);
  assert.match(secretHarness.nodes.secret.manual.textContent, /Ctrl\+C/);
  assert.match(secretHarness.nodes.secret.manual.textContent, /⌘C/);
  assert.equal(secretHarness.nodes.secret.status.textContent, TEXT.quickSetup.secret.manual);
  assert.match(secretHarness.nodes.secret.status.className, /error/);
  assert.equal(
    secretHarness.nodes.secret.status.textContent.includes(TEXT.quickSetup.secret.copied),
    false
  );
  assert.equal(secretHarness.nodes.status.textContent.includes(secret), false);
});

// Validates: Requirements 6.3, 7.2
test('SECRET_UNAVAILABLE shows rotation guidance and never substitutes a secret', async (t) => {
  const harness = createHarness(t, {
    secret: new ApiError('SECRET_UNAVAILABLE', 503)
  });
  const { nodes, view } = harness;
  await view.open();

  nodes.secret.reveal.dispatchEvent('click');
  await waitFor(() => nodes.secret.unavailable.hidden === false, 'secret unavailable guidance');

  assert.equal(nodes.secret.input.value, '');
  assert.equal(nodes.secret.input.type, 'password');
  assert.equal(nodes.secret.hide.hidden, true);
  assert.equal(nodes.secret.status.textContent, TEXT.quickSetup.secret.unavailable);
  assert.match(nodes.secret.status.className, /error/);
  assert.equal(nodes.status.textContent, TEXT.quickSetup.secret.unavailable);
  assert.equal(nodes.config.baseUrl.input.value, CONFIG.baseUrl, 'non-secret config stays visible');
  assert.match(TEXT.quickSetup.secret.rotationIntro, /quick\/docs\/01-connector\.md/);
  assert.match(TEXT.quickSetup.secret.rotationPath, /quick\/docs\/01-connector\.md/);

  const empty = createHarness(t, { secret: { clientSecret: '' } });
  await empty.view.open();
  empty.nodes.secret.reveal.dispatchEvent('click');
  await waitFor(() => empty.nodes.secret.unavailable.hidden === false, 'empty secret guidance');
  assert.equal(empty.nodes.secret.input.value, '');
  assert.equal(empty.nodes.secret.status.textContent, TEXT.quickSetup.secret.unavailable);
});

// Validates: Requirements 3.2, 3.7, 7.2
test('download saves the authenticated Blob with the fixed filename and reports failures', async (t) => {
  const blob = new Blob(['{"openapi":"3.0.1"}'], { type: 'application/json' });
  const success = createHarness(t, { downloadOpenApi: async () => blob });
  await success.view.open();
  success.nodes.download.button.dispatchEvent('click');
  await waitFor(() => success.calls.saves.length === 1, 'saved OpenAPI Blob');

  assert.equal(success.calls.saves[0][0], blob);
  assert.equal(success.calls.saves[0][1], QUICK_SETUP_FILENAME);
  assert.equal(QUICK_SETUP_FILENAME, 'ticket-api.openapi.json');
  assert.equal(success.nodes.status.textContent, TEXT.quickSetup.download.success);
  assert.match(success.nodes.status.className, /success/);
  assert.equal(success.nodes.download.button.disabled, false);

  const failure = createHarness(t, {
    downloadOpenApi: async () => {
      throw new Error('download failed');
    }
  });
  await failure.view.open();
  failure.nodes.download.button.dispatchEvent('click');
  await waitFor(
    () => failure.nodes.status.textContent === TEXT.quickSetup.download.failure,
    'download failure status'
  );
  assert.equal(failure.calls.saves.length, 0, 'a failed download must not save a file');
  assert.match(failure.nodes.status.className, /error/);
  assert.equal(failure.nodes.download.button.disabled, false);

  const apiFailure = createHarness(t, {
    downloadOpenApi: async () => {
      throw new ApiError('INTERNAL', 500);
    }
  });
  await apiFailure.view.open();
  apiFailure.nodes.download.button.dispatchEvent('click');
  await waitFor(
    () => apiFailure.nodes.status.textContent.includes('Máy chủ gặp lỗi'),
    'API download failure status'
  );
  assert.equal(apiFailure.calls.saves.length, 0);
});

// Validates: Requirements 3.2, 3.7, 4.5
test('saveBlob uses a temporary object URL, clicks an attachment link and revokes it', (t) => {
  const created = [];
  const revoked = [];
  const objectUrl = 'blob:https://app.example.com/9b3b1f58-0f0f-4f4f-8f4f-0123456789ab';
  replaceGlobal(t, 'URL', {
    createObjectURL(blob) {
      created.push(blob);
      return objectUrl;
    },
    revokeObjectURL(url) {
      revoked.push(url);
    }
  });
  const document = createDocument();
  document.body = makeNode('body');
  replaceGlobal(t, 'document', document);

  const blob = new Blob(['{"openapi":"3.0.1"}'], { type: 'application/json' });
  saveBlob(blob);

  const link = document.created.find((node) => node.tagName === 'A');
  assert.ok(link, 'an attachment link is created');
  assert.equal(created[0], blob);
  assert.equal(link.getAttribute('href'), objectUrl);
  assert.equal(link.getAttribute('download'), 'ticket-api.openapi.json');
  assert.equal(link.getAttribute('rel'), 'noopener');
  assert.equal(link.download, QUICK_SETUP_FILENAME);
  assert.equal(link.clicked, 1);
  assert.equal(link.removed, true);
  assert.deepEqual(revoked, [objectUrl]);
  assert.equal(link.href.includes('Bearer'), false);
  assert.equal(link.href.includes('clientSecret'), false);
});

// Validates: Requirements 7.3, 7.6
test('markup-like config and redirect values remain inert text', async (t) => {
  const payload = '<img src=x onerror=alert(1)>';
  const config = {
    ...CONFIG,
    baseUrl: `https://api.example.com/${payload}`,
    redirectUrls: [`https://quick.example.com/callback?value=${encodeURIComponent(payload)}`]
  };
  const harness = createHarness(t, { config });
  const { document, nodes, view } = harness;
  await view.open();

  assert.equal(nodes.config.baseUrl.input.value, config.baseUrl);
  assert.equal(nodes.config.baseUrl.input.childNodes.length, 0);
  const item = nodes.redirects.list.children[0];
  assert.equal(item.children[0].textContent, config.redirectUrls[0]);
  assert.ok(item.children[0].childNodes.every((node) => node.nodeType === 3));
  assert.equal(nodes.redirects.placeholder.hidden, true);
  assert.equal(
    document.created.some((node) => node.tagName === 'IMG' || node.tagName === 'SCRIPT'),
    false,
    'markup must not be parsed into elements'
  );
});

// Validates: Requirements 1.1, 1.2, 1.3, 1.4, 2.3, 4.2, 4.5, 4.6, 6.3, 7.1, 7.2
test('authenticated app entry preserves tickets, exposes accessible controls and sign-out clears the secret', async (t) => {
  const document = createDocument();
  replaceGlobal(t, 'document', document);
  const secret = '<img src=x onerror=alert(1)>-app-signout-secret';
  const idToken = idTokenFor('user@example.com');
  const session = createStorage(t, 'sessionStorage', {
    [STORAGE_KEY]: JSON.stringify({
      idToken,
      accessToken: 'access-token',
      refreshToken: 'refresh-token'
    })
  });
  const local = createStorage(t, 'localStorage');
  const clipboardWrites = [];
  const fetchCalls = [];
  const windowListeners = {};
  replaceGlobal(t, 'window', {
    addEventListener(type, listener) {
      (windowListeners[type] ??= []).push(listener);
    },
    dispatchEvent() {}
  });
  replaceGlobal(t, 'navigator', {
    clipboard: {
      async writeText(text) {
        clipboardWrites.push(text);
      }
    }
  });

  const ticket = {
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

  replaceGlobal(t, 'fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    fetchCalls.push({ url: String(url), options });
    if (path === '/tickets') return jsonResponse({ items: [ticket] });
    if (path === '/quick/config') return jsonResponse(CONFIG);
    if (path === '/quick/config/secret') return jsonResponse({ clientSecret: secret });
    if (path === '/quick/openapi.json') {
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob(['{}'], { type: 'application/json' })
      };
    }
    throw new Error(`Unexpected request: ${options.method ?? 'GET'} ${path}`);
  });

  await import('../public/js/app.js');

  const byId = (id) => document.getElementById(id);
  const list = byId('ticket-list');
  await waitFor(
    () => list.children.some((child) => child.className === 'ticket-card'),
    'authenticated ticket list'
  );

  assert.equal(byId('main-view').hidden, false);
  assert.equal(byId('auth-view').hidden, true);
  assert.equal(byId('user-email').textContent, 'user@example.com');
  assert.equal(byId('quick-setup-open').textContent, TEXT.quickSetup.open);

  const ticketNodes = [...list.childNodes];
  const ticketCount = byId('ticket-count').textContent;
  byId('quick-setup-open').dispatchEvent('click');
  await waitFor(
    () => byId('quick-base-url').value === CONFIG.baseUrl,
    'setup config after authenticated entry'
  );

  assert.equal(byId('ticket-workspace').hidden, true);
  assert.equal(byId('quick-setup-view').hidden, false);
  assert.equal(byId('user-email').textContent, 'user@example.com', 'opening setup keeps the session');
  assert.ok(session.getItem(STORAGE_KEY), 'opening setup must not sign the user out');

  for (const key of CONFIG_KEYS) {
    assert.equal(
      byId(`quick-copy-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`).getAttribute('aria-label'),
      TEXT.quickSetup.copyLabel(TEXT.quickSetup.fields[key]),
      `${key} copy has an accessible label`
    );
    assert.equal(byId(`quick-copy-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`).textContent, TEXT.quickSetup.copy);
  }
  assert.equal(byId('label-quick-secret').textContent, TEXT.quickSetup.fields.clientSecret);
  assert.equal(byId('quick-secret-reveal').textContent, TEXT.quickSetup.secret.reveal);
  assert.equal(byId('quick-secret-copy').textContent, TEXT.quickSetup.secret.copy);
  assert.equal(byId('quick-secret-hide').textContent, TEXT.quickSetup.secret.hide);
  assert.equal(byId('quick-download').textContent, TEXT.quickSetup.download.action);
  assert.equal(byId('quick-public-client').checked, false);
  assert.equal(byId('quick-public-client-note').textContent, TEXT.quickSetup.publicClientNote);
  assert.equal(byId('quick-rotation-link').textContent, TEXT.quickSetup.secret.rotationLink);
  assert.match(byId('quick-rotation-link').textContent, /quick\/docs\/01-connector\.md/);

  byId('quick-setup-back').dispatchEvent('click');
  assert.equal(byId('ticket-workspace').hidden, false);
  assert.equal(byId('quick-setup-view').hidden, true);
  assert.deepEqual(list.childNodes, ticketNodes, 'ticket list state is preserved');
  assert.equal(byId('ticket-count').textContent, ticketCount);

  byId('quick-setup-open').dispatchEvent('click');
  await waitFor(() => byId('quick-base-url').value === CONFIG.baseUrl, 'reopened setup');
  byId('quick-secret-reveal').dispatchEvent('click');
  await waitFor(() => byId('quick-secret').value === secret, 'app revealed secret');
  assert.equal(byId('quick-secret').type, 'text');
  assert.equal(byId('quick-secret').readOnly, true);
  assert.equal(byId('quick-secret').childNodes.length, 0);
  assert.equal(document.title.includes(secret), false);
  assertStorageHasNoSecret([['sessionStorage', session], ['localStorage', local]], secret);
  const secretCall = fetchCalls.find((call) => new URL(call.url).pathname === '/quick/config/secret');
  assert.ok(secretCall, 'reveal must call the Quick secret API');
  assert.equal(secretCall.options.headers.Authorization, `Bearer ${idToken}`);
  for (const call of fetchCalls) {
    assert.equal(call.url.includes(secret), false, 'secret must not appear in a request URL');
    assert.equal(new URL(call.url).search, '', 'setup/secret URLs must not carry query data');
  }

  byId('sign-out').dispatchEvent('click');
  await waitFor(() => byId('auth-view').hidden === false, 'login view after sign-out');

  assert.equal(byId('main-view').hidden, true);
  assert.equal(byId('quick-setup-view').hidden, true);
  assert.equal(byId('login-form').hidden, false);
  assert.equal(byId('auth-title').textContent, TEXT.auth.loginTitle);
  assert.equal(byId('quick-secret').value, '');
  assert.equal(byId('quick-secret').type, 'password');
  assert.equal(session.getItem(STORAGE_KEY), null);
  assertStorageHasNoSecret([['sessionStorage', session], ['localStorage', local]], secret);
  assert.ok(windowListeners['session-expired']?.length > 0);
  assert.ok(windowListeners.pagehide?.length > 0);
});

// Validates: Requirements 1.3, 7.1, 7.2, 7.6
test('setup HTML keeps the public client unchecked and gives controls native keyboard/status semantics', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

  assert.match(html, /<input id="quick-public-client" type="checkbox" disabled>/);
  assert.doesNotMatch(html, /id="quick-public-client"[^>]*checked/);
  assert.match(html, /<input id="quick-secret" type="password" readonly/);
  assert.match(html, /<a id="quick-rotation-link" href="#quick-rotation-guidance"><\/a>/);

  for (const id of [
    'quick-setup-open',
    'quick-setup-back',
    'quick-config-retry',
    'quick-copy-base-url',
    'quick-copy-client-id',
    'quick-copy-domain-url',
    'quick-copy-authorization-url',
    'quick-copy-token-url',
    'quick-secret-reveal',
    'quick-secret-copy',
    'quick-secret-hide',
    'quick-download'
  ]) {
    assert.match(
      html,
      new RegExp(`<button[^>]*id="${id}"[^>]*type="button"`),
      `${id} must be keyboard-operable as a native button`
    );
  }

  for (const [label, input] of [
    ['label-quick-base-url', 'quick-base-url'],
    ['label-quick-client-id', 'quick-client-id'],
    ['label-quick-domain-url', 'quick-domain-url'],
    ['label-quick-authorization-url', 'quick-authorization-url'],
    ['label-quick-token-url', 'quick-token-url'],
    ['label-quick-secret', 'quick-secret'],
    ['label-quick-public-client', 'quick-public-client']
  ]) {
    assert.match(
      html,
      new RegExp(`<label[^>]*id="${label}"[^>]*for="${input}"`),
      `${input} must have an associated label`
    );
  }

  for (const id of ['quick-setup-message', 'quick-secret-status', 'quick-secret-manual']) {
    assert.match(
      html,
      new RegExp(`id="${id}"[^>]*role="status"[^>]*aria-live="polite"`),
      `${id} must announce status politely`
    );
  }
  assert.match(html, /id="quick-setup-error"[^>]*role="alert"/);
});