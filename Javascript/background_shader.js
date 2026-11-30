/*
 * Fullscreen background shader.
 *
 * Built for maximum compatibility:
 *  - WebGL1 / GLSL ES 1.00 only (works in every WebGL-capable browser, incl. old iOS Safari)
 *  - ES5 JavaScript (no arrow functions / template literals)
 *  - Aspect-independent: coordinates are normalised by the shorter screen side, so the
 *    triangle stays centred and correctly proportioned on phones, 16:9, 21:9 and 32:9.
 *  - Renders at reduced, pixel-count-capped resolution and ~30fps; pauses when hidden.
 *  - Handles context loss; falls back to a static CSS gradient when WebGL is unavailable.
 *  - prefers-reduced-motion: draws a single still frame instead of animating.
 *  - Also draws the coloured "test point lights" that orbit the screen centre (these used to be
 *    two huge rotating CSS layers; drawing them here costs no extra GPU memory).
 */
(function () {
  'use strict';

  if (window.__bgShaderLoaded) return;
  window.__bgShaderLoaded = true;

  var canvas = document.getElementById('bg-canvas');
  if (!canvas) return;

  var root = document.documentElement;
  var overlay = document.getElementById('bg-overlay');
  var toggle = document.getElementById('bg-toggle');

  // ---------------------------------------------------------------- storage helpers
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  var enabled = (typeof window.getBgShaderEnabled === 'function')
    ? window.getBgShaderEnabled()
    : lsGet('bgShaderEnabled') !== '0';

  var reduceMotion = false;
  try {
    reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) { /* ignore */ }

  // Persistent start time so the animation stays in phase across page loads.
  var globalStart = parseInt(lsGet('bgShaderGlobalStart') || '0', 10) || 0;
  if (!globalStart) {
    globalStart = Date.now();
    lsSet('bgShaderGlobalStart', String(globalStart));
  }

  // ---------------------------------------------------------------- shaders (GLSL ES 1.00)
  var VERT = [
    'attribute vec2 position;',
    'void main() {',
    '  gl_Position = vec4(position, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAG = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform vec2  u_res;',
    'uniform float u_angle;',  // rotation, already wrapped to [0, 2pi) on the CPU
    'uniform float u_drift;',  // grid drift, already wrapped to [0, 1)
    'uniform float u_pulse;',  // 0..1 slow breathing
    'uniform vec2  u_orbit;',  // light ring angles (outer, inner), wrapped to [0, 2pi) on the CPU
    '',
    'const float K = 1.7320508;',     // sqrt(3)
    'const float TRI_SCALE = 3.2;',   // triangle circumradius = (2/sqrt3)/3.2 ~ 0.36 of short side
    'const float GRID = 9.0;',        // grid cells per short side
    '',
    'mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }',
    '',
    // Exact SDF of an equilateral triangle with vertices (-1,-1/k), (1,-1/k), (0,2/k)
    'float triSDF(vec2 p) {',
    '  p.x = abs(p.x) - 1.0;',
    '  p.y = p.y + 1.0 / K;',
    '  if (p.x + K * p.y > 0.0) p = vec2(p.x - K * p.y, -K * p.x - p.y) / 2.0;',
    '  p.x -= clamp(p.x, -2.0, 0.0);',
    '  return -length(p) * sign(p.y);',
    '}',
    '',
    'float edgeFn(vec2 a, vec2 b, vec2 p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }',
    '',
    'float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
    '',
    // Soft point light with no hot core, matching the old CSS radial-gradient stops:
    // full strength at the centre, 1/2 at 14% of the radius, 0.18 at 42%, 0 at the edge.
    'float lightFalloff(float r) {',
    '  if (r < 0.14) return mix(1.0, 0.5, r / 0.14);',
    '  if (r < 0.42) return mix(0.5, 0.183, (r - 0.14) / 0.28);',
    '  return mix(0.183, 0.0, clamp((r - 0.42) / 0.58, 0.0, 1.0));',
    '}',
    // Alpha-blend one light over the colour; pl = position of the pixel, c = light centre (vmax units)
    'vec3 addLight(vec3 col, vec2 pl, vec2 c, float radius, vec3 rgb, float a) {',
    '  return mix(col, rgb, a * lightFalloff(length(pl - c) / radius));',
    '}',
    '',
    'void main() {',
    '  vec2 fc = gl_FragCoord.xy;',
    '  float m = min(u_res.x, u_res.y);',
    '  vec2 uv = fc / u_res;',
    '  vec2 p = (fc - 0.5 * u_res) / m;',   // short side spans [-0.5, 0.5]
    '  float px = 1.0 / m;',                 // one pixel in p-space
    '',
    // base: deep blue-black vertical gradient
    '  vec3 col = mix(vec3(0.008, 0.010, 0.018), vec3(0.028, 0.034, 0.056), uv.y);',
    '',
    // faint drifting grid (square cells regardless of aspect)
    '  vec2 g = p * GRID + vec2(-u_drift, u_drift);',
    '  vec2 gf = abs(fract(g) - 0.5);',
    '  float d = 0.5 - max(gf.x, gf.y);',    // distance to nearest grid line, in cell units
    '  float lw = px * GRID;',
    '  float grid = 1.0 - smoothstep(0.0, lw * 1.5, d);',
    '  float gridFade = exp(-dot(p, p) * 2.2);',
    '  col += vec3(0.030, 0.042, 0.060) * grid * (0.35 + 0.65 * gridFade);',
    '',
    // rotating triangle
    '  vec2 q = rot(u_angle) * p * TRI_SCALE;',
    '  float s = triSDF(q) / TRI_SCALE;',    // back to p-space distance
    '',
    // barycentric coordinates in the same (rotated, scaled) space as the SDF
    '  vec2 v0 = vec2(0.0, 2.0 / K);',
    '  vec2 v1 = vec2(-1.0, -1.0 / K);',
    '  vec2 v2 = vec2(1.0, -1.0 / K);',
    '  float area = edgeFn(v0, v1, v2);',
    '  vec3 bary = vec3(edgeFn(v1, v2, q), edgeFn(v2, v0, q), edgeFn(v0, v1, q)) / area;',
    '  bary = max(bary, 0.0);',
    '  bary /= max(bary.x + bary.y + bary.z, 1e-4);',
    '',
    '  vec3 cA = vec3(0.16, 0.62, 0.74);',   // teal
    '  vec3 cB = vec3(0.40, 0.34, 0.86);',   // indigo
    '  vec3 cC = vec3(0.78, 0.30, 0.62);',   // magenta
    '  vec3 triCol = bary.x * cA + bary.y * cB + bary.z * cC;',
    '',
    '  float inside = 1.0 - smoothstep(-px, px, s);',
    '  float rim = 1.0 - smoothstep(0.0, px * 2.0, abs(s));',
    '  float glow = exp(-max(s, 0.0) * 14.0) * (1.0 - inside);',
    '  float breathe = 0.85 + 0.15 * u_pulse;',
    '',
    '  col += triCol * inside * 0.20 * breathe;',
    '  col += triCol * glow * 0.09 * breathe;',
    '  col += triCol * rim * 0.22;',
    '',
    // elliptical vignette (per-axis normalised, so ultrawide edges fade evenly)
    '  vec2 vc = uv - 0.5;',
    '  float vig = smoothstep(0.80, 0.15, length(vc) * 1.25);',
    '  col *= mix(0.45, 1.0, vig);',
    '',
    // dim tint so text and cards read easily (was the CSS overlay colour)
    '  col = mix(col, vec3(5.0, 6.0, 10.0) / 255.0, 0.28);',
    '',
    // test point lights: positions in units of the longer screen side (1.0 = 100vmax), y up.
    // Outer ring of four turns clockwise once per 120s; inner pair turns the other way per 85s.
    '  vec2 pl = (fc - 0.5 * u_res) / max(u_res.x, u_res.y);',
    '  float ao = u_orbit.x, ai = u_orbit.y;',
    '  const float RO = 0.345;',  // outer ring offset
    '  const float RI = 0.21;',   // inner ring offset
    '  col = addLight(col, pl, RO * vec2(cos(1.5708 - ao), sin(1.5708 - ao)),  0.48, vec3(80.0, 125.0, 255.0) / 255.0, 0.19);',
    '  col = addLight(col, pl, RO * vec2(cos(3.1416 - ao), sin(3.1416 - ao)),  0.48, vec3(60.0, 210.0, 230.0) / 255.0, 0.17);',
    '  col = addLight(col, pl, RO * vec2(cos(-1.5708 - ao), sin(-1.5708 - ao)), 0.48, vec3(70.0, 225.0, 105.0) / 255.0, 0.17);',
    '  col = addLight(col, pl, RO * vec2(cos(-ao), sin(-ao)),                   0.48, vec3(255.0, 80.0, 70.0) / 255.0, 0.18);',
    '  col = addLight(col, pl, RI * vec2(cos(3.1416 + ai), sin(3.1416 + ai)),  0.38, vec3(60.0, 165.0, 255.0) / 255.0, 0.17);',
    '  col = addLight(col, pl, RI * vec2(cos(ai), sin(ai)),                    0.38, vec3(255.0, 140.0, 45.0) / 255.0, 0.17);',
    '',
    // tiny dither to hide 8-bit banding in the dark gradient
    '  col += (hash(fc) - 0.5) / 255.0;',
    '',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- GL state
  var gl = null;
  var prog = null;
  var buf = null;
  var uRes = null, uAngle = null, uDrift = null, uPulse = null, uOrbit = null;
  var contextLost = false;
  var glFailed = false;

  function compile(type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      if (window.console) console.warn('background shader compile error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function setupGL() {
    var vs = compile(gl.VERTEX_SHADER, VERT);
    var fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;

    prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'position');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
      if (window.console) console.warn('background shader link error:', gl.getProgramInfoLog(prog));
      return false;
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    // single oversized triangle covering the screen
    buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.useProgram(prog);
    uRes = gl.getUniformLocation(prog, 'u_res');
    uAngle = gl.getUniformLocation(prog, 'u_angle');
    uDrift = gl.getUniformLocation(prog, 'u_drift');
    uPulse = gl.getUniformLocation(prog, 'u_pulse');
    uOrbit = gl.getUniformLocation(prog, 'u_orbit');
    return true;
  }

  function initGL() {
    var opts = { antialias: false, alpha: false, depth: false, stencil: false,
                 premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' };
    try {
      gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    } catch (e) { gl = null; }
    if (!gl) return false;
    try { return setupGL(); } catch (e) { return false; }
  }

  // ---------------------------------------------------------------- sizing
  var MAX_PIXELS = 1200000;   // ~1.2MP internal buffer cap (4K / 32:9 cost the same as a laptop)
  var lastCssW = 0, lastCssH = 0;

  function resize(force) {
    if (!gl) return;
    var cssW = window.innerWidth || document.documentElement.clientWidth || 1;
    var cssH = window.innerHeight || document.documentElement.clientHeight || 1;

    // Ignore small height-only changes (mobile URL bar show/hide); CSS stretches the canvas anyway.
    if (!force && cssW === lastCssW && Math.abs(cssH - lastCssH) < 120) return;
    lastCssW = cssW; lastCssH = cssH;

    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var scale = 0.5 * dpr;                       // soft background: half-res on 1x, ~1x on retina
    var w = cssW * scale, h = cssH * scale;
    if (w * h > MAX_PIXELS) {
      var k = Math.sqrt(MAX_PIXELS / (w * h));
      w *= k; h *= k;
    }
    w = Math.max(1, Math.floor(w));
    h = Math.max(1, Math.floor(h));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  }

  // ---------------------------------------------------------------- drawing / loop
  var TWO_PI = Math.PI * 2;

  function draw() {
    if (!gl || contextLost) return;
    var t = (Date.now() - globalStart) * 0.001;
    // wrap on the CPU (in double precision) so the GPU never sees huge time values
    var angle = (t * 0.02) % TWO_PI;
    var drift = (t * 0.03) % 1.0;
    var pulse = 0.5 + 0.5 * Math.sin((t * 0.2) % TWO_PI);
    // light rings: one turn per 120s (outer) and 85s (inner)
    var orbitOuter = ((t % 120) / 120) * TWO_PI;
    var orbitInner = ((t % 85) / 85) * TWO_PI;

    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uAngle, angle);
    gl.uniform1f(uDrift, drift);
    gl.uniform1f(uPulse, pulse);
    gl.uniform2f(uOrbit, orbitOuter, orbitInner);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  var rafId = 0;
  var lastFrame = 0;
  var FRAME_MS = 1000 / 30;

  function shouldAnimate() {
    return enabled && gl && !contextLost && !reduceMotion && !document.hidden;
  }

  function frame(now) {
    rafId = 0;
    if (!shouldAnimate()) return;
    rafId = window.requestAnimationFrame(frame);
    now = now || Date.now();
    if (now - lastFrame < FRAME_MS - 2) return;
    lastFrame = now;
    draw();
  }

  function start() {
    if (!enabled || !gl || contextLost) return;
    if (reduceMotion) { draw(); return; }      // single still frame
    if (!rafId && window.requestAnimationFrame) rafId = window.requestAnimationFrame(frame);
  }

  function stop() {
    if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
  }

  // ---------------------------------------------------------------- visibility / toggle
  function applyState() {
    var useGL = enabled && gl && !glFailed;
    canvas.style.display = useGL ? 'block' : 'none';
    if (overlay) overlay.style.display = enabled ? 'block' : 'none';
    // static CSS gradient when WebGL is unavailable but the background is "on"
    if (enabled && (!gl || glFailed)) root.classList.add('bg-static');
    else root.classList.remove('bg-static');

    if (toggle) {
      toggle.textContent = enabled ? 'Background: on' : 'Background: off';
      toggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      toggle.setAttribute('title', enabled ? 'Turn the animated background off' : 'Turn the animated background on');
    }
  }

  if (toggle) {
    toggle.addEventListener('click', function () {
      enabled = !enabled;
      if (typeof window.setBgShaderEnabled === 'function') window.setBgShaderEnabled(enabled);
      else lsSet('bgShaderEnabled', enabled ? '1' : '0');
      applyState();
      if (enabled) { resize(true); start(); } else { stop(); }
    });
  }

  // ---------------------------------------------------------------- boot
  if (!initGL()) {
    glFailed = true;
    gl = null;
    applyState();
    return;
  }

  canvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault();
    contextLost = true;
    stop();
  }, false);

  canvas.addEventListener('webglcontextrestored', function () {
    contextLost = false;
    if (!setupGL()) { glFailed = true; applyState(); return; }
    resize(true);
    start();
  }, false);

  var resizeTimer = 0;
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizeTimer = 0;
      resize(false);
      if (reduceMotion) draw();
    }, 150);
  });
  window.addEventListener('orientationchange', function () {
    setTimeout(function () { resize(true); if (reduceMotion) draw(); }, 200);
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else start();
  });

  applyState();
  resize(true);
  if (enabled) start();
})();
