// Loaded as a classic (blocking) script in <head> so a saved light/dark choice
// is applied before the first paint, without a flash of the other theme.
// Keep the key and values in sync with theme.js.
(function () {
  try {
    var theme = localStorage.getItem('onex.theme.v1');
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  } catch (error) {
    // Storage blocked: follow the system setting.
  }
})();
