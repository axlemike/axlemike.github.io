/* shaders_grid.js
   Shader gallery for shadertoys.html.
   - Loads shadertoys/shaders_public.json (the Shadertoy export). On file:// (where fetch is
     blocked) it loads the generated JS copy instead (tools/build_shader_data.mjs), plus a
     data-URI texture bundle on demand, so shaders also run when the page is opened from disk.
   - Each card shows a pre-rendered preview image (shadertoys/previews/<shader-name>.jpg) so the grid
     looks right on every device, with or without WebGL.
   - "Run" opens a modal that renders the shader live with ShadertoyRunner (WebGL2).
   ES5 only.
*/
(function () {
    'use strict';

    var PREVIEW_DIR = 'shadertoys/previews/';
    var MAX_RENDER_PIXELS = 1280 * 720;   // live render resolution cap (keeps heavy shaders smooth)

    var canRun = !!(window.ShadertoyRunner && window.ShadertoyRunner.supported());

    // ------------------------------------------------------------------ data
    var isFile = location.protocol === 'file:';

    // Load a script once; resolves true/false (works on file://, unlike fetch)
    var scriptLoads = {};
    function loadScript(src) {
        if (!scriptLoads[src]) {
            scriptLoads[src] = new Promise(function (resolve) {
                var s = document.createElement('script');
                s.src = src;
                s.onload = function () { resolve(true); };
                s.onerror = function () { resolve(false); };
                (document.head || document.documentElement).appendChild(s);
            });
        }
        return scriptLoads[src];
    }

    // Over http: fetch the JSON. On file:// (or if the fetch fails): load the generated JS copy.
    function loadShaders() {
        var fromScript = function () {
            return loadScript('Javascript/shadertoys/shaders_public_fallback.js').then(function () {
                return (window.SHADERS_PUBLIC && window.SHADERS_PUBLIC.shaders) ? window.SHADERS_PUBLIC : { shaders: [] };
            });
        };
        if (!window.fetch || isFile) return fromScript();
        return fetch('shadertoys/shaders_public.json')
            .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .catch(function (err) {
                if (window.console) console.warn('shaders_grid: JSON fetch failed, using bundled copy', err);
                return fromScript();
            });
    }

    // On file:// browsers refuse local images as WebGL textures; load the data-URI bundle instead.
    function prepareMedia(item) {
        if (!isFile || !item.textured || window.SHADERTOY_MEDIA) return Promise.resolve();
        return loadScript('shadertoys/media/media_inline.js');
    }

    // "Noise Functions: 1" -> "noise-functions-1" (must match tools/capture_previews.mjs)
    function slugify(name) {
        return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    }

    function describe(entry) {
        var info = entry.info || {};
        var passes = entry.renderpass || [];
        var types = {};
        var code = '';
        passes.forEach(function (rp) {
            code += (rp.code || '') + '\n';
            (rp.inputs || []).forEach(function (inp) { types[inp.type || inp.ctype] = true; });
        });
        var bufferCount = passes.filter(function (rp) { return rp.type === 'buffer'; }).length;
        var title = info.name || info.id || 'Shader';
        return {
            id: info.id,
            title: title,
            slug: slugify(title),
            url: 'https://www.shadertoy.com/view/' + info.id,
            raw: entry,
            runnable: passes.length > 0,
            multipass: bufferCount > 0,
            keyboard: !!types.keyboard || !!entry.hasKeyboard,
            mouse: passes.length ? /\biMouse\b/.test(code) : !!entry.hasMouse,
            audio: !!(types.musicstream || types.music || types.mic),
            textured: !!(types.texture || types.cubemap)
        };
    }

    // ------------------------------------------------------------------ helpers
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }

    function externalLink(url, label, cls) {
        var a = el('a', cls, label);
        a.href = url; a.target = '_blank'; a.rel = 'noopener';
        return a;
    }

    // ------------------------------------------------------------------ cards
    function makeCard(item) {
        var card = el('article', 'shader-card');

        var thumb = el(item.runnable && canRun ? 'button' : 'a', 'shader-thumb');
        if (thumb.tagName === 'A') { thumb.href = item.url; thumb.target = '_blank'; thumb.rel = 'noopener'; }
        else { thumb.type = 'button'; }
        thumb.setAttribute('aria-label', (item.runnable && canRun ? 'Run ' : 'Open on Shadertoy: ') + item.title);

        var img = el('img', 'shader-thumb-img');
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.width = 640; img.height = 360;
        img.onerror = function () { img.style.display = 'none'; card.classList.add('no-preview'); };
        img.src = PREVIEW_DIR + item.slug + '.jpg';
        thumb.appendChild(img);

        if (item.runnable && canRun) thumb.appendChild(el('span', 'shader-thumb-play', '▶'));

        var badges = el('div', 'shader-badges');
        if (item.multipass) badges.appendChild(el('span', 'shader-badge shader-badge-multipass', 'multipass'));
        if (item.keyboard) badges.appendChild(el('span', 'shader-badge', 'keyboard'));
        if (item.mouse) badges.appendChild(el('span', 'shader-badge', 'mouse'));
        if (badges.childNodes.length) thumb.appendChild(badges);

        var body = el('div', 'shader-card-body');
        body.appendChild(el('h3', 'shader-card-title', item.title));
        var actions = el('div', 'shader-card-actions');
        if (item.runnable && canRun) {
            thumb.addEventListener('click', function () { openModal(item, thumb); });
        }
        actions.appendChild(externalLink(item.url, 'Shadertoy', 'shader-btn'));
        body.appendChild(actions);

        card.appendChild(thumb);
        card.appendChild(body);
        return card;
    }

    function renderGrid(items) {
        var root = document.getElementById('shader-grid');
        if (!root) return;
        root.innerHTML = '';
        if (!items.length) {
            root.appendChild(el('p', 'shader-empty', 'Could not load the shader list.'));
            return;
        }
        var grid = el('div', 'shader-grid-inner');
        items.forEach(function (it) { grid.appendChild(makeCard(it)); });
        root.appendChild(grid);

        if (!canRun) {
            var note = el('p', 'shader-note', 'Live previews need WebGL2, which this browser doesn’t support. Each card links to the shader on Shadertoy.');
            root.insertBefore(note, grid);
        }
    }

    // ------------------------------------------------------------------ modal
    var modal = null;

    function stageSize() {
        var vw = window.innerWidth || document.documentElement.clientWidth;
        var vh = window.innerHeight || document.documentElement.clientHeight;
        var w = Math.min(vw - 32, 1280, (vh - 150) * 16 / 9);
        w = Math.max(240, Math.floor(w));
        return { w: w, h: Math.floor(w * 9 / 16) };
    }

    function openModal(item, returnFocus) {
        closeModal();

        var root = el('div', 'shader-modal');
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', item.title);

        var box = el('div', 'shader-modal-box');
        var head = el('div', 'shader-modal-head');
        head.appendChild(el('h2', 'shader-modal-title', item.title));
        head.appendChild(externalLink(item.url, 'Shadertoy', 'shader-btn'));
        var close = el('button', 'shader-modal-close', '✕');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close');
        head.appendChild(close);

        var size = stageSize();
        var stage = el('div', 'shader-stage');
        stage.style.width = size.w + 'px';
        stage.style.height = size.h + 'px';

        var canvas = el('canvas', 'shader-canvas');
        canvas.tabIndex = 0;
        var dpr = Math.min(2, window.devicePixelRatio || 1);
        var rw = size.w * dpr, rh = size.h * dpr;
        if (rw * rh > MAX_RENDER_PIXELS) { var k = Math.sqrt(MAX_RENDER_PIXELS / (rw * rh)); rw *= k; rh *= k; }
        canvas.width = Math.max(1, Math.floor(rw));
        canvas.height = Math.max(1, Math.floor(rh));
        stage.appendChild(canvas);

        var status = el('div', 'shader-status', 'Compiling…');
        stage.appendChild(status);

        var hints = [];
        if (item.mouse) hints.push('Drag on the canvas to interact');
        if (item.keyboard) hints.push('Keyboard controls active (click the canvas first)');
        if (item.audio) hints.push('Music isn’t played here');
        hints.push('Esc to close');
        var hint = el('p', 'shader-modal-hint', hints.join(' · '));

        box.appendChild(head);
        box.appendChild(stage);
        box.appendChild(hint);
        root.appendChild(box);
        document.body.appendChild(root);
        document.documentElement.classList.add('modal-open');

        modal = { root: root, runner: null, returnFocus: returnFocus || null };
        var current = modal;

        close.addEventListener('click', closeModal);
        root.addEventListener('click', function (e) { if (e.target === root) closeModal(); });
        close.focus();

        // Let the modal paint before the (synchronous, sometimes slow) shader compile.
        setTimeout(function () {
            if (modal !== current) return;
            prepareMedia(item).then(function () { if (modal === current) startRunner(); });
        }, 30);

        function startRunner() {
            var runner = window.ShadertoyRunner.create(canvas, item.raw, { basePath: 'shadertoys' });
            if (runner.error) {
                if (window.console) console.warn('Shader "' + item.title + '":', runner.error);
                status.textContent = '';
                status.className = 'shader-status shader-status-error';
                status.appendChild(el('span', null, 'This shader can’t run in this browser. '));
                status.appendChild(externalLink(item.url, 'View it on Shadertoy'));
                return;
            }
            current.runner = runner;
            status.textContent = 'Loading textures…';
            runner.ready.then(function () {
                if (modal !== current) return;
                status.style.display = 'none';
                if (!document.hidden) runner.start();
                if (item.keyboard) { try { canvas.focus(); } catch (e) { /* ignore */ } }
            });
        }
    }

    function closeModal() {
        if (!modal) return;
        var m = modal;
        modal = null;
        if (m.runner) m.runner.destroy();
        if (m.root.parentNode) m.root.parentNode.removeChild(m.root);
        document.documentElement.classList.remove('modal-open');
        if (m.returnFocus) { try { m.returnFocus.focus(); } catch (e) { /* ignore */ } }
    }

    document.addEventListener('keydown', function (e) {
        if (modal && (e.key === 'Escape' || e.keyCode === 27)) closeModal();
    });
    document.addEventListener('visibilitychange', function () {
        if (!modal || !modal.runner) return;
        if (document.hidden) modal.runner.stop(); else modal.runner.start();
    });

    // ------------------------------------------------------------------ boot
    loadShaders().then(function (data) {
        var list = (data && data.shaders) || [];
        // Newest first (info.date is a Unix timestamp string); ties fall back to alphabetical
        var items = list.map(describe).filter(function (it) { return !!it.id; });
        items.sort(function (a, b) {
            var da = Number((a.raw.info || {}).date) || 0;
            var db = Number((b.raw.info || {}).date) || 0;
            return (db - da) || a.title.localeCompare(b.title);
        });
        renderGrid(items);
    });
})();
