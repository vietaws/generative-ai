import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import {
  PLACEHOLDER_REDIRECT,
  QUICK_SETUP_FILENAME,
  createQuickSetupView,
  saveBlob
} from '../public/js/quick-setup.js';
import { TEXT } from '../public/js/i18n.js';

const RUNS = { numRuns: 200 };
const WEB_APP_DOMAIN = 'https://main.d1234567890.amplifyapp.com';
const CONFIG = Object.freeze({
  baseUrl: 'https://api.example.test',
  clientId: 'quick-client-id',
  domainUrl: 'https://quick.auth.ap-southeast-1.amazoncognito.com',
  authorizationUrl: 'https://quick.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
  tokenUrl: 'https://quick.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
  redirectUrls: [PLACEHOLDER_REDIRECT]
});

function replaceGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

function printable(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ''}`;
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

function createBrowser(t) {
  const records = {
    attributeWrites: [],
    listenerAdds: [],
    htmlWrites: [],
    consoleLogs: [],
    storage: [],
    cookies: [],
    urls: [],
    apiCalls: [],
    downloads: [],
    savedFiles: [],
    clipboard: []
  };
  const allNodes = new Set();
  const NativeURL = globalThis.URL;
  let objectUrlSequence = 0;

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
      this.parentNode = null;
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.value = '';
      this.type = '';
      allNodes.add(this);
    }

    get children() {
      return this.childNodes.filter((node) => node.nodeType === 1);
    }

    get textContent() {
      if (this.nodeType === 3) return this.data;
      return this.childNodes.map((node) => node.textContent).join('');
    }

    set textContent(value) {
      const text = String(value);
      if (this.nodeType === 3) {
        this.data = text;
        return;
      }
      this.childNodes = text === '' ? [] : [new TestNode(3, '#text', text)];
      if (this.childNodes[0]) this.childNodes[0].parentNode = this;
    }

    appendChild(node) {
      node.parentNode = this;
      this.childNodes.push(node);
      return node;
    }

    replaceChildren(...nodes) {
      this.childNodes = nodes;
      for (const node of nodes) node.parentNode = this;
    }

    setAttribute(name, value) {
      const stringValue = String(value);
      this.attributes[name] = stringValue;
      records.attributeWrites.push({ node: this, name: String(name), value: stringValue });
    }

    addEventListener(type, listener) {
      (this.listeners[type] ??= []).push(listener);
      records.listenerAdds.push({ node: this, type: String(type) });
    }

    removeEventListener(type, listener) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== listener);
    }

    dispatchEvent(type) {
      if (this.disabled) return false;
      for (const listener of [...(this.listeners[type] ?? [])]) {
        listener.call(this, { type, target: this, currentTarget: this, preventDefault() {} });
      }
      return true;
    }

    click() {
      return this.dispatchEvent('click');
    }

    focus() {}

    select() {
      this.selected = true;
    }

    remove() {
      if (!this.parentNode) return;
      this.parentNode.childNodes = this.parentNode.childNodes.filter((node) => node !== this);
      this.parentNode = null;
    }

    set innerHTML(value) {
      records.htmlWrites.push(String(value));
      throw new Error('innerHTML is forbidden by the property-test DOM');
    }

    set outerHTML(value) {
      records.htmlWrites.push(String(value));
      throw new Error('outerHTML is forbidden by the property-test DOM');
    }

    insertAdjacentHTML(...args) {
      records.htmlWrites.push(args.map(printable).join(' '));
      throw new Error('insertAdjacentHTML is forbidden by the property-test DOM');
    }
  }

  class FakeDocument {
    constructor() {
      this.body = new TestNode(1, 'BODY');
      this.title = '';
      this.createdTags = [];
      this.byId = new Map();
    }

    createElement(tag) {
      const node = new TestNode(1, String(tag).toUpperCase());
      this.createdTags.push(node.tagName);
      return node;
    }

    createTextNode(text) {
      return new TestNode(3, '#text', String(text));
    }

    getElementById(id) {
      return this.byId.get(id) ?? null;
    }

    reset() {
      this.body = new TestNode(1, 'BODY');
      this.title = '';
      this.createdTags = [];
      this.byId = new Map();
    }
  }

  const document = new FakeDocument();
  const location = {
    href: 'https://app.example.test/',
    hash: '',
    search: '',
    assign(url) { records.urls.push(String(url)); },
    replace(url) { records.urls.push(String(url)); }
  };
  const history = {
    pushState(_state, _title, url) { if (url !== undefined) records.urls.push(String(url)); },
    replaceState(_state, _title, url) { if (url !== undefined) records.urls.push(String(url)); }
  };
  const window = { document, location, history, addEventListener() {}, removeEventListener() {} };

  function createStorage(name) {
    const data = new Map();
    return {
      get length() { return data.size; },
      key(index) { return [...data.keys()][index] ?? null; },
      getItem(key) { return data.has(String(key)) ? data.get(String(key)) : null; },
      setItem(key, value) {
        const entry = { name, op: 'set', key: String(key), value: String(value) };
        records.storage.push(entry);
        data.set(entry.key, entry.value);
      },
      removeItem(key) {
        records.storage.push({ name, op: 'remove', key: String(key), value: '' });
        data.delete(String(key));
      },
      clear() {
        records.storage.push({ name, op: 'clear', key: '', value: '' });
        data.clear();
      },
      reset() {
        data.clear();
      }
    };
  }

  const localStorage = createStorage('localStorage');
  const sessionStorage = createStorage('sessionStorage');
  const indexedDB = new Proxy({}, {
    get(_target, property) {
      records.storage.push({ name: 'indexedDB', op: String(property), key: '', value: '' });
      return () => {};
    }
  });

  class TrackedURL extends NativeURL {
    static createObjectURL(blob) {
      const url = `blob:quick-test/${++objectUrlSequence}`;
      records.urls.push(url);
      records.downloads.push({ url, blob, text: null });
      return url;
    }

    static revokeObjectURL(url) {
      records.urls.push(String(url));
    }
  }

  const console = {};
  for (const method of ['debug', 'error', 'info', 'log', 'trace', 'warn']) {
    console[method] = (...args) => records.consoleLogs.push({ method, args });
  }

  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get() { return ''; },
    set(value) { records.cookies.push(String(value)); }
  });

  replaceGlobal(t, 'document', document);
  replaceGlobal(t, 'window', window);
  replaceGlobal(t, 'location', location);
  replaceGlobal(t, 'history', history);
  replaceGlobal(t, 'localStorage', localStorage);
  replaceGlobal(t, 'sessionStorage', sessionStorage);
  replaceGlobal(t, 'indexedDB', indexedDB);
  replaceGlobal(t, 'URL', TrackedURL);
  replaceGlobal(t, 'console', console);

  function clearObservations() {
    for (const value of Object.values(records)) {
      if (Array.isArray(value)) value.length = 0;
    }
    localStorage.reset();
    sessionStorage.reset();
  }

  function reset() {
    clearObservations();
    allNodes.clear();
    document.reset();
    objectUrlSequence = 0;
  }

  function node(tagName, attributes = {}) {
    const result = new TestNode(1, tagName);
    for (const [name, value] of Object.entries(attributes)) result.setAttribute(name, value);
    return result;
  }

  function createElements() {
    const view = node('SECTION', { id: 'quick-setup-view' });
    view.hidden = true;
    const status = node('P', { id: 'quick-setup-message', role: 'status' });
    status.hidden = true;
    const configError = node('P', { id: 'quick-setup-error', role: 'alert' });
    configError.hidden = true;
    const retry = node('BUTTON', { id: 'quick-config-retry', type: 'button' });
    retry.hidden = true;

    const config = {};
    for (const key of ['baseUrl', 'clientId', 'domainUrl', 'authorizationUrl', 'tokenUrl']) {
      const input = node('INPUT', { id: `quick-${key}`, type: 'text', readonly: '' });
      input.type = 'text';
      input.readOnly = true;
      const copy = node('BUTTON', {
        id: `quick-copy-${key}`,
        type: 'button',
        'aria-label': TEXT.quickSetup.copyLabel(TEXT.quickSetup.fields[key])
      });
      config[key] = { input, copy };
    }

    const list = node('OL', { id: 'quick-redirect-list' });
    const empty = node('P', { id: 'quick-redirect-empty' });
    empty.textContent = TEXT.quickSetup.redirects.empty;
    empty.hidden = true;
    const placeholder = node('P', { id: 'quick-redirect-placeholder' });
    placeholder.textContent = TEXT.quickSetup.redirects.placeholderOnly;
    placeholder.hidden = true;

    const secretInput = node('INPUT', {
      id: 'quick-secret',
      type: 'password',
      readonly: '',
      'aria-describedby': 'quick-secret-help'
    });
    secretInput.type = 'password';
    secretInput.readOnly = true;
    const reveal = node('BUTTON', { id: 'quick-secret-reveal', type: 'button' });
    const secretCopy = node('BUTTON', { id: 'quick-secret-copy', type: 'button' });
    const hide = node('BUTTON', { id: 'quick-secret-hide', type: 'button' });
    hide.hidden = true;
    const secretStatus = node('P', { id: 'quick-secret-status', role: 'status' });
    secretStatus.hidden = true;
    const manual = node('P', { id: 'quick-secret-manual', role: 'status' });
    manual.textContent = TEXT.quickSetup.secret.manual;
    manual.hidden = true;
    const unavailable = node('DIV', { id: 'quick-secret-unavailable' });
    unavailable.textContent = TEXT.quickSetup.secret.unavailable;
    unavailable.hidden = true;
    const rotationLink = node('A', { id: 'quick-rotation-link', href: '#quick-rotation-guidance' });

    const downloadButton = node('BUTTON', { id: 'quick-download', type: 'button' });

    return {
      elements: {
        view,
        status,
        configError,
        retry,
        config,
        redirects: { list, empty, placeholder },
        secret: {
          input: secretInput,
          reveal,
          copy: secretCopy,
          hide,
          status: secretStatus,
          manual,
          unavailable,
          rotationLink
        },
        download: { button: downloadButton }
      },
      refs: {
        view,
        status,
        configError,
        retry,
        config,
        redirects: { list, empty, placeholder },
        secret: {
          input: secretInput,
          reveal,
          copy: secretCopy,
          hide,
          status: secretStatus,
          manual,
          unavailable,
          rotationLink
        },
        download: { button: downloadButton }
      }
    };
  }

  return {
    TestNode,
    allNodes,
    clearObservations,
    createElements,
    document,
    location,
    records,
    reset
  };
}

function click(node) {
  if (!node || node.hidden || node.disabled) return false;
  return node.dispatchEvent('click');
}

function snapshotAttributes(nodes) {
  return new Map([...nodes].map((node) => [node, { ...node.attributes }]));
}

function assertAttributesUnchanged(snapshot) {
  for (const [node, attributes] of snapshot) {
    assert.deepEqual(node.attributes, attributes, 'a rendered value must not become an HTML attribute');
  }
}

function assertNoDynamicListeners(records, createdNodes) {
  assert.deepEqual(records.listenerAdds, [], 'rendering must not attach value-derived event handlers');
  for (const node of createdNodes) {
    assert.deepEqual(node.attributes, {}, 'rendered values must not become HTML attributes');
    for (const [type, listeners] of Object.entries(node.listeners)) {
      assert.deepEqual(listeners, [], `created <${node.tagName}> must not have ${type} listeners`);
    }
  }
}

function elementsCreatedSince(browser, snapshot) {
  return [...browser.allNodes].filter((node) => node.nodeType === 1 && !snapshot.has(node));
}

function createApi({ config, records, requests, nextSecretMode }) {
  return {
    async getQuickConfig(...args) {
      records.apiCalls.push({ operation: 'getQuickConfig', url: '/quick/config', args });
      return config;
    },
    getQuickSecret(...args) {
      records.apiCalls.push({ operation: 'getQuickSecret', url: '/quick/config/secret', args });
      const request = { mode: nextSecretMode.current, settled: false };
      request.promise = new Promise((resolve, reject) => {
        request.resolve = resolve;
        request.reject = reject;
      });
      requests.push(request);
      return request.promise;
    },
    async downloadOpenApi(...args) {
      records.apiCalls.push({ operation: 'downloadOpenApi', url: '/quick/openapi.json', args });
      const document = JSON.stringify({
        openapi: '3.0.1',
        info: { title: 'Ticket API' },
        paths: { '/tickets': {} }
      });
      return new Blob([document], { type: 'application/json' });
    }
  };
}

function errorWith(code) {
  return Object.assign(new Error(`fake ${code}`), { code });
}

async function deliver(requests, outcome, secret) {
  const waiting = requests.filter((request) => !request.settled);
  requests.length = 0;
  for (const request of waiting) {
    request.settled = true;
    if (outcome === 'success') request.resolve({ clientSecret: secret });
    else if (outcome === 'empty') request.resolve({ clientSecret: '' });
    else if (outcome === 'unavailable') request.reject(errorWith('SECRET_UNAVAILABLE'));
    else if (outcome === 'unauthorized') request.reject(errorWith('UNAUTHORIZED'));
    else request.reject(errorWith('INTERNAL'));
  }
  await flush();
}

async function assertNoPersistence(browser, secret, { clipboardWasRequested = true } = {}) {
  if (!secret) return;
  const { allNodes, document, location, records } = browser;
  const leaks = [];
  const check = (where, value) => {
    if (typeof value === 'string' && value.includes(secret)) leaks.push(where);
  };

  check('document.title', document.title);
  check('location.href', location.href);
  check('location.hash', location.hash);
  check('location.search', location.search);
  for (const [index, url] of records.urls.entries()) check(`URL record ${index}`, url);
  for (const [index, log] of records.consoleLogs.entries()) {
    check(`console.${log.method}`, printable(log.args));
  }
  for (const [index, entry] of records.storage.entries()) {
    check(`storage ${index}`, printable(entry));
  }
  for (const [index, cookie] of records.cookies.entries()) check(`cookie ${index}`, cookie);
  for (const [index, call] of records.apiCalls.entries()) {
    check(`API call ${index}`, printable(call));
  }
  for (const [index, write] of records.attributeWrites.entries()) {
    check(`attribute write ${index} (${write.name})`, write.value);
  }
  for (const [index, write] of records.htmlWrites.entries()) {
    check(`HTML write ${index}`, write);
  }
  for (const [index, download] of records.downloads.entries()) {
    check(`download filename ${index}`, download.filename);
    check(`download URL ${index}`, download.url);
    if (download.text === null) download.text = await download.blob.text();
    check(`downloaded file ${index}`, download.text);
  }
  for (const [index, saved] of records.savedFiles.entries()) {
    check(`saved filename ${index}`, saved.filename);
    if (saved.text === null) saved.text = await saved.blob.text();
    check(`saved file ${index}`, saved.text);
  }

  for (const node of allNodes) {
    if (node.nodeType === 3) {
      check('text node', node.data);
      continue;
    }
    check(`<${node.tagName}> text`, node.textContent);
    check(`<${node.tagName}> class`, node.className);
    for (const [name, value] of Object.entries(node.attributes)) {
      check(`<${node.tagName}> ${name}`, value);
    }
    for (const [name, value] of Object.entries(node.dataset)) {
      check(`<${node.tagName}> data-${name}`, value);
    }
    if (node !== browser.currentSecretInput && typeof node.value === 'string') {
      check(`<${node.tagName}> value`, node.value);
    }
  }

  if (!clipboardWasRequested) {
    for (const [index, write] of records.clipboard.entries()) {
      check(`clipboard write ${index}`, write);
    }
  }

  assert.deepEqual(leaks, [], 'secret escaped the designated in-memory/visible field');
}

function assertCleared(refs, secret) {
  const input = refs.secret.input;
  assert.equal(input.value, '', 'secret must be removed from the visible field');
  assert.equal(input.type, 'password', 'secret field must return to password mode');
  assert.equal(refs.secret.reveal.hidden, false);
  assert.equal(refs.secret.hide.hidden, true);
  assert.equal(refs.secret.manual.hidden, true);
  assert.equal(refs.secret.unavailable.hidden, true);
  assert.ok(!refs.status.textContent.includes(secret));
  assert.ok(!refs.secret.status.textContent.includes(secret));
}

function assertSecretState(refs, secret) {
  const input = refs.secret.input;
  assert.ok(input.value === '' || input.value === secret, 'unexpected value in the secret field');
  assert.equal(input.type, input.value === '' ? 'password' : 'text');
  assert.ok(!refs.secret.status.textContent.includes(secret), 'full secret must not be announced');
  assert.ok(!refs.status.textContent.includes(secret), 'full secret must not be announced');
  assert.ok(!refs.secret.manual.textContent.includes(secret), 'full secret must not be in manual-copy guidance');
}

// Property 7: Browser secret lifecycle has no persistence — Validates: Requirements 4.5, 4.6
test('Property 7: browser secret lifecycle has no persistence', async (t) => {
  const browser = createBrowser(t);
  const secretArbitrary = fc.uuid().map((value) => `quick-secret:${value}`);
  const actionArbitrary = fc.oneof(
    fc.constant({ type: 'open' }),
    fc.constant({ type: 'reveal' }),
    fc.constant({ type: 'copy' }),
    fc.constant({ type: 'copyConfig' }),
    fc.constant({ type: 'hide' }),
    fc.constant({ type: 'close' }),
    fc.constant({ type: 'signOut' }),
    fc.constant({ type: 'expire' }),
    fc.constant({ type: 'download' }),
    fc.constantFrom('success', 'empty', 'unavailable', 'unauthorized', 'failure')
      .map((outcome) => ({ type: 'deliver', outcome }))
  );
  const clipboardArbitrary = fc.record({ available: fc.boolean(), succeeds: fc.boolean() });

  await fc.assert(fc.asyncProperty(
    secretArbitrary,
    fc.array(actionArbitrary, { minLength: 1, maxLength: 16 }),
    clipboardArbitrary,
    async (secret, actions, clipboardOptions) => {
      browser.reset();
      const { elements, refs } = browser.createElements();
      browser.currentSecretInput = refs.secret.input;
      const requests = [];
      const nextSecretMode = { current: 'reveal' };
      const api = createApi({ config: CONFIG, records: browser.records, requests, nextSecretMode });
      const clipboard = {
        async writeText(value) {
          browser.records.clipboard.push(String(value));
          if (!clipboardOptions.succeeds) throw new Error('clipboard denied');
        }
      };
      let current = null;
      let copyRequests = 0;

      function onSessionExpired() {
        const active = current;
        current = null;
        if (!active) return;
        active.view.clearSecret();
        active.view.close();
        active.view.dispose();
      }

      function createView() {
        const view = createQuickSetupView({
          api,
          clipboard: clipboardOptions.available ? clipboard : null,
          saveBlob(blob, filename) {
            browser.records.savedFiles.push({ filename, blob, text: null });
            return saveBlob(blob, filename);
          },
          elements,
          onSessionExpired
        });
        return { view, open: false };
      }

      function ensureOpen() {
        if (!current) current = createView();
        return current;
      }

      async function openView() {
        const active = ensureOpen();
        active.open = true;
        await active.view.open();
        await flush();
      }

      async function signOut() {
        if (current) {
          current.view.clearSecret();
          current.view.close();
          current.view.dispose();
          current = null;
        }
        sessionStorage.removeItem('ticket-demo.tokens');
        await flush();
      }

      for (const action of actions) {
        if (action.type === 'open') {
          await openView();
        } else if (action.type === 'reveal') {
          nextSecretMode.current = 'reveal';
          if (current?.open && click(refs.secret.reveal)) await flush();
        } else if (action.type === 'copy') {
          nextSecretMode.current = 'copy';
          if (current?.open && click(refs.secret.copy)) {
            copyRequests += 1;
            await flush();
          }
        } else if (action.type === 'copyConfig') {
          if (current?.open) {
            const key = Object.keys(refs.config)[copyRequests % Object.keys(refs.config).length];
            if (click(refs.config[key].copy)) await flush();
          }
        } else if (action.type === 'hide') {
          if (click(refs.secret.hide)) await flush();
        } else if (action.type === 'close') {
          if (current) {
            current.view.close();
            current.open = false;
          }
          await flush();
        } else if (action.type === 'signOut') {
          await signOut();
        } else if (action.type === 'expire') {
          onSessionExpired();
          await flush();
        } else if (action.type === 'deliver') {
          await deliver(requests, action.outcome, secret);
        } else if (action.type === 'download' && current?.open && click(refs.download.button)) {
          await flush();
        }

        if (!current?.open) {
          assertCleared(refs, secret);
        } else {
          assertSecretState(refs, secret);
        }
        await assertNoPersistence(browser, secret, { clipboardWasRequested: copyRequests > 0 });
      }

      // Hide, close, sign-out and expiry must all remove an already revealed secret.
      for (const mode of ['hide', 'close', 'signOut', 'expire']) {
        await openView();
        nextSecretMode.current = 'reveal';
        assert.equal(click(refs.secret.reveal), true);
        await deliver(requests, 'success', secret);
        assert.equal(refs.secret.input.value, secret);
        assert.equal(refs.secret.input.type, 'text');

        if (mode === 'hide') {
          assert.equal(click(refs.secret.hide), true);
          await flush();
        } else if (mode === 'close') {
          current.view.close();
          current.open = false;
          await flush();
        } else if (mode === 'signOut') {
          await signOut();
        } else {
          onSessionExpired();
          await flush();
        }
        assertCleared(refs, secret);
        await assertNoPersistence(browser, secret, { clipboardWasRequested: copyRequests > 0 });
      }

      // A response that arrives after close/sign-out/expiry must not repopulate the view.
      for (const mode of ['close', 'signOut', 'expire']) {
        await openView();
        nextSecretMode.current = 'reveal';
        assert.equal(click(refs.secret.reveal), true);
        assert.equal(requests.length, 1);
        if (mode === 'close') {
          current.view.close();
          current.open = false;
        } else if (mode === 'signOut') {
          await signOut();
        } else {
          onSessionExpired();
        }
        await deliver(requests, 'success', secret);
        assertCleared(refs, secret);
        await assertNoPersistence(browser, secret, { clipboardWasRequested: copyRequests > 0 });
      }

      // Downloads while the secret is visible must not capture it.
      await openView();
      nextSecretMode.current = 'reveal';
      assert.equal(click(refs.secret.reveal), true);
      await deliver(requests, 'success', secret);
      assert.equal(click(refs.download.button), true);
      await flush();
      assert.ok(browser.records.savedFiles.length > 0);
      for (const saved of browser.records.savedFiles) {
        assert.equal(saved.filename, QUICK_SETUP_FILENAME);
      }
      await assertNoPersistence(browser, secret, { clipboardWasRequested: copyRequests > 0 });
      await signOut();
      assertCleared(refs, secret);
    }
  ), RUNS);
});

// Property 8: Configuration and secrets render as inert text — Validates: Requirements 7.3, 7.6
test('Property 8: configuration and secrets render as inert text', async (t) => {
  const browser = createBrowser(t);
  const payload = fc.oneof(
    fc.constantFrom(
      '<img src=x onerror=alert(1)>',
      '<script>alert("xss")</script>',
      '"><svg onload=alert(1)>',
      '\u0000\u0001\u0002\n\r\t',
      '" autofocus onfocus=alert(1) x="',
      'javascript:alert(1)',
      '${alert(1)}',
      PLACEHOLDER_REDIRECT,
      WEB_APP_DOMAIN
    ),
    fc.string({ unit: 'binary', maxLength: 80 })
  );
  const configArbitrary = fc.record({
    baseUrl: payload,
    clientId: payload,
    domainUrl: payload,
    authorizationUrl: payload,
    tokenUrl: payload,
    redirectUrls: fc.array(payload, { maxLength: 5 })
  }).map((values) => ({
    baseUrl: `base:${values.baseUrl}`,
    clientId: `client:${values.clientId}`,
    domainUrl: `domain:${values.domainUrl}`,
    authorizationUrl: `authorize:${values.authorizationUrl}`,
    tokenUrl: `token:${values.tokenUrl}`,
    redirectUrls: values.redirectUrls.map((url) => `https://quick.example/${url}`)
  }));
  const secretArbitrary = fc.tuple(fc.uuid(), payload)
    .map(([id, value]) => `secret:${id}:${value}`);
  const clipboardArbitrary = fc.constantFrom('success', 'failure', 'unavailable');

  await fc.assert(fc.asyncProperty(
    configArbitrary,
    secretArbitrary,
    clipboardArbitrary,
    async (config, secret, clipboardMode) => {
      browser.reset();
      const { elements, refs } = browser.createElements();
      browser.currentSecretInput = refs.secret.input;
      const requests = [];
      const nextSecretMode = { current: 'reveal' };
      const api = createApi({ config, records: browser.records, requests, nextSecretMode });
      const clipboard = {
        async writeText(value) {
          browser.records.clipboard.push(String(value));
          if (clipboardMode === 'failure') throw new Error('clipboard denied');
        }
      };
      const view = createQuickSetupView({
        api,
        clipboard: clipboardMode === 'unavailable' ? null : clipboard,
        saveBlob,
        elements
      });
      const attributeSnapshot = snapshotAttributes(browser.allNodes);
      browser.clearObservations();

      await view.open();
      await flush();

      for (const key of Object.keys(refs.config)) {
        assert.equal(refs.config[key].input.value, config[key]);
        assert.equal(refs.config[key].input.readOnly, true);
        assert.equal(refs.config[key].input.childNodes.length, 0);
      }
      const expectedTags = [];
      for (const url of config.redirectUrls) {
        expectedTags.push('LI', 'SPAN');
        if (url === PLACEHOLDER_REDIRECT) expectedTags.push('SPAN');
      }
      assert.deepEqual(browser.document.createdTags, expectedTags);
      assertAttributesUnchanged(attributeSnapshot);
      const createdElements = elementsCreatedSince(browser, attributeSnapshot);
      assert.deepEqual(createdElements.map((node) => node.tagName), expectedTags);
      assertNoDynamicListeners(browser.records, createdElements);

      for (const item of refs.redirects.list.children) {
        assert.equal(item.tagName, 'LI');
        for (const child of item.children) {
          assert.equal(child.tagName, 'SPAN');
          assert.equal(child.children.length, 0, 'values must be text, not elements');
          assert.ok(child.childNodes.every((node) => node.nodeType === 3));
        }
      }

      for (const key of Object.keys(refs.config)) {
        click(refs.config[key].copy);
        await flush();
      }
      for (const write of browser.records.clipboard) {
        assert.ok(!write.includes(secret), 'configuration copy must not include the secret');
      }
      assertAttributesUnchanged(attributeSnapshot);
      assert.deepEqual(browser.records.listenerAdds, []);

      nextSecretMode.current = 'reveal';
      assert.equal(click(refs.secret.reveal), true);
      await deliver(requests, 'success', secret);
      assert.equal(refs.secret.input.value, secret);
      assert.equal(refs.secret.input.type, 'text');
      assert.equal(refs.secret.input.childNodes.length, 0);
      assertSecretState(refs, secret);
      await assertNoPersistence(browser, secret);
      assert.deepEqual(browser.records.listenerAdds, []);
      assert.deepEqual(browser.document.createdTags, expectedTags);
      assertAttributesUnchanged(attributeSnapshot);

      nextSecretMode.current = 'copy';
      assert.equal(click(refs.secret.copy), true);
      await deliver(requests, 'success', secret);
      assertSecretState(refs, secret);
      await assertNoPersistence(browser, secret);
      assert.ok(!refs.status.textContent.includes(secret));
      assert.ok(!refs.secret.status.textContent.includes(secret));
      assert.ok(!refs.secret.manual.textContent.includes(secret));
      assert.deepEqual(browser.document.createdTags, expectedTags);
      assertAttributesUnchanged(attributeSnapshot);
      assert.deepEqual(browser.records.listenerAdds, []);

      assert.equal(click(refs.secret.hide), true);
      await flush();
      assertCleared(refs, secret);
      await assertNoPersistence(browser, secret);

      nextSecretMode.current = 'copy';
      assert.equal(click(refs.secret.copy), true);
      await deliver(requests, 'success', secret);
      if (clipboardMode === 'success') {
        assert.equal(refs.secret.input.value, '', 'successful copy alone must not reveal the secret');
        assert.ok(browser.records.clipboard.includes(secret));
      } else {
        assert.equal(refs.secret.input.value, secret, 'manual-copy fallback must reveal the value');
        assert.equal(refs.secret.manual.hidden, false);
      }
      assertSecretState(refs, secret);
      await assertNoPersistence(browser, secret);
      assert.deepEqual(browser.records.listenerAdds, []);
      assert.deepEqual(browser.document.createdTags, expectedTags);
      assertAttributesUnchanged(attributeSnapshot);
      view.dispose();
    }
  ), RUNS);
});

// Property 9: Redirect display reflects registration state — Validates: Requirements 2.4, 2.5, 2.6
test('Property 9: redirect display reflects registration state', async (t) => {
  const browser = createBrowser(t);
  const redirect = fc.oneof(
    fc.constant(PLACEHOLDER_REDIRECT),
    fc.constant(WEB_APP_DOMAIN),
    fc.constantFrom(
      'https://quick.example.com/oauth/callback',
      'https://localhost/callback',
      'http://localhost:3000/callback'
    ),
    fc.string({ maxLength: 50 }).map((value) => `https://quick.example/${value}`)
  );

  await fc.assert(fc.asyncProperty(
    fc.array(redirect, { maxLength: 8 }),
    async (redirectUrls) => {
      browser.reset();
      const config = { ...CONFIG, redirectUrls };
      const { elements, refs } = browser.createElements();
      const api = {
        async getQuickConfig() { return config; },
        async getQuickSecret() { return { clientSecret: 'unused' }; },
        async downloadOpenApi() { return new Blob(['{}']); }
      };
      const view = createQuickSetupView({ api, clipboard: null, elements });
      await view.open();
      await flush();

      const items = refs.redirects.list.children;
      assert.equal(items.length, redirectUrls.length);
      assert.deepEqual(
        items.map((item) => item.children[0].textContent),
        redirectUrls,
        'registered URLs must be displayed in order without edits'
      );

      for (let index = 0; index < redirectUrls.length; index += 1) {
        const url = redirectUrls[index];
        const item = items[index];
        assert.equal(item.tagName, 'LI');
        assert.equal(item.children[0].tagName, 'SPAN');
        assert.equal(item.children[0].children.length, 0);
        if (url === PLACEHOLDER_REDIRECT) {
          assert.equal(item.children.length, 2);
          assert.equal(item.children[1].tagName, 'SPAN');
          assert.equal(item.children[1].textContent, TEXT.quickSetup.redirects.placeholderBadge);
          assert.ok(!item.children[1].textContent.includes('Quick'));
          assert.ok(!item.children[1].textContent.includes(WEB_APP_DOMAIN));
        } else {
          assert.equal(item.children.length, 1, 'a real URL must not be labeled as a Quick callback');
        }
      }

      const placeholderOnly = redirectUrls.length === 1 && redirectUrls[0] === PLACEHOLDER_REDIRECT;
      assert.equal(refs.redirects.placeholder.hidden, !placeholderOnly);
      if (placeholderOnly) {
        assert.equal(
          refs.redirects.placeholder.textContent,
          TEXT.quickSetup.redirects.placeholderOnly
        );
        assert.match(refs.redirects.placeholder.textContent, /Chưa có callback thật/);
      }
      assert.equal(refs.redirects.empty.hidden, redirectUrls.length !== 0);
      if (redirectUrls.length === 0) {
        assert.equal(refs.redirects.empty.textContent, TEXT.quickSetup.redirects.empty);
      }
      view.dispose();
    }
  ), RUNS);
});