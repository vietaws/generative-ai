import { askAgent, completeConnection, newSessionId, pingAgent, MAX_PROMPT_CHARS } from './agent-client.js';
import { completeSignIn, currentUser, getTokens, signInUrl, signOutUrl } from './auth.js';
import { readCallback, returnUrl, startConnection, validConnectUrl } from './connect.js';
import { loadFeatures, parseFeatures, saveFeatures } from './features.js';
import {
  fetchDefaults, isConfigured, isLocalEndpoint, loadConfig, saveConfig, signInConfigured, validateConfig
} from './config.js';
import { renderMarkdown } from './markdown.js';
import { BROWSER_TEXT, BROWSER_TITLE, browserSessions } from './browser.js';
import { POLICY_TITLE, policyNotices } from './policy.js';
import { applyTheme, loadTheme, saveTheme } from './theme.js';
import { usageItems } from './usage.js';

const TEXT = {
  welcome: 'Xin chào! Tôi là OneX Agent. Tôi có thể tóm tắt hàng đợi ticket, tìm ticket quá hạn và tra cứu chi tiết từng ticket.',
  thinking: 'OneX đang suy nghĩ',
  saved: 'Đã lưu cấu hình.',
  testing: 'Đang kiểm tra kết nối…',
  featuresUnknown: 'Các trường theo tính năng của agent (ví dụ Tên hiển thị) chỉ hiện khi kết nối được với agent.',
  connected: (r) => `Kết nối thành công: ${r.agent ?? 'agent'} (${r.module ?? '?'}), model ${r.modelName ?? r.modelId ?? '?'}${r.modelName ? ` (${r.modelId})` : ''}${r.user?.email ? `, đăng nhập là ${r.user.email}` : ''}.`,
  signInFirst: 'Đăng nhập trước, rồi bấm Kiểm tra kết nối.',
  connectButton: 'Kết nối Ticket App',
  connectHint: 'OneX cần bạn cho phép truy cập Ticket App bằng tài khoản của bạn (một lần).',
  connecting: 'Đang hoàn tất kết nối Ticket App…',
  connectDone: '✅ Đã kết nối OneX với tài khoản Ticket App của bạn. Từ giờ ticket OneX tạo hoặc cập nhật sẽ ghi tên bạn.',
  connectNoPending: '⚠ Không có yêu cầu kết nối nào đang chờ trong tab này (hoặc đã quá 10 phút). Hỏi lại OneX để nhận nút Kết nối Ticket App mới.',
  connectBadLink: '⚠ Liên kết kết nối không hợp lệ.',
  resend: (p) => `Gửi lại: ${p.length > 60 ? `${p.slice(0, 57)}…` : p}`,
  errors: {
    invalidRegion: 'Region không hợp lệ, ví dụ ap-southeast-1.',
    requiredArn: 'Nhập Runtime ARN.',
    invalidArn: 'Runtime ARN không hợp lệ.',
    regionMismatch: 'Runtime ARN thuộc Region khác.',
    invalidUserName: 'Tên hiển thị chỉ gồm chữ cái, khoảng trắng và . \' -, tối đa 64 ký tự.',
    invalidCognitoDomain: 'Cognito domain có dạng https://<tên>.auth.<region>.amazoncognito.com.',
    requiredCognitoDomain: 'Nhập Cognito domain (hoặc để trống cả hai ô).',
    invalidClientId: 'App client ID không hợp lệ.',
    requiredClientId: 'Nhập App client ID (hoặc để trống cả hai ô).'
  },
  agentError: (e) => {
    const known = {
      NETWORK: 'Không kết nối được dev server. Hãy chạy python dev_server.py.',
      RUNTIME_UNREACHABLE: 'Không gọi được AgentCore Runtime (mạng hoặc CORS).',
      NO_AWS_CREDENTIALS: 'Dev server không có AWS credentials. Đặt AWS_PROFILE rồi khởi động lại.',
      AccessDeniedException: 'AWS từ chối quyền gọi agent (AccessDenied).',
      UnauthorizedException: 'Runtime từ chối token đăng nhập. Đăng nhập lại; nếu vẫn lỗi, kiểm tra allowedClients của Runtime.',
      HTTP_401: 'Runtime từ chối token đăng nhập. Đăng nhập lại.',
      HTTP_403: 'Runtime từ chối yêu cầu (403). Runtime có đang dùng JWT authorizer của module 06 không?',
      ResourceNotFoundException: 'Không tìm thấy Runtime. Kiểm tra lại ARN và Region.',
      ThrottlingException: 'Agent đang bận, thử lại sau ít giây.',
      LOCAL_AGENT_UNREACHABLE: 'Không gọi được agent cục bộ trên localhost.',
      // An older dev_server.py process rejects newer payload fields.
      INVALID_PAYLOAD: 'Dev server đang chạy bản cũ. Dừng và khởi động lại python dev_server.py.',
      INVALID_USER_NAME: 'Tên hiển thị không hợp lệ.',
      SIGN_IN_REQUIRED: 'Cần đăng nhập Ticket App.',
      TOKEN_EXPIRED: 'Phiên đăng nhập đã hết hạn. Đăng nhập lại.',
      INVALID_TOKEN: 'Token đăng nhập không hợp lệ. Đăng xuất rồi đăng nhập lại.',
      SIGN_IN_NOT_CONFIGURED: 'Agent chưa cấu hình Cognito (/onex-agent/cognito_*).',
      IDENTITY_UNAVAILABLE: 'Agent không đọc được khóa của Cognito, thử lại sau.',
      SESSION_BELONGS_TO_ANOTHER_USER: 'Phiên này thuộc người dùng khác. Bấm Phiên mới.',
      CONNECT_EXPIRED_OR_OTHER_USER: 'Không hoàn tất được kết nối: liên kết đã hết hạn hoặc thuộc người dùng khác.',
      CONNECT_ACCESS_DENIED: 'Runtime chưa có quyền CompleteResourceTokenAuth.',
      INVALID_SESSION_URI: 'Liên kết kết nối không hợp lệ.'
    };
    return `⚠ ${known[e.code] ?? 'Lỗi khi gọi agent'} (${e.code}${e.message && !known[e.code] && e.message !== e.code ? `: ${e.message}` : ''})`;
  }
};

const SUGGESTIONS = [
  'Tóm tắt hàng đợi ticket hôm nay',
  'Có ticket nào quá hạn không?',
  'Chi tiết TK-000003',
  'Ticket ưu tiên cao có SLA bao lâu?'
];

const $ = (id) => document.getElementById(id);
const state = { config: loadConfig(localStorage), sessionId: newSessionId(), busy: false, transcript: [], lastPrompt: '' };
state.features = loadFeatures(localStorage, state.config);

// Tokens for the configured user pool, or null (signed out / sign-in not configured).
async function auth(config = state.config) {
  if (!signInConfigured(config)) return null;
  try {
    return await getTokens(fetch, config, sessionStorage);
  } catch {
    return null;
  }
}

function addMessage(role, text, { markdown = false, record = true } = {}) {
  const item = document.createElement('li');
  item.className = `message ${role}`;
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = role === 'user' ? 'Bạn' : 'OneX';
  const body = document.createElement('div');
  body.className = 'body';
  if (markdown) body.appendChild(renderMarkdown(text, document));
  else body.textContent = text;
  item.append(who, body);
  $('messages').appendChild(item);
  item.scrollIntoView({ block: 'end', behavior: 'smooth' });
  if (record && text) state.transcript.push({ role, text, markdown });
  return item;
}

// "OneX đang suy nghĩ…" bubble with animated dots and an elapsed-time counter.
function addThinking() {
  const item = addMessage('agent', '', { record: false });
  item.classList.add('pending');
  const body = item.querySelector('.body');
  const label = document.createElement('span');
  label.textContent = TEXT.thinking;
  const dots = document.createElement('span');
  dots.className = 'dots';
  for (let i = 0; i < 3; i += 1) dots.appendChild(document.createElement('i'));
  const timer = document.createElement('span');
  timer.className = 'elapsed';
  body.append(label, dots, timer);
  const started = performance.now();
  const tick = () => { timer.textContent = `${((performance.now() - started) / 1000).toFixed(1)}s`; };
  tick();
  const interval = setInterval(tick, 100);
  return { started, remove: () => { clearInterval(interval); item.remove(); } };
}

function addUsage(messageItem, usage, roundTripMs) {
  const items = usageItems(usage, roundTripMs);
  if (items.length === 0) return;
  const bar = document.createElement('div');
  bar.className = 'usage';
  for (const { label, value, title } of items) {
    const chip = document.createElement('span');
    const name = document.createElement('span');
    name.className = 'usage-label';
    name.textContent = label;
    const amount = document.createElement('strong');
    amount.textContent = value;
    chip.append(name, ' ', amount);
    if (title) chip.title = title;
    bar.appendChild(chip);
  }
  messageItem.querySelector('.body').appendChild(bar);
}

function addAction(messageItem, label, onClick, hint = '') {
  const box = document.createElement('div');
  box.className = 'message-action';
  if (hint) {
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = hint;
    box.appendChild(note);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', onClick);
  box.appendChild(button);
  messageItem.querySelector('.body').appendChild(box);
  return button;
}

// Module 07 ("policy"): the Gateway's policy engine refused one or more tool calls.
function addPolicyNotice(messageItem, policy) {
  const notices = policyNotices(policy);
  if (notices.length === 0) return;
  const box = document.createElement('div');
  box.className = 'policy-notice';
  box.setAttribute('role', 'note');
  const title = document.createElement('strong');
  title.textContent = POLICY_TITLE;
  const list = document.createElement('ul');
  for (const { action, message, reason } of notices) {
    const line = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'policy-action';
    name.textContent = `${action}: `;
    line.append(name, message);
    if (reason) line.title = `Gateway: ${reason}`;
    list.appendChild(line);
  }
  box.append(title, list);
  messageItem.querySelector('.body').appendChild(box);
}

// Module 08 ("browser"): OneX used the Ticket App website in AgentCore Browser.
function addBrowserNotice(messageItem, browser) {
  const sessions = browserSessions(browser);
  if (sessions.length === 0) return;
  const box = document.createElement('div');
  box.className = 'browser-notice';
  box.setAttribute('role', 'note');
  const title = document.createElement('strong');
  title.textContent = BROWSER_TITLE;
  const list = document.createElement('ul');
  for (const { action, ticketId, status, sessionId, screenshots } of sessions) {
    const line = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'browser-action';
    name.textContent = `${action}${ticketId ? ` ${ticketId}` : ''}: `;
    line.append(name, status);
    if (sessionId) line.title = BROWSER_TEXT.session(sessionId);
    if (screenshots.length > 0) {
      const links = document.createElement('div');
      links.className = 'browser-shots';
      for (const shot of screenshots) {
        const link = document.createElement('a');
        link.href = shot.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = `📷 ${shot.label}`;
        links.appendChild(link);
      }
      line.appendChild(links);
    }
    list.appendChild(line);
  }
  box.append(title, list);
  messageItem.querySelector('.body').appendChild(box);
}

// The agent asked to connect the Ticket App: same-tab redirect to AgentCore Identity.
function addConnectButton(messageItem, connect) {
  const url = validConnectUrl(connect?.url);
  if (!url) return;
  addAction(messageItem, TEXT.connectButton, () => {
    startConnection(sessionStorage, {
      sessionId: state.sessionId,
      transcript: state.transcript,
      lastPrompt: state.lastPrompt,
      userSub: currentUser(sessionStorage)?.sub
    });
    location.assign(url);
  }, TEXT.connectHint);
}

function resetChat() {
  state.sessionId = newSessionId();
  state.transcript = [];
  $('messages').replaceChildren();
  renderSession();
  addMessage('agent', TEXT.welcome, { record: false });
}

function renderSession() {
  $('session-id').textContent = state.sessionId.slice(0, 13) + '…';
}

function setBusy(busy) {
  state.busy = busy;
  const blocked = busy || (signInConfigured(state.config) && !currentUser(sessionStorage));
  $('send').disabled = blocked;
  $('prompt').disabled = blocked;
}

async function send(prompt) {
  const text = prompt.trim();
  if (!text || state.busy) return;
  if (!isConfigured(state.config)) { location.hash = '#config'; return; }
  const tokens = await auth();
  if (signInConfigured(state.config) && !tokens) { renderAuth(); return; }
  state.lastPrompt = text.slice(0, MAX_PROMPT_CHARS);
  addMessage('user', state.lastPrompt);
  $('prompt').value = '';
  setBusy(true);
  const thinking = addThinking();
  try {
    const reply = await askAgent(fetch, state.config, state.sessionId, state.lastPrompt, state.features,
      tokens, returnUrl(location.origin));
    const roundTripMs = performance.now() - thinking.started;
    thinking.remove();
    const item = addMessage('agent', reply.result, { markdown: true });
    if (state.features.has('policy')) addPolicyNotice(item, reply.policy);
    if (state.features.has('browser')) addBrowserNotice(item, reply.browser);
    addConnectButton(item, reply.connect);
    addUsage(item, reply.usage, roundTripMs);
  } catch (error) {
    thinking.remove();
    addMessage('agent', TEXT.agentError(error));
    if (['TOKEN_EXPIRED', 'INVALID_TOKEN', 'SIGN_IN_REQUIRED', 'HTTP_401'].includes(error.code)) renderAuth();
  } finally {
    setBusy(false);
    $('prompt').focus();
  }
}

function renderEndpoint() {
  const configured = isConfigured(state.config);
  $('not-configured').hidden = configured;
  const target = state.config.runtimeArn;
  $('endpoint-label').textContent = !configured ? '' : isLocalEndpoint(target)
    ? `Agent cục bộ: ${target}`
    : `Runtime: ${target.split('/').pop()} (${state.config.region})`;
  const user = currentUser(sessionStorage);
  let label = '';
  if (configured && state.features.has('signIn') && user?.email) label = `Bạn: ${user.email}`;
  else if (configured && state.features.has('memory') && !state.features.has('signIn') && state.config.userName) label = `Bạn: ${state.config.userName}`;
  $('user-label').textContent = label;
}

// Sign-in controls appear when the config has a user pool (module 06+).
function renderAuth() {
  const enabled = signInConfigured(state.config);
  const user = enabled ? currentUser(sessionStorage) : null;
  $('auth-area').hidden = !enabled;
  $('auth-email').textContent = user?.email ?? '';
  $('sign-in').hidden = Boolean(user);
  $('sign-out').hidden = !user;
  $('signed-out').hidden = !enabled || Boolean(user);
  setBusy(state.busy);
  renderEndpoint();
}

// Show only the fields of features the agent reported (see features.js).
// data-hide-feature hides a field again when a newer feature replaces it
// ("Tên hiển thị" disappears once the agent supports sign-in).
function renderFeatures(features) {
  for (const group of document.querySelectorAll('[data-feature]')) {
    const replaced = group.dataset.hideFeature && features.has(group.dataset.hideFeature);
    group.hidden = !features.has(group.dataset.feature) || Boolean(replaced);
  }
}

function setFeatures(config, features) {
  saveFeatures(localStorage, config, features);
  if (config.region === state.config.region && config.runtimeArn === state.config.runtimeArn) state.features = features;
  renderFeatures(features);
  renderEndpoint();
}

// Ask the configured agent what it supports. Uses the chat session ID, so the
// Runtime reuses the same microVM for the next prompt (ping makes no model call).
async function detectFeatures() {
  if (!isConfigured(state.config)) return;
  const tokens = await auth();
  if (signInConfigured(state.config) && !tokens) return; // a JWT Runtime needs the sign-in first
  try {
    const config = state.config;
    setFeatures(config, parseFeatures(await pingAgent(fetch, config, state.sessionId, tokens)));
  } catch {
    // Agent not reachable yet: keep the cached features; sending a prompt shows the error.
  }
}

const FIELD_ERRORS = {
  region: 'region-error',
  runtimeArn: 'runtime-arn-error',
  userName: 'user-name-error',
  cognitoDomain: 'cognito-domain-error',
  cognitoClientId: 'cognito-client-id-error'
};

function showConfigErrors(errors = {}) {
  for (const [field, id] of Object.entries(FIELD_ERRORS)) $(id).textContent = errors[field] ? TEXT.errors[errors[field]] : '';
}

function readConfigForm() {
  return {
    region: $('region').value,
    runtimeArn: $('runtime-arn').value,
    userName: $('user-name').value,
    cognitoDomain: $('cognito-domain').value,
    cognitoClientId: $('cognito-client-id').value
  };
}

function route() {
  const view = location.hash === '#config' ? 'config' : 'chat';
  $('view-chat').hidden = view !== 'chat';
  $('view-config').hidden = view !== 'config';
  $('tab-chat').classList.toggle('active', view === 'chat');
  $('tab-config').classList.toggle('active', view === 'config');
  if (view === 'config') {
    $('region').value = state.config.region;
    $('runtime-arn').value = state.config.runtimeArn;
    $('user-name').value = state.config.userName;
    $('cognito-domain').value = state.config.cognitoDomain;
    $('cognito-client-id').value = state.config.cognitoClientId;
    renderFeatures(state.features);
    showConfigErrors();
    $('config-status').textContent = '';
  } else {
    renderEndpoint();
    $('prompt').focus();
  }
}

function initTheme() {
  const picker = $('theme');
  picker.value = applyTheme(document.documentElement, loadTheme(localStorage));
  picker.addEventListener('change', () => {
    picker.value = applyTheme(document.documentElement, saveTheme(localStorage, picker.value));
  });
}

// Cognito redirected back with ?code=&state= (sign-in) .
async function handleSignInCallback() {
  if (!signInConfigured(state.config)) return;
  try {
    const tokens = await completeSignIn(fetch, state.config, location.href, sessionStorage);
    if (tokens) history.replaceState(null, '', '/');
  } catch (error) {
    history.replaceState(null, '', '/');
    addMessage('agent', `⚠ Đăng nhập không thành công (${error.code}).`, { record: false });
  }
}

// AgentCore Identity redirected back to /connect/callback?session_id=... ("Kết nối Ticket App").
async function handleConnectCallback() {
  const callback = readCallback(location.href, sessionStorage, currentUser(sessionStorage)?.sub);
  if (!callback) return;
  history.replaceState(null, '', '/');
  if (!callback.pending) { addMessage('agent', TEXT.connectNoPending, { record: false }); return; }
  // Back to the conversation this tab had before the redirect.
  state.sessionId = callback.pending.sessionId;
  renderSession();
  for (const entry of callback.pending.transcript) addMessage(entry.role, entry.text, { markdown: entry.markdown });
  if (!callback.sessionUri) { addMessage('agent', TEXT.connectBadLink, { record: false }); return; }
  const tokens = await auth();
  if (!tokens) { renderAuth(); return; }
  const status = addMessage('agent', TEXT.connecting, { record: false });
  try {
    await completeConnection(fetch, state.config, state.sessionId, callback.sessionUri, tokens);
    status.remove();
    const done = addMessage('agent', TEXT.connectDone);
    const prompt = callback.pending.lastPrompt;
    if (prompt) addAction(done, TEXT.resend(prompt), (event) => { event.currentTarget.disabled = true; send(prompt); });
  } catch (error) {
    status.remove();
    addMessage('agent', TEXT.agentError(error));
  }
}

async function init() {
  initTheme();
  for (const suggestion of SUGGESTIONS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = suggestion;
    chip.addEventListener('click', () => send(suggestion));
    $('suggestions').appendChild(chip);
  }

  $('chat-form').addEventListener('submit', (event) => { event.preventDefault(); send($('prompt').value); });
  $('prompt').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send($('prompt').value); }
  });
  $('new-session').addEventListener('click', resetChat);

  $('sign-in').addEventListener('click', async () => {
    location.assign(await signInUrl(state.config, location.origin, sessionStorage));
  });
  $('sign-out').addEventListener('click', () => {
    location.assign(signOutUrl(state.config, location.origin, sessionStorage));
  });

  $('config-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const result = saveConfig(localStorage, readConfigForm());
    showConfigErrors(result.errors);
    if (result.ok) {
      state.config = result.value;
      state.features = loadFeatures(localStorage, state.config);
      $('config-status').textContent = TEXT.saved;
      renderAuth();
      detectFeatures();
    } else {
      $('config-status').textContent = '';
    }
  });

  $('test-connection').addEventListener('click', async () => {
    const validation = validateConfig(readConfigForm());
    showConfigErrors(validation.errors);
    if (!validation.ok) return;
    const tokens = await auth(validation.value);
    if (signInConfigured(validation.value) && !tokens) { $('config-status').textContent = TEXT.signInFirst; return; }
    $('config-status').textContent = TEXT.testing;
    try {
      const reply = await pingAgent(fetch, validation.value, newSessionId(), tokens);
      setFeatures(validation.value, parseFeatures(reply));
      $('config-status').textContent = TEXT.connected(reply);
    } catch (error) {
      $('config-status').textContent = `${TEXT.agentError(error)} ${TEXT.featuresUnknown}`;
    }
  });

  window.addEventListener('hashchange', route);

  // Deployment defaults (/onex-config.json on Amplify); saved settings win.
  state.config = loadConfig(localStorage, await fetchDefaults(fetch));
  state.features = loadFeatures(localStorage, state.config);

  resetChat();
  await handleSignInCallback();
  await handleConnectCallback();
  renderFeatures(state.features);
  renderAuth();
  route();
  detectFeatures();
}

init();
