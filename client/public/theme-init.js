// Applies the saved theme before the app or stylesheet loads, so a reload never flashes the wrong colours.
// Kept as an external file (not inline) because the Content-Security-Policy only allows scripts from 'self'.
(function () {
  var theme = 'light';
  try { if (localStorage.getItem('theme') === 'dark') theme = 'dark'; } catch (e) { /* storage blocked: keep light */ }
  var root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  root.style.backgroundColor = theme === 'dark' ? '#090d16' : '#e2e8f0'; // matches --color-canvas; cleared on first toggle
})();
