import { clear, el, setVisible } from './dom.js';
import { TEXT, apiErrorMessage } from './i18n.js';

export const QUICK_SETUP_FILENAME = 'ticket-api.openapi.json';
export const PLACEHOLDER_REDIRECT = 'https://localhost/quick-placeholder';

const CONFIG_FIELDS = Object.freeze([
  'baseUrl',
  'clientId',
  'domainUrl',
  'authorizationUrl',
  'tokenUrl'
]);

const FIELD_IDS = Object.freeze({
  baseUrl: 'quick-base-url',
  clientId: 'quick-client-id',
  domainUrl: 'quick-domain-url',
  authorizationUrl: 'quick-authorization-url',
  tokenUrl: 'quick-token-url'
});

const COPY_IDS = Object.freeze({
  baseUrl: 'quick-copy-base-url',
  clientId: 'quick-copy-client-id',
  domainUrl: 'quick-copy-domain-url',
  authorizationUrl: 'quick-copy-authorization-url',
  tokenUrl: 'quick-copy-token-url'
});

function isElement(value) {
  return Boolean(value) && typeof value === 'object' && typeof value.addEventListener === 'function';
}

function pickElement(...values) {
  return values.find(isElement) ?? null;
}

function setHidden(node, hidden) {
  if (node) node.hidden = hidden;
}

function showNode(node, visible) {
  if (node) setVisible(node, visible);
}

function selectValue(node) {
  if (!node) return;
  try {
    if (typeof node.focus === 'function') node.focus();
    if (typeof node.select === 'function') node.select();
  } catch {
    // A browser may reject selection for a read-only control; manual copy remains possible.
  }
}

function createElement(tag, { className, text } = {}) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    return el(tag, { className, text });
  }
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: className ?? '',
    childNodes: [],
    children: [],
    hidden: false,
    appendChild(child) {
      this.childNodes.push(child);
      this.children.push(child);
      return child;
    },
    setAttribute(name, value) {
      (this.attributes ??= {})[name] = String(value);
    }
  };
  if (text !== undefined) {
    node.textContent = String(text);
    node.childNodes.push({ nodeType: 3, data: String(text), textContent: String(text) });
  }
  return node;
}

export function saveBlob(blob, filename = QUICK_SETUP_FILENAME) {
  const urlApi = globalThis.URL;
  const doc = globalThis.document;
  if (!urlApi || typeof urlApi.createObjectURL !== 'function' || !doc) {
    throw new Error('Object URL downloads are unavailable');
  }

  const objectUrl = urlApi.createObjectURL(blob);
  let link = null;
  try {
    link = doc.createElement('a');
    link.setAttribute('href', objectUrl);
    link.setAttribute('download', filename);
    link.setAttribute('rel', 'noopener');
    link.href = objectUrl;
    link.download = filename;
    link.rel = 'noopener';
    if (doc.body && typeof doc.body.appendChild === 'function') {
      doc.body.appendChild(link);
    }
    if (typeof link.click === 'function') link.click();
  } finally {
    if (link && typeof link.remove === 'function') link.remove();
    if (typeof urlApi.revokeObjectURL === 'function') urlApi.revokeObjectURL(objectUrl);
  }
}

function resolveElements(elements) {
  elements = elements ?? {};
  const byId = (id) => (typeof document === 'undefined' ? null : document.getElementById(id));
  const config = {};

  for (const key of CONFIG_FIELDS) {
    const entry = elements.config?.[key] ?? elements[key];
    const input = isElement(entry)
      ? entry
      : pickElement(entry?.input, isElement(entry?.value) ? entry.value : null, byId(FIELD_IDS[key]));
    const copy = isElement(entry?.copy)
      ? entry.copy
      : isElement(entry?.copyButton)
        ? entry.copyButton
        : pickElement(elements.copy?.[key], elements[`${key}Copy`], byId(COPY_IDS[key]));
    config[key] = { input, copy };
  }

  const secret = isElement(elements.secret) ? { input: elements.secret } : (elements.secret ?? {});
  const download = isElement(elements.download) ? {} : (elements.download ?? {});

  return {
    view: pickElement(elements.view, elements.section, elements.root, byId('quick-setup-view')),
    status: pickElement(
      elements.status,
      elements.announce,
      elements.liveRegion,
      byId('quick-setup-message')
    ),
    configError: pickElement(elements.configError, elements.error, byId('quick-setup-error')),
    retry: pickElement(
      elements.retry,
      elements.retryButton,
      elements.retryConfig,
      byId('quick-config-retry')
    ),
    config,
    redirectList: pickElement(
      elements.redirects?.list,
      elements.redirects?.items,
      elements.redirectList,
      isElement(elements.redirects) ? elements.redirects : null,
      byId('quick-redirect-list')
    ),
    redirectEmpty: pickElement(
      elements.redirects?.empty,
      elements.redirectEmpty,
      byId('quick-redirect-empty')
    ),
    redirectPlaceholder: pickElement(
      elements.redirects?.placeholder,
      elements.redirects?.placeholderNote,
      elements.redirectPlaceholder,
      elements.placeholderNote,
      elements.placeholder,
      byId('quick-redirect-placeholder')
    ),
    secret: {
      input: pickElement(secret.input, elements.secretInput, byId('quick-secret')),
      reveal: pickElement(
        secret.reveal,
        secret.revealButton,
        elements.revealSecret,
        elements.revealButton,
        elements.reveal,
        byId('quick-secret-reveal')
      ),
      copy: pickElement(
        secret.copy,
        secret.copyButton,
        elements.copySecret,
        elements.copySecretButton,
        isElement(elements.copy) ? elements.copy : null,
        byId('quick-secret-copy')
      ),
      hide: pickElement(
        secret.hide,
        secret.hideButton,
        elements.hideSecret,
        elements.hideButton,
        elements.hide,
        byId('quick-secret-hide')
      ),
      status: pickElement(secret.status, elements.secretStatus, byId('quick-secret-status')),
      manual: pickElement(
        secret.manual,
        elements.secretManual,
        elements.manualCopy,
        byId('quick-secret-manual')
      ),
      unavailable: pickElement(
        secret.unavailable,
        elements.secretUnavailable,
        elements.unavailable,
        byId('quick-secret-unavailable')
      ),
      rotationLink: pickElement(
        secret.rotationLink,
        elements.rotationLink,
        byId('quick-rotation-link')
      )
    },
    download: {
      button: pickElement(
        download.button,
        elements.downloadButton,
        isElement(elements.download) ? elements.download : null,
        byId('quick-download')
      )
    }
  };
}

export function createQuickSetupView({
  api,
  clipboard,
  saveBlob: save = saveBlob,
  elements = {},
  onSessionExpired = () => {}
} = {}) {
  if (!api) throw new TypeError('createQuickSetupView requires an API client');

  const nodes = resolveElements(elements);
  const clipboardApi = clipboard === undefined
    ? (typeof navigator !== 'undefined' ? navigator.clipboard : null)
    : clipboard;

  let open = false;
  let configRequest = 0;
  let secretRequest = 0;
  let downloadRequest = 0;
  let secret = '';
  let secretVisible = false;
  let secretBusy = false;
  const listeners = [];

  function on(node, type, listener) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(type, listener);
    listeners.push([node, type, listener]);
  }

  function showMessage(node, text, tone = 'success') {
    if (!node) return;
    node.textContent = text;
    node.className = `form-message ${tone}`;
    node.hidden = false;
  }

  function hideMessage(node) {
    if (!node) return;
    node.textContent = '';
    node.hidden = true;
  }

  function announce(text, tone = 'success') {
    showMessage(nodes.status, text, tone);
  }

  function showSecretStatus(text, tone = 'success') {
    showMessage(nodes.secret.status, text, tone);
  }

  function clearSecretMessages() {
    hideMessage(nodes.secret.status);
    setHidden(nodes.secret.manual, true);
    setHidden(nodes.secret.unavailable, true);
  }

  function renderSecret() {
    const input = nodes.secret.input;
    if (input) {
      input.type = secretVisible ? 'text' : 'password';
      input.value = secretVisible ? secret : '';
      input.readOnly = true;
    }
    setHidden(nodes.secret.reveal, secretVisible);
    setHidden(nodes.secret.hide, !secretVisible);
    if (nodes.secret.reveal) nodes.secret.reveal.disabled = secretBusy;
    if (nodes.secret.copy) nodes.secret.copy.disabled = secretBusy;
  }

  function clearSecretMaterial() {
    secretRequest += 1;
    secret = '';
    secretVisible = false;
    secretBusy = false;
    renderSecret();
  }

  function clearSecret() {
    clearSecretMaterial();
    clearSecretMessages();
  }

  function clearConfig() {
    configRequest += 1;
    for (const key of CONFIG_FIELDS) {
      const field = nodes.config[key];
      if (field.input) field.input.value = '';
      if (field.copy) field.copy.disabled = true;
    }
    if (nodes.redirectList) clear(nodes.redirectList);
    setHidden(nodes.redirectEmpty, true);
    setHidden(nodes.redirectPlaceholder, true);
  }

  function renderRedirects(redirectUrls) {
    const list = nodes.redirectList;
    if (list) {
      clear(list);
      for (const url of redirectUrls) {
        const item = createElement('li');
        item.appendChild(createElement('span', { text: url }));
        if (url === PLACEHOLDER_REDIRECT) {
          item.appendChild(createElement('span', {
            className: 'badge',
            text: TEXT.quickSetup.redirects.placeholderBadge
          }));
        }
        list.appendChild(item);
      }
    }

    const placeholderOnly = redirectUrls.length === 1 && redirectUrls[0] === PLACEHOLDER_REDIRECT;
    setHidden(nodes.redirectEmpty, redirectUrls.length !== 0);
    setHidden(nodes.redirectPlaceholder, !placeholderOnly);
  }

  function renderConfig(config) {
    const values = {};
    for (const key of CONFIG_FIELDS) {
      const value = config?.[key];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error('Incomplete Quick configuration');
      }
      values[key] = value;
    }
    if (!Array.isArray(config.redirectUrls)
      || config.redirectUrls.some((url) => typeof url !== 'string')) {
      throw new Error('Invalid Quick redirect URLs');
    }

    for (const key of CONFIG_FIELDS) {
      const field = nodes.config[key];
      if (field.input) {
        field.input.value = values[key];
        field.input.readOnly = true;
      }
      if (field.copy) field.copy.disabled = false;
    }
    renderRedirects(config.redirectUrls);
  }

  function showConfigError(text) {
    showMessage(nodes.configError, text, 'error');
    setHidden(nodes.retry, false);
  }

  function clearConfigError() {
    hideMessage(nodes.configError);
    setHidden(nodes.retry, true);
  }

  async function loadConfig() {
    const request = ++configRequest;
    clearConfigError();
    setHidden(nodes.retry, true);
    for (const key of CONFIG_FIELDS) {
      if (nodes.config[key].copy) nodes.config[key].copy.disabled = true;
    }

    try {
      const config = await api.getQuickConfig();
      if (request !== configRequest || !open) return;
      renderConfig(config);
      clearConfigError();
    } catch (error) {
      if (request !== configRequest || !open) return;
      clearConfig();
      if (error?.code === 'UNAUTHORIZED') {
        clearSecret();
        onSessionExpired();
        return;
      }
      showConfigError(error?.code ? apiErrorMessage(error.code, error.field) : TEXT.quickSetup.configError);
    }
  }

  async function copyText(text) {
    if (!clipboardApi || typeof clipboardApi.writeText !== 'function') return false;
    try {
      await clipboardApi.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  async function copyConfigValue(key) {
    const input = nodes.config[key].input;
    const value = input?.value ?? '';
    if (!value || !open) return;
    const label = TEXT.quickSetup.fields[key];
    const copied = await copyText(value);
    if (!open) return;

    if (copied) {
      announce(TEXT.quickSetup.status.copied(label));
    } else {
      selectValue(input);
      announce(TEXT.quickSetup.status.copyManual(label), 'error');
    }
  }

  function showSecretUnavailable() {
    clearSecretMaterial();
    clearSecretMessages();
    setHidden(nodes.secret.unavailable, false);
    showSecretStatus(TEXT.quickSetup.secret.unavailable, 'error');
    announce(TEXT.quickSetup.secret.unavailable, 'error');
  }

  function showManualSecretCopy() {
    setHidden(nodes.secret.manual, false);
    selectValue(nodes.secret.input);
    showSecretStatus(TEXT.quickSetup.secret.manual, 'error');
    announce(
      TEXT.quickSetup.status.copyManual(TEXT.quickSetup.fields.clientSecret),
      'error'
    );
  }

  async function requestSecret(mode) {
    if (!open) return;
    const request = ++secretRequest;
    secretBusy = true;
    renderSecret();
    clearSecretMessages();
    showSecretStatus(TEXT.quickSetup.secret.working);

    try {
      const result = await api.getQuickSecret();
      if (request !== secretRequest || !open) return;
      const value = typeof result?.clientSecret === 'string' ? result.clientSecret : '';
      if (!value) {
        showSecretUnavailable();
        return;
      }

      if (mode === 'reveal') {
        secret = value;
        secretVisible = true;
        secretBusy = false;
        renderSecret();
        showSecretStatus(TEXT.quickSetup.secret.revealed);
        announce(TEXT.quickSetup.secret.revealed);
        return;
      }

      const wasVisible = secretVisible;
      const copied = await copyText(value);
      if (request !== secretRequest || !open) return;

      if (copied) {
        if (wasVisible) {
          secret = value;
          secretVisible = true;
          renderSecret();
        }
        secretBusy = false;
        renderSecret();
        showSecretStatus(TEXT.quickSetup.secret.copied);
        announce(TEXT.quickSetup.secret.copied);
      } else {
        secret = value;
        secretVisible = true;
        secretBusy = false;
        renderSecret();
        showManualSecretCopy();
      }
    } catch (error) {
      if (request !== secretRequest || !open) return;
      if (error?.code === 'SECRET_UNAVAILABLE') {
        showSecretUnavailable();
      } else if (error?.code === 'UNAUTHORIZED') {
        clearSecret();
        onSessionExpired();
      } else {
        clearSecretMaterial();
        showSecretStatus(apiErrorMessage(error?.code, error?.field), 'error');
        announce(apiErrorMessage(error?.code, error?.field), 'error');
      }
    } finally {
      if (request === secretRequest) {
        secretBusy = false;
        renderSecret();
      }
    }
  }

  async function downloadOpenApi() {
    if (!open) return;
    const request = ++downloadRequest;
    if (nodes.download.button) nodes.download.button.disabled = true;
    announce(TEXT.quickSetup.download.downloading);

    try {
      const blob = await api.downloadOpenApi();
      if (request !== downloadRequest || !open) return;
      save(blob, QUICK_SETUP_FILENAME);
      announce(TEXT.quickSetup.download.success);
    } catch (error) {
      if (request !== downloadRequest || !open) return;
      if (error?.code === 'UNAUTHORIZED') {
        clearSecret();
        onSessionExpired();
      } else {
        announce(
          error?.code ? apiErrorMessage(error.code, error.field) : TEXT.quickSetup.download.failure,
          'error'
        );
      }
    } finally {
      if (request === downloadRequest && nodes.download.button) {
        nodes.download.button.disabled = false;
      }
    }
  }

  function openView() {
    open = true;
    showNode(nodes.view, true);
    clearSecret();
    clearConfig();
    return loadConfig();
  }

  function close() {
    open = false;
    downloadRequest += 1;
    clearSecret();
    clearConfig();
    hideMessage(nodes.status);
    hideMessage(nodes.configError);
    setHidden(nodes.retry, true);
    showNode(nodes.view, false);
  }

  function dispose() {
    close();
    for (const [node, type, listener] of listeners) {
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener(type, listener);
      }
    }
    listeners.length = 0;
  }

  for (const key of CONFIG_FIELDS) {
    on(nodes.config[key].copy, 'click', () => copyConfigValue(key));
  }
  on(nodes.retry, 'click', loadConfig);
  on(nodes.secret.reveal, 'click', () => requestSecret('reveal'));
  on(nodes.secret.copy, 'click', () => requestSecret('copy'));
  on(nodes.secret.hide, 'click', () => {
    clearSecret();
    announce(TEXT.quickSetup.secret.hidden);
  });
  on(nodes.download.button, 'click', downloadOpenApi);

  renderSecret();

  return {
    open: openView,
    close,
    clearSecret,
    dispose
  };
}