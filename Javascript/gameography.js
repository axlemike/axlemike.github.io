/* gameography.js
   Adds key art to the rows of the Gameography list. style.css reserves space at the right end of
   each row, after the studio and year; the art fills that space in two layers:
   - a soft, blurred wash of the art's colours, and
   - the featured part of the art (logo or character), sharp, fading in from the left.
   Art comes from window.GAMEOGRAPHY_ART (Javascript/gameography_art.js); rows without art are
   left as they are. tools/build_banners.py mirrors layoutRow(), so keep the two in step.
   ES5 only.
*/
(function () {
    'use strict';

    var ART = window.GAMEOGRAPHY_ART || {};
    var YEAR_GAP = 8;            // px between the year and where the art can start
    var MAX_ART_LENGTH = 170;    // px; the art is never longer than this
    var FADE_LENGTH = 36;        // px the art takes to fade in
    var MIN_ART_LENGTH = 72;     // px; with less room than this after the year, no art is shown
    var MIN_VISIBLE_LENGTH = 40; // px; a feature layer narrower than this is hidden

    var rows = [];

    function toPixels(value) {
        return Math.round(value) + 'px';
    }

    function setMask(element, mask) {
        element.style.webkitMaskImage = mask;
        element.style.maskImage = mask;
    }

    function layoutRow(row) {
        var rowBox = row.listItem.getBoundingClientRect();
        var rowWidth = rowBox.width;
        var rowHeight = rowBox.height;
        if ((rowWidth === 0) || (rowHeight === 0)) {
            return;
        }
        var focus = row.focus;
        var aspect = row.aspect;

        var metaBox = row.meta.getBoundingClientRect();
        var titleBox = row.title.getBoundingClientRect();
        var areaLeft = metaBox.right - rowBox.left + YEAR_GAP;
        var artLength = Math.min(MAX_ART_LENGTH, rowWidth - areaLeft);
        var artStart = rowWidth - artLength;
        var artEnd = artStart + artLength;

        // No art when the studio and year wrapped under the title, or there is no room left
        var metaWrapped = (metaBox.top - titleBox.top) > 6;
        var hidden = metaWrapped || (artLength < MIN_ART_LENGTH);
        row.background.style.display = hidden ? 'none' : '';
        row.feature.style.display = hidden ? 'none' : '';
        if (hidden) {
            return;
        }

        row.background.style.left = toPixels(artStart);
        row.background.style.width = toPixels(artLength);
        setMask(row.background, 'linear-gradient(to right, transparent 0, #000 55%, #000 100%)');

        // Fit the focus area into the middle of the art space, always filling the row height
        var coreLeft = artStart + (FADE_LENGTH * 0.5);
        var coreRight = artEnd - 4;
        var coreWidth = coreRight - coreLeft;
        var focusWidth = Math.max(0.01, focus[2] - focus[0]);
        var focusHeight = Math.max(0.01, focus[3] - focus[1]);
        var imageWidth = Math.min((coreWidth * 0.8) / focusWidth, (rowHeight * 0.94 * aspect) / focusHeight);
        imageWidth = Math.max(imageWidth, rowHeight * aspect);
        var imageHeight = imageWidth / aspect;

        var imageX = ((coreLeft + coreRight) / 2) - (((focus[0] + focus[2]) / 2) * imageWidth);
        var imageY = (rowHeight / 2) - (((focus[1] + focus[3]) / 2) * imageHeight);
        imageY = Math.min(0, Math.max(rowHeight - imageHeight, imageY));
        if ((imageX + imageWidth) < artEnd) {
            imageX = artEnd - imageWidth;
        }

        var visibleLeft = Math.max(artStart, imageX);
        var visibleRight = Math.min(artEnd, imageX + imageWidth);
        if ((visibleRight - visibleLeft) < MIN_VISIBLE_LENGTH) {
            row.feature.style.display = 'none';
            return;
        }
        row.feature.style.left = toPixels(visibleLeft);
        row.feature.style.width = toPixels(visibleRight - visibleLeft);

        // The banner file holds only a crop of the original (tools/build_banners.py); place it
        // where that part of the full imageWidth x imageHeight image would be.
        var crop = row.crop;
        row.feature.style.backgroundSize = toPixels((crop[2] - crop[0]) * imageWidth) + ' ' + toPixels((crop[3] - crop[1]) * imageHeight);
        row.feature.style.backgroundPosition = toPixels(imageX + (crop[0] * imageWidth) - visibleLeft) + ' ' + toPixels(imageY + (crop[1] * imageHeight));

        setMask(row.feature, 'linear-gradient(to right, transparent 0, rgba(0,0,0,0.35) 25%, #000 50%, #000 100%)');
    }

    function createBannerLayer(className, imageUrl) {
        var layer = document.createElement('span');
        layer.className = 'game-banner ' + className;
        layer.setAttribute('aria-hidden', 'true');
        layer.style.backgroundImage = 'url("' + imageUrl + '")';
        return layer;
    }

    var listItems = document.querySelectorAll('#gameography .game-list li');
    Array.prototype.forEach.call(listItems, function (listItem) {
        var title = listItem.querySelector('.game-title');
        var meta = listItem.querySelector('.game-meta');
        if (!title || !meta) {
            return;
        }
        var art = ART[title.textContent.trim()];
        if (!art || !art.image) {
            return;
        }

        var background = createBannerLayer('game-banner-bg', art.image);
        var feature = createBannerLayer('game-banner-fg', art.image);
        listItem.insertBefore(feature, listItem.firstChild);
        listItem.insertBefore(background, listItem.firstChild);
        listItem.classList.add('has-banner');

        rows.push({
            listItem: listItem,
            background: background,
            feature: feature,
            title: title,
            meta: meta,
            focus: art.focus || [0.25, 0.25, 0.75, 0.75],
            aspect: art.aspect || (16 / 9),
            crop: art.crop || [0, 0, 1, 1]
        });
    });

    if (rows.length === 0) {
        return;
    }

    function layoutAllRows() {
        rows.forEach(layoutRow);
    }
    layoutAllRows();

    // Web fonts can change text widths after the first layout
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(layoutAllRows);
    }

    var layoutPending = false;
    window.addEventListener('resize', function () {
        if (layoutPending) {
            return;
        }
        layoutPending = true;
        window.requestAnimationFrame(function () {
            layoutPending = false;
            layoutAllRows();
        });
    });
})();
