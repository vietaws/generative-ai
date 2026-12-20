import { CONFIG } from '../config.js';

const STORAGE_KEY = 'ticket-demo.tokens';
const COGNITO_ENDPOINT = `https://cognito-idp.${CONFIG.region}.amazonaws.com/`;
let refreshPromise = null;

function normalizeError(data) {
  const raw = data?.__type ?? data?.code ?? 'UnknownError';
  return String(raw).split('#').pop();
}

async function cognito(action, payload) {
  let response;
  try {
    response = await fetch(COGNITO_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': `AWSCognitoIdentityProviderService.${action}`
      },
      body: JSON.stringify(payload)
    });
  } catch {
    throw { code: 'NETWORK_ERROR' };
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw { code: normalizeError(data) };
  return data;
}

function readTokens() {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function writeTokens(tokens) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
}

function decodePayload(token) {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

export async function signUp(email, password) {
  return cognito('SignUp', {
    ClientId: CONFIG.userPoolClientId,
    Username: email,
    Password: password,
    UserAttributes: [{ Name: 'email', Value: email }]
  });
}

export async function confirmSignUp(email, code) {
  return cognito('ConfirmSignUp', {
    ClientId: CONFIG.userPoolClientId,
    Username: email,
    ConfirmationCode: code
  });
}

export async function resendCode(email) {
  return cognito('ResendConfirmationCode', {
    ClientId: CONFIG.userPoolClientId,
    Username: email
  });
}

export async function signIn(email, password) {
  const data = await cognito('InitiateAuth', {
    ClientId: CONFIG.userPoolClientId,
    AuthFlow: 'USER_PASSWORD_AUTH',
    AuthParameters: {
      USERNAME: email,
      PASSWORD: password
    }
  });
  const result = data.AuthenticationResult;
  if (!result?.IdToken || !result?.AccessToken || !result?.RefreshToken) {
    throw { code: 'InvalidAuthResponse' };
  }
  writeTokens({
    idToken: result.IdToken,
    accessToken: result.AccessToken,
    refreshToken: result.RefreshToken
  });
  return currentUser();
}

export function refresh() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const tokens = readTokens();
    if (!tokens?.refreshToken) throw { code: 'NoRefreshToken' };
    const data = await cognito('InitiateAuth', {
      ClientId: CONFIG.userPoolClientId,
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      AuthParameters: { REFRESH_TOKEN: tokens.refreshToken }
    });
    const result = data.AuthenticationResult;
    if (!result?.IdToken || !result?.AccessToken) throw { code: 'InvalidAuthResponse' };
    writeTokens({
      idToken: result.IdToken,
      accessToken: result.AccessToken,
      refreshToken: result.RefreshToken ?? tokens.refreshToken
    });
    return currentUser();
  })();
  return refreshPromise.finally(() => {
    refreshPromise = null;
  });
}

export function signOut() {
  sessionStorage.removeItem(STORAGE_KEY);
}

export function currentUser() {
  const tokens = readTokens();
  if (!tokens?.idToken) return null;
  const payload = decodePayload(tokens.idToken);
  return typeof payload?.email === 'string' ? { email: payload.email } : null;
}

export function getIdToken() {
  return readTokens()?.idToken ?? null;
}
