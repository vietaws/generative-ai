import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOpenApi } from '../../quick/lib/openapi.mjs';
import { validateQuickOpenApi } from '../../quick/lib/openapi-rules.mjs';
import {
  ConfigurationError,
  createQuickSetup,
  isWebSession,
  readQuickConfig
} from '../src/quick-setup.mjs';

// Required unit tests for task 1.5. These use fake environment and Cognito
// objects only and do not import the optional property test files.
// Validates: Requirements 2.1, 2.4, 4.3, 4.4, 4.9, 5.1, 6.1, 6.2, 6.6.

const WEB_CLIENT_ID = 'web-client-id-for-unit-test';
const QUICK_CLIENT_ID = 'quick-client-id-for-unit-test';
const USER_POOL_ID = 'ap-southeast-1_UnitTestPool';
const PLACEHOLDER_REDIRECT = 'https://localhost/quick-placeholder';
const REAL_REDIRECTS = Object.freeze([
  'https://quick-account-1.example.com/oauth/callback',
  'https://quick-account-2.example.com/oauth/callback'
]);

function validEnv(overrides = {}) {
  return {
    QUICK_API_URL: 'https://api.example.com',
    QUICK_CLIENT_ID,
    COGNITO_DOMAIN_URL: 'https://tickets.auth.ap-southeast-1.amazoncognito.com',
    OAUTH_AUTHORIZE_URL: 'https://tickets.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
    OAUTH_TOKEN_URL: 'https://tickets.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
    QUICK_REDIRECT_URLS: PLACEHOLDER_REDIRECT,
    QUICK_USER_POOL_ID: USER_POOL_ID,
    ...overrides
  };
}

function fakeCognito(result) {
  const calls = [];
  const describeUserPoolClient = async (input) => {
    calls.push(input);
    if (result instanceof Error) throw result;
    return typeof result === 'function' ? result() : result;
  };
  return { calls, describeUserPoolClient };
}

function expectConfigurationError(fn, messagePattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof ConfigurationError);
    assert.equal(error.name, 'ConfigurationError');
    assert.equal(error.code, 'CONFIGURATION_ERROR');
    if (messagePattern !== undefined) {
      assert.match(error.message, messagePattern);
    }
    return true;
  });
}

// Requirements 2.1, 6.6: every required non-secret value must come from the
// deployment environment; missing or blank values never fall back to defaults.
test('readQuickConfig requires every non-secret environment value', () => {
  const requiredNames = [
    'QUICK_API_URL',
    'QUICK_CLIENT_ID',
    'COGNITO_DOMAIN_URL',
    'OAUTH_AUTHORIZE_URL',
    'OAUTH_TOKEN_URL',
    'QUICK_REDIRECT_URLS'
  ];

  for (const name of requiredNames) {
    const env = validEnv();
    delete env[name];
    expectConfigurationError(() => readQuickConfig(env), new RegExp(name));
  }

  expectConfigurationError(() => readQuickConfig(), /QUICK_CLIENT_ID/);
  expectConfigurationError(
    () => readQuickConfig(validEnv({ QUICK_CLIENT_ID: '   ' })),
    /QUICK_CLIENT_ID/
  );
  expectConfigurationError(
    () => readQuickConfig(validEnv({ QUICK_API_URL: '   ' })),
    /QUICK_API_URL/
  );
  expectConfigurationError(
    () => readQuickConfig(validEnv({ QUICK_CLIENT_ID: 42 })),
    /QUICK_CLIENT_ID/
  );
});

test('readQuickConfig rejects malformed, non-HTTPS and empty-entry URLs', () => {
  const urlNames = [
    'QUICK_API_URL',
    'COGNITO_DOMAIN_URL',
    'OAUTH_AUTHORIZE_URL',
    'OAUTH_TOKEN_URL'
  ];

  for (const name of urlNames) {
    for (const value of ['not-a-url', 'http://api.example.com', 'ftp://example.com/spec', 'https://']) {
      expectConfigurationError(
        () => readQuickConfig(validEnv({ [name]: value })),
        new RegExp(`${name} must be a valid HTTPS URL`)
      );
    }
  }

  for (const redirectValue of [
    'https://quick.example.com/callback,not-a-url',
    'http://quick.example.com/callback',
    'https://quick.example.com/callback,,https://other.example.com/callback',
    '   ',
    42
  ]) {
    expectConfigurationError(
      () => readQuickConfig(validEnv({ QUICK_REDIRECT_URLS: redirectValue })),
      /QUICK_REDIRECT_URLS/
    );
  }
});

// Requirements 2.4, 6.6: placeholder and real redirects are returned exactly
// as registered, in order; an empty list is valid.
test('readQuickConfig preserves placeholder and real redirect lists in order', () => {
  const placeholderOnly = readQuickConfig(validEnv());
  assert.deepEqual(placeholderOnly.redirectUrls, [PLACEHOLDER_REDIRECT]);

  const ordered = [REAL_REDIRECTS[1], PLACEHOLDER_REDIRECT, REAL_REDIRECTS[0]];
  const mixed = readQuickConfig(validEnv({
    QUICK_REDIRECT_URLS: ordered.join(', ')
  }));
  assert.deepEqual(mixed.redirectUrls, ordered);

  const realOnly = readQuickConfig(validEnv({
    QUICK_REDIRECT_URLS: REAL_REDIRECTS.join(',')
  }));
  assert.deepEqual(realOnly.redirectUrls, REAL_REDIRECTS);

  const empty = readQuickConfig(validEnv({ QUICK_REDIRECT_URLS: '' }));
  assert.deepEqual(empty.redirectUrls, []);
});

// Requirements 2.1, 2.4, 5.5, 6.6: the public configuration has exactly the
// six non-secret fields, does not copy secret variables and never calls Cognito.
test('getPublicConfig returns exactly six non-secret fields without calling Cognito', () => {
  const env = validEnv({
    QUICK_REDIRECT_URLS: REAL_REDIRECTS.join(','),
    // Poison the environment to prove non-contract secret values are not copied.
    QUICK_CLIENT_SECRET: 'fake-environment-secret-that-must-not-leak'
  });
  const cognito = fakeCognito({ UserPoolClient: { ClientSecret: 'fake-cognito-secret' } });
  const service = createQuickSetup({ env, describeUserPoolClient: cognito.describeUserPoolClient });

  const config = service.getPublicConfig();

  assert.deepEqual(config, {
    baseUrl: env.QUICK_API_URL,
    clientId: QUICK_CLIENT_ID,
    domainUrl: env.COGNITO_DOMAIN_URL,
    authorizationUrl: env.OAUTH_AUTHORIZE_URL,
    tokenUrl: env.OAUTH_TOKEN_URL,
    redirectUrls: [...REAL_REDIRECTS]
  });
  assert.deepEqual(Object.keys(config).sort(), [
    'authorizationUrl',
    'baseUrl',
    'clientId',
    'domainUrl',
    'redirectUrls',
    'tokenUrl'
  ]);
  assert.equal(Object.hasOwn(config, 'clientSecret'), false);
  assert.equal(Object.keys(config).some((key) => /secret/i.test(key)), false);

  const serialized = JSON.stringify(config);
  assert.equal(serialized.includes('fake-environment-secret-that-must-not-leak'), false);
  assert.equal(serialized.includes('fake-cognito-secret'), false);
  assert.equal(serialized.includes('clientSecret'), false);
  assert.deepEqual(cognito.calls, []);
});

// Requirements 4.3, 4.9, 5.1: only an ID token whose audience is the exact
// Web_Client ID is a Web_Session. Groups and roles are not consulted.
test('isWebSession accepts a Web ID token and rejects Quick tokens', () => {
  const webIdClaims = {
    token_use: 'id',
    aud: WEB_CLIENT_ID,
    client_id: WEB_CLIENT_ID,
    email: 'web-user@example.com'
  };

  assert.equal(isWebSession(webIdClaims, WEB_CLIENT_ID), true);
  assert.equal(isWebSession({ ...webIdClaims, 'cognito:groups': [] }, WEB_CLIENT_ID), true);
  assert.equal(isWebSession({
    ...webIdClaims,
    'cognito:groups': ['admin'],
    roles: ['admin']
  }, WEB_CLIENT_ID), true);

  const quickIdClaims = {
    token_use: 'id',
    aud: QUICK_CLIENT_ID,
    client_id: QUICK_CLIENT_ID,
    email: 'quick-user@example.com',
    'cognito:groups': ['admin']
  };
  assert.equal(isWebSession(quickIdClaims, WEB_CLIENT_ID), false);

  const quickAccessClaims = {
    token_use: 'access',
    aud: QUICK_CLIENT_ID,
    client_id: QUICK_CLIENT_ID,
    username: 'quick-user'
  };
  assert.equal(isWebSession(quickAccessClaims, WEB_CLIENT_ID), false);

  const webAccessClaims = {
    token_use: 'access',
    aud: WEB_CLIENT_ID,
    client_id: WEB_CLIENT_ID,
    username: 'web-user'
  };
  assert.equal(isWebSession(webAccessClaims, WEB_CLIENT_ID), false);
});

// Requirement 4.3: client_id is not an aud substitute and matching is exact.
test('isWebSession does not use client_id as an audience substitute', () => {
  assert.equal(isWebSession({
    token_use: 'id',
    client_id: WEB_CLIENT_ID,
    email: 'web-user@example.com'
  }, WEB_CLIENT_ID), false);
  assert.equal(isWebSession({
    token_use: 'id',
    aud: 'a-different-client',
    client_id: WEB_CLIENT_ID
  }, WEB_CLIENT_ID), false);
  assert.equal(isWebSession({
    token_use: 'id',
    aud: [WEB_CLIENT_ID]
  }, WEB_CLIENT_ID), false);
  assert.equal(isWebSession({
    token_use: 'ID',
    aud: WEB_CLIENT_ID
  }, WEB_CLIENT_ID), false);
  assert.equal(isWebSession({ token_use: 'id', aud: WEB_CLIENT_ID }, ''), false);
  assert.equal(isWebSession(undefined, WEB_CLIENT_ID), false);
  assert.equal(isWebSession(null, WEB_CLIENT_ID), false);
});

// Requirements 4.4, 6.1: a usable Cognito secret is returned byte-for-byte.
test('getClientSecret passes the exact non-empty Cognito secret through', async () => {
  const secret = '  fake-secret-µ-<value>&"  ';
  const cognito = fakeCognito({ UserPoolClient: { ClientSecret: secret } });
  const service = createQuickSetup({
    env: validEnv(),
    describeUserPoolClient: cognito.describeUserPoolClient
  });

  assert.equal(await service.getClientSecret(), secret);
  assert.deepEqual(cognito.calls, [{
    UserPoolId: USER_POOL_ID,
    ClientId: QUICK_CLIENT_ID
  }]);
});

// Requirements 4.4, 6.2: missing, empty, None and null values are unavailable,
// never placeholders or empty strings.
test('getClientSecret returns null for missing, empty, None and null secrets', async () => {
  const unavailableResults = [
    undefined,
    null,
    {},
    { UserPoolClient: undefined },
    { UserPoolClient: null },
    { UserPoolClient: {} },
    { UserPoolClient: { ClientSecret: undefined } },
    { UserPoolClient: { ClientSecret: '' } },
    { UserPoolClient: { ClientSecret: 'None' } },
    { UserPoolClient: { ClientSecret: 'null' } },
    { UserPoolClient: { ClientSecret: null } }
  ];

  for (const result of unavailableResults) {
    const cognito = fakeCognito(result);
    const service = createQuickSetup({
      env: validEnv(),
      describeUserPoolClient: cognito.describeUserPoolClient
    });
    assert.equal(await service.getClientSecret(), null, JSON.stringify(result));
  }
});

// Requirement 6.2: a Cognito failure or later rotation never returns a stale value.
test('getClientSecret returns null on Cognito failure and never caches a secret', async () => {
  const failing = fakeCognito(new Error('fake AccessDeniedException'));
  const failingService = createQuickSetup({
    env: validEnv(),
    describeUserPoolClient: failing.describeUserPoolClient
  });
  assert.equal(await failingService.getClientSecret(), null);

  const results = [
    { UserPoolClient: { ClientSecret: 'first-fake-secret' } },
    { UserPoolClient: {} },
    { UserPoolClient: { ClientSecret: 'second-fake-secret' } }
  ];
  const cognito = fakeCognito(() => results.shift());
  const service = createQuickSetup({
    env: validEnv(),
    describeUserPoolClient: cognito.describeUserPoolClient
  });

  assert.equal(await service.getClientSecret(), 'first-fake-secret');
  assert.equal(await service.getClientSecret(), null);
  assert.equal(await service.getClientSecret(), 'second-fake-secret');
  assert.equal(cognito.calls.length, 3);
});

test('getClientSecret returns null without calling Cognito when its configuration is missing', async () => {
  const environments = [
    validEnv({ QUICK_USER_POOL_ID: '' }),
    validEnv({ QUICK_CLIENT_ID: '' }),
    { QUICK_CLIENT_ID },
    {}
  ];

  for (const env of environments) {
    const cognito = fakeCognito({ UserPoolClient: { ClientSecret: 'unused-fake-secret' } });
    const service = createQuickSetup({
      env,
      describeUserPoolClient: cognito.describeUserPoolClient
    });
    assert.equal(await service.getClientSecret(), null);
    assert.deepEqual(cognito.calls, []);
  }

  assert.equal(await createQuickSetup({ env: validEnv() }).getClientSecret(), null);
});

// Requirements 2.1, 5.1: the website document is generated by the canonical
// quick/lib generator and contains only the three ticket operations.
test('getOpenApiDocument uses the canonical generator and passes the validator', () => {
  const env = validEnv({ QUICK_REDIRECT_URLS: REAL_REDIRECTS.join(',') });
  const service = createQuickSetup({ env });

  const document = service.getOpenApiDocument();

  assert.deepEqual(document, buildOpenApi({
    apiUrl: env.QUICK_API_URL,
    authorizeUrl: env.OAUTH_AUTHORIZE_URL,
    tokenUrl: env.OAUTH_TOKEN_URL
  }));
  assert.deepEqual(validateQuickOpenApi(document), []);

  const operationIds = Object.values(document.paths)
    .flatMap((pathItem) => Object.values(pathItem))
    .map((operation) => operation.operationId)
    .sort();
  assert.deepEqual(operationIds, ['getTicket', 'listTickets', 'updateTicket']);
  assert.equal(Object.keys(document.paths).some((path) => path.startsWith('/quick')), false);
  assert.equal(JSON.stringify(document).includes('clientSecret'), false);
});

// Requirements 2.1, 4.4: a generated document that fails the canonical
// validator is rejected and no document is returned.
test('getOpenApiDocument rejects an invalid document without returning it', () => {
  // The only environment-controlled validator failure is the serialized size
  // limit; build the same oversized document the canonical generator produces.
  const oversizedUrl = `https://api.example.com/${'a'.repeat(1_100_000)}`;
  const env = validEnv({ QUICK_API_URL: oversizedUrl });
  const service = createQuickSetup({ env });

  const canonicalDocument = buildOpenApi({
    apiUrl: oversizedUrl,
    authorizeUrl: env.OAUTH_AUTHORIZE_URL,
    tokenUrl: env.OAUTH_TOKEN_URL
  });
  assert.ok(validateQuickOpenApi(canonicalDocument).length > 0);

  let returned = false;
  assert.throws(() => {
    service.getOpenApiDocument();
    returned = true;
  }, (error) => {
    assert.ok(error instanceof ConfigurationError);
    assert.equal(error.code, 'CONFIGURATION_ERROR');
    assert.match(error.message, /failed validation/);
    return true;
  });
  assert.equal(returned, false);
});

// Requirement 6.6: secret rotation, deletion or a Cognito permission failure
// does not change any non-secret configuration value or OpenAPI availability.
test('non-secret configuration remains available when Cognito or secret retrieval fails', async () => {
  const env = validEnv({
    QUICK_REDIRECT_URLS: [PLACEHOLDER_REDIRECT, ...REAL_REDIRECTS].join(',')
  });
  const baseline = createQuickSetup({ env }).getPublicConfig();

  const cognitoStates = [
    fakeCognito(new Error('fake AccessDeniedException')),
    fakeCognito({}),
    fakeCognito({ UserPoolClient: { ClientSecret: 'None' } })
  ];

  for (const cognito of cognitoStates) {
    const service = createQuickSetup({
      env,
      describeUserPoolClient: cognito.describeUserPoolClient
    });

    assert.deepEqual(service.getPublicConfig(), baseline);
    assert.deepEqual(validateQuickOpenApi(service.getOpenApiDocument()), []);
    assert.equal(await service.getClientSecret(), null);
    assert.deepEqual(service.getPublicConfig(), baseline);
  }
});

test('public configuration and OpenAPI remain available without Cognito secret configuration', async () => {
  const env = validEnv();
  delete env.QUICK_USER_POOL_ID;
  const service = createQuickSetup({ env });

  assert.deepEqual(service.getPublicConfig(), {
    baseUrl: env.QUICK_API_URL,
    clientId: QUICK_CLIENT_ID,
    domainUrl: env.COGNITO_DOMAIN_URL,
    authorizationUrl: env.OAUTH_AUTHORIZE_URL,
    tokenUrl: env.OAUTH_TOKEN_URL,
    redirectUrls: [PLACEHOLDER_REDIRECT]
  });
  assert.deepEqual(validateQuickOpenApi(service.getOpenApiDocument()), []);
  assert.equal(await service.getClientSecret(), null);
});