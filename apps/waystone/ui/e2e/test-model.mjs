#!/usr/bin/env node
// The model file the end-to-end tests load: the catalog's pinned Qwen3.5-0.8B Q4_K_M (Pebble Lite).
//
//   node e2e/test-model.mjs info            id, name, url, sha256, bytes and path as key=value lines
//                                           (for $GITHUB_OUTPUT in .github/workflows/waystone-web.yml)
//   node e2e/test-model.mjs verify [file]   checks the size and SHA-256 of the file (default: path)
//
// Everything comes from models/catalog.json. The address is built the way the app builds it
// (huggingFaceUrl in src/local/catalog.ts): https://huggingface.co/<repo>/resolve/<revision>/<name>,
// so CI downloads exactly the file a phone would. The default path, e2e/.models/<name>, is where
// e2e/web-engine.spec.mjs and e2e/web-pwa.spec.mjs look when WAYSTONE_E2E_MODEL is not set.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODEL_ID = 'qwen3.5-0.8b-q4km';
const here = dirname(fileURLToPath(import.meta.url));
const catalogPath = resolve(here, '../../models/catalog.json');

function model() {
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const entry = catalog.models.find((m) => m.id === MODEL_ID);
  if (!entry) throw new Error(`${catalogPath} has no ${MODEL_ID}.`);
  const { repo, revision, name, bytes, sha256 } = entry.file;
  if (!/^[0-9a-f]{40}$/.test(revision) || !/^[0-9a-f]{64}$/.test(sha256) || !Number.isInteger(bytes)) throw new Error(`${MODEL_ID} is not pinned to a commit, a size and a SHA-256 in ${catalogPath}.`);
  const path = name.split('/').map(encodeURIComponent).join('/');
  return {
    id: entry.id,
    name,
    url: `https://huggingface.co/${repo}/resolve/${revision}/${path}`,
    sha256,
    bytes,
    path: join(here, '.models', name.split('/').pop()),
  };
}

async function sha256Of(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 4 << 20 })) hash.update(chunk);
  return hash.digest('hex');
}

async function verify(file, expected) {
  if (!existsSync(file)) return `${file} does not exist.`;
  const size = statSync(file).size;
  if (size !== expected.bytes) return `${file} is ${size} bytes; the catalog lists ${expected.bytes}.`;
  const actual = await sha256Of(file);
  if (actual !== expected.sha256) return `${file} has SHA-256 ${actual}; the catalog lists ${expected.sha256}.`;
  return null;
}

const [command, file] = process.argv.slice(2);
try {
  const expected = model();
  if (command === 'info') {
    for (const [key, value] of Object.entries(expected)) console.log(`${key}=${value}`);
  } else if (command === 'verify') {
    const target = resolve(file ?? expected.path);
    const started = Date.now();
    const problem = await verify(target, expected);
    if (problem) {
      console.error(`not ok - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log(`ok - ${target}: ${expected.bytes} bytes, SHA-256 ${expected.sha256} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    }
  } else {
    console.error('Usage: node e2e/test-model.mjs info | verify [file]');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`not ok - ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
