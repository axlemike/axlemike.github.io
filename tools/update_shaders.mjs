// One-step update of the Shadertoys page from a Shadertoy export. Run through update_shaders.bat.
//
//   1. Imports the newest .json in shadertoys/import/ as shadertoys/shaders_public.json, then
//      deletes it from the import folder. With nothing to import, it rebuilds from the current file.
//   2. Downloads any Shadertoy textures or cubemaps the site doesn't have yet into shadertoys/media/
//      and adds them to tools/media_names.json.
//   3. Runs build_shader_data.mjs (file:// copies of the data and textures).
//   4. Deletes previews of shaders that were removed or renamed.
//   5. Runs capture_previews.mjs for new, changed or preview-less shaders (all of them with --all).
//
// Usage: node tools/update_shaders.mjs [--all]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT_DIRECTORY = join(ROOT, 'shadertoys', 'import');
const SHADERS_PATH = join(ROOT, 'shadertoys', 'shaders_public.json');
const MEDIA_NAMES_PATH = join(ROOT, 'tools', 'media_names.json');
const PREVIEW_DIRECTORY = join(ROOT, 'shadertoys', 'previews');
const SHADERTOY_SITE = 'https://www.shadertoy.com';
const HASHED_MEDIA_PATTERN = /^\/media\/a\/([0-9a-f]{64})(\.\w+)$/;
const CUBEMAP_EXTRA_FACES = 5;

// Must match slugify() in Javascript/shaders_grid.js and tools/capture_previews.mjs
function slugify(name) {
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function runTool(scriptName, toolArguments) {
    const result = spawnSync(process.execPath, [join(ROOT, 'tools', scriptName), ...toolArguments], { stdio: 'inherit' });
    return (result.status === 0);
}

// Shader id -> fingerprint of everything that affects how it looks.
function fingerprintShaders(shaderData) {
    const fingerprints = new Map();
    for (const shader of shaderData.shaders) {
        fingerprints.set(shader.info.id, JSON.stringify({ name: shader.info.name, renderpass: shader.renderpass }));
    }
    return fingerprints;
}

function isValidExport(shaderData) {
    if (!shaderData || !Array.isArray(shaderData.shaders)) {
        return false;
    }
    return shaderData.shaders.every(shader => (shader.info && shader.info.id && Array.isArray(shader.renderpass)));
}

async function findNewestImport() {
    if (!existsSync(IMPORT_DIRECTORY)) {
        await mkdir(IMPORT_DIRECTORY, { recursive: true });
        return null;
    }
    let newestPath = null;
    let newestTime = 0;
    for (const fileName of await readdir(IMPORT_DIRECTORY)) {
        if (extname(fileName).toLowerCase() !== '.json') {
            continue;
        }
        const filePath = join(IMPORT_DIRECTORY, fileName);
        const modifiedTime = (await stat(filePath)).mtimeMs;
        if (modifiedTime > newestTime) {
            newestPath = filePath;
            newestTime = modifiedTime;
        }
    }
    return newestPath;
}

async function downloadFile(url, destinationPath) {
    const response = await fetch(url);
    if (!response.ok) {
        console.error(`  download failed (HTTP ${response.status}): ${url}`);
        return false;
    }
    await mkdir(dirname(destinationPath), { recursive: true });
    await writeFile(destinationPath, Buffer.from(await response.arrayBuffer()));
    return true;
}

// New media is named by the start of its hash; rename the file and its media_names.json entry
// by hand if a readable name matters.
async function downloadUnknownMedia(shaderData, mediaNames) {
    const unknownMedia = new Map();
    for (const shader of shaderData.shaders) {
        for (const renderPass of shader.renderpass) {
            for (const input of (renderPass.inputs || [])) {
                const isImage = ((input.type === 'texture') || (input.type === 'cubemap'));
                if (!isImage || mediaNames[input.filepath] || !HASHED_MEDIA_PATTERN.test(input.filepath || '')) {
                    continue;
                }
                unknownMedia.set(input.filepath, input.type);
            }
        }
    }

    let allDownloaded = true;
    for (const [hashedPath, mediaType] of unknownMedia) {
        const [, hash, extension] = hashedPath.match(HASHED_MEDIA_PATTERN);
        const folder = (mediaType === 'cubemap') ? 'cubemaps' : 'textures';
        const readablePath = `/media/${folder}/${hash.slice(0, 12)}${extension}`;
        const sitePaths = [[hashedPath, readablePath]];
        if (mediaType === 'cubemap') {
            for (let face = 1; face <= CUBEMAP_EXTRA_FACES; face++) {
                sitePaths.push([`/media/a/${hash}_${face}${extension}`, `/media/${folder}/${hash.slice(0, 12)}_${face}${extension}`]);
            }
        }

        console.log(`New ${mediaType}: ${readablePath}`);
        let downloaded = true;
        for (const [remotePath, localPath] of sitePaths) {
            if (!(await downloadFile(SHADERTOY_SITE + remotePath, join(ROOT, 'shadertoys', localPath)))) {
                downloaded = false;
            }
        }
        if (!downloaded) {
            allDownloaded = false;
            continue;
        }
        mediaNames[hashedPath] = readablePath;
    }

    if (unknownMedia.size > 0) {
        await writeFile(MEDIA_NAMES_PATH, JSON.stringify(mediaNames, null, 2) + '\n');
    }
    return allDownloaded;
}

async function removeOrphanPreviews(shaderData) {
    const expectedFiles = new Set(shaderData.shaders.map(shader => slugify(shader.info.name) + '.webp'));
    if (!existsSync(PREVIEW_DIRECTORY)) {
        return;
    }
    for (const fileName of await readdir(PREVIEW_DIRECTORY)) {
        if (!expectedFiles.has(fileName)) {
            console.log(`Removing old preview: ${fileName}`);
            await unlink(join(PREVIEW_DIRECTORY, fileName));
        }
    }
}

async function main() {
    const recaptureAll = process.argv.includes('--all');
    const previousData = existsSync(SHADERS_PATH) ? JSON.parse(await readFile(SHADERS_PATH, 'utf8')) : { shaders: [] };
    const previousFingerprints = fingerprintShaders(previousData);

    const importPath = await findNewestImport();
    let shaderText = null;
    if (importPath) {
        console.log(`Importing ${importPath}`);
        shaderText = await readFile(importPath, 'utf8');
    } else {
        console.log('Nothing in shadertoys/import/, rebuilding from the current shaders_public.json.');
        shaderText = await readFile(SHADERS_PATH, 'utf8');
    }

    let shaderData = null;
    try {
        shaderData = JSON.parse(shaderText);
    } catch (error) {
        shaderData = null;
    }
    if (!isValidExport(shaderData)) {
        console.error('That file is not a Shadertoy export (expected { "shaders": [ ... ] }). Nothing was changed.');
        return false;
    }

    const mediaNames = JSON.parse(await readFile(MEDIA_NAMES_PATH, 'utf8'));
    const mediaDownloaded = await downloadUnknownMedia(shaderData, mediaNames);

    if (importPath) {
        await writeFile(SHADERS_PATH, shaderText);
        await unlink(importPath);
    }

    console.log('\nBuilding file:// data...');
    if (!runTool('build_shader_data.mjs', [])) {
        return false;
    }

    // Compare after build_shader_data.mjs has rewritten media paths, like the previous file was.
    const currentData = JSON.parse(await readFile(SHADERS_PATH, 'utf8'));
    const currentFingerprints = fingerprintShaders(currentData);
    await removeOrphanPreviews(currentData);

    const idsToCapture = currentData.shaders.filter(shader => {
        const previewPath = join(PREVIEW_DIRECTORY, slugify(shader.info.name) + '.webp');
        const changed = (previousFingerprints.get(shader.info.id) !== currentFingerprints.get(shader.info.id));
        return (recaptureAll || changed || !existsSync(previewPath));
    }).map(shader => shader.info.id);

    const addedCount = currentData.shaders.filter(shader => !previousFingerprints.has(shader.info.id)).length;
    const removedCount = [...previousFingerprints.keys()].filter(id => !currentFingerprints.has(id)).length;
    console.log(`\n${currentData.shaders.length} shaders: ${addedCount} new, ${removedCount} removed.`);

    let capturesSucceeded = true;
    if (idsToCapture.length > 0) {
        console.log(`Capturing ${idsToCapture.length} preview(s)...`);
        capturesSucceeded = runTool('capture_previews.mjs', idsToCapture);
    } else {
        console.log('All previews are up to date.');
    }

    if (!mediaDownloaded) {
        console.error('\nSome media failed to download; the shaders using it will render without it.');
    }
    return (mediaDownloaded && capturesSucceeded);
}

main().then(succeeded => {
    process.exitCode = succeeded ? 0 : 1;
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
