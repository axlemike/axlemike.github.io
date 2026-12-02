/* shadertoy_runner.js
   A small, dependency-free Shadertoy-compatible renderer.

     var runner = ShadertoyRunner.create(canvas, shaderJson, { basePath: 'shadertoys' });
     if (runner.error) { ...show fallback... }
     runner.ready.then(function () { runner.start(); });   // waits for textures
     runner.stop(); runner.destroy();
     runner.step(deltaSeconds)                             // manual fixed-step render (preview capture)

   Supports what Shadertoy exports in its JSON: image and Buffer A-D passes, Common code,
   2D textures, cubemaps, keyboard, iMouse (Shadertoy semantics), iDate, iFrame, etc.
   Needs WebGL2 (GLSL ES 3.00, the language Shadertoy shaders are written in).
   Audio, video, webcam and music inputs are bound to a black texture.
   ES5 only, so old browsers can at least parse it and fall back gracefully.
*/
(function () {
    'use strict';

    var KEYBOARD_TEXTURE_WIDTH = 256;
    var CHANNEL_COUNT = 4;
    var CUBE_FACE_COUNT = 6;
    var MAX_FRAME_DELTA_SECONDS = 0.1;
    var SAMPLE_RATE = 44100;
    var PAGE_SCROLL_KEYS = { 32: true, 37: true, 38: true, 39: true, 40: true };   // space and arrows

    function supportsWebGL2() {
        if (!window.WebGL2RenderingContext) {
            return false;
        }
        return !!document.createElement('canvas').getContext('webgl2');
    }

    // "x.jpg" -> ["x.jpg", "x_1.jpg", ... "x_5.jpg"]
    function cubeFaceUrls(path) {
        var dotIndex = path.lastIndexOf('.');
        var baseName = path.substring(0, dotIndex);
        var extension = path.substring(dotIndex);
        var urls = [path];
        for (var faceIndex = 1; faceIndex < CUBE_FACE_COUNT; faceIndex++) {
            urls.push(baseName + '_' + faceIndex + extension);
        }
        return urls;
    }

    // Resolves with the image, or null if it fails to load
    function loadImage(url) {
        return new Promise(function (resolve) {
            var image = new Image();
            image.onload = function () {
                resolve(image);
            };
            image.onerror = function () {
                resolve(null);
            };
            image.src = url;
        });
    }

    function create(canvas, shader, options) {
        options = options || {};
        var basePath = (options.basePath || 'shadertoys').replace(/\/$/, '');
        var api = { error: null, ready: null };

        var gl = canvas.getContext('webgl2', {
            antialias: false,
            alpha: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: false,
            preserveDrawingBuffer: !!options.preserveDrawingBuffer,
            powerPreference: 'high-performance'
        });
        if (!gl) {
            api.error = 'This browser does not support WebGL2, which these shaders need.';
            return api;
        }

        // Buffer pass render target: the best float format this device can render to and filter
        var hasColorBufferFloat = !!gl.getExtension('EXT_color_buffer_float');
        var hasColorBufferHalfFloat = hasColorBufferFloat || !!gl.getExtension('EXT_color_buffer_half_float');
        var hasFloatLinear = !!gl.getExtension('OES_texture_float_linear');
        var targetFormat = null;
        if (hasColorBufferFloat && hasFloatLinear) {
            targetFormat = { internalFormat: gl.RGBA32F, type: gl.FLOAT };
        } else if (hasColorBufferHalfFloat) {
            targetFormat = { internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT };
        } else {
            targetFormat = { internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE };
        }

        var vertexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        var vertexArray = gl.createVertexArray();
        gl.bindVertexArray(vertexArray);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        // Buffer passes have no mipmaps, so they never get a mipmap filter
        function createSampler(samplerSettings, isBufferTarget) {
            var sampler = gl.createSampler();
            var filter = (samplerSettings && samplerSettings.filter) || 'linear';
            var wrap = ((samplerSettings && samplerSettings.wrap) === 'repeat') ? gl.REPEAT : gl.CLAMP_TO_EDGE;
            var magnifyFilter = (filter === 'nearest') ? gl.NEAREST : gl.LINEAR;
            var minifyFilter = gl.LINEAR;
            if (filter === 'nearest') {
                minifyFilter = gl.NEAREST;
            } else if ((filter === 'mipmap') && !isBufferTarget) {
                minifyFilter = gl.LINEAR_MIPMAP_LINEAR;
            }
            gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, magnifyFilter);
            gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, minifyFilter);
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, wrap);
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, wrap);
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_R, wrap);
            return sampler;
        }

        // 1x1 black placeholders
        var blackPixel = new Uint8Array([0, 0, 0, 255]);
        var blackTexture2D = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, blackTexture2D);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blackPixel);
        var blackTextureCube = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, blackTextureCube);
        for (var faceIndex = 0; faceIndex < CUBE_FACE_COUNT; faceIndex++) {
            gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + faceIndex, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blackPixel);
        }

        // Keyboard texture, 256 x 3 R8: row 0 held, row 1 pressed this frame, row 2 toggled
        var keyboardData = new Uint8Array(KEYBOARD_TEXTURE_WIDTH * 3);
        var keyboardTexture = null;
        var keyboardDirty = false;
        function ensureKeyboardTexture() {
            if (keyboardTexture) {
                return;
            }
            keyboardTexture = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, keyboardTexture);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, KEYBOARD_TEXTURE_WIDTH, 3, 0, gl.RED, gl.UNSIGNED_BYTE, keyboardData);
        }

        var pendingLoads = [];
        var textureCache = {};
        var destroyed = false;

        // file:// pages can't use local images in WebGL; tools/build_shader_data.mjs provides data: URIs
        function mediaUrl(filePath) {
            if (window.SHADERTOY_MEDIA && window.SHADERTOY_MEDIA[filePath]) {
                return window.SHADERTOY_MEDIA[filePath];
            }
            return basePath + filePath;   // "/media/a/x.png" -> "shadertoys/media/a/x.png"
        }

        function warnTextureUnavailable(filePath, error) {
            console.warn('ShadertoyRunner: texture unavailable', filePath, error || '');
        }

        // texImage2D throws a SecurityError for local images on file://, leaving the texture black
        function uploadTexture(target, uploadFaces) {
            try {
                uploadFaces();
                gl.generateMipmap(target);
                return true;
            } catch (error) {
                return error;
            }
        }

        function load2DTexture(input) {
            var cacheKey = '2d|' + input.filepath + '|' + (input.sampler && input.sampler.vflip);
            if (textureCache[cacheKey]) {
                return textureCache[cacheKey];
            }
            var entry = { texture: blackTexture2D, width: 1, height: 1 };
            textureCache[cacheKey] = entry;
            var flipY = !input.sampler || (input.sampler.vflip !== 'false');
            pendingLoads.push(loadImage(mediaUrl(input.filepath)).then(function (image) {
                if (destroyed) {
                    return;
                }
                if (!image) {
                    warnTextureUnavailable(input.filepath);
                    return;
                }
                var texture = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
                gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
                var result = uploadTexture(gl.TEXTURE_2D, function () {
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
                });
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
                if (result !== true) {
                    warnTextureUnavailable(input.filepath, result);
                    gl.deleteTexture(texture);
                    return;
                }
                entry.texture = texture;
                entry.width = image.width;
                entry.height = image.height;
            }));
            return entry;
        }

        function loadCubeTexture(input) {
            var cacheKey = 'cube|' + input.filepath;
            if (textureCache[cacheKey]) {
                return textureCache[cacheKey];
            }
            var entry = { texture: blackTextureCube, width: 1, height: 1 };
            textureCache[cacheKey] = entry;
            var flipY = !!(input.sampler && (input.sampler.vflip === 'true'));
            var faceLoads = cubeFaceUrls(input.filepath).map(function (url) {
                return loadImage(mediaUrl(url));
            });
            pendingLoads.push(Promise.all(faceLoads).then(function (images) {
                if (destroyed) {
                    return;
                }
                for (var imageIndex = 0; imageIndex < CUBE_FACE_COUNT; imageIndex++) {
                    if (!images[imageIndex]) {
                        warnTextureUnavailable(input.filepath);
                        return;
                    }
                }
                var texture = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
                var result = uploadTexture(gl.TEXTURE_CUBE_MAP, function () {
                    for (var face = 0; face < CUBE_FACE_COUNT; face++) {
                        gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, images[face]);
                    }
                });
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
                if (result !== true) {
                    warnTextureUnavailable(input.filepath, result);
                    gl.deleteTexture(texture);
                    return;
                }
                entry.texture = texture;
                entry.width = images[0].width;
                entry.height = images[0].height;
            }));
            return entry;
        }

        var VERTEX_SHADER = '#version 300 es\nlayout(location = 0) in vec2 position;\nvoid main() { gl_Position = vec4(position, 0.0, 1.0); }\n';

        function fragmentHeader(samplerTypes) {
            var header = '#version 300 es\n' +
                '#ifdef GL_ES\nprecision highp float;\nprecision highp int;\nprecision mediump sampler3D;\n#endif\n' +
                '#define HW_PERFORMANCE 1\n' +
                'uniform vec3 iResolution;\nuniform float iTime;\nuniform float iChannelTime[4];\n' +
                'uniform vec4 iMouse;\nuniform vec4 iDate;\nuniform float iSampleRate;\n' +
                'uniform vec3 iChannelResolution[4];\nuniform int iFrame;\nuniform float iTimeDelta;\nuniform float iFrameRate;\n';
            for (var channel = 0; channel < CHANNEL_COUNT; channel++) {
                header += 'uniform ' + samplerTypes[channel] + ' iChannel' + channel + ';\n';
            }
            header += 'out vec4 shadertoy_out_color;\n';
            return header;
        }

        // The image pass always writes alpha 1, like Shadertoy
        function fragmentFooter(isImagePass) {
            return '\nvoid main(void) {\n' +
                '    shadertoy_out_color = vec4(1.0, 1.0, 1.0, 1.0);\n' +
                '    vec4 color = vec4(1e20);\n' +
                '    mainImage(color, gl_FragCoord.xy);\n' +
                (isImagePass ? '    shadertoy_out_color = vec4(color.xyz, 1.0);\n' : '    shadertoy_out_color = color;\n') +
                '}\n';
        }

        function compileShader(type, source, passName) {
            var compiledShader = gl.createShader(type);
            gl.shaderSource(compiledShader, source);
            gl.compileShader(compiledShader);
            if (!gl.getShaderParameter(compiledShader, gl.COMPILE_STATUS)) {
                var log = gl.getShaderInfoLog(compiledShader) || 'unknown error';
                gl.deleteShader(compiledShader);
                return { error: passName + ': ' + log };
            }
            return { shader: compiledShader };
        }

        var renderPasses = (shader && shader.renderpass) || [];
        var commonCode = '';
        renderPasses.forEach(function (renderPass) {
            if (renderPass.type === 'common') {
                commonCode += (renderPass.code || '') + '\n';
            }
        });

        var outputIdToBufferPass = {};
        var bufferPasses = [];
        var imagePass = null;

        renderPasses.forEach(function (renderPass) {
            if ((renderPass.type !== 'buffer') && (renderPass.type !== 'image')) {
                return;
            }
            var pass = {
                renderPass: renderPass,
                name: renderPass.name || renderPass.type,
                isImage: renderPass.type === 'image',
                channels: [null, null, null, null]
            };
            if (pass.isImage) {
                imagePass = pass;
            } else {
                bufferPasses.push(pass);
            }
            (renderPass.outputs || []).forEach(function (output) {
                if (output && (output.id != null)) {
                    outputIdToBufferPass[output.id] = pass;
                }
            });
        });
        // Shadertoy runs Buffer A, B, C, D in that order, then Image
        bufferPasses.sort(function (first, second) {
            return String(first.name).localeCompare(String(second.name));
        });

        if (!imagePass) {
            api.error = 'Shader has no image pass.';
            return api;
        }

        var width = Math.max(1, canvas.width | 0);
        var height = Math.max(1, canvas.height | 0);

        // Each buffer pass ping-pongs between two targets so a pass can read its own last frame
        function allocateTargets(pass) {
            pass.textures = [gl.createTexture(), gl.createTexture()];
            pass.framebuffers = [gl.createFramebuffer(), gl.createFramebuffer()];
            for (var targetIndex = 0; targetIndex < 2; targetIndex++) {
                gl.bindTexture(gl.TEXTURE_2D, pass.textures[targetIndex]);
                gl.texImage2D(gl.TEXTURE_2D, 0, targetFormat.internalFormat, width, height, 0, gl.RGBA, targetFormat.type, null);
                gl.bindFramebuffer(gl.FRAMEBUFFER, pass.framebuffers[targetIndex]);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pass.textures[targetIndex], 0);
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            pass.currentIndex = 0;   // the texture holding the latest output
        }
        bufferPasses.forEach(allocateTargets);

        var usesKeyboard = false;

        // Sets up the pass's channels and returns the sampler type each one is declared as
        function setupChannels(pass) {
            var samplerTypes = ['sampler2D', 'sampler2D', 'sampler2D', 'sampler2D'];
            (pass.renderPass.inputs || []).forEach(function (input) {
                var channelIndex = (typeof input.channel === 'number') ? input.channel : -1;
                if ((channelIndex < 0) || (channelIndex >= CHANNEL_COUNT)) {
                    return;
                }
                var inputType = input.type || input.ctype;
                var channel = { type: inputType, sampler: null, source: null };
                if (inputType === 'buffer') {
                    channel.source = outputIdToBufferPass[input.id] || null;
                    channel.sampler = createSampler(input.sampler, true);
                } else if (inputType === 'texture') {
                    channel.source = load2DTexture(input);
                    channel.sampler = createSampler(input.sampler, false);
                } else if (inputType === 'cubemap') {
                    samplerTypes[channelIndex] = 'samplerCube';
                    channel.source = loadCubeTexture(input);
                    channel.sampler = createSampler(input.sampler, false);
                } else if (inputType === 'keyboard') {
                    usesKeyboard = true;
                    ensureKeyboardTexture();
                    channel.sampler = createSampler({ filter: 'nearest', wrap: 'clamp' }, false);
                } else if (inputType === 'volume') {
                    samplerTypes[channelIndex] = 'sampler3D';   // not supported: left unbound, reads black
                } else {
                    channel.type = 'black';
                    channel.sampler = createSampler({ filter: 'linear', wrap: 'clamp' }, false);
                }
                pass.channels[channelIndex] = channel;
            });
            return samplerTypes;
        }

        // Returns an error message, or null on success
        function buildPassProgram(pass) {
            var samplerTypes = setupChannels(pass);
            var fragmentSource = fragmentHeader(samplerTypes) + commonCode + '\n' + (pass.renderPass.code || '') + fragmentFooter(pass.isImage);
            var vertexResult = compileShader(gl.VERTEX_SHADER, VERTEX_SHADER, pass.name);
            if (vertexResult.error) {
                return vertexResult.error;
            }
            var fragmentResult = compileShader(gl.FRAGMENT_SHADER, fragmentSource, pass.name);
            if (fragmentResult.error) {
                gl.deleteShader(vertexResult.shader);
                return fragmentResult.error;
            }
            var program = gl.createProgram();
            gl.attachShader(program, vertexResult.shader);
            gl.attachShader(program, fragmentResult.shader);
            gl.linkProgram(program);
            gl.deleteShader(vertexResult.shader);
            gl.deleteShader(fragmentResult.shader);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                return pass.name + ': ' + gl.getProgramInfoLog(program);
            }

            pass.program = program;
            pass.uniforms = {};
            ['iResolution', 'iTime', 'iTimeDelta', 'iFrameRate', 'iFrame', 'iMouse', 'iDate', 'iSampleRate'].forEach(function (uniformName) {
                pass.uniforms[uniformName] = gl.getUniformLocation(program, uniformName);
            });
            pass.uniforms.channelTime = gl.getUniformLocation(program, 'iChannelTime');
            pass.uniforms.channelResolution = gl.getUniformLocation(program, 'iChannelResolution');
            pass.uniforms.channels = [0, 1, 2, 3].map(function (channelIndex) {
                return gl.getUniformLocation(program, 'iChannel' + channelIndex);
            });
            return null;
        }

        function releaseContext() {
            var loseContext = gl.getExtension('WEBGL_lose_context');
            if (loseContext) {
                loseContext.loseContext();
            }
        }

        var allPasses = bufferPasses.concat([imagePass]);
        for (var passIndex = 0; passIndex < allPasses.length; passIndex++) {
            var buildError = buildPassProgram(allPasses[passIndex]);
            if (buildError) {
                api.error = 'Shader failed to compile.\n' + buildError;
                destroyed = true;
                releaseContext();
                return api;
            }
        }

        // Mouse, with Shadertoy semantics: position is only tracked while the button is held
        var mouse = { x: 0, y: 0, clickX: 0, clickY: 0, down: false, clicked: false };

        function toCanvasPixels(event) {
            var bounds = canvas.getBoundingClientRect();
            var x = ((event.clientX - bounds.left) / Math.max(1, bounds.width)) * width;
            var y = height - (((event.clientY - bounds.top) / Math.max(1, bounds.height)) * height);
            return { x: Math.max(0, Math.min(width, x)), y: Math.max(0, Math.min(height, y)) };
        }

        function onPointerDown(event) {
            var position = toCanvasPixels(event);
            mouse.down = true;
            mouse.clicked = true;
            mouse.x = position.x;
            mouse.clickX = position.x;
            mouse.y = position.y;
            mouse.clickY = position.y;
            canvas.setPointerCapture(event.pointerId);
            if (usesKeyboard) {
                canvas.focus();
            }
        }

        function onPointerMove(event) {
            if (!mouse.down) {
                return;
            }
            var position = toCanvasPixels(event);
            mouse.x = position.x;
            mouse.y = position.y;
            if (event.cancelable) {
                event.preventDefault();
            }
        }

        function onPointerUp() {
            mouse.down = false;
        }

        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('pointermove', onPointerMove);
        canvas.addEventListener('pointerup', onPointerUp);
        canvas.addEventListener('pointercancel', onPointerUp);
        canvas.style.touchAction = 'none';

        // Shadertoy's keyboard texture is indexed by the legacy keyCode
        var keyTarget = options.keyTarget || window;

        function onKeyDown(event) {
            var keyCode = event.keyCode;
            if ((keyCode < 0) || (keyCode >= KEYBOARD_TEXTURE_WIDTH)) {
                return;
            }
            if (PAGE_SCROLL_KEYS[keyCode]) {
                event.preventDefault();
            }
            if (keyboardData[keyCode]) {
                return;
            }
            keyboardData[keyCode] = 255;
            keyboardData[KEYBOARD_TEXTURE_WIDTH + keyCode] = 255;
            keyboardData[(2 * KEYBOARD_TEXTURE_WIDTH) + keyCode] ^= 255;
            keyboardDirty = true;
        }

        function onKeyUp(event) {
            var keyCode = event.keyCode;
            if ((keyCode < 0) || (keyCode >= KEYBOARD_TEXTURE_WIDTH)) {
                return;
            }
            keyboardData[keyCode] = 0;
            keyboardDirty = true;
        }

        // Releases held and pressed keys when the window loses focus; toggles are kept
        function onWindowBlur() {
            for (var index = 0; index < (KEYBOARD_TEXTURE_WIDTH * 2); index++) {
                keyboardData[index] = 0;
            }
            keyboardDirty = true;
        }

        if (usesKeyboard) {
            keyTarget.addEventListener('keydown', onKeyDown);
            keyTarget.addEventListener('keyup', onKeyUp);
            window.addEventListener('blur', onWindowBlur);
        }

        var time = 0;
        var frame = 0;
        var lastNow = 0;
        var animationFrameId = 0;
        var running = false;
        var channelResolutions = new Float32Array(CHANNEL_COUNT * 3);
        var channelTimes = new Float32Array(CHANNEL_COUNT);

        function bindChannels(pass) {
            for (var channelIndex = 0; channelIndex < CHANNEL_COUNT; channelIndex++) {
                var channel = pass.channels[channelIndex];
                var texture = null;
                var target = gl.TEXTURE_2D;
                var textureWidth = 0;
                var textureHeight = 0;
                if (channel && (channel.type === 'buffer') && channel.source) {
                    // A pass reading itself gets its last frame; otherwise the freshest output
                    texture = channel.source.textures[channel.source.currentIndex];
                    textureWidth = width;
                    textureHeight = height;
                } else if (channel && ((channel.type === 'texture') || (channel.type === 'cubemap'))) {
                    texture = channel.source.texture;
                    textureWidth = channel.source.width;
                    textureHeight = channel.source.height;
                    if (channel.type === 'cubemap') {
                        target = gl.TEXTURE_CUBE_MAP;
                    }
                } else if (channel && (channel.type === 'keyboard')) {
                    texture = keyboardTexture;
                    textureWidth = KEYBOARD_TEXTURE_WIDTH;
                    textureHeight = 3;
                } else if (channel && (channel.type === 'black')) {
                    texture = blackTexture2D;
                    textureWidth = 1;
                    textureHeight = 1;
                }
                gl.activeTexture(gl.TEXTURE0 + channelIndex);
                // Bind both targets so a sampler type mismatch can't leave a stale binding
                gl.bindTexture(gl.TEXTURE_2D, (target === gl.TEXTURE_2D) ? (texture || blackTexture2D) : null);
                gl.bindTexture(gl.TEXTURE_CUBE_MAP, (target === gl.TEXTURE_CUBE_MAP) ? (texture || blackTextureCube) : null);
                gl.bindSampler(channelIndex, (channel && channel.sampler) ? channel.sampler : null);
                if (pass.uniforms.channels[channelIndex]) {
                    gl.uniform1i(pass.uniforms.channels[channelIndex], channelIndex);
                }
                channelResolutions[channelIndex * 3] = textureWidth;
                channelResolutions[(channelIndex * 3) + 1] = textureHeight;
                channelResolutions[(channelIndex * 3) + 2] = 1;
            }
            if (pass.uniforms.channelResolution) {
                gl.uniform3fv(pass.uniforms.channelResolution, channelResolutions);
            }
            if (pass.uniforms.channelTime) {
                gl.uniform1fv(pass.uniforms.channelTime, channelTimes);
            }
        }

        function setUniforms(pass, deltaSeconds) {
            var uniforms = pass.uniforms;
            if (uniforms.iResolution) {
                gl.uniform3f(uniforms.iResolution, width, height, 1);
            }
            if (uniforms.iTime) {
                gl.uniform1f(uniforms.iTime, time);
            }
            if (uniforms.iTimeDelta) {
                gl.uniform1f(uniforms.iTimeDelta, deltaSeconds);
            }
            if (uniforms.iFrameRate) {
                gl.uniform1f(uniforms.iFrameRate, (deltaSeconds > 0) ? (1 / deltaSeconds) : 60);
            }
            if (uniforms.iFrame) {
                gl.uniform1i(uniforms.iFrame, frame);
            }
            if (uniforms.iMouse) {
                // Negative click coordinates tell the shader the button is up / wasn't just clicked
                gl.uniform4f(uniforms.iMouse, mouse.x, mouse.y, mouse.down ? mouse.clickX : -mouse.clickX, mouse.clicked ? mouse.clickY : -mouse.clickY);
            }
            if (uniforms.iDate) {
                var now = new Date();
                var secondsToday = (now.getHours() * 3600) + (now.getMinutes() * 60) + now.getSeconds() + (now.getMilliseconds() / 1000);
                gl.uniform4f(uniforms.iDate, now.getFullYear(), now.getMonth(), now.getDate(), secondsToday);
            }
            if (uniforms.iSampleRate) {
                gl.uniform1f(uniforms.iSampleRate, SAMPLE_RATE);
            }
        }

        function drawPass(pass, deltaSeconds) {
            gl.viewport(0, 0, width, height);
            gl.useProgram(pass.program);
            bindChannels(pass);
            setUniforms(pass, deltaSeconds);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }

        function renderFrame(deltaSeconds) {
            if (destroyed || gl.isContextLost()) {
                return;
            }
            if (keyboardDirty && keyboardTexture) {
                gl.bindTexture(gl.TEXTURE_2D, keyboardTexture);
                gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, KEYBOARD_TEXTURE_WIDTH, 3, gl.RED, gl.UNSIGNED_BYTE, keyboardData);
                keyboardDirty = false;
            }
            gl.bindVertexArray(vertexArray);

            bufferPasses.forEach(function (pass) {
                var destinationIndex = 1 - pass.currentIndex;
                gl.bindFramebuffer(gl.FRAMEBUFFER, pass.framebuffers[destinationIndex]);
                drawPass(pass, deltaSeconds);
                pass.currentIndex = destinationIndex;
            });

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            drawPass(imagePass, deltaSeconds);

            // Unbind samplers so they don't leak into texture uploads
            for (var channelIndex = 0; channelIndex < CHANNEL_COUNT; channelIndex++) {
                gl.bindSampler(channelIndex, null);
            }

            frame++;
            time += deltaSeconds;
            mouse.clicked = false;

            // The "pressed this frame" row is only valid for one frame
            if (!usesKeyboard) {
                return;
            }
            for (var keyCode = 0; keyCode < KEYBOARD_TEXTURE_WIDTH; keyCode++) {
                if (keyboardData[KEYBOARD_TEXTURE_WIDTH + keyCode]) {
                    keyboardData[KEYBOARD_TEXTURE_WIDTH + keyCode] = 0;
                    keyboardDirty = true;
                }
            }
        }

        function onAnimationFrame(now) {
            animationFrameId = 0;
            if (!running) {
                return;
            }
            animationFrameId = requestAnimationFrame(onAnimationFrame);
            var deltaSeconds = lastNow ? Math.min(MAX_FRAME_DELTA_SECONDS, (now - lastNow) / 1000) : (1 / 60);
            lastNow = now;
            renderFrame(deltaSeconds);
        }

        // Never rejects: a missing texture just reads as black
        api.ready = Promise.all(pendingLoads.map(function (load) {
            return load.then(null, function (error) {
                warnTextureUnavailable('', error);
            });
        })).then(function () {
            return api;
        });
        api.usesKeyboard = usesKeyboard;
        api.usesMouse = /iMouse/.test(commonCode + renderPasses.map(function (renderPass) {
            return renderPass.code || '';
        }).join('\n'));
        api.start = function () {
            if (destroyed || running) {
                return;
            }
            running = true;
            lastNow = 0;
            animationFrameId = requestAnimationFrame(onAnimationFrame);
        };
        api.stop = function () {
            running = false;
            if (animationFrameId) {
                cancelAnimationFrame(animationFrameId);
                animationFrameId = 0;
            }
        };
        api.step = function (deltaSeconds) {
            renderFrame(deltaSeconds || (1 / 60));
        };
        api.isRunning = function () {
            return running;
        };
        api.destroy = function () {
            if (destroyed) {
                return;
            }
            api.stop();
            destroyed = true;
            canvas.removeEventListener('pointerdown', onPointerDown);
            canvas.removeEventListener('pointermove', onPointerMove);
            canvas.removeEventListener('pointerup', onPointerUp);
            canvas.removeEventListener('pointercancel', onPointerUp);
            if (usesKeyboard) {
                keyTarget.removeEventListener('keydown', onKeyDown);
                keyTarget.removeEventListener('keyup', onKeyUp);
                window.removeEventListener('blur', onWindowBlur);
            }
            releaseContext();
        };
        return api;
    }

    window.ShadertoyRunner = { create: create, supported: supportsWebGL2 };
})();
