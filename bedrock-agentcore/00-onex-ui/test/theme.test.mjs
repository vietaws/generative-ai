import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_THEME, THEME_KEY, applyTheme, loadTheme, normalizeTheme, saveTheme } from '../public/js/theme.js';

class MemoryStorage {
  constructor(init = {}) { this.data = { ...init }; }
  getItem(key) { return Object.hasOwn(this.data, key) ? this.data[key] : null; }
  setItem(key, value) { this.data[key] = String(value); }
  removeItem(key) { delete this.data[key]; }
}

class FakeRoot {
  constructor() { this.attributes = {}; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
}

const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');

function block(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, selector);
  return css.slice(start, css.indexOf('}', start));
}

function variables(text) {
  return Object.fromEntries([...text.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

test('the default theme is system, and unknown values fall back to it', () => {
  assert.equal(DEFAULT_THEME, 'system');
  assert.equal(loadTheme(new MemoryStorage()), 'system');
  assert.equal(loadTheme(new MemoryStorage({ [THEME_KEY]: 'neon' })), 'system');
  assert.equal(loadTheme(undefined), 'system');
  assert.equal(loadTheme({ getItem() { throw new Error('blocked'); } }), 'system');
  assert.equal(normalizeTheme('dark'), 'dark');
});

test('save stores light/dark and clears the key for system', () => {
  const storage = new MemoryStorage();
  assert.equal(saveTheme(storage, 'dark'), 'dark');
  assert.equal(loadTheme(storage), 'dark');
  saveTheme(storage, 'system');
  assert.equal(storage.getItem(THEME_KEY), null);
  assert.equal(saveTheme({ setItem() { throw new Error('blocked'); }, removeItem() {} }, 'light'), 'light');
});

test('apply sets data-theme only for an explicit choice', () => {
  const root = new FakeRoot();
  applyTheme(root, 'dark');
  assert.equal(root.attributes['data-theme'], 'dark');
  applyTheme(root, 'light');
  assert.equal(root.attributes['data-theme'], 'light');
  applyTheme(root, 'system');
  assert.equal('data-theme' in root.attributes, false);
});

test('the head script uses the same storage key and is loaded before the module', () => {
  const init = readFileSync(new URL('../public/js/theme-init.js', import.meta.url), 'utf8');
  assert.match(init, new RegExp(`'${THEME_KEY.replaceAll('.', '\\.')}'`));
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('js/theme-init.js') < html.indexOf('js/app.js'));
  assert.match(html, /<select id="theme"[\s\S]*value="system"[\s\S]*value="light"[\s\S]*value="dark"/);
});

test('the dark palette defines every light color, the same way in both dark blocks', () => {
  const light = variables(block(':root'));
  const explicit = variables(block(':root[data-theme="dark"]'));
  const system = variables(block(':root:not([data-theme="light"])'));
  assert.deepEqual(Object.keys(explicit).sort(), Object.keys(light).sort());
  assert.deepEqual(system, explicit);
});

test('colors live only in the palettes, so dark mode covers every element', () => {
  const rules = css.slice(css.indexOf('* { box-sizing'));
  assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/);
});

test('OneX messages use the coral agent color, different from the user', () => {
  assert.match(css, /\.message\.agent \.who \{ color: var\(--agent\); \}/);
  assert.equal(variables(block(':root[data-theme="dark"]'))['--agent'], '#ff7f50');
  assert.notEqual(variables(block(':root'))['--agent'], variables(block(':root'))['--muted']);
});
