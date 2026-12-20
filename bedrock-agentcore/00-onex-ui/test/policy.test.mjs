import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { POLICY_TITLE, policyNotices } from '../public/js/policy.js';

const NOTE = 'Không thể chuyển ticket sang Hoàn thành khi chưa có ghi chú xử lý (resolverNote) trong cùng lần cập nhật.';

test('module 07 denials become notices with a Vietnamese action label', () => {
  const notices = policyNotices({
    denied: [{ tool: 'TicketApi___updateTicket', message: NOTE, reason: 'Denied by policy onex_done_needs_note-a1b2c3d4e5' }]
  });
  assert.deepEqual(notices, [{ action: 'Cập nhật ticket', message: NOTE, reason: 'Denied by policy onex_done_needs_note-a1b2c3d4e5' }]);
  assert.match(POLICY_TITLE, /AgentCore Policy/);
});

test('no policy field (modules 02-06) or malformed entries give no notice', () => {
  assert.deepEqual(policyNotices(undefined), []);
  assert.deepEqual(policyNotices({ denied: 'x' }), []);
  assert.deepEqual(policyNotices({ denied: [null, 7, { tool: 3, message: 'x' }, { tool: 'TicketApi___getTicket' }] }), []);
});

test('values from the network are cleaned, shortened and capped', () => {
  const long = 'a'.repeat(500);
  const [notice] = policyNotices({ denied: [{ tool: 'Other___tool', message: `x\n\u0007y${long}`, reason: 42 }] });
  assert.equal(notice.action, 'Other___tool');
  assert.equal(notice.message.startsWith('x y'), true);
  assert.equal(notice.message.length, 300);
  assert.equal(notice.reason, '');
  const many = Array.from({ length: 8 }, () => ({ tool: 'TicketApi___createTicket', message: 'm' }));
  assert.equal(policyNotices({ denied: many }).length, 5);
});

test('the chat shows policy notices only for agents with the policy feature', () => {
  const app = readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(state\.features\.has\('policy'\)\) addPolicyNotice\(item, reply\.policy\);/);
  assert.match(app, /function addPolicyNotice[\s\S]*?textContent = POLICY_TITLE/);
});
