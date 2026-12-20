// How the OneX UI reaches the agent.
//
//   Signed in (module 06+), Runtime ARN:   the browser calls the AgentCore
//       Runtime endpoint directly with the user's tokens. The Runtime's JWT
//       authorizer checks the access token; no AWS credentials in the browser.
//   Signed in, http://localhost:<port>:     the local dev server forwards the
//       request and the two token headers to the local agent.
//   Not signed in (modules 02-05):          the local dev server signs the
//       call with the developer's AWS credentials (SigV4).

export const INVOKE_PATH = '/api/invoke';
export const MAX_PROMPT_CHARS = 4000;
export const ID_TOKEN_HEADER = 'X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token';
export const SESSION_HEADER = 'X-Amzn-Bedrock-AgentCore-Runtime-Session-Id';

const LOCAL_RE = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}\/?$/;

// AgentCore Runtime session IDs must be at least 33 characters.
export function newSessionId(cryptoImpl = globalThis.crypto) {
  return `onex-${cryptoImpl.randomUUID()}`;
}

export function runtimeUrl(region, runtimeArn) {
  return `https://bedrock-agentcore.${region}.amazonaws.com/runtimes/${encodeURIComponent(runtimeArn)}/invocations?qualifier=DEFAULT`;
}

function authHeaders(auth) {
  return auth ? { Authorization: `Bearer ${auth.accessToken}`, [ID_TOKEN_HEADER]: auth.idToken } : {};
}

export function buildInvokeRequest(config, sessionId, payload, auth = null) {
  if (auth && !LOCAL_RE.test(config.runtimeArn)) {
    return {
      url: runtimeUrl(config.region, config.runtimeArn),
      direct: true,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [SESSION_HEADER]: sessionId, ...authHeaders(auth) },
        body: JSON.stringify(payload)
      }
    };
  }
  return {
    url: INVOKE_PATH,
    direct: false,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(auth) },
      body: JSON.stringify({ region: config.region, runtimeArn: config.runtimeArn, sessionId, payload })
    }
  };
}

export class AgentError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

function runtimeErrorCode(response) {
  // "AccessDeniedException:http://internal.amazon.com/..." -> "AccessDeniedException"
  const type = response.headers?.get?.('x-amzn-errortype') ?? '';
  return type.split(':')[0] || `HTTP_${response.status}`;
}

// Returns the agent's JSON ({ result, ... }) or throws AgentError.
export async function invokeAgent(fetchImpl, config, sessionId, payload, auth = null) {
  const { url, init, direct } = buildInvokeRequest(config, sessionId, payload, auth);
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    throw new AgentError(direct ? 'RUNTIME_UNREACHABLE' : 'NETWORK', error?.message ?? 'Network error', 0);
  }

  let body = {};
  try {
    body = await response.json();
  } catch {
    body = {};
  }

  if (!response.ok) {
    if (direct) throw new AgentError(runtimeErrorCode(response), body.message ?? body.Message, response.status);
    throw new AgentError(body.error ?? `HTTP_${response.status}`, body.message, response.status);
  }
  if (typeof body.error === 'string') {
    // Module 06 agents return codes such as SIGN_IN_REQUIRED; older ones a sentence.
    const code = /^[A-Z][A-Z0-9_]+$/.test(body.error) ? body.error : 'AGENT_ERROR';
    throw new AgentError(code, body.error, response.status);
  }
  if (typeof body.result !== 'string') throw new AgentError('EMPTY_RESPONSE', 'The agent returned no text', response.status);
  return body;
}

// Module 05: userName selects the user's memory; sent only to an agent with
// the "memory" feature and only when the user set a name.
// Module 06 ("signIn"): the agent takes the user from the tokens; the UI sends
// the callback URL for "Kết nối Ticket App" instead of a name.
export function askAgent(fetchImpl, config, sessionId, prompt, features = new Set(), auth = null, connectReturnUrl = '') {
  let payload = { prompt };
  if (features.has('signIn')) {
    if (connectReturnUrl) payload = { prompt, returnUrl: connectReturnUrl };
  } else if (features.has('memory') && config.userName) {
    payload = { prompt, userName: config.userName };
  }
  return invokeAgent(fetchImpl, config, sessionId, payload, auth);
}

export function pingAgent(fetchImpl, config, sessionId, auth = null) {
  return invokeAgent(fetchImpl, config, sessionId, { action: 'ping' }, auth);
}

export function completeConnection(fetchImpl, config, sessionId, sessionUri, auth) {
  return invokeAgent(fetchImpl, config, sessionId, { action: 'complete_connection', sessionUri }, auth);
}
