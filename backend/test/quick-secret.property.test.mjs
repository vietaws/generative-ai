import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { createQuickSetup } from '../src/quick-setup.mjs';

// Property 3: Secret pass-through and unavailable behavior are exact
// **Validates: Requirements 4.4, 6.1, 6.2**
//
// This file is independent and uses generated fake secrets only. Router-level
// 200/503, Cache-Control and response-body assertions are covered by task 2.5;
// here the module contract is exercised: an exact non-empty string or null.

const runs = { numRuns: 200 };
const env = Object.freeze({
  QUICK_USER_POOL_ID: 'ap-southeast-1_ExamplePool',
  QUICK_CLIENT_ID: 'example-quick-client-id'
});
const expectedDescribeInput = {
  UserPoolId: env.QUICK_USER_POOL_ID,
  ClientId: env.QUICK_CLIENT_ID
};

// Non-empty fake secrets, excluding the two sentinel strings the module treats
// as unavailable. Includes whitespace, markup-like text and Unicode so exact
// pass-through is checked without trimming or coercion.
const fakeSecret = fc.string({ minLength: 1, maxLength: 200 })
  .filter((value) => value !== 'None' && value !== 'null');

// Cognito values that must never become a returned secret.
const unavailableSecretValue = fc.oneof(
  fc.constant(undefined),
  fc.constant(''),
  fc.constant('None'),
  fc.constant('null'),
  fc.constant(null),
  fc.integer(),
  fc.boolean(),
  fc.object(),
  fc.array(fc.jsonValue())
);

// Missing/empty Cognito result shapes around the ClientSecret field.
const unavailableResult = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.constant({}),
  fc.constant({ UserPoolClient: undefined }),
  fc.constant({ UserPoolClient: null }),
  fc.constant({ UserPoolClient: {} })
);

function setupReturning(result, { environment = env, describe } = {}) {
  const calls = [];
  const describeUserPoolClient = describe ?? (async (input) => {
    calls.push(input);
    return typeof result === 'function' ? result() : result;
  });
  const service = createQuickSetup({ env: environment, describeUserPoolClient });
  return { service, calls };
}

test('Property 3: non-empty Cognito secrets pass through exactly', async () => {
  await fc.assert(fc.asyncProperty(fakeSecret, async (secret) => {
    const { service, calls } = setupReturning({ UserPoolClient: { ClientSecret: secret } });

    const result = await service.getClientSecret();

    assert.equal(result, secret);
    assert.equal(typeof result, 'string');
    assert.ok(result.length > 0);
    assert.deepEqual(calls, [expectedDescribeInput]);
  }), runs);
});

test('Property 3: missing, empty, None, null and non-string Cognito values yield null', async () => {
  await fc.assert(fc.asyncProperty(unavailableSecretValue, async (value) => {
    const { service } = setupReturning({ UserPoolClient: { ClientSecret: value } });

    const result = await service.getClientSecret();

    assert.equal(result, null);
    assert.equal(typeof result === 'string', false);
  }), runs);
});

test('Property 3: absent Cognito result shapes yield null', async () => {
  await fc.assert(fc.asyncProperty(unavailableResult, async (cognitoResult) => {
    const { service } = setupReturning(cognitoResult);

    assert.equal(await service.getClientSecret(), null);
  }), runs);
});

const secretCase = fakeSecret.map((secret) => ({
  cognitoResult: { UserPoolClient: { ClientSecret: secret } },
  expected: secret
}));
const unavailableCase = fc.oneof(
  unavailableSecretValue.map((value) => ({
    cognitoResult: { UserPoolClient: { ClientSecret: value } },
    expected: null
  })),
  unavailableResult.map((cognitoResult) => ({ cognitoResult, expected: null }))
);
const resultSequence = fc.array(fc.oneof(secretCase, unavailableCase), { minLength: 2, maxLength: 10 })
  .filter((cases) => cases.some(({ expected }) => expected !== null)
    && cases.some(({ expected }) => expected === null));

test('Property 3: repeated calls never return a cached or stale secret', async () => {
  await fc.assert(fc.asyncProperty(resultSequence, async (cases) => {
    let currentResult;
    const { service, calls } = setupReturning(() => currentResult);

    for (const { cognitoResult, expected } of cases) {
      currentResult = cognitoResult;
      assert.equal(await service.getClientSecret(), expected);
    }
    assert.deepEqual(calls, cases.map(() => expectedDescribeInput));
  }), runs);
});

test('Property 3: Cognito failures yield null without throwing', async () => {
  await fc.assert(fc.asyncProperty(fc.string({ maxLength: 100 }), async (detail) => {
    const { service } = setupReturning(undefined, {
      describe: async () => {
        throw new Error(`fake Cognito failure: ${detail}`);
      }
    });

    assert.equal(await service.getClientSecret(), null);
  }), runs);
});

test('Property 3: missing Cognito configuration or client yields null without a call', async () => {
  const incompleteEnv = fc.oneof(
    fc.constant({}),
    fc.constant({ QUICK_USER_POOL_ID: env.QUICK_USER_POOL_ID }),
    fc.constant({ QUICK_CLIENT_ID: env.QUICK_CLIENT_ID }),
    fc.constant({ QUICK_USER_POOL_ID: '', QUICK_CLIENT_ID: '' }),
    fc.constant({ QUICK_USER_POOL_ID: 'ap-southeast-1_ExamplePool', QUICK_CLIENT_ID: '' })
  );

  await fc.assert(fc.asyncProperty(incompleteEnv, fakeSecret, async (environment, secret) => {
    let calls = 0;
    const { service } = setupReturning(undefined, {
      environment,
      describe: async () => {
        calls += 1;
        return { UserPoolClient: { ClientSecret: secret } };
      }
    });

    assert.equal(await service.getClientSecret(), null);
    assert.equal(calls, 0);
  }), runs);

  const withoutDescribe = createQuickSetup({ env });
  assert.equal(await withoutDescribe.getClientSecret(), null);
});