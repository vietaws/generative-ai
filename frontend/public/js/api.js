import { CONFIG } from '../config.js';
import { getIdToken, refresh, signOut } from './auth.js';

export class ApiError extends Error {
  constructor(code, status = 0, field) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.field = field;
  }
}

function emitSessionExpired() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('session-expired'));
  }
}

async function authenticatedFetch(path, { method = 'GET', body, retry = true } = {}) {
  const token = getIdToken();
  if (!token) throw new ApiError('UNAUTHORIZED', 401);

  let response;
  try {
    response = await fetch(`${CONFIG.apiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new ApiError('NETWORK_ERROR');
  }

  if (response.status === 401 && retry) {
    try {
      await refresh();
    } catch {
      signOut();
      emitSessionExpired();
      throw new ApiError('UNAUTHORIZED', 401);
    }
    return authenticatedFetch(path, { method, body, retry: false });
  }

  return response;
}

async function request(path, options) {
  const response = await authenticatedFetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data.error ?? 'INTERNAL', response.status, data.field);
  }
  return data;
}

export function listTickets() {
  return request('/tickets');
}

export function getTicket(id) {
  return request(`/tickets/${encodeURIComponent(id)}`);
}

export function createTicket(input) {
  return request('/tickets', { method: 'POST', body: input });
}

export function updateTicket(id, patch) {
  return request(`/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
}

export function getQuickConfig() {
  return request('/quick/config');
}

export function getQuickSecret() {
  return request('/quick/config/secret');
}

export async function downloadOpenApi() {
  const response = await authenticatedFetch('/quick/openapi.json');
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(data.error ?? 'INTERNAL', response.status, data.field);
  }
  return response.blob();
}
