/* background_shader.js
   Fullscreen animated background, loaded by sidebar.js.
   - WebGL1 / GLSL ES 1.00 and ES5 JavaScript, so it runs in every WebGL-capable browser.
   - Coordinates are normalised by the shorter screen side, so the triangle stays centred and in
     proportion on phones, 16:9, 21:9 and 32:9.
   - Renders at a reduced, pixel-capped resolution at ~30fps, and pauses while the tab is hidden.
   - Handles context loss, and falls back to a static CSS gradient without WebGL.
   - prefers-reduced-motion draws one still frame instead of animating.
   - Also draws the coloured "test point lights" orbiting the screen centre; the static CSS
     fallback in style.css copies them, so retune both together.
*/
(function () {
    'use strict';

    if (window.backgroundShaderLoaded) {
        return;
    }
    window.backgroundShaderLoaded = true;

    var canvas = document.getElementById('bg-canvas');
    if (!canvas) {
        return;
    }

    var rootElement = document.documentElement;
    var overlay = document.getElementById('bg-overlay');
    var toggleButton = document.getElementById('bg-toggle');

    var MAX_PIXELS = 1200000;   // ~1.2MP buffer cap, so 4K and 32:9 cost the same as a laptop
    var FRAME_MILLISECONDS = 1000 / 30;
    var TWO_PI = Math.PI * 2;

    // localStorage throws a SecurityError when storage is blocked (some private modes).
    function readStorage(key) {
        try {
            return window.localStorage.getItem(key);
        } catch (error) {
            return null;
        }
    }

    function writeStorage(key, value) {
        try {
            window.localStorage.setItem(key, value);
        } catch (error) {
            // Storage blocked: nothing persists, which is fine.
        }
    }

    var enabled = window.getBgShaderEnabled ? window.getBgShaderEnabled() : (readStorage('bgShaderEnabled') !== '0');
    var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    // A start time kept across page loads, so the animation stays in phase between pages
    var globalStartTime = parseInt(readStorage('bgShaderGlobalStart') || '0', 10) || 0;
    if (!globalStartTime) {
        globalStartTime = Date.now();
        writeStorage('bgShaderGlobalStart', String(globalStartTime));
    }

    var VERTEX_SHADER = [
        'attribute vec2 position;',
        'void main() {',
        '    gl_Position = vec4(position, 0.0, 1.0);',
        '}'
    ].join('\n');

    var FRAGMENT_SHADER = [
        '#ifdef GL_FRAGMENT_PRECISION_HIGH',
        'precision highp float;',
        '#else',
        'precision mediump float;',
        '#endif',
        'uniform vec2 u_resolution;',
        'uniform float u_angle;',  // rotation, wrapped to [0, 2pi) on the CPU
        'uniform float u_drift;',  // grid drift, wrapped to [0, 1)
        'uniform float u_pulse;',  // 0..1 slow breathing
        'uniform vec2 u_orbit;',   // light ring angles (outer, inner), wrapped to [0, 2pi) on the CPU
        '',
        'const float K = 1.7320508;',            // sqrt(3)
        'const float TRIANGLE_SCALE = 3.2;',     // circumradius = (2/sqrt3)/3.2 ~ 0.36 of the short side
        'const float GRID_CELLS = 9.0;',         // grid cells per short side
        'const float OUTER_RING_RADIUS = 0.345;',
        'const float INNER_RING_RADIUS = 0.21;',
        '',
        'mat2 rotation(float angle) {',
        '    float c = cos(angle);',
        '    float s = sin(angle);',
        '    return mat2(c, -s, s, c);',
        '}',
        '',
        // Exact SDF of an equilateral triangle with vertices (-1,-1/k), (1,-1/k), (0,2/k)
        'float triangleDistance(vec2 p) {',
        '    p.x = abs(p.x) - 1.0;',
        '    p.y = p.y + 1.0 / K;',
        '    if (p.x + K * p.y > 0.0) {',
        '        p = vec2(p.x - K * p.y, -K * p.x - p.y) / 2.0;',
        '    }',
        '    p.x -= clamp(p.x, -2.0, 0.0);',
        '    return -length(p) * sign(p.y);',
        '}',
        '',
        'float edgeFunction(vec2 a, vec2 b, vec2 p) {',
        '    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);',
        '}',
        '',
        'float hash(vec2 p) {',
        '    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);',
        '}',
        '',
        // Soft point light with no hot core: full strength at the centre, 1/2 at 14% of the
        // radius, 0.18 at 42%, 0 at the edge.
        'float lightFalloff(float r) {',
        '    if (r < 0.14) {',
        '        return mix(1.0, 0.5, r / 0.14);',
        '    }',
        '    if (r < 0.42) {',
        '        return mix(0.5, 0.183, (r - 0.14) / 0.28);',
        '    }',
        '    return mix(0.183, 0.0, clamp((r - 0.42) / 0.58, 0.0, 1.0));',
        '}',
        '',
        // Alpha-blends one light over the colour; positions are in units of the longer screen side
        'vec3 addLight(vec3 color, vec2 position, vec2 center, float radius, vec3 lightColor, float alpha) {',
        '    return mix(color, lightColor, alpha * lightFalloff(length(position - center) / radius));',
        '}',
        '',
        'vec2 ringPosition(float radius, float angle) {',
        '    return radius * vec2(cos(angle), sin(angle));',
        '}',
        '',
        'void main() {',
        '    vec2 fragCoord = gl_FragCoord.xy;',
        '    float shortSide = min(u_resolution.x, u_resolution.y);',
        '    vec2 uv = fragCoord / u_resolution;',
        '    vec2 p = (fragCoord - 0.5 * u_resolution) / shortSide;',   // short side spans [-0.5, 0.5]
        '    float pixelSize = 1.0 / shortSide;',
        '',
        // Deep blue-black vertical gradient
        '    vec3 color = mix(vec3(0.008, 0.010, 0.018), vec3(0.028, 0.034, 0.056), uv.y);',
        '',
        // Faint drifting grid with square cells at any aspect
        '    vec2 gridPosition = p * GRID_CELLS + vec2(-u_drift, u_drift);',
        '    vec2 cellOffset = abs(fract(gridPosition) - 0.5);',
        '    float lineDistance = 0.5 - max(cellOffset.x, cellOffset.y);',   // in cell units
        '    float lineWidth = pixelSize * GRID_CELLS;',
        '    float grid = 1.0 - smoothstep(0.0, lineWidth * 1.5, lineDistance);',
        '    float gridFade = exp(-dot(p, p) * 2.2);',
        '    color += vec3(0.030, 0.042, 0.060) * grid * (0.35 + 0.65 * gridFade);',
        '',
        // Rotating triangle
        '    vec2 q = rotation(u_angle) * p * TRIANGLE_SCALE;',
        '    float edgeDistance = triangleDistance(q) / TRIANGLE_SCALE;',
        '',
        // Barycentric coordinates in the same rotated, scaled space as the SDF
        '    vec2 vertex0 = vec2(0.0, 2.0 / K);',
        '    vec2 vertex1 = vec2(-1.0, -1.0 / K);',
        '    vec2 vertex2 = vec2(1.0, -1.0 / K);',
        '    float area = edgeFunction(vertex0, vertex1, vertex2);',
        '    vec3 barycentric = vec3(edgeFunction(vertex1, vertex2, q), edgeFunction(vertex2, vertex0, q), edgeFunction(vertex0, vertex1, q)) / area;',
        '    barycentric = max(barycentric, 0.0);',
        '    barycentric /= max(barycentric.x + barycentric.y + barycentric.z, 1e-4);',
        '',
        '    vec3 teal = vec3(0.16, 0.62, 0.74);',
        '    vec3 indigo = vec3(0.40, 0.34, 0.86);',
        '    vec3 magenta = vec3(0.78, 0.30, 0.62);',
        '    vec3 triangleColor = barycentric.x * teal + barycentric.y * indigo + barycentric.z * magenta;',
        '',
        '    float inside = 1.0 - smoothstep(-pixelSize, pixelSize, edgeDistance);',
        '    float rim = 1.0 - smoothstep(0.0, pixelSize * 2.0, abs(edgeDistance));',
        '    float glow = exp(-max(edgeDistance, 0.0) * 14.0) * (1.0 - inside);',
        '    float breathe = 0.85 + 0.15 * u_pulse;',
        '',
        '    color += triangleColor * inside * 0.20 * breathe;',
        '    color += triangleColor * glow * 0.09 * breathe;',
        '    color += triangleColor * rim * 0.22;',
        '',
        // Elliptical vignette, normalised per axis so ultrawide edges fade evenly
        '    float vignette = smoothstep(0.80, 0.15, length(uv - 0.5) * 1.25);',
        '    color *= mix(0.45, 1.0, vignette);',
        '',
        // Dim tint so text and cards read easily
        '    color = mix(color, vec3(5.0, 6.0, 10.0) / 255.0, 0.28);',
        '',
        // Test point lights, y up. The outer ring of four turns clockwise once per 120s; the
        // inner pair turns the other way once per 85s.
        '    vec2 lightPosition = (fragCoord - 0.5 * u_resolution) / max(u_resolution.x, u_resolution.y);',
        '    float outerAngle = u_orbit.x;',
        '    float innerAngle = u_orbit.y;',
        '    color = addLight(color, lightPosition, ringPosition(OUTER_RING_RADIUS, 1.5708 - outerAngle), 0.48, vec3(80.0, 125.0, 255.0) / 255.0, 0.19);',
        '    color = addLight(color, lightPosition, ringPosition(OUTER_RING_RADIUS, 3.1416 - outerAngle), 0.48, vec3(60.0, 210.0, 230.0) / 255.0, 0.17);',
        '    color = addLight(color, lightPosition, ringPosition(OUTER_RING_RADIUS, -1.5708 - outerAngle), 0.48, vec3(70.0, 225.0, 105.0) / 255.0, 0.17);',
        '    color = addLight(color, lightPosition, ringPosition(OUTER_RING_RADIUS, -outerAngle), 0.48, vec3(255.0, 80.0, 70.0) / 255.0, 0.18);',
        '    color = addLight(color, lightPosition, ringPosition(INNER_RING_RADIUS, 3.1416 + innerAngle), 0.38, vec3(60.0, 165.0, 255.0) / 255.0, 0.17);',
        '    color = addLight(color, lightPosition, ringPosition(INNER_RING_RADIUS, innerAngle), 0.38, vec3(255.0, 140.0, 45.0) / 255.0, 0.17);',
        '',
        // Tiny dither to hide 8-bit banding in the dark gradient
        '    color += (hash(fragCoord) - 0.5) / 255.0;',
        '',
        '    gl_FragColor = vec4(color, 1.0);',
        '}'
    ].join('\n');

    var gl = null;
    var program = null;
    var vertexBuffer = null;
    var uniforms = {};
    var contextLost = false;
    var glFailed = false;

    function compileShader(type, source) {
        var shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
            console.warn('background shader compile error:', gl.getShaderInfoLog(shader));
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    }

    function setupGL() {
        var vertexShader = compileShader(gl.VERTEX_SHADER, VERTEX_SHADER);
        var fragmentShader = compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
        if (!vertexShader || !fragmentShader) {
            return false;
        }

        program = gl.createProgram();
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.bindAttribLocation(program, 0, 'position');
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
            console.warn('background shader link error:', gl.getProgramInfoLog(program));
            return false;
        }
        gl.deleteShader(vertexShader);
        gl.deleteShader(fragmentShader);

        // One oversized triangle covering the screen
        vertexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        gl.useProgram(program);
        uniforms.resolution = gl.getUniformLocation(program, 'u_resolution');
        uniforms.angle = gl.getUniformLocation(program, 'u_angle');
        uniforms.drift = gl.getUniformLocation(program, 'u_drift');
        uniforms.pulse = gl.getUniformLocation(program, 'u_pulse');
        uniforms.orbit = gl.getUniformLocation(program, 'u_orbit');
        return true;
    }

    function initializeGL() {
        var contextOptions = {
            antialias: false,
            alpha: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: false,
            preserveDrawingBuffer: false,
            powerPreference: 'low-power'
        };
        gl = canvas.getContext('webgl', contextOptions) || canvas.getContext('experimental-webgl', contextOptions);
        if (!gl) {
            return false;
        }
        return setupGL();
    }

    var lastCssWidth = 0;
    var lastCssHeight = 0;

    function resize(force) {
        if (!gl) {
            return;
        }
        var cssWidth = window.innerWidth || rootElement.clientWidth || 1;
        var cssHeight = window.innerHeight || rootElement.clientHeight || 1;

        // Ignore small height-only changes (mobile URL bar showing and hiding); CSS stretches the canvas.
        if (!force && (cssWidth === lastCssWidth) && (Math.abs(cssHeight - lastCssHeight) < 120)) {
            return;
        }
        lastCssWidth = cssWidth;
        lastCssHeight = cssHeight;

        // A soft background: half resolution on 1x screens, about 1x on high-DPI ones
        var pixelRatio = Math.min(2, window.devicePixelRatio || 1);
        var scale = 0.5 * pixelRatio;
        var width = cssWidth * scale;
        var height = cssHeight * scale;
        if ((width * height) > MAX_PIXELS) {
            var shrink = Math.sqrt(MAX_PIXELS / (width * height));
            width *= shrink;
            height *= shrink;
        }
        width = Math.max(1, Math.floor(width));
        height = Math.max(1, Math.floor(height));
        if ((canvas.width !== width) || (canvas.height !== height)) {
            canvas.width = width;
            canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
    }

    function draw() {
        if (!gl || contextLost) {
            return;
        }
        var seconds = (Date.now() - globalStartTime) * 0.001;
        // Wrapped here in double precision so the GPU never sees huge time values
        var angle = (seconds * 0.02) % TWO_PI;
        var drift = (seconds * 0.03) % 1.0;
        var pulse = 0.5 + (0.5 * Math.sin((seconds * 0.2) % TWO_PI));
        var outerOrbit = ((seconds % 120) / 120) * TWO_PI;
        var innerOrbit = ((seconds % 85) / 85) * TWO_PI;

        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
        gl.uniform1f(uniforms.angle, angle);
        gl.uniform1f(uniforms.drift, drift);
        gl.uniform1f(uniforms.pulse, pulse);
        gl.uniform2f(uniforms.orbit, outerOrbit, innerOrbit);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    var animationFrameId = 0;
    var lastFrameTime = 0;

    function shouldAnimate() {
        return enabled && gl && !contextLost && !reduceMotion && !document.hidden;
    }

    function onAnimationFrame(now) {
        animationFrameId = 0;
        if (!shouldAnimate()) {
            return;
        }
        animationFrameId = window.requestAnimationFrame(onAnimationFrame);
        if ((now - lastFrameTime) < (FRAME_MILLISECONDS - 2)) {
            return;
        }
        lastFrameTime = now;
        draw();
    }

    function start() {
        if (!enabled || !gl || contextLost) {
            return;
        }
        if (reduceMotion) {
            draw();
            return;
        }
        if (!animationFrameId) {
            animationFrameId = window.requestAnimationFrame(onAnimationFrame);
        }
    }

    function stop() {
        if (!animationFrameId) {
            return;
        }
        window.cancelAnimationFrame(animationFrameId);
        animationFrameId = 0;
    }

    function applyState() {
        var useGL = enabled && gl && !glFailed;
        canvas.style.display = useGL ? 'block' : 'none';
        if (overlay) {
            overlay.style.display = enabled ? 'block' : 'none';
        }
        // Static CSS gradient when the background is on but WebGL is unavailable
        rootElement.classList.toggle('bg-static', enabled && (!gl || glFailed));

        if (toggleButton) {
            toggleButton.textContent = enabled ? 'Background: on' : 'Background: off';
            toggleButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');
            toggleButton.setAttribute('title', enabled ? 'Turn the animated background off' : 'Turn the animated background on');
        }
    }

    if (toggleButton) {
        toggleButton.addEventListener('click', function () {
            enabled = !enabled;
            if (window.setBgShaderEnabled) {
                window.setBgShaderEnabled(enabled);
            } else {
                writeStorage('bgShaderEnabled', enabled ? '1' : '0');
            }
            applyState();
            if (enabled) {
                resize(true);
                start();
            } else {
                stop();
            }
        });
    }

    if (!initializeGL()) {
        glFailed = true;
        gl = null;
        applyState();
        return;
    }

    canvas.addEventListener('webglcontextlost', function (event) {
        event.preventDefault();
        contextLost = true;
        stop();
    }, false);

    canvas.addEventListener('webglcontextrestored', function () {
        contextLost = false;
        if (!setupGL()) {
            glFailed = true;
            applyState();
            return;
        }
        resize(true);
        start();
    }, false);

    var resizeTimer = 0;
    window.addEventListener('resize', function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
            resizeTimer = 0;
            resize(false);
            if (reduceMotion) {
                draw();
            }
        }, 150);
    });
    window.addEventListener('orientationchange', function () {
        setTimeout(function () {
            resize(true);
            if (reduceMotion) {
                draw();
            }
        }, 200);
    });

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            stop();
        } else {
            start();
        }
    });

    applyState();
    resize(true);
    start();
})();
