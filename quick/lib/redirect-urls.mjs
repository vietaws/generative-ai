import { pathToFileURL } from 'node:url';

export const PLACEHOLDER = 'https://localhost/quick-placeholder';

const MAX_URL_LENGTH = 1024;

/**
 * Validate a Quick OAuth redirect URL.
 *
 * @param {unknown} url
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function validateRedirectUrl(url) {
  if (typeof url !== 'string') {
    return { ok: false, reason: 'Redirect URL must be a string.' };
  }
  if (!url.startsWith('https://')) {
    return { ok: false, reason: 'Redirect URL must start with https://.' };
  }
  if (url.length > MAX_URL_LENGTH) {
    return { ok: false, reason: `Redirect URL must be at most ${MAX_URL_LENGTH} characters.` };
  }
  if (url.includes(',')) {
    return { ok: false, reason: 'Redirect URL must not contain a comma.' };
  }
  if (/\s/u.test(url)) {
    return { ok: false, reason: 'Redirect URL must not contain whitespace.' };
  }

  try {
    new URL(url);
  } catch {
    return { ok: false, reason: 'Redirect URL must be a valid URL.' };
  }

  return { ok: true };
}

/**
 * Merge current and added redirect URLs, preserving first-seen order.
 *
 * @param {string[]} current
 * @param {string[]} added
 * @returns {string[]}
 */
export function mergeRedirectUrls(current, added) {
  const unique = [...new Set([...current, ...added])];
  const realUrls = unique.filter((url) => url !== PLACEHOLDER);
  return realUrls.length > 0 ? realUrls : [PLACEHOLDER];
}

function runCli(args) {
  const [command, currentCsv, url, ...extra] = args;

  if (command !== 'merge' || currentCsv === undefined || url === undefined || extra.length > 0) {
    console.error('Usage: node lib/redirect-urls.mjs merge <currentCsv> <url>');
    return 2;
  }

  const current = currentCsv === '' ? [] : currentCsv.split(',');
  for (const currentUrl of current) {
    const result = validateRedirectUrl(currentUrl);
    if (!result.ok) {
      console.error(`Invalid current redirect URL: ${result.reason}`);
      return 2;
    }
  }

  const addedResult = validateRedirectUrl(url);
  if (!addedResult.ok) {
    console.error(addedResult.reason);
    return 2;
  }

  console.log(mergeRedirectUrls(current, [url]).join(','));
  return 0;
}

const isCli = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCli) {
  process.exitCode = runCli(process.argv.slice(2));
}
