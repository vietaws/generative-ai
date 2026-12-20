import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const SCRIPT_PATH = fileURLToPath(new URL('../scripts/oauth-check.sh', import.meta.url));
const USER_POOL_ID = 'ap-southeast-1_Example123';
const CLIENT_ID = 'quick-client-id';
const CLIENT_SECRET = 'fake-client-secret-not-a-real-secret';
const ROTATED_CLIENT_SECRET = 'fake-rotated-secret-not-a-real-secret';
const AUTH_CODE = 'code +&=?';
const ACCESS_TOKEN = 'fake.access-token_123';
const API_URL = 'https://api.example.com/prod';
const AUTHORIZATION_ENDPOINT = 'https://tickets.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize';
const TOKEN_ENDPOINT = 'https://tickets.auth.ap-southeast-1.amazoncognito.com/oauth2/token';
const FIRST_REDIRECT = 'https://quick.example.com/callback?tenant=a&mode=oauth';
const SECOND_REDIRECT = 'https://other.example.com/callback';
const REDIRECT_URLS = `${FIRST_REDIRECT},${SECOND_REDIRECT}`;
const EXPECTED_REDIRECT_URI = 'https%3A%2F%2Fquick.example.com%2Fcallback%3Ftenant%3Da%26mode%3Doauth';
const EXPECTED_FORM = `grant_type=authorization_code&code=code%20%2B%26%3D%3F&redirect_uri=${EXPECTED_REDIRECT_URI}`;

const AWS_MOCK = `#!/usr/bin/env bash
set -u
service="\${1:-}"
operation="\${2:-}"
query=''
while (($# > 0)); do
  case "$1" in
    --query) query="$2"; shift 2 ;;
    *) shift ;;
  esac
done
if [[ "$service" == 'cloudformation' && "$operation" == 'describe-stacks' ]]; then
  printf 'describe-stacks\n' >> "\${MOCK_DIR}/aws.calls"
  key=''
  if [[ "$query" =~ OutputKey==\\'([^\\']+)\\' ]]; then
    key="\${BASH_REMATCH[1]}"
  fi
  case "$key" in
    UserPoolId) printf '%s\\n' "\${MOCK_USER_POOL_ID:-}" ;;
    QuickClientId) printf '%s\\n' "\${MOCK_CLIENT_ID:-}" ;;
    ApiUrl) printf '%s\\n' "\${MOCK_API_URL:-}" ;;
    OAuthAuthorizeUrl) printf '%s\\n' "\${MOCK_AUTHORIZATION_ENDPOINT:-}" ;;
    OAuthTokenUrl) printf '%s\\n' "\${MOCK_TOKEN_ENDPOINT:-}" ;;
    QuickRedirectUrls) printf '%s\\n' "\${MOCK_REDIRECT_URLS:-}" ;;
    *) printf 'unexpected output key: %s\\n' "$key" >&2; exit 64 ;;
  esac
elif [[ "$service" == 'cognito-idp' && "$operation" == 'describe-user-pool-client' ]]; then
  printf 'describe-user-pool-client\n' >> "\${MOCK_DIR}/aws.calls"
  if [[ "\${MOCK_SECRET_FAIL:-false}" == 'true' ]]; then
    printf 'mock secret failure\\n' >&2
    exit 255
  fi
  printf '%s\\n' "\${MOCK_CLIENT_SECRET:-}"
else
  printf 'unexpected aws invocation: %s %s\\n' "$service" "$operation" >&2
  exit 64
fi
`;

const CURL_MOCK = `#!/usr/bin/env bash
set -u
method='GET'
url=''
output_file=''
write_out=''
request_body=''
basic_credentials=''
headers=()
while (($# > 0)); do
  case "$1" in
    --request) method="$2"; shift 2 ;;
    --output) output_file="$2"; shift 2 ;;
    --write-out) write_out="$2"; shift 2 ;;
    --header) headers+=("$2"); shift 2 ;;
    --user) basic_credentials="$2"; shift 2 ;;
    --data-binary)
      if [[ "$2" == '@-' ]]; then
        request_body="$(cat)"
      else
        request_body="$2"
      fi
      shift 2
      ;;
    --disable|--silent|--show-error) shift ;;
    --*) printf 'unexpected curl option: %s\\n' "$1" >&2; exit 64 ;;
    *) url="$1"; shift ;;
  esac
done

[[ "$write_out" == *'%\{http_code\}'* ]] || {
  printf 'missing HTTP status write-out\\n' >&2
  exit 64
}

if [[ "\${MOCK_CURL_FAIL_TARGET:-}" == 'token' && "$url" == "\${MOCK_TOKEN_ENDPOINT}" ]]; then
  exit 7
fi
if [[ "\${MOCK_CURL_FAIL_TARGET:-}" == 'api' && "$url" == "\${MOCK_API_URL}/tickets?limit=1" ]]; then
  exit 7
fi

if [[ "$url" == "\${MOCK_TOKEN_ENDPOINT}" ]]; then
  [[ "$method" == 'POST' ]] || exit 65
  expected_basic_secret="\${MOCK_EXPECTED_CLIENT_SECRET:-\${MOCK_CLIENT_SECRET}}"
  [[ "$basic_credentials" == "\${MOCK_CLIENT_ID}:\${expected_basic_secret}" ]] || exit 66
  [[ "$request_body" == "\${MOCK_EXPECTED_FORM}" ]] || exit 67
  [[ "$output_file" == '' ]] || exit 68
  content_type_ok=false
  for header in "\${headers[@]}"; do
    [[ "$header" == 'Content-Type: application/x-www-form-urlencoded' ]] && content_type_ok=true
  done
  [[ "$content_type_ok" == true ]] || exit 69
  printf 'validated\\n' > "\${MOCK_DIR}/token-request.ok"
  printf '%s\\n%s' "\${MOCK_TOKEN_RESPONSE}" "\${MOCK_TOKEN_STATUS}"
elif [[ "$url" == "\${MOCK_API_URL}/tickets?limit=1" ]]; then
  [[ "$method" == 'GET' ]] || exit 70
  [[ "$output_file" == '/dev/null' ]] || exit 71
  bearer_ok=false
  for header in "\${headers[@]}"; do
    [[ "$header" == "Authorization: Bearer \${MOCK_ACCESS_TOKEN}" ]] && bearer_ok=true
  done
  [[ "$bearer_ok" == true ]] || exit 72
  printf 'validated\\n' > "\${MOCK_DIR}/api-request.ok"
  printf '%s' "\${MOCK_API_STATUS}"
else
  printf 'unexpected curl URL: %s\\n' "$url" >&2
  exit 73
fi
`;

function findExecutable(name) {
  for (const directory of (process.env.PATH || '').split(':')) {
    const candidate = join(directory, name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not locate ${name}`);
}

function findOptionalExecutable(name) {
  try {
    return findExecutable(name);
  } catch {
    return null;
  }
}

function makeFixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'oauth-check-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const binDir = join(root, 'bin');
  const mockDir = join(root, 'mock');
  const tmpDir = join(root, 'tmp');
  mkdirSync(binDir);
  mkdirSync(mockDir);
  mkdirSync(tmpDir);

  const awsPath = join(binDir, 'aws');
  const curlPath = join(binDir, 'curl');
  writeFileSync(awsPath, AWS_MOCK);
  writeFileSync(curlPath, CURL_MOCK);
  chmodSync(awsPath, 0o755);
  chmodSync(curlPath, 0o755);

  const env = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH}`,
    TMPDIR: tmpDir,
    MOCK_DIR: mockDir,
    MOCK_USER_POOL_ID: USER_POOL_ID,
    MOCK_CLIENT_ID: CLIENT_ID,
    MOCK_CLIENT_SECRET: CLIENT_SECRET,
    MOCK_EXPECTED_CLIENT_SECRET: CLIENT_SECRET,
    MOCK_API_URL: API_URL,
    MOCK_AUTHORIZATION_ENDPOINT: AUTHORIZATION_ENDPOINT,
    MOCK_TOKEN_ENDPOINT: TOKEN_ENDPOINT,
    MOCK_REDIRECT_URLS: REDIRECT_URLS,
    MOCK_EXPECTED_FORM: EXPECTED_FORM,
    MOCK_ACCESS_TOKEN: ACCESS_TOKEN,
    MOCK_TOKEN_STATUS: '200',
    MOCK_TOKEN_RESPONSE: JSON.stringify({ access_token: ACCESS_TOKEN, token_type: 'Bearer' }),
    MOCK_API_STATUS: '200',
    ...overrides
  };

  return { root, mockDir, tmpDir, env };
}

function runScript(env, { input = `${AUTH_CODE}\n`, xtrace = false } = {}) {
  const args = xtrace ? ['-x', SCRIPT_PATH] : [SCRIPT_PATH];
  args.push('--stack-name', 'custom-stack', '--region', 'ap-southeast-1');
  return spawnSync('/bin/bash', args, {
    env,
    input,
    encoding: 'utf8',
    timeout: 10_000
  });
}

// expect allocates a real pty, so the script can distinguish an interactive
// terminal from piped stdin. The secret is supplied to expect in its
// environment, not on a command line, and sent only after the hidden prompt.
const EXPECT_RUNNER = `
set timeout 10
set arguments [list $env(OAUTH_CHECK_SCRIPT_PATH) --stack-name custom-stack --region ap-southeast-1]
if {$env(OAUTH_CHECK_XTRACE) eq "true"} {
  set arguments [linsert $arguments 0 -x]
}
spawn -noecho /bin/bash {*}$arguments
expect {
  -exact "Paste the authorization code from the redirect URL: " {
    send -- "$env(OAUTH_CHECK_AUTH_CODE)\\r"
  }
  timeout { exit 90 }
  eof { exit 91 }
}
expect {
  -exact "Paste the active Quick client secret: " {
    send -- "$env(OAUTH_CHECK_ROTATED_SECRET)\\r"
  }
  timeout { exit 92 }
  eof { exit 93 }
}
expect {
  eof {}
  timeout { exit 94 }
}
set wait_result [wait]
exit [lindex $wait_result 3]
`;

function runPtyScript(env, { xtrace = false } = {}) {
  const expectPath = findOptionalExecutable('expect');
  if (!expectPath) return null;

  return spawnSync(expectPath, ['-c', EXPECT_RUNNER], {
    env: {
      ...env,
      OAUTH_CHECK_SCRIPT_PATH: SCRIPT_PATH,
      OAUTH_CHECK_AUTH_CODE: AUTH_CODE,
      OAUTH_CHECK_ROTATED_SECRET: ROTATED_CLIENT_SECRET,
      OAUTH_CHECK_XTRACE: xtrace ? 'true' : 'false'
    },
    encoding: 'utf8',
    timeout: 15_000
  });
}

function assertNoSecretMaterial(result, additionalSensitiveValues = []) {
  const output = `${result.stdout}${result.stderr}`;
  for (const sensitiveValue of [
    CLIENT_SECRET,
    ROTATED_CLIENT_SECRET,
    AUTH_CODE,
    ACCESS_TOKEN,
    'invalid_grant',
    ...additionalSensitiveValues
  ]) {
    assert.equal(output.includes(sensitiveValue), false, `output leaked ${sensitiveValue}:\n${output}`);
  }
}

// Validates: Requirements 5.8, 5.7
test('oauth-check retrieves the original Cognito secret and validates the code exchange without real AWS or OAuth', (t) => {
  const { mockDir, tmpDir, env } = makeFixture(t);
  const result = runScript(env);

  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    new RegExp(
      `response_type=code&client_id=${CLIENT_ID}&redirect_uri=${EXPECTED_REDIRECT_URI}` +
        '&scope=openid\\+email\\+profile'
    )
  );
  assert.match(result.stdout, /Token exchange succeeded \(HTTP 200\)/u);
  assert.match(result.stdout, /GET \/tickets\?limit=1 succeeded \(HTTP 200\)/u);
  assert.equal(existsSync(join(mockDir, 'token-request.ok')), true);
  assert.equal(existsSync(join(mockDir, 'api-request.ok')), true);
  assert.deepEqual(readdirSync(tmpDir), []);
  assertNoSecretMaterial(result);

  const awsCalls = readFileSync(join(mockDir, 'aws.calls'), 'utf8');
  assert.match(awsCalls, /describe-user-pool-client/u);
  assert.doesNotMatch(result.stdout, /secure rotation record/u);
});

// Validates: Requirements 5.8, 5.7
test('oauth-check prompts for a rotated secret with echo disabled in an interactive pty', (t) => {
  if (!findOptionalExecutable('expect')) {
    t.skip('expect is required to allocate a pty');
    return;
  }

  const { mockDir, tmpDir, env } = makeFixture(t, {
    MOCK_CLIENT_SECRET: 'None',
    MOCK_EXPECTED_CLIENT_SECRET: ROTATED_CLIENT_SECRET
  });
  const result = runPtyScript(env, { xtrace: true });
  const output = `${result.stdout}${result.stderr}`;

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, output);
  assert.match(output, /Cognito can return only the original create-time client secret/u);
  assert.match(output, /secure rotation record/u);
  assert.match(output, /Paste the active Quick client secret: /u);
  assert.match(output, /echo disabled/u);
  assert.match(output, /Token exchange succeeded \(HTTP 200\)/u);
  assert.match(output, /GET \/tickets\?limit=1 succeeded \(HTTP 200\)/u);
  assert.equal(existsSync(join(mockDir, 'token-request.ok')), true);
  assert.equal(existsSync(join(mockDir, 'api-request.ok')), true);
  assert.deepEqual(readdirSync(tmpDir), []);
  assertNoSecretMaterial(result);
  assert.doesNotMatch(output, /TOKEN_RESULT|CLIENT_SECRET|ACCESS_TOKEN/u);
});

// Validates: Requirements 5.8, 5.7
test('oauth-check fails clearly instead of prompting when a rotated secret needs a non-interactive terminal', (t) => {
  const { mockDir, tmpDir, env } = makeFixture(t, { MOCK_CLIENT_SECRET: '' });
  const result = runScript(env);
  const output = `${result.stdout}${result.stderr}`;

  assert.equal(result.error, undefined, result.error?.message);
  assert.notEqual(result.status, 0);
  assert.match(output, /Cognito can return only the original create-time client secret/u);
  assert.match(output, /secure rotation record/u);
  assert.match(output, /non-interactive execution/u);
  assert.match(output, /interactive terminal/u);
  assert.doesNotMatch(output, /Paste the active Quick client secret:/u);
  assert.equal(existsSync(join(mockDir, 'token-request.ok')), false);
  assert.deepEqual(readdirSync(tmpDir), []);
  assertNoSecretMaterial(result);

  const awsCalls = readFileSync(join(mockDir, 'aws.calls'), 'utf8');
  assert.match(awsCalls, /describe-user-pool-client/u);
});

// Validates: Requirements 5.7
test('oauth-check does not reveal secrets or create files under bash -x', (t) => {
  const { mockDir, tmpDir, env } = makeFixture(t);
  const result = runScript(env, { xtrace: true });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(mockDir, 'token-request.ok')), true);
  assert.equal(existsSync(join(mockDir, 'api-request.ok')), true);
  assert.deepEqual(readdirSync(tmpDir), []);
  assertNoSecretMaterial(result);
  assert.doesNotMatch(result.stderr, /TOKEN_RESULT|CLIENT_SECRET|ACCESS_TOKEN/u);
});

// Validates: Requirements 5.8, 5.7
test('oauth-check hides the error body when token exchange fails', (t) => {
  const { mockDir, tmpDir, env } = makeFixture(t, {
    MOCK_TOKEN_STATUS: '400',
    MOCK_TOKEN_RESPONSE: JSON.stringify({
      error: 'invalid_grant',
      access_token: ACCESS_TOKEN,
      echoed_secret: CLIENT_SECRET
    })
  });
  const result = runScript(env);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Token exchange failed \(HTTP 400\)/u);
  assert.equal(existsSync(join(mockDir, 'token-request.ok')), true);
  assert.equal(existsSync(join(mockDir, 'api-request.ok')), false);
  assert.deepEqual(readdirSync(tmpDir), []);
  assertNoSecretMaterial(result);
});

// Validates: Requirements 5.8
test('oauth-check rejects malformed token responses and API failures', async (t) => {
  for (const tokenResponse of [
    '{"access_token":',
    JSON.stringify({ token_type: 'Bearer' }),
    JSON.stringify({ access_token: '' }),
    JSON.stringify({ access_token: 123 })
  ]) {
    await t.test('malformed token response', (subtest) => {
      const { tmpDir, env } = makeFixture(subtest, { MOCK_TOKEN_RESPONSE: tokenResponse });
      const result = runScript(env);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /malformed token response/u);
      assert.deepEqual(readdirSync(tmpDir), []);
      assertNoSecretMaterial(result);
    });
  }

  await t.test('API returns a non-200 status', (subtest) => {
    const { mockDir, tmpDir, env } = makeFixture(subtest, { MOCK_API_STATUS: '401' });
    const result = runScript(env);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Ticket API request failed \(HTTP 401\)/u);
    assert.equal(existsSync(join(mockDir, 'api-request.ok')), true);
    assert.deepEqual(readdirSync(tmpDir), []);
    assertNoSecretMaterial(result);
  });
});

// Validates: Requirements 5.8, 5.7
test('oauth-check fails before reading the secret when outputs or commands are missing', async (t) => {
  await t.test('missing QuickRedirectUrls output', (subtest) => {
    const { mockDir, env } = makeFixture(subtest, { MOCK_REDIRECT_URLS: '' });
    const result = runScript(env);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Stack output QuickRedirectUrls was not found/u);
    const awsCalls = readFileSync(join(mockDir, 'aws.calls'), 'utf8');
    assert.doesNotMatch(awsCalls, /describe-user-pool-client/u);
    assertNoSecretMaterial(result);
  });

  await t.test('missing curl command', (subtest) => {
    const { root, mockDir, env } = makeFixture(subtest);
    const isolatedBin = join(root, 'isolated-bin');
    mkdirSync(isolatedBin);
    symlinkSync(findExecutable('dirname'), join(isolatedBin, 'dirname'));
    writeFileSync(join(isolatedBin, 'aws'), AWS_MOCK, { mode: 0o755 });
    writeFileSync(join(isolatedBin, 'jq'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    const result = runScript({ ...env, PATH: isolatedBin, MOCK_DIR: mockDir });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Required command not found: curl/u);
    assertNoSecretMaterial(result);
  });
});

// Validates: Requirements 5.8, 5.7
test('oauth-check does not retrieve a secret when no code is supplied', (t) => {
  const { mockDir, env } = makeFixture(t);
  const result = runScript(env, { input: '' });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /No authorization code was provided/u);
  const awsCalls = readFileSync(join(mockDir, 'aws.calls'), 'utf8');
  assert.doesNotMatch(awsCalls, /describe-user-pool-client/u);
  assertNoSecretMaterial(result);
});