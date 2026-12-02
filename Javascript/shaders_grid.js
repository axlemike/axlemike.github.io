/* shaders_grid.js
   Shader gallery for shadertoys.html.
   - Loads shadertoys/shaders_public.json (the Shadertoy export). On file://, where fetch is
     blocked, it loads the generated JS copy instead (tools/build_shader_data.mjs), plus a
     data-URI texture bundle on demand, so shaders also run when the page is opened from disk.
   - Each card shows a pre-rendered preview (shadertoys/previews/<shader-name>.webp), so the grid
     looks right on every device, with or without WebGL.
   - The play button opens a modal that renders the shader live with ShadertoyRunner (WebGL2).
   ES5 only.
*/
(function () {
    'use strict';

    var PREVIEW_DIRECTORY = 'shadertoys/previews/';
    var MAX_RENDER_PIXELS = 1280 * 720;   // live render resolution cap, keeps heavy shaders smooth
    var MODAL_COMPILE_DELAY_MILLISECONDS = 30;

    var canRun = !!(window.ShadertoyRunner && window.ShadertoyRunner.supported());
    var isFileProtocol = (location.protocol === 'file:');

    // Loads a script once and resolves true or false; unlike fetch this works on file://
    var scriptLoads = {};
    function loadScript(source) {
        if (!scriptLoads[source]) {
            scriptLoads[source] = new Promise(function (resolve) {
                var script = document.createElement('script');
                script.src = source;
                script.onload = function () {
                    resolve(true);
                };
                script.onerror = function () {
                    resolve(false);
                };
                document.head.appendChild(script);
            });
        }
        return scriptLoads[source];
    }

    // Over http: fetch the JSON. On file://, or if the fetch fails: load the generated JS copy.
    function loadShaders() {
        function loadFromScript() {
            return loadScript('Javascript/shadertoys/shaders_public_fallback.js').then(function () {
                return (window.SHADERS_PUBLIC && window.SHADERS_PUBLIC.shaders) ? window.SHADERS_PUBLIC : { shaders: [] };
            });
        }
        if (isFileProtocol) {
            return loadFromScript();
        }
        return fetch('shadertoys/shaders_public.json').then(function (response) {
            if (!response.ok) {
                throw new Error('HTTP ' + response.status);
            }
            return response.json();
        }).catch(function (error) {
            console.warn('shaders_grid: JSON fetch failed, using bundled copy', error);
            return loadFromScript();
        });
    }

    // On file:// browsers refuse local images as WebGL textures, so load the data-URI bundle instead.
    function prepareMedia(item) {
        if (!isFileProtocol || !item.textured || window.SHADERTOY_MEDIA) {
            return Promise.resolve();
        }
        return loadScript('shadertoys/media/media_inline.js');
    }

    // "Noise Functions: 1" -> "noise-functions-1" (must match tools/capture_previews.mjs)
    function slugify(name) {
        return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    }

    function describeShader(entry) {
        var info = entry.info || {};
        var renderPasses = entry.renderpass || [];
        var inputTypes = {};
        var code = '';
        renderPasses.forEach(function (renderPass) {
            code += (renderPass.code || '') + '\n';
            (renderPass.inputs || []).forEach(function (input) {
                inputTypes[input.type || input.ctype] = true;
            });
        });
        var bufferCount = renderPasses.filter(function (renderPass) {
            return renderPass.type === 'buffer';
        }).length;
        var title = info.name || info.id || 'Shader';
        return {
            id: info.id,
            title: title,
            slug: slugify(title),
            url: 'https://www.shadertoy.com/view/' + info.id,
            date: Number(info.date) || 0,
            raw: entry,
            runnable: renderPasses.length > 0,
            multipass: bufferCount > 0,
            keyboard: !!inputTypes.keyboard || !!entry.hasKeyboard,
            mouse: (renderPasses.length > 0) ? /\biMouse\b/.test(code) : !!entry.hasMouse,
            textured: !!(inputTypes.texture || inputTypes.cubemap)
        };
    }

    function createElement(tagName, className, text) {
        var element = document.createElement(tagName);
        if (className) {
            element.className = className;
        }
        if (text != null) {
            element.textContent = text;
        }
        return element;
    }

    function createExternalLink(url, label, className) {
        var link = createElement('a', className, label);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener';
        return link;
    }

    function createCard(item) {
        var card = createElement('article', 'shader-card');
        var runsHere = item.runnable && canRun;

        var thumbnail = null;
        if (runsHere) {
            thumbnail = createElement('button', 'shader-thumb');
            thumbnail.type = 'button';
            thumbnail.setAttribute('aria-label', 'Run ' + item.title);
            thumbnail.addEventListener('click', function () {
                openModal(item, thumbnail);
            });
        } else {
            thumbnail = createExternalLink(item.url, null, 'shader-thumb');
            thumbnail.setAttribute('aria-label', 'Open on Shadertoy: ' + item.title);
        }

        var image = createElement('img', 'shader-thumb-img');
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.width = 640;
        image.height = 360;
        image.onerror = function () {
            image.style.display = 'none';
            card.classList.add('no-preview');
        };
        image.src = PREVIEW_DIRECTORY + item.slug + '.webp';
        thumbnail.appendChild(image);

        if (runsHere) {
            thumbnail.appendChild(createElement('span', 'shader-thumb-play', '▶'));
        }

        var badges = createElement('div', 'shader-badges');
        if (item.multipass) {
            badges.appendChild(createElement('span', 'shader-badge shader-badge-multipass', 'multipass'));
        }
        if (item.keyboard) {
            badges.appendChild(createElement('span', 'shader-badge', 'keyboard'));
        }
        if (item.mouse) {
            badges.appendChild(createElement('span', 'shader-badge', 'mouse'));
        }
        if (badges.childNodes.length > 0) {
            thumbnail.appendChild(badges);
        }

        var body = createElement('div', 'shader-card-body');
        body.appendChild(createElement('h3', 'shader-card-title', item.title));
        var actions = createElement('div', 'shader-card-actions');
        actions.appendChild(createExternalLink(item.url, 'Shadertoy', 'pill-button'));
        body.appendChild(actions);

        card.appendChild(thumbnail);
        card.appendChild(body);
        return card;
    }

    function renderGrid(items) {
        var root = document.getElementById('shader-grid');
        if (!root) {
            return;
        }
        root.innerHTML = '';
        if (items.length === 0) {
            root.appendChild(createElement('p', 'shader-empty', 'Could not load the shader list.'));
            return;
        }
        if (!canRun) {
            root.appendChild(createElement('p', 'shader-note', 'Live previews need WebGL2, which this browser doesn’t support. Each card links to the shader on Shadertoy.'));
        }
        var grid = createElement('div', 'shader-grid-inner');
        items.forEach(function (item) {
            grid.appendChild(createCard(item));
        });
        root.appendChild(grid);
    }

    var modal = null;

    // 16:9 stage that fits the window, leaving room for the modal's header and hint
    function stageSize() {
        var viewportWidth = window.innerWidth || document.documentElement.clientWidth;
        var viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        var width = Math.min(viewportWidth - 32, 1280, ((viewportHeight - 150) * 16) / 9);
        width = Math.max(240, Math.floor(width));
        return { width: width, height: Math.floor((width * 9) / 16) };
    }

    function createModalCanvas(size) {
        var canvas = createElement('canvas', 'shader-canvas');
        canvas.tabIndex = 0;
        var pixelRatio = Math.min(2, window.devicePixelRatio || 1);
        var renderWidth = size.width * pixelRatio;
        var renderHeight = size.height * pixelRatio;
        if ((renderWidth * renderHeight) > MAX_RENDER_PIXELS) {
            var shrink = Math.sqrt(MAX_RENDER_PIXELS / (renderWidth * renderHeight));
            renderWidth *= shrink;
            renderHeight *= shrink;
        }
        canvas.width = Math.max(1, Math.floor(renderWidth));
        canvas.height = Math.max(1, Math.floor(renderHeight));
        return canvas;
    }

    function openModal(item, returnFocusElement) {
        closeModal();

        var root = createElement('div', 'shader-modal');
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', item.title);

        var box = createElement('div', 'shader-modal-box');
        var head = createElement('div', 'shader-modal-head');
        head.appendChild(createElement('h2', 'shader-modal-title', item.title));
        head.appendChild(createExternalLink(item.url, 'Shadertoy', 'pill-button'));
        var closeButton = createElement('button', 'shader-modal-close', '✕');
        closeButton.type = 'button';
        closeButton.setAttribute('aria-label', 'Close');
        head.appendChild(closeButton);

        var size = stageSize();
        var stage = createElement('div', 'shader-stage');
        stage.style.width = size.width + 'px';
        stage.style.height = size.height + 'px';

        var canvas = createModalCanvas(size);
        stage.appendChild(canvas);

        var status = createElement('div', 'shader-status', 'Compiling…');
        stage.appendChild(status);

        var hints = [];
        if (item.mouse) {
            hints.push('Drag on the canvas to interact');
        }
        if (item.keyboard) {
            hints.push('Keyboard controls active (click the canvas first)');
        }
        hints.push('Esc to close');

        box.appendChild(head);
        box.appendChild(stage);
        box.appendChild(createElement('p', 'shader-modal-hint', hints.join(' · ')));
        root.appendChild(box);
        document.body.appendChild(root);
        document.documentElement.classList.add('modal-open');

        var currentModal = { root: root, runner: null, returnFocusElement: returnFocusElement || null };
        modal = currentModal;

        closeButton.addEventListener('click', closeModal);
        root.addEventListener('click', function (event) {
            if (event.target === root) {
                closeModal();
            }
        });
        closeButton.focus();

        function startRunner() {
            var runner = window.ShadertoyRunner.create(canvas, item.raw, { basePath: 'shadertoys' });
            if (runner.error) {
                console.warn('Shader "' + item.title + '":', runner.error);
                status.textContent = '';
                status.className = 'shader-status shader-status-error';
                status.appendChild(createElement('span', null, 'This shader can’t run in this browser. '));
                status.appendChild(createExternalLink(item.url, 'View it on Shadertoy'));
                return;
            }
            currentModal.runner = runner;
            status.textContent = 'Loading textures…';
            runner.ready.then(function () {
                if (modal !== currentModal) {
                    return;
                }
                status.style.display = 'none';
                if (!document.hidden) {
                    runner.start();
                }
                if (item.keyboard) {
                    canvas.focus();
                }
            });
        }

        // Let the modal paint before the synchronous, sometimes slow, shader compile
        setTimeout(function () {
            if (modal !== currentModal) {
                return;
            }
            prepareMedia(item).then(function () {
                if (modal === currentModal) {
                    startRunner();
                }
            });
        }, MODAL_COMPILE_DELAY_MILLISECONDS);
    }

    function closeModal() {
        if (!modal) {
            return;
        }
        var closingModal = modal;
        modal = null;
        if (closingModal.runner) {
            closingModal.runner.destroy();
        }
        closingModal.root.parentNode.removeChild(closingModal.root);
        document.documentElement.classList.remove('modal-open');
        if (closingModal.returnFocusElement) {
            closingModal.returnFocusElement.focus();
        }
    }

    document.addEventListener('keydown', function (event) {
        if (modal && (event.key === 'Escape')) {
            closeModal();
        }
    });
    document.addEventListener('visibilitychange', function () {
        if (!modal || !modal.runner) {
            return;
        }
        if (document.hidden) {
            modal.runner.stop();
        } else {
            modal.runner.start();
        }
    });

    // Newest first (info.date is a Unix timestamp string); ties fall back to alphabetical
    loadShaders().then(function (data) {
        var items = ((data && data.shaders) || []).map(describeShader).filter(function (item) {
            return !!item.id;
        });
        items.sort(function (first, second) {
            return (second.date - first.date) || first.title.localeCompare(second.title);
        });
        renderGrid(items);
    });
})();
