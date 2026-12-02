/* sidebar.js
   Builds the site navigation on every page, marks the current page in it, and adds the
   background shader canvas and its on/off toggle. The navigation markup lives only here.
   ES5 only.
*/
(function () {
    'use strict';

    var NAVIGATION_HTML = [
        '<nav class="sidenav" aria-label="Main navigation">',
        '    <a href="index.html" class="brand">Alexander Lemke<span>Graphics &amp; Engine Programmer</span></a>',
        '    <a href="index.html" class="sidebar-link">Home</a>',
        '    <div class="has-submenu">',
        '        <a href="about.html" class="sidebar-link">About</a>',
        '        <div class="submenu">',
        '            <a href="bio.html">Bio</a>',
        '            <a href="resume.html">Resume</a>',
        '            <a href="https://www.linkedin.com/in/axlemke" target="_blank" rel="noopener">LinkedIn</a>',
        '            <a href="https://twitter.com/axlemke" target="_blank" rel="noopener">Twitter</a>',
        '        </div>',
        '    </div>',
        '    <div class="has-submenu">',
        '        <a href="projects.html" class="sidebar-link">Projects</a>',
        '        <div class="submenu">',
        '            <a href="gameography.html">Gameography</a>',
        '            <a href="github.html">GitHub</a>',
        '            <a href="shadertoys.html">Shadertoys</a>',
        '            <a href="student-projects.html">Student Projects</a>',
        '        </div>',
        '    </div>',
        '    <a href="blog.html" class="sidebar-link">Blog</a>',
        '</nav>'
    ].join('\n');

    // "/bio", "/bio.html" and "/" (as index.html) all name a page the way the nav links do.
    function currentPageName() {
        var pageName = window.location.pathname.split('/').pop();
        if (!pageName) {
            return 'index.html';
        }
        if (pageName.indexOf('.') === -1) {
            return pageName + '.html';
        }
        return pageName;
    }

    function linkPageName(link) {
        return (link.getAttribute('href') || '').split('/').pop();
    }

    function injectNavigation() {
        var container = document.createElement('div');
        container.innerHTML = NAVIGATION_HTML;
        var navigation = container.firstElementChild;
        document.body.insertBefore(navigation, document.body.firstChild);
        return navigation;
    }

    function markCurrentPage(navigation, pageName) {
        var topLevelLinks = navigation.querySelectorAll('.sidenav > .sidebar-link');
        Array.prototype.forEach.call(topLevelLinks, function (link) {
            if (linkPageName(link) === pageName) {
                link.classList.add('active');
            }
        });

        // aria-current lets screen readers announce the current page; the flattened mobile menu
        // also uses it to highlight submenu links.
        var allLinks = navigation.querySelectorAll('a:not(.brand)');
        Array.prototype.forEach.call(allLinks, function (link) {
            if (/^https?:/i.test(link.getAttribute('href') || '')) {
                return;
            }
            if (linkPageName(link) === pageName) {
                link.setAttribute('aria-current', 'page');
            }
        });

        var submenuParents = navigation.querySelectorAll('.has-submenu');
        Array.prototype.forEach.call(submenuParents, function (parent) {
            markSubmenuParent(parent, pageName);
        });
    }

    // On one of a parent's subpages the parent shows the subpage's name, and slides back to its
    // own label on hover.
    function markSubmenuParent(parent, pageName) {
        var parentLink = parent.querySelector('.sidebar-link');
        if (linkPageName(parentLink) === pageName) {
            parentLink.classList.add('active');
            return;
        }

        var childLinks = Array.prototype.slice.call(parent.querySelectorAll('.submenu a'));
        var matchingChild = null;
        for (var index = 0; index < childLinks.length; index++) {
            if (linkPageName(childLinks[index]) === pageName) {
                matchingChild = childLinks[index];
                break;
            }
        }
        if (!matchingChild) {
            return;
        }

        var parentLabel = parentLink.textContent.trim();
        var currentTitle = document.createElement('span');
        currentTitle.className = 'title-current';
        currentTitle.textContent = matchingChild.textContent.trim();
        var defaultTitle = document.createElement('span');
        defaultTitle.className = 'title-default';
        defaultTitle.textContent = parentLabel;

        parentLink.textContent = '';
        parentLink.appendChild(currentTitle);
        parentLink.appendChild(defaultTitle);
        parentLink.classList.add('active', 'has-animated');

        parent.addEventListener('mouseenter', function () {
            parentLink.classList.add('show-default');
        });
        parent.addEventListener('mouseleave', function () {
            parentLink.classList.remove('show-default');
        });
    }

    // Fullscreen background canvas, its overlay and the on/off toggle; background_shader.js
    // does the drawing.
    function injectBackground() {
        if (document.getElementById('bg-canvas')) {
            return;
        }
        var enabled = window.getBgShaderEnabled ? window.getBgShaderEnabled() : false;

        var canvas = document.createElement('canvas');
        canvas.id = 'bg-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.display = enabled ? 'block' : 'none';

        var overlay = document.createElement('div');
        overlay.id = 'bg-overlay';
        overlay.setAttribute('aria-hidden', 'true');
        overlay.style.display = enabled ? 'block' : 'none';

        var toggleButton = document.createElement('button');
        toggleButton.id = 'bg-toggle';
        toggleButton.className = 'bg-toggle';
        toggleButton.type = 'button';
        toggleButton.textContent = enabled ? 'Background: on' : 'Background: off';
        toggleButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');

        // Canvas, then overlay, at the start of the body so they sit behind the content;
        // the toggle at the end so it sits on top.
        document.body.insertBefore(overlay, document.body.firstChild);
        document.body.insertBefore(canvas, overlay);
        document.body.appendChild(toggleButton);

        var shaderScript = document.createElement('script');
        shaderScript.src = 'Javascript/background_shader.js';
        shaderScript.defer = true;
        document.body.appendChild(shaderScript);
    }

    function initialize() {
        var navigation = injectNavigation();
        markCurrentPage(navigation, currentPageName());
        injectBackground();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize);
    } else {
        initialize();
    }

    // While the mouse is in use, hide focus-based hover styles, so clicking a parent item
    // doesn't leave it highlighted through :focus-within.
    document.addEventListener('mousedown', function () {
        document.body.classList.add('using-mouse');
    }, true);
    document.addEventListener('keydown', function () {
        document.body.classList.remove('using-mouse');
    }, true);
})();
