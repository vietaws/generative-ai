import * as api from './api.js';
import * as auth from './auth.js';
import { append, clear, el, setVisible } from './dom.js';
import { filterTickets } from './filter.js';
import { formatDateTime, formatRemaining } from './format.js';
import { LABELS, TEXT, actorLabel, apiErrorMessage, authErrorMessage, channelLabel, sourceLabel } from './i18n.js';
import { createQuickSetupView, saveBlob } from './quick-setup.js';

const DEFAULT_FILTERS = Object.freeze({
  category: 'all',
  status: 'all',
  priority: 'all',
  overdueOnly: false,
  query: ''
});

const state = {
  tickets: [],
  filters: { ...DEFAULT_FILTERS },
  authView: 'login',
  pendingEmail: '',
  currentUser: null,
  selected: null
};

const byId = (id) => document.getElementById(id);

function setText(id, text) {
  byId(id).textContent = text;
}

function setFormMessage(node, text, type = 'error') {
  node.textContent = text;
  node.className = `form-message ${type}`;
  node.hidden = false;
}

function clearFormMessage(node) {
  node.textContent = '';
  node.hidden = true;
}

function setBusy(button, busy) {
  if (busy) {
    button.dataset.idleText = button.textContent;
    button.disabled = true;
    button.textContent = TEXT.auth.working;
  } else {
    button.disabled = false;
    button.textContent = button.dataset.idleText || button.textContent;
    delete button.dataset.idleText;
  }
}

function fillSelect(select, values, labels, { includeAll = false } = {}) {
  clear(select);
  if (includeAll) {
    select.appendChild(el('option', { text: TEXT.filters.all, attrs: { value: 'all' } }));
  }
  for (const value of values) {
    select.appendChild(el('option', { text: labels[value], attrs: { value } }));
  }
}

function initializeText() {
  document.title = TEXT.appTitle;
  byId('meta-description').setAttribute('content', TEXT.appSubtitle);
  const textById = {
    'auth-brand': TEXT.appTitle,
    'auth-subtitle': TEXT.appSubtitle,
    'label-login-email': TEXT.auth.email,
    'label-login-password': TEXT.auth.password,
    'login-submit': TEXT.auth.login,
    'label-register-email': TEXT.auth.email,
    'label-register-password': TEXT.auth.password,
    'register-submit': TEXT.auth.register,
    'label-verify-code': TEXT.auth.code,
    'verify-submit': TEXT.auth.verify,
    'resend-code': TEXT.auth.resend,
    'main-brand': TEXT.appTitle,
    'page-title': TEXT.list.pageTitle,
    'sign-out': TEXT.auth.signOut,
    'open-create': TEXT.actions.create,
    'refresh-tickets': TEXT.actions.refresh,
    'filters-title': TEXT.filters.title,
    'label-filter-category': TEXT.filters.category,
    'label-filter-status': TEXT.filters.status,
    'label-filter-priority': TEXT.filters.priority,
    'label-filter-search': TEXT.filters.search,
    'label-filter-overdue': TEXT.filters.overdueOnly,
    'create-dialog-title': TEXT.dialog.createTitle,
    'label-create-title': TEXT.fields.title,
    'label-create-description': TEXT.fields.description,
    'label-create-category': TEXT.fields.category,
    'label-create-priority': TEXT.fields.priority,
    'cancel-create': TEXT.actions.cancel,
    'submit-create': TEXT.actions.create,
    'detail-dialog-title': TEXT.dialog.detailTitle,
    'label-detail-status': TEXT.fields.status,
    'label-detail-note': TEXT.fields.resolverNote,
    'take-ticket': TEXT.actions.take,
    'done-ticket': TEXT.actions.done,
    'save-ticket': TEXT.actions.save,
    'quick-setup-open': TEXT.quickSetup.open,
    'quick-setup-back': TEXT.quickSetup.back,
    'quick-setup-title': TEXT.quickSetup.title,
    'quick-setup-intro': TEXT.quickSetup.intro,
    'quick-region-note': TEXT.quickSetup.regionNote,
    'quick-config-title': TEXT.quickSetup.configTitle,
    'quick-config-note': TEXT.quickSetup.configNote,
    'quick-config-retry': TEXT.quickSetup.retry,
    'label-quick-base-url': TEXT.quickSetup.fields.baseUrl,
    'label-quick-client-id': TEXT.quickSetup.fields.clientId,
    'label-quick-domain-url': TEXT.quickSetup.fields.domainUrl,
    'label-quick-authorization-url': TEXT.quickSetup.fields.authorizationUrl,
    'label-quick-token-url': TEXT.quickSetup.fields.tokenUrl,
    'quick-copy-base-url': TEXT.quickSetup.copy,
    'quick-copy-client-id': TEXT.quickSetup.copy,
    'quick-copy-domain-url': TEXT.quickSetup.copy,
    'quick-copy-authorization-url': TEXT.quickSetup.copy,
    'quick-copy-token-url': TEXT.quickSetup.copy,
    'label-quick-public-client': TEXT.quickSetup.publicClient,
    'quick-public-client-note': TEXT.quickSetup.publicClientNote,
    'quick-redirect-title': TEXT.quickSetup.redirects.title,
    'quick-redirect-note': TEXT.quickSetup.redirects.note,
    'quick-redirect-empty': TEXT.quickSetup.redirects.empty,
    'quick-redirect-placeholder': TEXT.quickSetup.redirects.placeholderOnly,
    'quick-redirect-how-title': TEXT.quickSetup.redirects.howTitle,
    'quick-redirect-exact': TEXT.quickSetup.redirects.exact,
    'quick-redirect-owner': TEXT.quickSetup.redirects.owner,
    'quick-redirect-noweb': TEXT.quickSetup.redirects.noWeb,
    'quick-secret-title': TEXT.quickSetup.secret.title,
    'quick-secret-warning': TEXT.quickSetup.secret.warning,
    'label-quick-secret': TEXT.quickSetup.fields.clientSecret,
    'quick-secret-help': TEXT.quickSetup.secret.help,
    'quick-secret-reveal': TEXT.quickSetup.secret.reveal,
    'quick-secret-copy': TEXT.quickSetup.secret.copy,
    'quick-secret-hide': TEXT.quickSetup.secret.hide,
    'quick-secret-unavailable-text': TEXT.quickSetup.secret.unavailable,
    'quick-rotation-link': TEXT.quickSetup.secret.rotationLink,
    'quick-rotation-title': TEXT.quickSetup.secret.rotationTitle,
    'quick-rotation-text': TEXT.quickSetup.secret.rotationIntro,
    'quick-rotation-path': TEXT.quickSetup.secret.rotationPath,
    'quick-download-title': TEXT.quickSetup.download.title,
    'quick-download-note': TEXT.quickSetup.download.note,
    'quick-download': TEXT.quickSetup.download.action
  };
  for (const [id, text] of Object.entries(textById)) setText(id, text);
  for (const [id, label] of [
    ['quick-copy-base-url', TEXT.quickSetup.fields.baseUrl],
    ['quick-copy-client-id', TEXT.quickSetup.fields.clientId],
    ['quick-copy-domain-url', TEXT.quickSetup.fields.domainUrl],
    ['quick-copy-authorization-url', TEXT.quickSetup.fields.authorizationUrl],
    ['quick-copy-token-url', TEXT.quickSetup.fields.tokenUrl]
  ]) {
    byId(id).setAttribute('aria-label', TEXT.quickSetup.copyLabel(label));
  }
  byId('filter-search').setAttribute('placeholder', TEXT.filters.search);
  byId('close-create-icon').setAttribute('aria-label', TEXT.actions.close);
  byId('close-detail-icon').setAttribute('aria-label', TEXT.actions.close);

  fillSelect(byId('filter-category'), Object.keys(LABELS.category), LABELS.category, { includeAll: true });
  fillSelect(byId('filter-status'), Object.keys(LABELS.status), LABELS.status, { includeAll: true });
  fillSelect(byId('filter-priority'), Object.keys(LABELS.priority), LABELS.priority, { includeAll: true });
  fillSelect(byId('create-category'), Object.keys(LABELS.category), LABELS.category);
  fillSelect(byId('create-priority'), Object.keys(LABELS.priority), LABELS.priority);
  fillSelect(byId('detail-status'), Object.keys(LABELS.status), LABELS.status);
}

function quickSetupElements() {
  return {
    view: byId('quick-setup-view'),
    status: byId('quick-setup-message'),
    configError: byId('quick-setup-error'),
    retry: byId('quick-config-retry'),
    config: {
      baseUrl: { input: byId('quick-base-url'), copy: byId('quick-copy-base-url') },
      clientId: { input: byId('quick-client-id'), copy: byId('quick-copy-client-id') },
      domainUrl: { input: byId('quick-domain-url'), copy: byId('quick-copy-domain-url') },
      authorizationUrl: {
        input: byId('quick-authorization-url'),
        copy: byId('quick-copy-authorization-url')
      },
      tokenUrl: { input: byId('quick-token-url'), copy: byId('quick-copy-token-url') }
    },
    redirects: {
      list: byId('quick-redirect-list'),
      empty: byId('quick-redirect-empty'),
      placeholder: byId('quick-redirect-placeholder')
    },
    secret: {
      input: byId('quick-secret'),
      reveal: byId('quick-secret-reveal'),
      copy: byId('quick-secret-copy'),
      hide: byId('quick-secret-hide'),
      status: byId('quick-secret-status'),
      manual: byId('quick-secret-manual'),
      unavailable: byId('quick-secret-unavailable'),
      rotationLink: byId('quick-rotation-link')
    },
    download: { button: byId('quick-download') }
  };
}

function hideQuickSetup() {
  if (state.quickSetup) {
    state.quickSetup.clearSecret();
    state.quickSetup.close();
  }
  const view = byId('quick-setup-view');
  if (view) setVisible(view, false);
}

function showTicketWorkspace() {
  hideQuickSetup();
  const workspace = byId('ticket-workspace');
  if (workspace) setVisible(workspace, true);
}

function resetQuickSetup() {
  if (!state.quickSetup) return;
  state.quickSetup.clearSecret();
  state.quickSetup.close();
  state.quickSetup.dispose();
  state.quickSetup = null;
}

function getQuickSetup() {
  if (!state.quickSetup) {
    state.quickSetup = createQuickSetupView({
      api,
      clipboard: typeof navigator !== 'undefined' ? navigator.clipboard : null,
      saveBlob,
      elements: quickSetupElements(),
      onSessionExpired: handleExpiredSession
    });
  }
  return state.quickSetup;
}

function openQuickSetup() {
  if (!state.currentUser) {
    showAuthView('login');
    return;
  }
  const setup = getQuickSetup();
  setVisible(byId('ticket-workspace'), false);
  setVisible(byId('quick-setup-view'), true);
  setup.open();
}

function showAuthView(view, { message = '', type = 'error' } = {}) {
  state.authView = view;
  hideQuickSetup();
  if (byId('create-dialog').open) byId('create-dialog').close();
  if (byId('detail-dialog').open) byId('detail-dialog').close();
  setVisible(byId('auth-view'), true);
  setVisible(byId('main-view'), false);

  byId('login-form').hidden = view !== 'login';
  byId('register-form').hidden = view !== 'register';
  byId('verify-form').hidden = view !== 'verify';
  setText('auth-title', view === 'login'
    ? TEXT.auth.loginTitle
    : view === 'register' ? TEXT.auth.registerTitle : TEXT.auth.verifyTitle);

  if (view === 'verify') {
    setText('verify-help', TEXT.auth.verifySent(state.pendingEmail));
    setText('auth-switch-text', TEXT.auth.haveAccount);
    setText('auth-switch-button', TEXT.auth.login);
  } else if (view === 'register') {
    setText('auth-switch-text', TEXT.auth.haveAccount);
    setText('auth-switch-button', TEXT.auth.login);
  } else {
    setText('auth-switch-text', TEXT.auth.noAccount);
    setText('auth-switch-button', TEXT.auth.register);
  }

  if (message) setFormMessage(byId('auth-message'), message, type);
  else clearFormMessage(byId('auth-message'));
}

async function showMain() {
  state.currentUser = auth.currentUser();
  if (!state.currentUser) {
    showAuthView('login');
    return;
  }
  setVisible(byId('auth-view'), false);
  setVisible(byId('main-view'), true);
  showTicketWorkspace();
  setText('user-email', state.currentUser.email);
  await loadTickets();
}

function handleExpiredSession() {
  state.currentUser = null;
  state.tickets = [];
  resetQuickSetup();
  auth.signOut();
  showAuthView('login', { message: TEXT.messages.sessionExpired });
}

async function onLogin(event) {
  event.preventDefault();
  const button = byId('login-submit');
  const email = byId('login-email').value.trim();
  const password = byId('login-password').value;
  setBusy(button, true);
  try {
    await auth.signIn(email, password);
    await showMain();
  } catch (error) {
    if (error.code === 'UserNotConfirmedException') {
      state.pendingEmail = email;
      showAuthView('verify', { message: TEXT.auth.verifySent(email), type: 'success' });
    } else {
      showAuthView('login', { message: authErrorMessage(error.code) });
    }
  } finally {
    setBusy(button, false);
  }
}

function validPassword(password) {
  return password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password);
}

async function onRegister(event) {
  event.preventDefault();
  const button = byId('register-submit');
  const email = byId('register-email').value.trim();
  const password = byId('register-password').value;
  if (!validPassword(password)) {
    showAuthView('register', { message: authErrorMessage('InvalidPasswordException') });
    return;
  }
  setBusy(button, true);
  try {
    await auth.signUp(email, password);
    state.pendingEmail = email;
    showAuthView('verify', { message: TEXT.auth.registerSuccess, type: 'success' });
  } catch (error) {
    showAuthView('register', { message: authErrorMessage(error.code) });
  } finally {
    setBusy(button, false);
  }
}

async function onVerify(event) {
  event.preventDefault();
  const button = byId('verify-submit');
  const code = byId('verify-code').value.trim();
  setBusy(button, true);
  try {
    await auth.confirmSignUp(state.pendingEmail, code);
    showAuthView('login', { message: TEXT.auth.confirmSuccess, type: 'success' });
  } catch (error) {
    showAuthView('verify', { message: authErrorMessage(error.code) });
  } finally {
    setBusy(button, false);
  }
}

async function onResend() {
  const button = byId('resend-code');
  setBusy(button, true);
  try {
    await auth.resendCode(state.pendingEmail);
    setFormMessage(byId('auth-message'), TEXT.auth.resendSuccess, 'success');
  } catch (error) {
    setFormMessage(byId('auth-message'), authErrorMessage(error.code));
  } finally {
    setBusy(button, false);
  }
}

function onSwitchAuth() {
  if (state.authView === 'login') showAuthView('register');
  else showAuthView('login');
}

async function loadTickets() {
  clearFormMessage(byId('list-message'));
  clear(byId('ticket-list'));
  byId('ticket-list').appendChild(el('div', { className: 'empty-state', text: TEXT.list.loading }));
  try {
    const result = await api.listTickets();
    state.tickets = result.items;
    renderTickets();
  } catch (error) {
    clear(byId('ticket-list'));
    setFormMessage(byId('list-message'), apiErrorMessage(error.code, error.field));
  }
}

function ticketCard(ticket) {
  const badges = el('div', { className: 'badge-row' },
    el('span', { className: 'badge', text: LABELS.category[ticket.category] }),
    el('span', { className: `badge priority-${ticket.priority}`, text: LABELS.priority[ticket.priority] }),
    el('span', { className: `badge status-${ticket.status}`, text: LABELS.status[ticket.status] })
  );
  if (ticket.isOverdue) {
    badges.appendChild(el('span', { className: 'badge overdue', text: TEXT.list.overdue }));
  }

  const meta = el('div', { className: 'ticket-meta' },
    el('span', { text: `${TEXT.fields.createdAt}: ${formatDateTime(ticket.createdAt)}` })
  );
  if (ticket.status !== 'done') {
    const remaining = formatRemaining(ticket.dueAt);
    meta.appendChild(el('span', { text: remaining.text }));
  }

  return el('button', {
    className: 'ticket-card',
    attrs: { type: 'button' },
    on: { click: () => openDetail(ticket.ticketId) }
  },
  el('span', { className: 'ticket-card-header' },
    el('span', { className: 'ticket-id', text: ticket.ticketId }),
    badges
  ),
  el('h3', { className: 'ticket-title', text: ticket.title }),
  meta,
  el('span', {
    className: 'ticket-resolver',
    text: `${TEXT.fields.resolver}: ${ticket.resolver || TEXT.list.noResolver}`
  })
  );
}

function renderTickets() {
  const visible = filterTickets(state.tickets, state.filters);
  setText('ticket-count', TEXT.list.count(visible.length));
  const list = byId('ticket-list');
  clear(list);
  if (visible.length === 0) {
    list.appendChild(el('div', { className: 'empty-state', text: TEXT.list.empty }));
    return;
  }
  append(list, visible.map(ticketCard));
}

function resetFilters() {
  state.filters = { ...DEFAULT_FILTERS };
  byId('filter-category').value = 'all';
  byId('filter-status').value = 'all';
  byId('filter-priority').value = 'all';
  byId('filter-overdue').checked = false;
  byId('filter-search').value = '';
}

function showListMessage(text, type = 'success') {
  setFormMessage(byId('list-message'), text, type);
}

function openCreate() {
  byId('create-form').reset();
  clearFormMessage(byId('create-error'));
  byId('create-dialog').showModal();
}

async function onCreate(event) {
  event.preventDefault();
  const button = byId('submit-create');
  const title = byId('create-title').value.trim();
  const description = byId('create-description').value.trim();
  const errorNode = byId('create-error');
  clearFormMessage(errorNode);

  if (!title || !description) {
    setFormMessage(errorNode, TEXT.messages.required);
    return;
  }
  if (title.length > 200) {
    setFormMessage(errorNode, TEXT.messages.titleTooLong);
    return;
  }
  if (description.length > 5000) {
    setFormMessage(errorNode, TEXT.messages.descriptionTooLong);
    return;
  }

  setBusy(button, true);
  try {
    const ticket = await api.createTicket({
      title,
      description,
      category: byId('create-category').value,
      priority: byId('create-priority').value
    });
    state.tickets.unshift(ticket);
    resetFilters();
    renderTickets();
    byId('create-dialog').close();
    showListMessage(TEXT.dialog.createSuccess);
  } catch (error) {
    setFormMessage(errorNode, apiErrorMessage(error.code, error.field));
  } finally {
    setBusy(button, false);
  }
}

function detailItem(label, value, full = false) {
  return el('div', { className: `detail-item${full ? ' full' : ''}` },
    el('dt', { text: label }),
    el('dd', { text: value || '—' })
  );
}

async function openDetail(ticketId) {
  state.selected = null;
  clear(byId('detail-fields'));
  byId('detail-fields').appendChild(el('p', { text: TEXT.list.loading }));
  byId('update-form').hidden = true;
  clearFormMessage(byId('detail-error'));
  if (!byId('detail-dialog').open) byId('detail-dialog').showModal();
  try {
    const ticket = await api.getTicket(ticketId);
    state.selected = ticket;
    renderDetail(ticket);
  } catch (error) {
    clear(byId('detail-fields'));
    byId('detail-fields').appendChild(el('p', {
      className: 'form-message error',
      text: apiErrorMessage(error.code, error.field)
    }));
  }
}

function renderDetail(ticket) {
  setText('detail-dialog-title', `${TEXT.dialog.detailTitle} ${ticket.ticketId}`);
  const fields = byId('detail-fields');
  clear(fields);
  append(fields, [
    detailItem(TEXT.fields.ticketId, ticket.ticketId),
    detailItem(TEXT.fields.createdAt, formatDateTime(ticket.createdAt)),
    detailItem(TEXT.fields.title, ticket.title, true),
    detailItem(TEXT.fields.description, ticket.description, true),
    detailItem(TEXT.fields.category, LABELS.category[ticket.category]),
    detailItem(TEXT.fields.priority, LABELS.priority[ticket.priority]),
    detailItem(TEXT.fields.status, LABELS.status[ticket.status]),
    detailItem(TEXT.fields.dueAt, formatDateTime(ticket.dueAt)),
    detailItem(TEXT.fields.updatedAt, formatDateTime(ticket.updatedAt)),
    detailItem(TEXT.fields.resolvedAt, ticket.resolvedAt ? formatDateTime(ticket.resolvedAt) : '—'),
    detailItem(TEXT.fields.createdBy, actorLabel(ticket.createdBy)),
    detailItem(TEXT.fields.updatedBy, actorLabel(ticket.updatedBy)),
    detailItem(TEXT.fields.resolver, ticket.resolver || TEXT.list.noResolver),
    detailItem(TEXT.fields.resolverNote, ticket.resolverNote || TEXT.list.noNote, true),
    detailItem(TEXT.fields.aiSuggestion, ticket.aiSuggestion || TEXT.list.noSuggestion, true),
    detailItem(TEXT.fields.source, sourceLabel(ticket.source)),
    detailItem(TEXT.fields.channel, channelLabel(ticket.channel)),
    detailItem(TEXT.fields.updatedChannel, channelLabel(ticket.updatedChannel))
  ]);

  byId('detail-status').value = ticket.status;
  byId('detail-note').value = ticket.resolverNote ?? '';
  byId('update-form').hidden = false;
  byId('take-ticket').hidden = ticket.status === 'done' || ticket.resolver === state.currentUser?.email;
  byId('done-ticket').hidden = ticket.status === 'done';
}

async function patchSelected(patch) {
  if (!state.selected) return;
  const button = byId('save-ticket');
  clearFormMessage(byId('detail-error'));
  setBusy(button, true);
  try {
    const updated = await api.updateTicket(state.selected.ticketId, patch);
    state.selected = updated;
    state.tickets = state.tickets.map((ticket) => ticket.ticketId === updated.ticketId ? updated : ticket);
    renderDetail(updated);
    renderTickets();
    showListMessage(TEXT.dialog.updateSuccess);
  } catch (error) {
    setFormMessage(byId('detail-error'), apiErrorMessage(error.code, error.field));
  } finally {
    setBusy(button, false);
  }
}

function onSaveTicket(event) {
  event.preventDefault();
  const resolverNote = byId('detail-note').value;
  if (resolverNote.length > 2000) {
    setFormMessage(byId('detail-error'), TEXT.messages.resolverNoteTooLong);
    return;
  }
  patchSelected({
    status: byId('detail-status').value,
    resolverNote
  });
}

function bindEvents() {
  byId('login-form').addEventListener('submit', onLogin);
  byId('register-form').addEventListener('submit', onRegister);
  byId('verify-form').addEventListener('submit', onVerify);
  byId('resend-code').addEventListener('click', onResend);
  byId('auth-switch-button').addEventListener('click', onSwitchAuth);
  byId('sign-out').addEventListener('click', () => {
    resetQuickSetup();
    auth.signOut();
    state.currentUser = null;
    state.tickets = [];
    showAuthView('login');
  });
  byId('quick-setup-open').addEventListener('click', openQuickSetup);
  byId('quick-setup-back').addEventListener('click', showTicketWorkspace);
  window.addEventListener('session-expired', handleExpiredSession);
  window.addEventListener('pagehide', () => state.quickSetup?.clearSecret());

  byId('refresh-tickets').addEventListener('click', loadTickets);
  byId('open-create').addEventListener('click', openCreate);
  byId('create-form').addEventListener('submit', onCreate);
  byId('cancel-create').addEventListener('click', () => byId('create-dialog').close());
  byId('close-create-icon').addEventListener('click', () => byId('create-dialog').close());
  byId('close-detail-icon').addEventListener('click', () => byId('detail-dialog').close());
  byId('update-form').addEventListener('submit', onSaveTicket);
  byId('take-ticket').addEventListener('click', () => patchSelected({
    resolver: state.currentUser.email,
    status: 'in-progress'
  }));
  byId('done-ticket').addEventListener('click', () => patchSelected({
    status: 'done',
    resolverNote: byId('detail-note').value
  }));

  for (const [id, field] of [
    ['filter-category', 'category'],
    ['filter-status', 'status'],
    ['filter-priority', 'priority']
  ]) {
    byId(id).addEventListener('change', (event) => {
      state.filters[field] = event.target.value;
      renderTickets();
    });
  }
  byId('filter-overdue').addEventListener('change', (event) => {
    state.filters.overdueOnly = event.target.checked;
    renderTickets();
  });
  byId('filter-search').addEventListener('input', (event) => {
    state.filters.query = event.target.value;
    renderTickets();
  });
}

initializeText();
bindEvents();
if (auth.currentUser()) {
  showMain();
} else {
  showAuthView('login');
}
