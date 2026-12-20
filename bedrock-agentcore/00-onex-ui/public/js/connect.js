// "Kết nối Ticket App" (module 06): connect OneX to the user's own Ticket App
// account once, through AgentCore Identity (OAuth authorization code grant).
//
//   1. A Ticket App tool call has no token for this user yet. The agent's
//      answer carries connect.url (an authorization URL from AgentCore
//      Identity); the UI shows a button.
//   2. startConnection() keeps the chat (session ID, transcript, last prompt)
//      in sessionStorage and navigates to the URL in the same tab, so the
//      sign-in tokens (also sessionStorage) are still there afterwards.
//   3. After consent, AgentCore Identity redirects to
//      <origin>/connect/callback?session_id=urn:ietf:params:oauth:request_uri:...
//   4. The UI sends {"action": "complete_connection", "sessionUri": ...} with
//      the user's tokens; the agent calls CompleteResourceTokenAuth.
//
// CSRF: a callback is completed only if this tab started a connection in the
// last 10 minutes (authorization URLs expire after 10 minutes). AgentCore
// Identity also checks that the user completing it is the user who started
// it, so a forwarded link cannot connect someone else's account.

export const CONNECT_KEY = 'onex.connect.v1';
export const CALLBACK_PATH = '/connect/callback';
export const MAX_AGE_MS = 10 * 60 * 1000;
export const MAX_TRANSCRIPT = 50;
const SESSION_URI_RE = /^urn:ietf:params:oauth:request_uri:[A-Za-z0-9\-._~]{1,990}$/;
const URL_HOST_SUFFIXES = ['.amazoncognito.com', '.amazonaws.com'];

// Same rule as the agent (06-identity/gateway.py): https, from AWS.
export function validConnectUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 4096) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return URL_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix)) ? url.href : '';
  } catch {
    return '';
  }
}

export function returnUrl(origin) {
  return `${origin}${CALLBACK_PATH}`;
}

export function startConnection(storage, { sessionId, transcript, lastPrompt, userSub }, now = Date.now()) {
  storage.setItem(CONNECT_KEY, JSON.stringify({
    sessionId,
    userSub,
    lastPrompt: typeof lastPrompt === 'string' ? lastPrompt : '',
    transcript: Array.isArray(transcript) ? transcript.slice(-MAX_TRANSCRIPT) : [],
    startedAt: now
  }));
}

// { sessionUri, pending } for a callback URL, or null if url is not the callback.
// pending is null when this tab did not start a connection recently (or for another user).
export function readCallback(url, storage, userSub, now = Date.now()) {
  const parsed = new URL(url);
  if (parsed.pathname !== CALLBACK_PATH) return null;
  let pending = null;
  try { pending = JSON.parse(storage.getItem(CONNECT_KEY) ?? 'null'); } catch { pending = null; }
  storage.removeItem(CONNECT_KEY); // one use only
  const sessionUri = parsed.searchParams.get('session_id') ?? '';
  const fresh = pending && typeof pending.startedAt === 'number' && now - pending.startedAt <= MAX_AGE_MS;
  const sameUser = pending && pending.userSub && pending.userSub === userSub;
  return {
    sessionUri: SESSION_URI_RE.test(sessionUri) ? sessionUri : '',
    pending: fresh && sameUser ? pending : null
  };
}
