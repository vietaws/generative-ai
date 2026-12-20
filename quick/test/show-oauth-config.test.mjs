import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const SCRIPT_PATH = fileURLToPath(new URL('../scripts/show-oauth-config.sh', import.meta.url));
const USER_POOL_ID = 'ap-southeast-1_Example123';
const CLIENT_ID = 'quick-client-id';
const ORIGINAL_SECRET = 'fake-original-secret-not-a-real-secret';
const ROTATED_SECRET = 'fake-rotated-secret-not-a-real-secret';
const DOMAIN_URL = 'https://tickets.auth.ap-southeast-1.amazoncognito.com';
const AUTHORIZE_URL = `${DOMAIN_URL}/oauth2/authorize`;
const TOKEN_URL = `${DOMAIN_URL}/oauth2/token`;
const REDIRECT_URL = 'https://quick.example.com/oauth/callback';
const CONFIG_OUTPUT = `Client ID: ${CLIENT_ID}
Domain URL: ${DOMAIN_URL}
Authorization URL: ${AUTHORIZE_URL}
Token URL: ${TOKEN_URL}
Redirect URLs: ${REDIRECT_URL}
`;

const AWS_MOCK = `#!/usr/bin/env bash
set -u
printf '%s %s\n' "\${1:-}" "\${2:-}" >> "\${MOCK_AWS_CALLS:?}"
service="\${1:-}"
operation="\${2:-}"
if [[ "$service" == 'cloudformation' && "$operation" == 'describe-stacks' ]]; then
  query=''
  while (($# > 0)); do
    case "$1" in
      --query) query="$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  case "$query" in
    *OutputKey==\\'UserPoolId\\'*) printf '%s\n' "\${MOCK_USER_POOL_ID:?}" ;;
    *OutputKey==\\'QuickClientId\\'*) printf '%s\n' "\${MOCK_CLIENT_ID:?}" ;;
    *OutputKey==\\'CognitoDomainUrl\\'*) printf '%s\n' "\${MOCK_DOMAIN_URL:?}" ;;
    *OutputKey==\\'OAuthAuthorizeUrl\\'*) printf '%s\n' "\${MOCK_AUTHORIZE_URL:?}" ;;
    *OutputKey==\\'OAuthTokenUrl\\'*) printf '%s\n' "\${MOCK_TOKEN_URL:?}" ;;
    *OutputKey==\\'QuickRedirectUrls\\'*) printf '%s\n' "\${MOCK_REDIRECT_URL:?}" ;;
    *) printf 'unexpected stack output query: %s\n' "$query" >&2; exit 64 ;;
  esac
elif [[ "$service" == 'cognito-idp' && "$operation" == 'describe-user-pool-client' ]]; then
  case "\${MOCK_SECRET_MODE:-original}" in
    original) printf '%s\n' "\${MOCK_CLIENT_SECRET:?}" ;;
    missing) printf 'None\n' ;;
    failure) printf 'mock describe-user-pool-client failure\n' >&2; exit 255 ;;
    *) printf 'unknown mock secret mode\n' >&2; exit 65 ;;
  esac
else
  printf 'unexpected aws invocation: %s %s\n' "$service" "$operation" >&2
  exit 66
fi
`;

function makeFixture(t, secretMode = 'original') {
  const root = mkdtempSync(join(tmpdir(), 'show-oauth-config-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);

  const awsCalls = join(root, 'aws.calls');
  const awsPath = join(bin, 'aws');
  writeFileSync(awsPath, AWS_MOCK);
  chmodSync(awsPath, 0o755);

  const env = {
    ...process.env,
    AWS_EC2_METADATA_DISABLED: 'true',
    HOME: root,
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    MOCK_AWS_CALLS: awsCalls,
    MOCK_SECRET_MODE: secretMode,
    MOCK_CLIENT_SECRET: ORIGINAL_SECRET,
    MOCK_USER_POOL_ID: USER_POOL_ID,
    MOCK_CLIENT_ID: CLIENT_ID,
    MOCK_DOMAIN_URL: DOMAIN_URL,
    MOCK_AUTHORIZE_URL: AUTHORIZE_URL,
    MOCK_TOKEN_URL: TOKEN_URL,
    MOCK_REDIRECT_URL: REDIRECT_URL
  };
  return { root, env, awsCalls };
}

function runScript(fixture, args = [], { input = '', xtrace = false } = {}) {
  const bashArgs = xtrace ? ['-x', SCRIPT_PATH] : [SCRIPT_PATH];
  bashArgs.push(...args);
  const result = spawnSync('/bin/bash', bashArgs, {
    cwd: fixture.root,
    env: fixture.env,
    input,
    encoding: 'utf8',
    timeout: 10_000
  });
  assert.equal(result.error, undefined);
  return result;
}

function findExecutable(name) {
  for (const directory of (process.env.PATH ?? '').split(':')) {
    const candidate = join(directory, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

// expect allocates a real pty, so the script can distinguish an interactive
// terminal from piped stdin. The rotated secret is passed to expect in its
// environment, never on a command line, and is sent only after the hidden
// prompt appears. A fixed sleep would race the prompt: if the secret reaches
// the pty before `read -s` disables echo, the line discipline echoes it.
const EXPECT_RUNNER = `
set timeout 10
set arguments [list $env(SHOW_OAUTH_SCRIPT_PATH)]
if {$env(SHOW_OAUTH_XTRACE) eq "true"} {
  set arguments [linsert $arguments 0 -x]
}
foreach argument $env(SHOW_OAUTH_EXTRA_ARGS) {
  lappend arguments $argument
}
spawn -noecho /bin/bash {*}$arguments
if {$env(SHOW_OAUTH_WAIT_FOR_PROMPT) eq "true"} {
  expect {
    -exact "Enter the active Quick client secret from the secure rotation record (input hidden): " {
      send -- "$env(SHOW_OAUTH_SECRET)\\r"
    }
    timeout { exit 90 }
    eof { exit 91 }
  }
}
expect {
  eof {}
  timeout { exit 92 }
}
set wait_result [wait]
exit [lindex $wait_result 3]
`;

function runInPty(fixture, { args = [], secret = null, xtrace = false } = {}) {
  const expectPath = findExecutable('expect');
  assert.ok(expectPath, 'the expect command is required for the PTY check');

  const result = spawnSync(expectPath, ['-c', EXPECT_RUNNER], {
    cwd: fixture.root,
    env: {
      ...fixture.env,
      SHOW_OAUTH_SCRIPT_PATH: SCRIPT_PATH,
      SHOW_OAUTH_EXTRA_ARGS: args.join(' '),
      SHOW_OAUTH_SECRET: secret === null ? '' : secret,
      SHOW_OAUTH_WAIT_FOR_PROMPT: secret === null ? 'false' : 'true',
      SHOW_OAUTH_XTRACE: xtrace ? 'true' : 'false'
    },
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 1024 * 1024
  });
  assert.equal(result.error, undefined, result.error?.message);
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    output: result.stdout + result.stderr
  };
}

function readAwsCalls(fixture) {
  if (!existsSync(fixture.awsCalls)) return '';
  return readFileSync(fixture.awsCalls, 'utf8');
}

function assertNoSecretInFixtureFiles(directory, secret) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      assertNoSecretInFixtureFiles(path, secret);
    } else if (entry.isFile()) {
      assert.equal(
        readFileSync(path, 'utf8').includes(secret),
        false,
        `secret was written to ${path}`
      );
    }
  }
}

function countOccurrences(value, substring) {
  return value.split(substring).length - 1;
}

// Validates: Requirements 8.3, 5.7
test('show-oauth-config preserves the original-secret output and never traces it', (t) => {
  const fixture = makeFixture(t);
  const result = runScript(fixture, ['--show-secret'], { xtrace: true });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, `${CONFIG_OUTPUT}Client secret: ${ORIGINAL_SECRET}\n`);
  assert.equal(result.stderr.includes(ORIGINAL_SECRET), false, result.stderr);
  assert.match(readAwsCalls(fixture), /cognito-idp describe-user-pool-client/u);
  assertNoSecretInFixtureFiles(fixture.root, ORIGINAL_SECRET);
});

// Validates: Requirements 8.3, 5.7
test('show-oauth-config reads a rotated secret from a hidden PTY prompt without disk or xtrace leakage', (t) => {
  const fixture = makeFixture(t, 'missing');
  const result = runInPty(fixture, {
    args: ['--show-secret'],
    secret: ROTATED_SECRET,
    xtrace: true
  });

  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Cognito does not expose rotated secret values/u);
  assert.match(result.output, /secure rotation record/u);
  assert.match(result.output, /input hidden/u);
  assert.match(result.output, /Client secret: fake-rotated-secret-not-a-real-secret/u);
  assert.equal(countOccurrences(result.output, ROTATED_SECRET), 1, result.output);
  assertNoSecretInFixtureFiles(fixture.root, ROTATED_SECRET);
});

// Validates: Requirements 8.3, 5.7
test('show-oauth-config fails clearly without reading input in a non-interactive session', async (t) => {
  for (const mode of ['missing', 'failure']) {
    await t.test(mode, (subtest) => {
      const fixture = makeFixture(subtest, mode);
      const result = runScript(fixture, ['--show-secret'], { input: `${ROTATED_SECRET}\n` });

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Cognito does not expose rotated secret values/u);
      assert.match(result.stderr, /secure rotation record/u);
      assert.match(result.stderr, /non-interactive/u);
      assert.doesNotMatch(result.stderr, /input hidden/u);
      assert.equal(result.stdout.includes(ROTATED_SECRET), false);
      assert.equal(result.stderr.includes(ROTATED_SECRET), false);
    });
  }
});

// Validates: Requirements 8.3, 5.7
test('show-oauth-config does not retrieve or prompt for a secret without --show-secret', (t) => {
  const fixture = makeFixture(t, 'missing');
  const result = runInPty(fixture, { secret: null });

  assert.equal(result.status, 0, result.output);
  assert.equal(result.output.replaceAll('\r\n', '\n'), CONFIG_OUTPUT);
  assert.doesNotMatch(result.output, /input hidden|Client secret:/u);
  const awsCalls = readAwsCalls(fixture);
  assert.doesNotMatch(awsCalls, /describe-user-pool-client/u);
  assert.doesNotMatch(awsCalls, /cognito-idp/u);
});

// Validates: Requirements 8.3, 5.7
test('show-oauth-config rejects a secret passed as a command-line argument without echoing it', (t) => {
  const fixture = makeFixture(t);
  const result = runScript(fixture, ['--show-secret', ROTATED_SECRET]);

  assert.notEqual(result.status, 0);
  assert.equal(result.stderr.includes(ROTATED_SECRET), false);
  assert.equal(result.stdout.includes(ROTATED_SECRET), false);
  assert.equal(existsSync(fixture.awsCalls), false);
});
