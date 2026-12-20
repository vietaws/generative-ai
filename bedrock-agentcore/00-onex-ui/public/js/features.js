// Feature detection: one OneX UI for every module. The agent's ping reply
// lists what this module supports, for example {"features": ["memory"]} from
// module 05. The UI shows a field or behaviour only when its feature is listed,
// so modules 02-04 (no "features" in their ping) get the plain chat UI.
//
//   memory   module 05+  the agent remembers the user; in module 05 also the
//                        "Tên hiển thị" field and userName with prompts
//   signIn   module 06+  the user is the signed-in Ticket App user: "Tên hiển thị"
//                        is hidden (data-hide-feature), the email is shown, prompts
//                        carry the "Kết nối Ticket App" callback URL
//   policy   module 07+  answers can carry AgentCore Policy denials
//                        ({"policy": {"denied": [...]}}); the UI shows them as a
//                        notice under the answer (js/policy.js)
//   browser  module 08+  answers can carry AgentCore Browser sessions
//                        ({"browser": {"sessions": [...]}}); the UI shows what
//                        OneX did on the Ticket App website, the session ID and
//                        the screenshot links (js/browser.js)
//
// The sign-in button itself is not gated by the ping: a module 06 Runtime
// accepts only signed-in requests, so the button appears as soon as the config
// has a Cognito domain and client ID (config.signInConfigured).
//
// The last ping result is cached per agent target, so the config page shows
// the right fields before the next ping finishes.

export const KNOWN_FEATURES = Object.freeze(['memory', 'signIn', 'policy', 'browser']);
export const FEATURES_KEY = 'onex.features.v1';

// Unknown names are dropped: a newer agent must not switch on UI the browser
// does not have.
export function parseFeatures(reply) {
  const list = Array.isArray(reply?.features) ? reply.features : [];
  return new Set(list.filter((name) => KNOWN_FEATURES.includes(name)));
}

function targetOf(config) {
  return `${config?.region ?? ''}|${config?.runtimeArn ?? ''}`;
}

export function loadFeatures(storage, config) {
  try {
    const cached = JSON.parse(storage?.getItem(FEATURES_KEY) ?? 'null');
    if (cached?.target !== targetOf(config)) return new Set();
    return parseFeatures(cached);
  } catch {
    return new Set();
  }
}

export function saveFeatures(storage, config, features) {
  try {
    storage?.setItem(FEATURES_KEY, JSON.stringify({ target: targetOf(config), features: [...features] }));
  } catch {
    // Storage blocked: features still apply until the page is reloaded.
  }
}
