/*
 * shadertoy_runner.js — a small, dependency-free Shadertoy-compatible renderer.
 *
 *   var r = ShadertoyRunner.create(canvas, shaderJson, { basePath: 'shadertoys' });
 *   if (r.error) { ...show fallback... }
 *   r.ready.then(function(){ r.start(); });   // waits for textures
 *   r.stop(); r.destroy();
 *   r.step(dt)                                // manual fixed-step render (used for preview capture)
 *
 * Supports what Shadertoy exports in its JSON: image + Buffer A-D passes, Common code,
 * 2D textures, cubemaps, keyboard, iMouse (Shadertoy semantics), iDate, iFrame, etc.
 * Requires WebGL2 (GLSL ES 3.00 — the language Shadertoy shaders are written in).
 * Audio / video / webcam / music inputs are bound to a black texture.
 *
 * ES5 only, so old browsers can at least parse it and fall back gracefully.
 */
(function () {
  'use strict';

  var KEY_W = 256;

  function supportsWebGL2() {
    try {
      var c = document.createElement('canvas');
      return !!(window.WebGL2RenderingContext && c.getContext('webgl2'));
    } catch (e) { return false; }
  }

  function cubeFaceUrls(path) {
    var dot = path.lastIndexOf('.');
    var base = path.substring(0, dot), ext = path.substring(dot);
    var out = [path];
    for (var i = 1; i < 6; i++) out.push(base + '_' + i + ext);
    return out;
  }

  function loadImage(url) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = url;
    });
  }

  function create(canvas, shader, opts) {
    opts = opts || {};
    var basePath = (opts.basePath || 'shadertoys').replace(/\/$/, '');
    var api = { error: null, ready: null };

    var gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        antialias: false, alpha: false, depth: false, stencil: false,
        premultipliedAlpha: false, preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
        powerPreference: 'high-performance'
      });
    } catch (e) { gl = null; }
    if (!gl) { api.error = 'This browser does not support WebGL2, which these shaders need.'; return api; }

    // ---------------------------------------------------------------- render target format
    var hasCBF = !!gl.getExtension('EXT_color_buffer_float');
    var hasCBHF = hasCBF || !!gl.getExtension('EXT_color_buffer_half_float');
    var hasF32Linear = !!gl.getExtension('OES_texture_float_linear');
    var rt;
    if (hasCBF && hasF32Linear) rt = { internal: gl.RGBA32F, type: gl.FLOAT };
    else if (hasCBHF) rt = { internal: gl.RGBA16F, type: gl.HALF_FLOAT };
    else rt = { internal: gl.RGBA8, type: gl.UNSIGNED_BYTE };

    // ---------------------------------------------------------------- shared GL objects
    var vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    function makeSampler(s, isFloatRT) {
      var smp = gl.createSampler();
      var filter = (s && s.filter) || 'linear';
      var wrap = (s && s.wrap) === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      var mag = filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
      var min = filter === 'nearest' ? gl.NEAREST
              : (filter === 'mipmap' && !isFloatRT) ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
      gl.samplerParameteri(smp, gl.TEXTURE_MAG_FILTER, mag);
      gl.samplerParameteri(smp, gl.TEXTURE_MIN_FILTER, min);
      gl.samplerParameteri(smp, gl.TEXTURE_WRAP_S, wrap);
      gl.samplerParameteri(smp, gl.TEXTURE_WRAP_T, wrap);
      gl.samplerParameteri(smp, gl.TEXTURE_WRAP_R, wrap);
      return smp;
    }

    // 1x1 black placeholders
    var black2D = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, black2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    var blackCube = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, blackCube);
    for (var f = 0; f < 6; f++) {
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    }

    // ---------------------------------------------------------------- keyboard texture (256 x 3, R8)
    var keyData = new Uint8Array(KEY_W * 3);
    var keyTex = null;
    var keyDirty = false;
    function ensureKeyTex() {
      if (keyTex) return keyTex;
      keyTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, keyTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, KEY_W, 3, 0, gl.RED, gl.UNSIGNED_BYTE, keyData);
      return keyTex;
    }

    // ---------------------------------------------------------------- textures from media
    var loads = [];
    var texCache = {};
    function mediaUrl(fp) {
      // file:// pages can't use local images in WebGL; tools/build_shader_data.mjs provides data: URIs
      if (window.SHADERTOY_MEDIA && window.SHADERTOY_MEDIA[fp]) return window.SHADERTOY_MEDIA[fp];
      return basePath + fp;                         // "/media/a/x.png" -> "shadertoys/media/a/x.png"
    }
    function warnTex(fp, e) { if (window.console) console.warn('ShadertoyRunner: texture unavailable', fp, e || ''); }

    function load2D(input) {
      var key = '2d|' + input.filepath + '|' + (input.sampler && input.sampler.vflip);
      if (texCache[key]) return texCache[key];
      var entry = { tex: black2D, w: 1, h: 1 };
      texCache[key] = entry;
      var flip = !input.sampler || input.sampler.vflip !== 'false';
      loads.push(loadImage(mediaUrl(input.filepath)).then(function (img) {
        if (destroyed) return;
        if (!img) { warnTex(input.filepath); return; }
        var t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
          gl.generateMipmap(gl.TEXTURE_2D);
          entry.tex = t; entry.w = img.width; entry.h = img.height;
        } catch (e) { warnTex(input.filepath, e); gl.deleteTexture(t); }   // e.g. SecurityError on file://
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      }));
      return entry;
    }

    function loadCube(input) {
      var key = 'cube|' + input.filepath;
      if (texCache[key]) return texCache[key];
      var entry = { tex: blackCube, w: 1, h: 1, cube: true };
      texCache[key] = entry;
      var flip = !!(input.sampler && input.sampler.vflip === 'true');
      loads.push(Promise.all(cubeFaceUrls(input.filepath).map(function (u) { return loadImage(mediaUrl(u)); }))
        .then(function (imgs) {
          if (destroyed) return;
          for (var i = 0; i < 6; i++) if (!imgs[i]) { warnTex(input.filepath); return; }
          var t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
          try {
            for (var j = 0; j < 6; j++) {
              gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + j, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, imgs[j]);
            }
            gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
            entry.tex = t; entry.w = imgs[0].width; entry.h = imgs[0].height;
          } catch (e) { warnTex(input.filepath, e); gl.deleteTexture(t); }
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        }));
      return entry;
    }

    // ---------------------------------------------------------------- shader assembly
    var VERT = '#version 300 es\nlayout(location = 0) in vec2 pos;\nvoid main() { gl_Position = vec4(pos, 0.0, 1.0); }\n';

    function header(samplerTypes) {
      var s = '#version 300 es\n' +
        '#ifdef GL_ES\nprecision highp float;\nprecision highp int;\nprecision mediump sampler3D;\n#endif\n' +
        '#define HW_PERFORMANCE 1\n' +
        'uniform vec3 iResolution;\nuniform float iTime;\nuniform float iChannelTime[4];\n' +
        'uniform vec4 iMouse;\nuniform vec4 iDate;\nuniform float iSampleRate;\n' +
        'uniform vec3 iChannelResolution[4];\nuniform int iFrame;\nuniform float iTimeDelta;\nuniform float iFrameRate;\n';
      for (var i = 0; i < 4; i++) s += 'uniform ' + samplerTypes[i] + ' iChannel' + i + ';\n';
      s += 'out vec4 shadertoy_out_color;\n';
      return s;
    }

    function footer(isImage) {
      return '\nvoid main(void) {\n' +
        '  shadertoy_out_color = vec4(1.0, 1.0, 1.0, 1.0);\n' +
        '  vec4 color = vec4(1e20);\n' +
        '  mainImage(color, gl_FragCoord.xy);\n' +
        (isImage ? '  shadertoy_out_color = vec4(color.xyz, 1.0);\n' : '  shadertoy_out_color = color;\n') +
        '}\n';
    }

    function compile(type, src, label) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh) || 'unknown error';
        gl.deleteShader(sh);
        throw new Error(label + ': ' + log);
      }
      return sh;
    }

    // ---------------------------------------------------------------- build passes
    var renderpass = (shader && shader.renderpass) || [];
    var commonCode = '';
    renderpass.forEach(function (rp) { if (rp.type === 'common') commonCode += (rp.code || '') + '\n'; });

    var outputToBuffer = {};   // output id -> buffer pass
    var buffers = [];
    var imagePass = null;

    renderpass.forEach(function (rp) {
      if (rp.type !== 'buffer' && rp.type !== 'image') return;
      var p = { rp: rp, name: rp.name || rp.type, isImage: rp.type === 'image', channels: [null, null, null, null] };
      if (p.isImage) imagePass = p; else buffers.push(p);
      (rp.outputs || []).forEach(function (o) { if (o && o.id != null) outputToBuffer[o.id] = p; });
    });
    // Shadertoy runs Buffer A, B, C, D in that order, then Image
    buffers.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });

    if (!imagePass) { api.error = 'Shader has no image pass.'; return api; }

    var W = Math.max(1, canvas.width | 0), H = Math.max(1, canvas.height | 0);

    function allocTarget(p) {
      p.tex = [gl.createTexture(), gl.createTexture()];
      p.fbo = [gl.createFramebuffer(), gl.createFramebuffer()];
      for (var i = 0; i < 2; i++) {
        gl.bindTexture(gl.TEXTURE_2D, p.tex[i]);
        gl.texImage2D(gl.TEXTURE_2D, 0, rt.internal, W, H, 0, gl.RGBA, rt.type, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, p.fbo[i]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, p.tex[i], 0);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      p.cur = 0;   // index of the texture holding the latest output
    }
    buffers.forEach(allocTarget);

    var usesKeyboard = false;

    var allPasses = buffers.concat([imagePass]);
    try {
      allPasses.forEach(function (p) {
        var samplerTypes = ['sampler2D', 'sampler2D', 'sampler2D', 'sampler2D'];
        (p.rp.inputs || []).forEach(function (inp) {
          var ch = typeof inp.channel === 'number' ? inp.channel : -1;
          if (ch < 0 || ch > 3) return;
          var type = inp.type || inp.ctype;
          var c = { type: type, sampler: null, source: null };
          if (type === 'buffer') {
            c.source = outputToBuffer[inp.id] || null;
            c.sampler = makeSampler(inp.sampler, true);   // buffers have no mipmaps
          } else if (type === 'texture') {
            c.source = load2D(inp);
            c.sampler = makeSampler(inp.sampler, false);
          } else if (type === 'cubemap') {
            samplerTypes[ch] = 'samplerCube';
            c.source = loadCube(inp);
            c.sampler = makeSampler(inp.sampler, false);
          } else if (type === 'keyboard') {
            usesKeyboard = true;
            ensureKeyTex();
            c.sampler = makeSampler({ filter: 'nearest', wrap: 'clamp' }, false);
          } else if (type === 'volume') {
            samplerTypes[ch] = 'sampler3D';   // not supported: left unbound (reads black)
          } else {
            c.type = 'black';
            c.sampler = makeSampler({ filter: 'linear', wrap: 'clamp' }, false);
          }
          p.channels[ch] = c;
        });

        var fs = header(samplerTypes) + commonCode + '\n' + (p.rp.code || '') + footer(p.isImage);
        var vs = compile(gl.VERTEX_SHADER, VERT, p.name);
        var fsh = compile(gl.FRAGMENT_SHADER, fs, p.name);
        var prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fsh);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(p.name + ': ' + gl.getProgramInfoLog(prog));
        gl.deleteShader(vs); gl.deleteShader(fsh);
        p.prog = prog;
        p.u = {};
        ['iResolution', 'iTime', 'iTimeDelta', 'iFrameRate', 'iFrame', 'iMouse', 'iDate', 'iSampleRate']
          .forEach(function (n) { p.u[n] = gl.getUniformLocation(prog, n); });
        p.u.chTime = gl.getUniformLocation(prog, 'iChannelTime');
        p.u.chRes = gl.getUniformLocation(prog, 'iChannelResolution');
        p.u.ch = [0, 1, 2, 3].map(function (i) { return gl.getUniformLocation(prog, 'iChannel' + i); });
      });
    } catch (err) {
      api.error = 'Shader failed to compile.\n' + (err && err.message ? err.message : err);
      destroyGL();
      return api;
    }

    // ---------------------------------------------------------------- input: mouse + keyboard
    var mouse = { x: 0, y: 0, cx: 0, cy: 0, down: false, clicked: false };
    function toPx(ev) {
      var r = canvas.getBoundingClientRect();
      var x = (ev.clientX - r.left) / Math.max(1, r.width) * W;
      var y = H - (ev.clientY - r.top) / Math.max(1, r.height) * H;
      return { x: Math.max(0, Math.min(W, x)), y: Math.max(0, Math.min(H, y)) };
    }
    function onDown(ev) {
      var p = toPx(ev);
      mouse.down = true; mouse.clicked = true;
      mouse.x = mouse.cx = p.x; mouse.y = mouse.cy = p.y;
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      if (usesKeyboard) { try { canvas.focus(); } catch (e2) { /* ignore */ } }
    }
    function onMove(ev) {
      if (!mouse.down) return;     // Shadertoy only tracks while the button is held
      var p = toPx(ev); mouse.x = p.x; mouse.y = p.y;
      if (ev.cancelable) ev.preventDefault();
    }
    function onUp() { mouse.down = false; }
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.style.touchAction = 'none';

    var keyTarget = opts.keyTarget || window;
    var BLOCK = { 32: 1, 37: 1, 38: 1, 39: 1, 40: 1 };   // space + arrows: don't scroll the page
    function onKeyDown(ev) {
      var k = ev.keyCode; if (!(k >= 0 && k < KEY_W)) return;
      if (BLOCK[k]) ev.preventDefault();
      if (!keyData[k]) { keyData[k] = 255; keyData[KEY_W + k] = 255; keyData[2 * KEY_W + k] ^= 255; keyDirty = true; }
    }
    function onKeyUp(ev) {
      var k = ev.keyCode; if (!(k >= 0 && k < KEY_W)) return;
      keyData[k] = 0; keyDirty = true;
    }
    function onBlur() { for (var i = 0; i < KEY_W * 2; i++) keyData[i] = 0; keyDirty = true; }
    if (usesKeyboard) {
      keyTarget.addEventListener('keydown', onKeyDown);
      keyTarget.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
    }

    // ---------------------------------------------------------------- rendering
    var time = 0, frame = 0, lastNow = 0, rafId = 0, running = false, destroyed = false;
    var chRes = new Float32Array(12);
    var chTime = new Float32Array(4);

    function bindChannels(p) {
      for (var i = 0; i < 4; i++) {
        var c = p.channels[i];
        var tex = null, target = gl.TEXTURE_2D, w = 0, h = 0;
        if (c) {
          if (c.type === 'buffer' && c.source) {
            // a pass reading itself gets last frame; otherwise the freshest output
            tex = c.source.tex[c.source.cur]; w = W; h = H;
          } else if (c.type === 'texture' || c.type === 'cubemap') {
            tex = c.source.tex; w = c.source.w; h = c.source.h;
            if (c.type === 'cubemap') target = gl.TEXTURE_CUBE_MAP;
          } else if (c.type === 'keyboard') {
            tex = keyTex; w = KEY_W; h = 3;
          } else if (c.type === 'black') {
            tex = black2D; w = 1; h = 1;
          }
        }
        gl.activeTexture(gl.TEXTURE0 + i);
        // unbind both targets so a sampler type mismatch can't leave stale bindings
        gl.bindTexture(gl.TEXTURE_2D, target === gl.TEXTURE_2D ? (tex || black2D) : null);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, target === gl.TEXTURE_CUBE_MAP ? (tex || blackCube) : null);
        gl.bindSampler(i, c && c.sampler ? c.sampler : null);
        if (p.u.ch[i]) gl.uniform1i(p.u.ch[i], i);
        chRes[i * 3] = w; chRes[i * 3 + 1] = h; chRes[i * 3 + 2] = 1;
      }
      if (p.u.chRes) gl.uniform3fv(p.u.chRes, chRes);
      if (p.u.chTime) gl.uniform1fv(p.u.chTime, chTime);
    }

    function setUniforms(p, dt) {
      var u = p.u;
      if (u.iResolution) gl.uniform3f(u.iResolution, W, H, 1);
      if (u.iTime) gl.uniform1f(u.iTime, time);
      if (u.iTimeDelta) gl.uniform1f(u.iTimeDelta, dt);
      if (u.iFrameRate) gl.uniform1f(u.iFrameRate, dt > 0 ? 1 / dt : 60);
      if (u.iFrame) gl.uniform1i(u.iFrame, frame);
      if (u.iMouse) {
        gl.uniform4f(u.iMouse, mouse.x, mouse.y,
          mouse.down ? mouse.cx : -mouse.cx,
          mouse.clicked ? mouse.cy : -mouse.cy);
      }
      if (u.iDate) {
        var d = new Date();
        gl.uniform4f(u.iDate, d.getFullYear(), d.getMonth(), d.getDate(),
          d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000);
      }
      if (u.iSampleRate) gl.uniform1f(u.iSampleRate, 44100);
    }

    function renderFrame(dt) {
      if (destroyed || gl.isContextLost()) return;
      if (keyDirty && keyTex) {
        gl.bindTexture(gl.TEXTURE_2D, keyTex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, KEY_W, 3, gl.RED, gl.UNSIGNED_BYTE, keyData);
        keyDirty = false;
      }
      gl.bindVertexArray(vao);

      for (var b = 0; b < buffers.length; b++) {
        var p = buffers[b];
        var dst = 1 - p.cur;
        gl.bindFramebuffer(gl.FRAMEBUFFER, p.fbo[dst]);
        gl.viewport(0, 0, W, H);
        gl.useProgram(p.prog);
        bindChannels(p);
        setUniforms(p, dt);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        p.cur = dst;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(imagePass.prog);
      bindChannels(imagePass);
      setUniforms(imagePass, dt);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // unbind samplers so they don't leak into texture uploads
      for (var i = 0; i < 4; i++) gl.bindSampler(i, null);

      frame++;
      time += dt;
      mouse.clicked = false;
      // "pressed this frame" row is only valid for one frame
      if (usesKeyboard) {
        var any = false;
        for (var k = 0; k < KEY_W; k++) { if (keyData[KEY_W + k]) { keyData[KEY_W + k] = 0; any = true; } }
        if (any) keyDirty = true;
      }
    }

    function tick(now) {
      rafId = 0;
      if (!running) return;
      rafId = requestAnimationFrame(tick);
      var dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 1 / 60;
      lastNow = now;
      renderFrame(dt);
    }

    function destroyGL() {
      try { var ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e) { /* ignore */ }
    }

    // never rejects: a missing texture just reads as black
    api.ready = Promise.all(loads.map(function (l) { return l.then(null, function (e) { warnTex('', e); }); }))
      .then(function () { return api; });
    api.usesKeyboard = usesKeyboard;
    api.usesMouse = /iMouse/.test(commonCode + renderpass.map(function (r) { return r.code || ''; }).join('\n'));
    api.start = function () {
      if (destroyed || running) return;
      running = true; lastNow = 0;
      rafId = requestAnimationFrame(tick);
    };
    api.stop = function () {
      running = false;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    };
    api.step = function (dt) { renderFrame(dt || 1 / 60); };
    api.isRunning = function () { return running; };
    api.destroy = function () {
      if (destroyed) return;
      api.stop();
      destroyed = true;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      if (usesKeyboard) {
        keyTarget.removeEventListener('keydown', onKeyDown);
        keyTarget.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
      }
      destroyGL();
    };
    return api;
  }

  window.ShadertoyRunner = { create: create, supported: supportsWebGL2 };
})();
