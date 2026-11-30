/* gameography.js
   Adds key art to rows of the Gameography list. The CSS reserves space at the right end of each
   row (after the studio and year); the art starts after the year, fading in, and runs to the right end of the row in two layers:
   - a soft, blurred wash of the art's colours, and
   - the featured part of the art (logo or character), sharp, fading in and out at its edges.
   Art comes from window.GAMEOGRAPHY_ART (Javascript/gameography_art.js); rows without art are
   left exactly as they are. ES5 only.
*/
(function () {
    'use strict';

    var ART = window.GAMEOGRAPHY_ART || {};
    var GAP = 8;         // px between the year and where the art starts
    var MAX_LEN = 170;   // px; the art is never longer than this (it sits at the right end of the row)
    var FADE = 36;       // px the art takes to fade in / out
    var MIN_ROOM = 72;   // px; with less room than this after the year (e.g. phones), only a faint wash is shown

    var rows = [];

    function textRight(el, origin) {
        // Right edge of the actual text (the title span itself stretches to fill the row)
        var r = el.getBoundingClientRect();
        if (document.createRange) {
            var range = document.createRange();
            range.selectNodeContents(el);
            r = range.getBoundingClientRect();
        }
        return r.right - origin.left;
    }

    function px(n) { return Math.round(n) + 'px'; }

    function setMask(el, mask) {
        el.style.webkitMaskImage = mask;
        el.style.maskImage = mask;
    }

    function layout(row) {
        var box = row.li.getBoundingClientRect();
        var W = box.width, H = box.height;
        if (!W || !H) return;
        var f = row.focus, aspect = row.aspect;

        // The art sits at the right end of the row, after the year
        var metaBox = row.meta.getBoundingClientRect();
        var titleBox = row.title.getBoundingClientRect();
        var areaL = metaBox.right - box.left + GAP;
        var len = Math.min(MAX_LEN, W - areaL);
        var start = W - len;
        var end = start + len;
        // No art when the studio/year wrapped under the title or there is no room left on the line
        var wrapped = metaBox.top - titleBox.top > 6 || len < MIN_ROOM;
        row.bg.style.display = row.fg.style.display = wrapped ? 'none' : '';
        if (wrapped) return;

        // Background layer: a soft wash of the art's colours behind it
        row.bg.style.left = px(start);
        row.bg.style.width = px(len);
        setMask(row.bg, 'linear-gradient(to right, transparent 0, #000 55%, #000 100%)');

        // Feature layer: focus area fitted into the middle of that space
        var coreL = start + FADE * 0.5;
        var coreR = end - 4;
        var cw = coreR - coreL;
        var fw = Math.max(0.01, f[2] - f[0]), fh = Math.max(0.01, f[3] - f[1]);
        var iw = Math.min((cw * 0.8) / fw, (H * 0.94 * aspect) / fh);
        iw = Math.max(iw, H * aspect); // always fill the row height
        var ih = iw / aspect;

        var ix = (coreL + coreR) / 2 - ((f[0] + f[2]) / 2) * iw;
        var iy = H / 2 - ((f[1] + f[3]) / 2) * ih;
        iy = Math.min(0, Math.max(H - ih, iy));
        if (ix + iw < end) ix = end - iw; // always reach the right end of the row

        var l = Math.max(start, ix), r = Math.min(end, ix + iw);
        if (r - l < 40) { row.fg.style.display = 'none'; return; }
        row.fg.style.display = '';
        row.fg.style.left = px(l);
        row.fg.style.width = px(r - l);
        // The banner file is only the crop of the original (tools/build_banners.py); place it where that part
        // of the full iw x ih image would be
        var c = row.crop;
        row.fg.style.backgroundSize = px((c[2] - c[0]) * iw) + ' ' + px((c[3] - c[1]) * ih);
        row.fg.style.backgroundPosition = px(ix + c[0] * iw - l) + ' ' + px(iy + c[1] * ih);

        // Soft fade in from the dark row, reaching full strength around the middle; no fade on the right
        setMask(row.fg, 'linear-gradient(to right, transparent 0, rgba(0,0,0,0.35) 25%, #000 50%, #000 100%)');
    }

    var items = document.querySelectorAll('#gameography .game-list li');
    Array.prototype.forEach.call(items, function (li) {
        var title = li.querySelector('.game-title');
        var meta = li.querySelector('.game-meta');
        if (!title || !meta) return;
        var entry = ART[title.textContent.trim()];
        if (!entry || !entry.image) return;

        var url = 'url("' + entry.image + '")';
        var bg = document.createElement('span');
        bg.className = 'game-banner game-banner-bg';
        bg.setAttribute('aria-hidden', 'true');
        bg.style.backgroundImage = url;
        var fg = document.createElement('span');
        fg.className = 'game-banner game-banner-fg';
        fg.setAttribute('aria-hidden', 'true');
        fg.style.backgroundImage = url;
        li.insertBefore(fg, li.firstChild);
        li.insertBefore(bg, li.firstChild);
        li.classList.add('has-banner');

        rows.push({ li: li, bg: bg, fg: fg, title: title, meta: meta,
                    focus: entry.focus || [0.25, 0.25, 0.75, 0.75], aspect: entry.aspect || 16 / 9,
                    crop: entry.crop || [0, 0, 1, 1] });
    });

    if (!rows.length) return;

    function layoutAll() { rows.forEach(layout); }
    layoutAll();
    // Fonts can change text widths after the first layout
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutAll);

    var pending = false;
    window.addEventListener('resize', function () {
        if (pending) return;
        pending = true;
        (window.requestAnimationFrame || setTimeout)(function () { pending = false; layoutAll(); });
    });
})();
