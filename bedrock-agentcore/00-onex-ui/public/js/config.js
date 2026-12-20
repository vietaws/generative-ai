// OneX UI configuration: only what the browser needs to reach the agent.
// Agent-side settings (model, Knowledge Base, Gateway, Memory) live in SSM
// Parameter Store under /onex-agent/ and are read by the Runtime, not here.
//
//   region, runtimeArn          where the agent is (module 02+)
//   userName                    "Tên hiển thị" (module 05 only, not verified)
//   cognitoDomain,              Ticket App sign-in (module 06+): the Cognito
//   cognitoClientId             managed login domain and the onex-ui app client.
//                               Not secrets (a public SPA client has no secret).
//
// The hosted OneX UI (Amplify) ships /onex-config.json with the deployment
// values; values saved on the config page (localStorage) win over it.

export const STORAGE_KEY = 'onex.config.v1';
export const DEFAULTS_PATH = '/onex-config.json';
export const DEFAULT_CONFIG = Object.freeze({
  region: 'ap-southeast-1', runtimeArn: '', userName: '', cognitoDomain: '', cognitoClientId: ''
});
export const MAX_USER_NAME = 64;

const REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d$/;
const ARN_RE = /^arn:aws:bedrock-agentcore:([a-z]{2}(?:-[a-z]+)+-\d):\d{12}:runtime\/[A-Za-z][A-Za-z0-9_]{0,47}-[A-Za-z0-9]{6,20}$/;
const LOCAL_RE = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}\/?$/;
// Same rule as the agent (05-memory/memory.py): letters in any language, spaces, . ' -
const USER_NAME_RE = /^[\p{L}\p{M} .'-]+$/u;
// Cognito managed login: https://<prefix>.auth.<region>.amazoncognito.com (no path)
const COGNITO_DOMAIN_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.auth\.[a-z]{2}(?:-[a-z]+)+-\d\.amazoncognito\.com$/;
const CLIENT_ID_RE = /^[0-9a-z]{20,128}$/;

export function normalizeUserName(value) {
  return typeof value === 'string' ? value.split(/\s+/).filter(Boolean).join(' ') : '';
}

export function isLocalEndpoint(value) {
  return typeof value === 'string' && LOCAL_RE.test(value.trim());
}

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// Returns { ok: true, value } or { ok: false, errors: { field: messageKey } }.
export function validateConfig(input) {
  const region = text(input?.region);
  const runtimeArn = text(input?.runtimeArn);
  const userName = normalizeUserName(input?.userName);
  const cognitoDomain = text(input?.cognitoDomain).replace(/\/+$/, '');
  const cognitoClientId = text(input?.cognitoClientId);
  const errors = {};

  if (!REGION_RE.test(region)) errors.region = 'invalidRegion';

  if (!runtimeArn) {
    errors.runtimeArn = 'requiredArn';
  } else if (!isLocalEndpoint(runtimeArn)) {
    const match = ARN_RE.exec(runtimeArn);
    if (!match) errors.runtimeArn = 'invalidArn';
    else if (!errors.region && match[1] !== region) errors.runtimeArn = 'regionMismatch';
  }

  if (userName && (userName.length > MAX_USER_NAME || !USER_NAME_RE.test(userName))) errors.userName = 'invalidUserName';

  // Sign-in needs both values, or neither (modules 02-05).
  if (cognitoDomain && !COGNITO_DOMAIN_RE.test(cognitoDomain)) errors.cognitoDomain = 'invalidCognitoDomain';
  if (cognitoClientId && !CLIENT_ID_RE.test(cognitoClientId)) errors.cognitoClientId = 'invalidClientId';
  if (cognitoDomain && !cognitoClientId && !errors.cognitoDomain) errors.cognitoClientId = 'requiredClientId';
  if (cognitoClientId && !cognitoDomain && !errors.cognitoClientId) errors.cognitoDomain = 'requiredCognitoDomain';

  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, value: { region, runtimeArn, userName, cognitoDomain, cognitoClientId } };
}

function pick(source, fallback) {
  const result = { ...fallback };
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (typeof source?.[key] === 'string') result[key] = source[key];
  }
  return result;
}

// defaults: the deployment values from /onex-config.json, if any.
export function loadConfig(storage, defaults = DEFAULT_CONFIG) {
  const base = pick(defaults, DEFAULT_CONFIG);
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return base;
    return pick(JSON.parse(raw), base);
  } catch {
    return base;
  }
}

export function saveConfig(storage, input) {
  const validation = validateConfig(input);
  if (validation.ok) storage.setItem(STORAGE_KEY, JSON.stringify(validation.value));
  return validation;
}

export function isConfigured(config) {
  return validateConfig(config).ok;
}

export function signInConfigured(config) {
  return isConfigured(config) && Boolean(config.cognitoDomain && config.cognitoClientId);
}

// Fetch /onex-config.json (written at deploy time). Missing or invalid -> {}.
export async function fetchDefaults(fetchImpl) {
  try {
    const response = await fetchImpl(DEFAULTS_PATH, { cache: 'no-store' });
    if (!response.ok) return {};
    const body = await response.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? pick(body, {}) : {};
  } catch {
    return {};
  }
}
