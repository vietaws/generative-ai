// Light / dark theme. "system" (the default) follows the OS setting through
// the prefers-color-scheme media query in styles.css; "light" and "dark"
// override it with data-theme on <html>. theme-init.js applies the saved
// choice before the first paint; this module handles changes.

export const THEME_KEY = 'onex.theme.v1';
export const THEMES = Object.freeze(['system', 'light', 'dark']);
export const DEFAULT_THEME = 'system';

export function normalizeTheme(value) {
  return THEMES.includes(value) ? value : DEFAULT_THEME;
}

export function loadTheme(storage) {
  try {
    return normalizeTheme(storage?.getItem(THEME_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyTheme(root, value) {
  const theme = normalizeTheme(value);
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  return theme;
}

export function saveTheme(storage, value) {
  const theme = normalizeTheme(value);
  try {
    if (theme === DEFAULT_THEME) storage?.removeItem(THEME_KEY);
    else storage?.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked (private mode): the theme still applies for this page.
  }
  return theme;
}
