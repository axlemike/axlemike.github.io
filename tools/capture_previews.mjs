// Renders a preview image for every shader in shadertoys/shaders_public.json using the
// site's own ShadertoyRunner, and writes them to shadertoys/previews/<shader-name>.webp.
//
// Usage (Node 22+, Chrome or Edge installed):
//   node tools/capture_previews.mjs                 # all shaders
//   node tools/capture_previews.mjs Xls3DM 4ltGD8   # only these ids
//   CHROME="C:/path/to/chrome.exe" node tools/capture_previews.mjs
//
// It also reports any shader that fails to compile, so it doubles as a smoke test.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'shadertoys', 'previews');
const W = 640, H = 360;

// Per-shader capture settings: how many seconds of animation to simulate before grabbing
// the frame, and an optional scripted mouse position (pixels, origin bottom-left).
const DEFAULT = { seconds: 2.0 };
const OVERRIDES = {
  lst3W2: { seconds: 20 },   // Shadertris: let a few pieces stack up
  '4tVSzz': { seconds: 6 },    // Open Sign: past the flicker-on
};

const CHROME_CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

function serve() {
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = resolve(join(ROOT, path === '/' ? 'index.html' : path));
      if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream' }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

// "Noise Functions: 1" -> "noise-functions-1" (must match slugify() in Javascript/shaders_grid.js)
const slugify = name => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const only = new Set(process.argv.slice(2));
  const chrome = CHROME_CANDIDATES.find(p => existsSync(p));
  if (!chrome) throw new Error('Chrome/Edge not found; set CHROME=/path/to/chrome');

  const server = await serve();
  const port = server.address().port;
  const profile = join(tmpdir(), 'shader-capture-' + Date.now());
  const debugPort = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(chrome, ['--headless=new', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=1280,800', 'about:blank'],
    { stdio: 'ignore' });

  try {
    let targets;
    for (let i = 0; i < 60 && !targets; i++) {
      try { targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json(); } catch { await sleep(250); }
    }
    const page = targets.find(t => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async expr => {
      const m = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'eval failed');
      return m.result.result.value;
    };

    await send('Page.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/shadertoys.html` });
    await sleep(1500);

    const json = JSON.parse(await readFile(join(ROOT, 'shadertoys', 'shaders_public.json'), 'utf8'));
    await mkdir(OUT_DIR, { recursive: true });
    const failures = [];

    for (const sh of json.shaders) {
      const sid = sh.info.id;
      if (only.size && !only.has(sid)) continue;
      const cfg = { ...DEFAULT, ...(OVERRIDES[sid] || {}) };
      const t0 = Date.now();
      const result = await evaluate(`(async () => {
        const data = await (await fetch('shadertoys/shaders_public.json')).json();
        const sh = data.shaders.find(s => s.info.id === ${JSON.stringify(sid)});
        const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H};
        const r = ShadertoyRunner.create(c, sh, { basePath: 'shadertoys', preserveDrawingBuffer: true });
        if (r.error) return { error: r.error };
        await r.ready;
        const frames = Math.round(${cfg.seconds} * 60);
        for (let i = 0; i < frames; i++) {
          r.step(1 / 60);
          if (i % 15 === 14) await new Promise(res => setTimeout(res, 0));   // let the GPU breathe
        }
        const url = c.toDataURL('image/webp', 0.85);
        r.destroy();
        return { url };
      })()`);
      if (result.error) { failures.push(`${sid} ${sh.info.name}: ${result.error}`); console.log(`FAIL  ${sid}  ${sh.info.name}`); continue; }
      const buf = Buffer.from(result.url.split(',')[1], 'base64');
      await writeFile(join(OUT_DIR, slugify(sh.info.name) + '.webp'), buf);
      console.log(`ok    ${sid}  ${sh.info.name.padEnd(32)} ${(buf.length / 1024).toFixed(0)} KB  ${Date.now() - t0} ms`);
    }

    ws.close();
    if (failures.length) { console.log('\nCompile failures:\n' + failures.join('\n\n')); process.exitCode = 1; }
  } finally {
    proc.kill();
    server.close();
    await sleep(500);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(e => { console.error(e); process.exit(1); });
