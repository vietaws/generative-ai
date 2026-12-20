import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { LABELS, TEXT, apiErrorMessage, authErrorMessage } from '../public/js/i18n.js';

// Property 16: Error messages are never empty — Validates: Requirements 1.6, 1.7, 10.6
test('Property 16: error messages are never empty', () => {
  fc.assert(fc.property(fc.string(), fc.string(), (code, field) => {
    assert.equal(typeof authErrorMessage(code), 'string');
    assert.ok(authErrorMessage(code).length > 0);
    assert.equal(typeof apiErrorMessage(code, field), 'string');
    assert.ok(apiErrorMessage(code, field).length > 0);
  }), { numRuns: 200 });
  assert.equal(authErrorMessage('not-a-real-code'), 'Đã xảy ra lỗi. Vui lòng thử lại.');
  assert.equal(apiErrorMessage('not-a-real-code'), 'Đã xảy ra lỗi. Vui lòng thử lại.');
  assert.equal(authErrorMessage('toString'), 'Đã xảy ra lỗi. Vui lòng thử lại.');
  assert.match(apiErrorMessage('REQUIRED', 'title'), /Tiêu đề/);
});

test('AI suggestion labels use Vietnamese text', () => {
  assert.equal(TEXT.fields.aiSuggestion, 'Gợi ý AI');
  assert.equal(TEXT.list.noSuggestion, 'Chưa có gợi ý');
  assert.equal(apiErrorMessage('REQUIRED', 'aiSuggestion'), 'Vui lòng nhập đầy đủ thông tin bắt buộc. (Gợi ý AI)');
});

test('every category, priority and status has a Vietnamese label', () => {
  assert.deepEqual(LABELS.category, {
    technical: 'Kỹ thuật',
    business: 'Kinh doanh',
    account: 'Tài khoản',
    leave: 'Nghỉ phép',
    device: 'Yêu cầu thiết bị'
  });
  assert.deepEqual(LABELS.priority, { low: 'Thấp', medium: 'Trung bình', high: 'Cao' });
  assert.deepEqual(LABELS.status, { open: 'Mở', 'in-progress': 'Đang xử lý', done: 'Hoàn thành' });
  assert.equal(TEXT.actions.take, 'Nhận xử lý');
});

test('Quick setup keeps AWS/OAuth field names in English and guidance in Vietnamese', () => {
  const quick = TEXT.quickSetup;
  assert.equal(quick.open, 'AWS Quick setup');
  assert.deepEqual(Object.keys(quick.fields), [
    'baseUrl',
    'clientId',
    'domainUrl',
    'authorizationUrl',
    'tokenUrl',
    'clientSecret'
  ]);
  assert.equal(quick.fields.baseUrl, 'Base URL');
  assert.equal(quick.fields.clientId, 'Client ID');
  assert.equal(quick.fields.domainUrl, 'Domain URL');
  assert.equal(quick.fields.authorizationUrl, 'Authorization URL');
  assert.equal(quick.fields.tokenUrl, 'Token URL');
  assert.equal(quick.fields.clientSecret, 'Client secret');
  assert.equal(quick.publicClient, 'Public OAuth client');
  assert.match(quick.publicClientNote, /không chọn/);
  assert.match(quick.regionNote, /ap-southeast-1/);
  assert.match(quick.redirects.placeholderOnly, /Chưa có callback thật/);
  assert.match(quick.redirects.exact, /không thay bằng tên miền website/);
  assert.match(quick.redirects.noWeb, /Không dùng tên miền website/);
  assert.match(quick.secret.warning, /Không commit/);
  assert.match(quick.secret.help, /bộ nhớ/);
  assert.equal(quick.download.action, 'Download ticket-api.openapi.json');
  assert.match(quick.download.failure, /Không có file nào được lưu/);
});

test('Quick setup status and SECRET_UNAVAILABLE messages are actionable and secret-free', () => {
  const quick = TEXT.quickSetup;
  assert.equal(quick.status.copied('Base URL'), 'Đã sao chép Base URL.');
  assert.match(quick.status.copyManual('Base URL'), /Ctrl\+C/);
  assert.match(quick.status.copyManual('Base URL'), /⌘C/);
  assert.match(quick.secret.manual, /Ctrl\+C/);
  assert.match(quick.secret.manual, /⌘C/);
  assert.match(quick.secret.unavailable, /Không có giá trị cũ/);
  assert.match(quick.secret.rotationIntro, /quick\/docs\/01-connector\.md/);
  assert.match(quick.secret.rotationLink, /quick\/docs\/01-connector\.md/);

  const unavailable = apiErrorMessage('SECRET_UNAVAILABLE');
  assert.notEqual(unavailable, 'Đã xảy ra lỗi. Vui lòng thử lại.');
  assert.match(unavailable, /Cognito/);
  assert.notEqual(apiErrorMessage('FORBIDDEN'), 'Đã xảy ra lỗi. Vui lòng thử lại.');

  const secret = '<img src=x onerror=alert(1)>-secret';
  for (const message of [
    quick.secret.revealed,
    quick.secret.hidden,
    quick.secret.copied,
    quick.secret.unavailable,
    quick.secret.manual,
    quick.download.success,
    quick.download.failure
  ]) {
    assert.equal(typeof message, 'string');
    assert.ok(message.length > 0);
    assert.equal(message.includes(secret), false);
  }
});

test('OneX Agent actor, source and channels have Vietnamese labels; unknown values pass through', async () => {
  const { actorLabel, channelLabel, sourceLabel } = await import('../public/js/i18n.js');
  assert.equal(actorLabel('onex-agent'), 'OneX Agent');
  assert.equal(actorLabel('viet.tran@demo.local'), 'viet.tran@demo.local');
  assert.equal(actorLabel(undefined), undefined); // detailItem shows "—"
  assert.equal(actorLabel('toString'), 'toString');
  assert.equal(sourceLabel('agent'), 'Tạo bởi AI Agent');
  assert.equal(sourceLabel('manual'), 'Tạo thủ công');
  assert.equal(sourceLabel('seed'), 'Dữ liệu mẫu');
  assert.deepEqual(TEXT.channelLabels, {
    web: 'Website Ticket App',
    quick: 'AWS Quick',
    onex: 'OneX Agent',
    unknown: 'Không xác định'
  });
  assert.equal(channelLabel('onex'), 'OneX Agent');
  assert.equal(channelLabel(undefined), undefined);
  assert.equal(TEXT.fields.updatedBy, 'Người cập nhật');
  assert.equal(TEXT.fields.channel, 'Tạo qua kênh');
  assert.equal(TEXT.fields.updatedChannel, 'Cập nhật qua kênh');
});
