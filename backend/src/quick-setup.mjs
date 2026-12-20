import { buildOpenApi } from '../../quick/lib/openapi.mjs';
import { validateQuickOpenApi } from '../../quick/lib/openapi-rules.mjs';

const REQUIRED_URLS = Object.freeze({
  baseUrl: 'QUICK_API_URL',
  domainUrl: 'COGNITO_DOMAIN_URL',
  authorizationUrl: 'OAUTH_AUTHORIZE_URL',
  tokenUrl: 'OAUTH_TOKEN_URL'
});

export class ConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigurationError';
    this.code = 'CONFIGURATION_ERROR';
  }
}

function requiredString(env, name) {
  const value = env?.[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ConfigurationError(`${name} is required`);
  }
  return value;
}

function requireHttpsUrl(value, name) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigurationError(`${name} must be a valid HTTPS URL`);
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.length === 0) {
    throw new ConfigurationError(`${name} must be a valid HTTPS URL`);
  }
  return value;
}

function readRequiredUrl(env, name) {
  return requireHttpsUrl(requiredString(env, name), name);
}

function readRedirectUrls(env) {
  const value = env?.QUICK_REDIRECT_URLS;
  if (typeof value !== 'string') {
    throw new ConfigurationError('QUICK_REDIRECT_URLS is required');
  }
  if (value === '') return [];

  return value.split(',').map((entry) => {
    const redirectUrl = entry.trim();
    if (redirectUrl.length === 0) {
      throw new ConfigurationError('QUICK_REDIRECT_URLS contains an empty URL');
    }
    return requireHttpsUrl(redirectUrl, 'QUICK_REDIRECT_URLS');
  });
}

export function isWebSession(claims, webClientId) {
  return claims?.token_use === 'id'
    && typeof webClientId === 'string'
    && webClientId.length > 0
    && claims?.aud === webClientId;
}

export function readQuickConfig(env) {
  const config = {
    clientId: requiredString(env, 'QUICK_CLIENT_ID'),
    redirectUrls: readRedirectUrls(env)
  };

  for (const [field, name] of Object.entries(REQUIRED_URLS)) {
    config[field] = readRequiredUrl(env, name);
  }

  return {
    baseUrl: config.baseUrl,
    clientId: config.clientId,
    domainUrl: config.domainUrl,
    authorizationUrl: config.authorizationUrl,
    tokenUrl: config.tokenUrl,
    redirectUrls: config.redirectUrls
  };
}

export function createQuickSetup({ env, describeUserPoolClient } = {}) {
  function getPublicConfig() {
    return readQuickConfig(env);
  }

  function getOpenApiDocument() {
    const config = readQuickConfig(env);
    const document = buildOpenApi({
      apiUrl: config.baseUrl,
      authorizeUrl: config.authorizationUrl,
      tokenUrl: config.tokenUrl
    });
    const violations = validateQuickOpenApi(document);

    if (violations.length > 0) {
      throw new ConfigurationError('Generated OpenAPI document failed validation');
    }
    return document;
  }

  async function getClientSecret() {
    if (typeof describeUserPoolClient !== 'function') return null;

    const userPoolId = env?.QUICK_USER_POOL_ID;
    const clientId = env?.QUICK_CLIENT_ID;
    if (typeof userPoolId !== 'string' || userPoolId.length === 0
      || typeof clientId !== 'string' || clientId.length === 0) {
      return null;
    }

    try {
      const result = await describeUserPoolClient({
        UserPoolId: userPoolId,
        ClientId: clientId
      });
      const secret = result?.UserPoolClient?.ClientSecret;
      if (typeof secret !== 'string' || secret.length === 0 || secret === 'None' || secret === 'null') {
        return null;
      }
      return secret;
    } catch {
      return null;
    }
  }

  return { getPublicConfig, getOpenApiDocument, getClientSecret };
}