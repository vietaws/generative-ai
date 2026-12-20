import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

test('OneX UI JavaScript never uses HTML injection APIs', () => {
  const directory = new URL('../public/js/', import.meta.url);
  const files = readdirSync(directory).filter((file) => file.endsWith('.js'));
  assert.ok(files.length >= 4);
  for (const file of files) {
    const source = readFileSync(new URL(file, directory), 'utf8');
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/, `${file} must use safe DOM APIs`);
  }
});

test('index.html loads only local scripts and styles', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  assert.doesNotMatch(html, /<link[^>]+href="https?:/);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
});

test('Amplify hosting config: SPA rewrite for the connect callback and a strict CSP', () => {
  const rules = JSON.parse(readFileSync(new URL('../amplify/custom-rules.json', import.meta.url), 'utf8'));
  assert.deepEqual(rules, [{ source: '/connect/callback', target: '/index.html', status: '200' }]);
  const headers = readFileSync(new URL('../amplify/custom-headers.yaml', import.meta.url), 'utf8');
  const csp = headers.match(/Content-Security-Policy\n\s+value: "([^"]+)"/)[1];
  assert.match(csp, /connect-src 'self' \$\{COGNITO_DOMAIN\} https:\/\/bedrock-agentcore\.\$\{REGION\}\.amazonaws\.com;/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
  const template = JSON.parse(readFileSync(new URL('../amplify/onex-config.template.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(template).sort(), ['cognitoClientId', 'cognitoDomain', 'region', 'runtimeArn']);
});

test('index.html uses absolute asset paths (it is also served at /connect/callback)', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const [, src] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) assert.ok(src.startsWith('/'), src);
});
