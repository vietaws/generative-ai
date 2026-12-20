import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const QUICK_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PLACEHOLDER = 'https://localhost/quick-placeholder';
const FIRST_URL = 'https://first.example.com/oauth/callback';
const SECOND_URL = 'https://second.example.com/oauth/callback';

const MOCK_AWS = `#!/usr/bin/env bash
set -euo pipefail
: "\${MOCK_AWS_ARGS_FILE:?}"
printf '%s\\0' "$@" > "$MOCK_AWS_ARGS_FILE"
if [[ "\${1:-}" != cloudformation || "\${2:-}" != describe-stacks ]]; then
  printf 'Unexpected AWS call: %s\\n' "$*" >&2
  exit 9
fi
printf '%s\\n' "\${MOCK_CURRENT_REDIRECT_URLS:?}"
`;

const MOCK_DEPLOY = `#!/usr/bin/env bash
set -euo pipefail
: "\${MOCK_DEPLOY_ARGS_FILE:?}"
printf '%s\\0' "$@" > "$MOCK_DEPLOY_ARGS_FILE"
printf 'mock deploy complete\\n'
`;

function makeFixture(t, currentRedirectUrls) {
  const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'add-redirect-url-')));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

  const quickScripts = join(fixtureRoot, 'quick', 'scripts');
  const quickLib = join(fixtureRoot, 'quick', 'lib');
  const scriptsLib = join(fixtureRoot, 'scripts', 'lib');
  const bin = join(fixtureRoot, 'bin');
  for (const directory of [quickScripts, quickLib, scriptsLib, bin]) {
    mkdirSync(directory, { recursive: true });
  }

  copyFileSync(join(REPO_ROOT, 'scripts', 'lib', 'common.sh'), join(scriptsLib, 'common.sh'));
  copyFileSync(join(QUICK_ROOT, 'lib', 'redirect-urls.mjs'), join(quickLib, 'redirect-urls.mjs'));
  copyFileSync(join(QUICK_ROOT, 'scripts', 'add-redirect-url.sh'), join(quickScripts, 'add-redirect-url.sh'));

  const deployPath = join(fixtureRoot, 'scripts', 'deploy-infra.sh');
  const awsPath = join(bin, 'aws');
  writeFileSync(deployPath, MOCK_DEPLOY);
  writeFileSync(awsPath, MOCK_AWS);
  chmodSync(deployPath, 0o755);
  chmodSync(awsPath, 0o755);

  const deployArgsFile = join(fixtureRoot, 'deploy-args');
  const awsArgsFile = join(fixtureRoot, 'aws-args');

  return {
    deployArgsFile,
    awsArgsFile,
    run(args) {
      const result = spawnSync('bash', [join(quickScripts, 'add-redirect-url.sh'), ...args], {
        cwd: tmpdir(),
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          MOCK_CURRENT_REDIRECT_URLS: currentRedirectUrls,
          MOCK_DEPLOY_ARGS_FILE: deployArgsFile,
          MOCK_AWS_ARGS_FILE: awsArgsFile
        }
      });
      assert.equal(result.error, undefined);
      return result;
    },
    deployArgs() {
      if (!existsSync(deployArgsFile)) return null;
      return readFileSync(deployArgsFile, 'utf8').split('\0').slice(0, -1);
    },
    readAwsArgs() {
      if (!existsSync(awsArgsFile)) return null;
      return readFileSync(awsArgsFile, 'utf8').split('\0').slice(0, -1);
    }
  };
}

// Validates: Requirements 6.3, 14.5
test('add-redirect-url reads the stack and passes a safely merged deployment argument list', (t) => {
  const fixture = makeFixture(t, FIRST_URL);
  const result = fixture.run([
    '--stack-name', 'custom-stack',
    SECOND_URL,
    '--region', 'us-west-2'
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fixture.deployArgs(), [
    '--quick-redirect-urls', `${FIRST_URL},${SECOND_URL}`,
    '--stack-name', 'custom-stack',
    '--region', 'us-west-2'
  ]);
  assert.deepEqual(fixture.readAwsArgs().slice(0, 6), [
    'cloudformation', 'describe-stacks',
    '--stack-name', 'custom-stack',
    '--region', 'us-west-2'
  ]);
});

// Validates: Requirements 6.4
test('add-redirect-url removes the placeholder when a real URL is registered', (t) => {
  const fixture = makeFixture(t, PLACEHOLDER);
  const result = fixture.run([SECOND_URL]);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fixture.deployArgs(), [
    '--quick-redirect-urls', SECOND_URL,
    '--stack-name', 'ticket-demo',
    '--region', 'ap-southeast-1'
  ]);
});

// Validates: Requirements 6.5, 14.5
test('add-redirect-url rejects an invalid URL without deploying', (t) => {
  const fixture = makeFixture(t, PLACEHOLDER);
  const result = fixture.run(['http://insecure.example.com/callback']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /https:\/\//u);
  assert.equal(fixture.deployArgs(), null);
});

// Validates: Requirements 6.3
test('add-redirect-url treats an already registered URL as a successful no-op', (t) => {
  const fixture = makeFixture(t, `${FIRST_URL},${SECOND_URL}`);
  const result = fixture.run([SECOND_URL]);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /already registered/u);
  assert.match(result.stdout, /no deployment needed/u);
  assert.equal(fixture.deployArgs(), null);
});

test('add-redirect-url does not deploy when the only merge change would be cleanup', (t) => {
  const fixture = makeFixture(t, `${FIRST_URL},${SECOND_URL},${PLACEHOLDER}`);
  const result = fixture.run([FIRST_URL]);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /already registered/u);
  assert.equal(fixture.deployArgs(), null);
});

test('add-redirect-url requires exactly one URL argument', (t) => {
  const fixture = makeFixture(t, PLACEHOLDER);
  const result = fixture.run([]);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Usage:/u);
  assert.equal(existsSync(fixture.awsArgsFile), false);
  assert.equal(fixture.deployArgs(), null);
});
