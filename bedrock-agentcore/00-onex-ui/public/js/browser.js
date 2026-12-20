// Module 08: AgentCore Browser sessions under an answer.
// The agent's response may carry
//   {"browser": {"sessions": [{action, browserId, sessionId, ticketId, verified,
//                              screenshots: [{label, url}], error?}]}}
// OneX changed the Ticket App through its website in a recorded AgentCore
// Browser session. The notice shows what happened, whether the Ticket App
// API confirmed it, the session ID (to find the replay in the console) and
// links to the screenshots (presigned S3 URLs, valid for 15 minutes).
//
// Rendered with textContent and <a href> by the caller. Values come from the
// network, so they are checked and shortened, and a link is used only if it
// is an https URL of an S3 bucket.

const ACTION_LABELS = Object.freeze({
  create: 'Tạo ticket trên website',
  note: 'Ghi chú xử lý trên website'
});
const MAX_SESSIONS = 3;
const MAX_SCREENSHOTS = 4;
const MAX_TEXT = 120;
const S3_HOST = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\.s3[.-]([a-z0-9-]+\.)?amazonaws\.com$/;

export const BROWSER_TITLE = '🌐 AgentCore Browser';
export const BROWSER_TEXT = Object.freeze({
  verified: 'Ticket App API đã xác nhận',
  notVerified: '⚠ Ticket App API chưa xác nhận, hãy kiểm tra trên website',
  failed: (code) => `Không hoàn tất (${code})`,
  session: (id) => `Phiên trình duyệt: ${id} (xem lại trong console AgentCore → Browser)`
});

function clean(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_TEXT);
}

export function screenshotUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 4096) return '';
  let url;
  try {
    url = new URL(raw);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.username || url.password || !S3_HOST.test(url.hostname)) return '';
  return url.href;
}

// Returns [{ action, ticketId, status, sessionId, screenshots: [{label, url}] }] (possibly empty).
export function browserSessions(browser) {
  const sessions = Array.isArray(browser?.sessions) ? browser.sessions : [];
  const out = [];
  for (const item of sessions) {
    if (out.length >= MAX_SESSIONS) break;
    if (!item || typeof item !== 'object' || !Object.hasOwn(ACTION_LABELS, item.action)) continue;
    const error = clean(item.error);
    const screenshots = [];
    for (const shot of Array.isArray(item.screenshots) ? item.screenshots : []) {
      if (screenshots.length >= MAX_SCREENSHOTS) break;
      const url = screenshotUrl(shot?.url);
      if (url) screenshots.push({ label: clean(shot.label) || 'Ảnh chụp', url });
    }
    out.push({
      action: ACTION_LABELS[item.action],
      ticketId: /^TK-\d{6,}$/.test(item.ticketId ?? '') ? item.ticketId : '',
      status: error ? BROWSER_TEXT.failed(error) : item.verified === true ? BROWSER_TEXT.verified : BROWSER_TEXT.notVerified,
      sessionId: clean(item.sessionId),
      screenshots
    });
  }
  return out;
}
