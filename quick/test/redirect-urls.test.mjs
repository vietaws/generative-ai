import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  mergeRedirectUrls,
  PLACEHOLDER,
  validateRedirectUrl
} from '../lib/redirect-urls.mjs';

const CLI_PATH = fileURLToPath(new URL('../lib/redirect-urls.mjs', import.meta.url));
const REAL_URL = 'https://quick.example.com/oauth/callback';

function assertInvalidUrl(url, reasonPattern) {
  const result = validateRedirectUrl(url);
  assert.equal(result.ok, false);
  assert.match(result.reason, reasonPattern);
}

// Validates: Requirements 6.5
test('redirect URL validation accepts HTTPS and rejects malformed values', () => {
  assert.deepEqual(validateRedirectUrl(REAL_URL), { ok: true });
  assertInvalidUrl('http://quick.example.com/oauth/callback', /https:/u);
  assertInvalidUrl('https://quick.example.com/callback,other', /comma/u);
  assertInvalidUrl('https://quick.example.com/call back', /whitespace/u);
  assertInvalidUrl(`https://quick.example.com/${'a'.repeat(1024)}`, /1024 characters/u);
  assertInvalidUrl('https://', /valid URL/u);
  assertInvalidUrl(null, /string/u);
});

// Validates: Requirements 6.4
test('merge returns the placeholder when the current and added lists are empty', () => {
  assert.deepEqual(mergeRedirectUrls([], []), [PLACEHOLDER]);
});

test('merge keeps the placeholder when it is the only URL', () => {
  assert.deepEqual(mergeRedirectUrls([PLACEHOLDER], []), [PLACEHOLDER]);
  assert.deepEqual(mergeRedirectUrls([], [PLACEHOLDER]), [PLACEHOLDER]);
});

test('merge drops the placeholder once a real URL is present', () => {
  assert.deepEqual(mergeRedirectUrls([PLACEHOLDER], [REAL_URL]), [REAL_URL]);
  assert.deepEqual(mergeRedirectUrls([], [PLACEHOLDER, REAL_URL]), [REAL_URL]);
});

test('merge drops duplicates while preserving first-seen order', () => {
  const other = 'https://other.example.com/callback';
  const added = 'https://added.example.com/callback';

  assert.deepEqual(
    mergeRedirectUrls([other, REAL_URL, other], [REAL_URL, added, other]),
    [other, REAL_URL, added]
  );
});

// Validates: Requirements 6.5
test('redirect URL CLI exits with code 2 for an invalid added URL', () => {
  for (const url of ['http://quick.example.com/callback', 'https://quick.example.com/callback,other']) {
    const result = spawnSync(process.execPath, [CLI_PATH, 'merge', PLACEHOLDER, url], {
      encoding: 'utf8'
    });

    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.notEqual(result.stderr, '');
  }
});