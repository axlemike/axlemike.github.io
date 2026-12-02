// Site-wide metadata and helpers shared by the other scripts.
window.SITE_YEAR = new Date().getFullYear();

// Whether the background shader should run: a stored preference wins, otherwise on unless the
// visitor prefers reduced motion.
window.getBgShaderEnabled = function () {
    var storedValue = null;
    // localStorage throws a SecurityError when storage is blocked (some private modes).
    try {
        storedValue = window.localStorage.getItem('bgShaderEnabled');
    } catch (error) {
        storedValue = null;
    }
    if (storedValue === '1') {
        return true;
    }
    if (storedValue === '0') {
        return false;
    }
    return !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
};

window.setBgShaderEnabled = function (enabled) {
    try {
        window.localStorage.setItem('bgShaderEnabled', enabled ? '1' : '0');
    } catch (error) {
        // Storage blocked: the choice only lasts for this page view.
    }
};

document.addEventListener('DOMContentLoaded', function () {
    var yearElements = document.querySelectorAll('.copyright-year');
    for (var index = 0; index < yearElements.length; index++) {
        yearElements[index].textContent = window.SITE_YEAR;
    }
});
