(function()
{
    // site metadata and shared helpers are provided by site_meta.js

    function init() {
    // Mark the active sidebar or submenu link based on current filename.
    // Prefer submenu matches (e.g. projects_github.html) over the parent Projects link.
    try
    {
        var path = window.location.pathname.split('/').pop();
        if (!path) path = 'index.html';

        // Mark top-level sidebar links active when they match the current filename.
        // Submenu parent labels are handled separately below.
        var links = document.querySelectorAll('.sidebarLink');
        links.forEach(function(a){
            if (a.classList && a.classList.contains('sidebarLabel')) return;
            var href = a.getAttribute('href') || a.dataset.href;
            if (!href) return;
            var hrefName = href.split('/').pop();
            if (hrefName === path || (hrefName === 'index.html' && path === 'index.html')) {
                a.classList.add('active');
            } else {
                a.classList.remove('active');
            }
        });

        // Ensure submenu items never carry an active class (clear any leftover state)
        document.querySelectorAll('.submenu a.active').forEach(function(a){ a.classList.remove('active'); });

        // Mark the link for this page with aria-current (screen readers announce it, and the
        // flattened mobile menu highlights it, since submenu links never get .active).
        document.querySelectorAll('.sidenav a').forEach(function(a){
            if (a.classList.contains('brand')) return;
            var href = a.getAttribute('href') || '';
            if (/^https?:/i.test(href)) return;
            if (href.split('/').pop() === path) a.setAttribute('aria-current', 'page');
            else a.removeAttribute('aria-current');
        });
    }
    catch (e)
    {
        console.error('sidebar.js error', e);
    }

    // Generalized handling for submenu parents (mark parent active when it or a child matches)
    try {
        var submenuParents = document.querySelectorAll('.has-submenu');
        submenuParents.forEach(function(parent) {
            var parentLink = parent.querySelector('.sidebarLink');
            if (!parentLink) return;

            // remember original label so we can restore it
            if (!parentLink.dataset.orig) parentLink.dataset.orig = parentLink.textContent.trim();

            // collect submenu anchors scoped to this parent
            var submenuAnchors = Array.prototype.slice.call(parent.querySelectorAll('.submenu a'));

            // ensure submenu anchors never retain an active class
            submenuAnchors.forEach(function(sa){ sa.classList.remove('active'); });

            // find a matching child for current path
            var matchingChild = submenuAnchors.find(function(a){
                var href = a.getAttribute('href') || '';
                return href.split('/').pop() === path;
            });

            var parentHref = ((parentLink.getAttribute('href') || parentLink.dataset.href) || '').split('/').pop();

            // the parent's own page counts as active too
            if (parentHref && parentHref === path) {
                parentLink.classList.add('active');
            }

            // determine if we're on a subpage for this parent
            var onSubpage = false;
            if (matchingChild) onSubpage = true;
            // special case: projects_* filenames map to Projects parent
            if (!onSubpage && parentHref === 'projects.html' && path && path.indexOf('projects_') === 0) onSubpage = true;

            // If on a subpage, enable animated label behavior: show submenu label by default and
            // reveal the parent label on hover (left-shift effect). Otherwise restore original label.
            if (onSubpage) {
                parentLink.classList.add('has-animated');

                var currentText = null;
                if (matchingChild) currentText = matchingChild.textContent.trim();

                // projects_* filename -> derive nicer label
                if (!currentText && parentHref === 'projects.html' && path && path.indexOf('projects_') === 0) {
                    var name = path.replace(/^projects_/, '').replace(/\.html$/i, '');
                    name = name.replace(/[-_]/g, ' ');
                    currentText = name.replace(/\b\w/g, function(ch){ return ch.toUpperCase(); });
                }

                if (!currentText) currentText = parentLink.dataset.orig || '';

                // mark parent active when on the subpage
                parentLink.classList.add('active');

                // inject animated spans if missing
                if (!parentLink.querySelector('.title-current')) {
                    var def = parentLink.dataset.orig || '';
                    parentLink.textContent = '';
                    var curSpan = document.createElement('span'); curSpan.className = 'title-current'; curSpan.textContent = currentText;
                    var defSpan = document.createElement('span'); defSpan.className = 'title-default'; defSpan.textContent = def;
                    parentLink.appendChild(curSpan); parentLink.appendChild(defSpan);
                } else {
                    var cur = parentLink.querySelector('.title-current'); if (cur) cur.textContent = currentText;
                    var defEl = parentLink.querySelector('.title-default'); if (defEl) defEl.textContent = parentLink.dataset.orig || '';
                }

                parent.addEventListener('mouseenter', function(){ parentLink.classList.add('show-default'); });
                parent.addEventListener('mouseleave', function(){ parentLink.classList.remove('show-default'); });
            } else {
                // not on subpage: restore original label and remove animated bits
                if (parentLink.querySelector('.title-current')) {
                    parentLink.textContent = parentLink.dataset.orig || parentLink.textContent;
                }
                parentLink.classList.remove('has-animated', 'show-default');
            }
        });
    } catch (e) {
        console.error('sidebar.js submenu handling error', e);
    }
}


// Load sidebar fragment, inject it, then run init()
function loadSidebarAndInit()
{
    // Fallback used when fetch fails (file:// or network).
    // Keep this in sync with sidebar.html.
    var fallbackHtml = `
    <nav class="sidenav" aria-label="Main navigation">
        <a href="index.html" class="brand">Alexander Lemke<span>Graphics &amp; Engine Programmer</span></a>
        <a href="index.html" class="sidebarLink">Home</a>
        <div class="has-submenu">
          <a href="about.html" class="sidebarLink sidebarLabel">About</a>
          <div class="submenu">
            <a href="bio.html">Bio</a>
            <a href="resume.html">Resume</a>
            <a href="https://www.linkedin.com/in/axlemke" target="_blank" rel="noopener">LinkedIn</a>
            <a href="https://twitter.com/axlemke" target="_blank" rel="noopener">Twitter</a>
          </div>
        </div>
        <div class="has-submenu">
          <a href="projects.html" class="sidebarLink sidebarLabel">Projects</a>
          <div class="submenu">
            <a href="gameography.html">Gameography</a>
            <a href="github.html">GitHub</a>
            <a href="shadertoys.html">Shadertoys</a>
            <a href="student-projects.html">Student Projects</a>
          </div>
        </div>
        <a href="blog.html" class="sidebarLink">Blog</a>
    </nav>
    `;

    function injectSidebar(html)
    {
        document.querySelectorAll('.sidenav').forEach(function(el){ el.remove(); });
        var tmp = document.createElement('div');
        tmp.innerHTML = html.trim();
        var newSide = tmp.firstElementChild;
        if (newSide) document.body.insertBefore(newSide, document.body.firstChild);
    }

    fetch('sidebar.html').then(function(resp)
    {
            if (!resp.ok) throw new Error('no sidebar fragment');
            return resp.text();
        }).then(function(html)
        {
            try
            {
                injectSidebar(html);
            }
            catch (e)
            {
                console.warn('sidebar injection failed', e);
                injectSidebar(fallbackHtml);
            }
        }).catch(function()
        {
            // fetch failed, inject fallback
            try {
                injectSidebar(fallbackHtml);
            } catch (e) {
                console.error('sidebar fallback injection failed', e);
            }
        }).finally(function(){
            init();
            try { injectBackgroundUI(); } catch(e){ console.warn('injectBackgroundUI failed', e); }
        });
    }

// Keep the CSS orbiting lights (#bg-overlay::before/::after) in phase across page loads,
// like the background shader: both use the start time saved in localStorage under
// 'bgShaderGlobalStart'. The elapsed time becomes a negative animation-delay, so each new page
// starts the orbit where the last one left off. The value is wrapped at 2040s, the least
// common multiple of the two ring periods (120s and 85s in style.css), so it stays small.
function syncLightsPhase(overlay){
    try {
        var start = 0;
        try { start = parseInt(window.localStorage.getItem('bgShaderGlobalStart') || '0', 10) || 0; } catch (e) {}
        if (!start) {
            start = Date.now();
            try { window.localStorage.setItem('bgShaderGlobalStart', String(start)); } catch (e) {}
        }
        var elapsed = ((Date.now() - start) / 1000) % 2040;
        overlay.style.setProperty('--bg-lights-elapsed', (-elapsed).toFixed(2) + 's');
    } catch (e) { /* lights just start from 0 */ }
}

// Inject fullscreen background canvas, overlay, toggle button and load shader script
function injectBackgroundUI(){
    if (document.getElementById('bg-canvas')) return;
    try {
        var canvas = document.createElement('canvas'); canvas.id = 'bg-canvas'; canvas.setAttribute('aria-hidden','true');
        var overlay = document.createElement('div'); overlay.id = 'bg-overlay'; overlay.setAttribute('aria-hidden','true');
        syncLightsPhase(overlay);
        var btn = document.createElement('button'); btn.id = 'bg-toggle'; btn.className = 'bg-toggle';

        // shared preference helper from site_meta.js
        var isEnabled = (typeof window.getBgShaderEnabled === 'function') ? window.getBgShaderEnabled() : false;
        btn.type = 'button';
        btn.textContent = isEnabled ? 'Background: on' : 'Background: off';
        btn.setAttribute('aria-pressed', isEnabled ? 'true' : 'false');

        // insert canvas and overlay at top of body so they sit behind the content
        // canvas first, then overlay on top of it (same order as shadertoys.html)
        document.body.insertBefore(overlay, document.body.firstChild);
        document.body.insertBefore(canvas, overlay);
        // set initial visibility based on preference
        canvas.style.display = isEnabled ? 'block' : 'none';
        overlay.style.display = isEnabled ? 'block' : 'none';
        // append toggle near end of body so it's on top
        document.body.appendChild(btn);

        // lazy-load shader script
        var script = document.createElement('script');
        script.src = 'Javascript/background_shader.js';
        script.defer = true;
        document.body.appendChild(script);

    } catch (e) {
        console.warn('injectBackgroundUI error', e);
    }
}

    if (document.readyState === 'loading')
    {
        document.addEventListener('DOMContentLoaded', loadSidebarAndInit);
    }
    else
    {
        loadSidebarAndInit();
    }
})();

// Track whether the user is interacting by mouse; when true, suppress focus-based
// hover styles (so clicking a parent with mouse doesn't leave it styled via :focus-within).
document.addEventListener('mousedown', function(){ document.body.classList.add('using-mouse'); }, true);
document.addEventListener('keydown', function(){ document.body.classList.remove('using-mouse'); }, true);
