# axlemike.github.io

Personal site — plain HTML/CSS/JS, no build step.

## Local preview
Run `serve.bat` (or `python -m http.server 8080`) and open http://localhost:8080.
Opening the files directly (`file://`) also works, including live shaders.

## Shadertoys page
- `shadertoys/shaders_public.json` — Shadertoy export of the shaders (code + inputs).
- `shadertoys/media/textures/`, `shadertoys/media/cubemaps/` — textures the shaders use (Shadertoy doesn't allow cross-site use of its media).
  A fresh Shadertoy export references media by hash; `tools/media_names.json` maps those to the readable names.
- `shadertoys/previews/<shader-name>.jpg` — card preview images, rendered from the shaders themselves.
- `Javascript/shadertoy_runner.js` — WebGL2 Shadertoy-compatible renderer used by the Run button.

After updating the JSON or media, regenerate the file:// bundles and previews (Node 22+, Chrome or Edge installed):

    node tools/build_shader_data.mjs           # file:// copies of the JSON + textures
    node tools/capture_previews.mjs            # all shaders
    node tools/capture_previews.mjs <id> ...   # just some

Per-shader capture times live in `OVERRIDES` at the top of the script.
