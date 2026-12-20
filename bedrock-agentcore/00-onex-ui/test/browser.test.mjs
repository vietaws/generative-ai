import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BROWSER_TEXT, BROWSER_TITLE, browserSessions, screenshotUrl } from '../public/js/browser.js';

const SHOT = 'https://onex-agent-browser-123456789012.s3.ap-southeast-1.amazonaws.com/screenshots/u/s/1.png?X-Amz-Signature=abc';

test('module 08 sessions become a notice with status, session ID and screenshot links', () => {
  const sessions = browserSessions({
    sessions: [{
      action: 'create', browserId: 'onex_ticket_app_browser-AbC123dEf4', sessionId: '01JSESSION', ticketId: 'TK-000124',
      verified: true, screenshots: [{ label: 'Biểu mẫu trước khi gửi', url: SHOT }]
    }]
  });
  assert.deepEqual(sessions, [{
    action: 'Tạo ticket trên website', ticketId: 'TK-000124', status: BROWSER_TEXT.verified, sessionId: '01JSESSION',
    screenshots: [{ label: 'Biểu mẫu trước khi gửi', url: SHOT }]
  }]);
  assert.match(BROWSER_TITLE, /AgentCore Browser/);
  assert.match(BROWSER_TEXT.session('x'), /console AgentCore/);
});

test('unverified and failed sessions say so', () => {
  const [unverified, failed] = browserSessions({
    sessions: [{ action: 'note', ticketId: 'TK-000001', verified: false }, { action: 'note', error: 'NOT_FOUND', verified: false }]
  });
  assert.equal(unverified.status, BROWSER_TEXT.notVerified);
  assert.equal(failed.status, 'Không hoàn tất (NOT_FOUND)');
  assert.equal(failed.ticketId, '');
});

test('only https S3 links are used', () => {
  assert.equal(screenshotUrl(SHOT), SHOT);
  assert.equal(screenshotUrl('https://onex-bucket.s3.amazonaws.com/a.png'), 'https://onex-bucket.s3.amazonaws.com/a.png');
  for (const bad of ['http://onex-bucket.s3.ap-southeast-1.amazonaws.com/a.png', 'javascript:alert(1)',
    'https://evil.example.com/a.png', 'https://onex-bucket.s3.ap-southeast-1.amazonaws.com.evil.com/a.png',
    'https://user:pw@onex-bucket.s3.amazonaws.com/a.png', 42, undefined, `https://b.s3.amazonaws.com/${'a'.repeat(5000)}`]) {
    assert.equal(screenshotUrl(bad), '', String(bad).slice(0, 60));
  }
});

test('no browser field (modules 02-07) or malformed entries give no notice; values are capped', () => {
  assert.deepEqual(browserSessions(undefined), []);
  assert.deepEqual(browserSessions({ sessions: 'x' }), []);
  assert.deepEqual(browserSessions({ sessions: [null, 7, { action: 'browse' }] }), []);
  const many = Array.from({ length: 6 }, () => ({ action: 'create', verified: true,
    screenshots: Array.from({ length: 9 }, () => ({ label: 'x\u0007y', url: SHOT })) }));
  const sessions = browserSessions({ sessions: many });
  assert.equal(sessions.length, 3);
  assert.equal(sessions[0].screenshots.length, 4);
  assert.equal(sessions[0].screenshots[0].label, 'x y');
});

test('the chat shows browser notices only for agents with the browser feature, with safe links', () => {
  const app = readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(state\.features\.has\('browser'\)\) addBrowserNotice\(item, reply\.browser\);/);
  const notice = app.slice(app.indexOf('function addBrowserNotice'), app.indexOf('function addConnectButton'));
  assert.match(notice, /link\.rel = 'noopener noreferrer'/);
  assert.match(notice, /textContent = BROWSER_TITLE/);
  assert.doesNotMatch(notice, /innerHTML/);
});
