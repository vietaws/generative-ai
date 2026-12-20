import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { buildOpenApi } from '../../quick/lib/openapi.mjs';
import { validateQuickOpenApi } from '../../quick/lib/openapi-rules.mjs';
import { createQuickSetup } from '../src/quick-setup.mjs';
import { InMemoryCounterRepo, InMemoryTicketRepo } from '../src/repo.mjs';
import { createRouter } from '../src/router.mjs';

const runs = { numRuns: 200 };
const WEB_CLIENT_ID = 'web-client-id-for-openapi-property';
const OPERATION_IDS = ['listTickets', 'getTicket', 'updateTicket'];
const OPERATIONS = [
  { path: '/tickets', method: 'get', operationId: 'listTickets' },
  { path: '/tickets/{id}', method: 'get', operationId: 'getTicket' },
  { path: '/tickets/{id}', method: 'patch', operationId: 'updateTicket' }
];

// Fake, reserved-domain HTTPS URLs only; no network calls are made.
const dnsLabel = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,12}[a-z0-9])?$/);
const httpsUrl = fc.tuple(
  dnsLabel,
  fc.constantFrom('example.com', 'example.net', 'example.org'),
  fc.constantFrom('', '/prod', '/v1', '/oauth2/authorize', '/oauth2/token')
).map(([label, domain, path]) => `https://${label}.${domain}${path}`);
const openApiUrls = fc.record({
  apiUrl: httpsUrl,
  authorizeUrl: httpsUrl,
  tokenUrl: httpsUrl
});
const fakeSecret = fc.stringMatching(/^FAKE_CLIENT_SECRET_[A-Za-z0-9]{16}$/);

function envFor({ apiUrl, authorizeUrl, tokenUrl }, secret) {
  return {
    QUICK_API_URL: apiUrl,
    QUICK_CLIENT_ID: 'quick-client-id-for-openapi-property',
    COGNITO_DOMAIN_URL: 'https://fake-domain.example.com',
    OAUTH_AUTHORIZE_URL: authorizeUrl,
    OAUTH_TOKEN_URL: tokenUrl,
    QUICK_REDIRECT_URLS: '',
    QUICK_USER_POOL_ID: 'ap-southeast-1_FakePool',
    // Prove generation never copies an injected secret.
    QUICK_CLIENT_SECRET: secret
  };
}

function makeQuickSetup(urls, secret) {
  return createQuickSetup({
    env: envFor(urls, secret),
    describeUserPoolClient: async () => ({ UserPoolClient: { ClientSecret: secret } })
  });
}

function operationsOf(document) {
  const operations = [];
  for (const [path, pathItem] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      operations.push({ path, method, operationId: operation.operationId });
    }
  }
  return operations;
}

function hasSecretKey(value) {
  if (Array.isArray(value)) return value.some((entry) => hasSecretKey(entry));
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => /secret/i.test(key) || hasSecretKey(child));
}

function openApiEvent() {
  return {
    routeKey: 'GET /quick/openapi.json',
    requestContext: {
      authorizer: {
        jwt: {
          claims: {
            token_use: 'id',
            aud: WEB_CLIENT_ID,
            email: 'user@example.com',
            username: 'web-user'
          }
        }
      }
    }
  };
}

// Property 4: Website and CLI OpenAPI generation are identical and valid —
// Validates: Requirements 3.3, 3.4, 3.5, 3.6, 5.2
test('Property 4: website OpenAPI document is canonical, valid and secret-free', () => {
  fc.assert(fc.property(openApiUrls, fakeSecret, (urls, secret) => {
    const document = makeQuickSetup(urls, secret).getOpenApiDocument();
    const canonical = buildOpenApi(urls);
    const serialized = JSON.stringify(document);

    // Website generation is exactly the canonical CLI generator output.
    assert.deepEqual(document, canonical);

    // Existing Quick validator accepts every generated document.
    assert.deepEqual(validateQuickOpenApi(document), []);

    // Exactly the three ticket operations, with no setup/config/secret route.
    assert.deepEqual(operationsOf(document), OPERATIONS);
    assert.deepEqual([...new Set(operationsOf(document).map(({ operationId }) => operationId))], OPERATION_IDS);
    assert.deepEqual(Object.keys(document.paths), ['/tickets', '/tickets/{id}']);
    for (const { path, operationId } of operationsOf(document)) {
      assert.equal(/quick|setup|config|secret/i.test(path), false);
      assert.equal(/quick|setup|config|secret/i.test(operationId), false);
    }

    // No client secret value or secret-shaped property is present.
    assert.equal(hasSecretKey(document), false);
    assert.equal(serialized.includes(secret), false);
    assert.equal(serialized.includes('clientSecret'), false);
  }), runs);
});

test('Property 4: OpenAPI download is a named no-store JSON attachment of the canonical document', async () => {
  await fc.assert(fc.asyncProperty(openApiUrls, fakeSecret, async (urls, secret) => {
    const quickSetup = makeQuickSetup(urls, secret);
    const router = createRouter({
      tickets: new InMemoryTicketRepo(),
      counters: new InMemoryCounterRepo(),
      quickSetup,
      webClientId: WEB_CLIENT_ID
    });

    const response = await router.handle(openApiEvent());
    const expected = buildOpenApi(urls);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.headers, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="ticket-api.openapi.json"',
      'Cache-Control': 'no-store'
    });

    // The attachment body is exactly the validated canonical document.
    const body = JSON.parse(response.body);
    assert.deepEqual(body, expected);
    assert.deepEqual(validateQuickOpenApi(body), []);
    assert.equal(response.body.includes(secret), false);
    assert.equal(response.body.includes('clientSecret'), false);
    assert.equal(hasSecretKey(body), false);
  }), runs);
});