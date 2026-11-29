// Central site metadata and shared helpers.
window.SITE_YEAR = new Date().getFullYear();

// Single source of truth for whether the background shader should run.
// Stored preference wins; otherwise default ON unless the user prefers reduced motion.
window.getBgShaderEnabled = function () {
  try {
    var v = localStorage.getItem('bgShaderEnabled');
    if (v === '1') return true;
    if (v === '0') return false;
  } catch (e) { /* storage unavailable (private mode etc.) */ }
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  } catch (e) {}
  return true;
};

window.setBgShaderEnabled = function (enabled) {
  try { localStorage.setItem('bgShaderEnabled', enabled ? '1' : '0'); } catch (e) {}
};

// Set copyright year in all .copyright-year spans
document.addEventListener('DOMContentLoaded', function () {
  var spans = document.querySelectorAll('.copyright-year');
  for (var i = 0; i < spans.length; i++) {
    spans[i].textContent = window.SITE_YEAR;
  }
});
