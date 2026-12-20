// Module 07: AgentCore Policy denials under an answer.
// The agent's response may carry {"policy": {"denied": [{tool, message, reason}]}}:
// the Gateway's policy engine refused these Ticket App tool calls. The answer
// text is written by the model; this notice comes from the tool results, so
// the user sees that a rule (not the model) stopped the action.
//
// Everything here is rendered with textContent by the caller. Values are
// checked and shortened because they come from the network.

const TOOL_LABELS = Object.freeze({
  TicketApi___listTickets: 'Xem danh sách ticket',
  TicketApi___getTicket: 'Xem ticket',
  TicketApi___createTicket: 'Tạo ticket',
  TicketApi___updateTicket: 'Cập nhật ticket'
});
const MAX_NOTICES = 5;
const MAX_TEXT = 300;

export const POLICY_TITLE = '🛡️ AgentCore Policy đã chặn thao tác';

function clean(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_TEXT);
}

// Returns [{ action, message, reason }] (possibly empty).
export function policyNotices(policy) {
  const denied = Array.isArray(policy?.denied) ? policy.denied : [];
  const notices = [];
  for (const item of denied) {
    if (notices.length >= MAX_NOTICES) break;
    if (!item || typeof item !== 'object' || typeof item.tool !== 'string') continue;
    const message = clean(item.message);
    if (!message) continue;
    notices.push({
      action: TOOL_LABELS[item.tool] ?? clean(item.tool),
      message,
      reason: clean(item.reason)
    });
  }
  return notices;
}
