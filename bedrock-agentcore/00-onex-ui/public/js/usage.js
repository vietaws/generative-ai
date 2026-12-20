// Per-prompt status line: token in/out, latency, price, (module 05) memory,
// (module 07) AgentCore Policy denials and (module 08) AgentCore Browser time.
// The agent computes tokens and price (shared/models.json); the UI adds the
// round-trip time it measured, which includes network and Runtime cold start.

// Same format as the CLI (shared/onex_usage.py): "3.134" tokens, "6.3s".
const number = new Intl.NumberFormat('de-DE');

function seconds(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function usd(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  return `$${value < 0.01 ? value.toFixed(4) : value.toFixed(3)}`;
}

// Returns [{ label, value, title? }] so the caller renders it with textContent.
export function usageItems(usage, roundTripMs) {
  const items = [];
  if (usage && typeof usage === 'object') {
    const cacheRead = usage.cacheReadInputTokens ?? 0;
    const cacheWrite = usage.cacheWriteInputTokens ?? 0;
    items.push({
      label: 'Token IN',
      value: number.format(usage.inputTokens ?? 0),
      title: cacheRead || cacheWrite
        ? `Uncached ${number.format(usage.uncachedInputTokens ?? 0)}, cache read ${number.format(cacheRead)}, cache write ${number.format(cacheWrite)} (Bedrock prompt caching)`
        : undefined
    });
    items.push({ label: 'Token OUT', value: number.format(usage.outputTokens ?? 0) });
  }
  if (Number.isFinite(roundTripMs)) {
    const agentMs = usage?.latencyMs;
    items.push({
      label: 'Latency',
      value: seconds(roundTripMs),
      title: Number.isFinite(agentMs) ? `Agent time ${seconds(agentMs)}; the rest is network and Runtime start-up` : undefined
    });
  }
  if (usage && typeof usage === 'object') {
    items.push({ label: 'Cost', value: usd(usage.costUsd), title: usage.modelId ? `Estimated with the price of ${usage.modelId} (model tokens only)` : undefined });
    const memory = memoryItem(usage);
    if (memory) items.push(memory);
    const policy = policyItem(usage);
    if (policy) items.push(policy);
    const browser = browserItem(usage);
    if (browser) items.push(browser);
  }
  return items;
}

// Module 07+: Ticket App tool calls the Gateway's policy engine refused in
// this answer. Each tool call is one authorization request (billed by AgentCore
// Policy). Absent before module 07.
function policyItem(usage) {
  if (!Number.isFinite(usage.policyDenials)) return null;
  const calls = Number.isFinite(usage.gatewayToolCalls) ? usage.gatewayToolCalls : 0;
  return {
    label: 'Policy',
    value: usage.policyDenials > 0 ? `${usage.policyDenials} denied` : 'ok',
    title: `AgentCore Policy checked ${calls} Ticket App tool ${calls === 1 ? 'call' : 'calls'}, denied ${usage.policyDenials} (billed per authorization request)`
  };
}

// Module 08+: AgentCore Browser sessions of this answer and their duration
// (billed per vCPU-hour and GB-hour of the session, not in Cost). Shown only
// when a session ran or the Browser reported a problem.
function browserItem(usage) {
  if (!Number.isFinite(usage.browserSessions)) return null;
  if (usage.browserSessions > 0) {
    const secs = Number.isFinite(usage.browserSeconds) ? usage.browserSeconds : 0;
    return {
      label: 'Browser',
      value: `${secs.toFixed(1)}s`,
      title: `${usage.browserSessions} AgentCore Browser ${usage.browserSessions === 1 ? 'session' : 'sessions'} (billed per vCPU and memory time, not in Cost)${usage.browserError ? `; ${usage.browserError}` : ''}`
    };
  }
  return null;
}

// Module 05+: how many remembered facts this answer used, and the Memory calls
// behind it (billed separately from model tokens). Absent before module 05.
function memoryItem(usage) {
  if (typeof usage.memoryActorId === 'string' && Number.isFinite(usage.memoryFactsUsed)) {
    const calls = `CreateEvent ${usage.memoryEvents ?? 0}, ListEvents ${usage.memoryListEvents ?? 0}, RetrieveMemoryRecords ${usage.memoryRetrievals ?? 0}`;
    return {
      label: 'Memory',
      value: `${usage.memoryFactsUsed} ${usage.memoryFactsUsed === 1 ? 'fact' : 'facts'}`,
      title: `Actor ${usage.memoryActorId}; ${calls} (AgentCore Memory, billed separately)${usage.memoryError ? `; ${usage.memoryError}` : ''}`
    };
  }
  if (typeof usage.memoryError === 'string') return { label: 'Memory', value: 'off', title: usage.memoryError };
  return null;
}

export function formatUsage(usage, roundTripMs) {
  return usageItems(usage, roundTripMs).map((item) => `${item.label} ${item.value}`).join(' · ');
}
