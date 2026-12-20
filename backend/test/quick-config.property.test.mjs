import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { createQuickSetup } from '../src/quick-setup.mjs';

const runs = { numRuns: 200 };
const PUBLIC_CONFIG_KEYS = ['baseUrl', 'clientId', 'domainUrl', 'authorizationUrl', 'tokenUrl', 'redirectUrls'];

const dnsLabel = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,14}[a-z0-9])?$/);
const hostname = fc.tuple(
  dnsLabel,
  dnsLabel,
  fc.constantFrom('com', 'net', 'org', 'example')
).map((parts) => parts.join('.'));
const urlPath = fc.stringMatching(/^(?:\/[a-z0-9_-]{1,16}){0,3}$/);
const httpsUrl = fc.tuple(hostname, urlPath).map(([host, path]) => `https://${host}${path}`);

const validDeploymentConfig = fc.record({
  baseUrl: httpsUrl,
  clientId: fc.stringMatching(/^[A-Za-z0-9]{1,64}$/),
  domainUrl: httpsUrl,
  authorizationUrl: httpsUrl,
  tokenUrl: httpsUrl,
  redirectUrls: fc.array(httpsUrl, { maxLength: 5 })
});

// Fake secrets only. The upper-case prefix cannot occur in generated URLs or client IDs.
const fakeSecret = fc.stringMatching(/^FAKE_SECRET_[A-Za-z0-9]{8,40}$/);

function deploymentEnv(config, secret) {
  return {
    QUICK_API_URL: config.baseUrl,
    QUICK_CLIENT_ID: config.clientId,
    COGNITO_DOMAIN_URL: config.domainUrl,
    OAUTH_AUTHORIZE_URL: config.authorizationUrl,
    OAUTH_TOKEN_URL: config.tokenUrl,
    QUICK_REDIRECT_URLS: config.redirectUrls.join(','),
    QUICK_USER_POOL_ID: 'ap-southeast-1_FakePool',
    // Poison the environment to prove non-contract secret variables are never copied.
    QUICK_CLIENT_SECRET: secret
  };
}

function secretReader(secret) {
  return async () => ({ UserPoolClient: { ClientSecret: secret } });
}

function missingSecretReader() {
  return async () => ({ UserPoolClient: {} });
}

// Property 1: Public configuration is complete and secret-free — Validates: Requirements 2.1, 2.4, 5.5, 6.6
test('Property 1: public configuration is complete and secret-free', () => {
  fc.assert(fc.property(validDeploymentConfig, fakeSecret, fc.boolean(), (config, secret, secretAvailable) => {
    const env = deploymentEnv(config, secret);
    const withSecret = createQuickSetup({ env, describeUserPoolClient: secretReader(secret) });
    const withoutSecret = createQuickSetup({ env, describeUserPoolClient: missingSecretReader() });
    const selected = secretAvailable ? withSecret : withoutSecret;
    const otherState = secretAvailable ? withoutSecret : withSecret;

    const result = selected.getPublicConfig();

    // Exactly the six required fields, with values and redirect order preserved.
    assert.deepEqual(Object.keys(result).sort(), [...PUBLIC_CONFIG_KEYS].sort());
    assert.deepEqual(result, {
      baseUrl: config.baseUrl,
      clientId: config.clientId,
      domainUrl: config.domainUrl,
      authorizationUrl: config.authorizationUrl,
      tokenUrl: config.tokenUrl,
      redirectUrls: config.redirectUrls
    });
    assert.deepEqual(result.redirectUrls, config.redirectUrls);

    // Secret availability and injected secret environment values have no effect.
    assert.deepEqual(otherState.getPublicConfig(), result);
    assert.deepEqual(createQuickSetup({ env }).getPublicConfig(), result);
    assert.equal(Object.hasOwn(result, 'clientSecret'), false);
    assert.equal(Object.keys(result).some((key) => /secret/i.test(key)), false);

    const serialized = JSON.stringify(result);
    assert.equal(serialized.includes(secret), false);
    assert.equal(serialized.includes('CLIENT_SECRET'), false);
  }), runs);
});