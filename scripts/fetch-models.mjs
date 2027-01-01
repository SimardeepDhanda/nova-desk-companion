#!/usr/bin/env node
// Downloads the free, open models Nova uses and cuts them into 20 MB parts, so any static host can
// serve them. Every download, or every file taken from it, is checked against a pinned SHA-256 before it is used.
//   node scripts/fetch-models.mjs            everything
//   node scripts/fetch-models.mjs --no-lfm   skip the Hugging Face model
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cache = process.env.NOVA_MODEL_CACHE ?? join(root, '.cache/models');
const out = join(root, 'public/models');
const PART = 20 * 1024 * 1024;
const sources = JSON.parse(readFileSync(join(root, 'scripts/models.json'), 'utf8'));
const skip = new Set(process.argv.filter((a) => a.startsWith('--no-')).map((a) => a.slice(5)));

const sha = (path) => {
  const h = createHash('sha256');
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(8 * 1024 * 1024);
  for (let n; (n = readSync(fd, buf)) > 0; ) h.update(buf.subarray(0, n));
  closeSync(fd);
  return h.digest('hex');
};

async function download(url, path) {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(path));
      return;
    } catch (e) {
      if (attempt >= 3) throw new Error(`Could not download ${url}: ${e.message}${e.cause ? ` (${e.cause.message ?? e.cause.code})` : ''}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

function extract(archive, members, dir) {
  mkdirSync(dir, { recursive: true });
  const r = archive.endsWith('.whl')
    ? spawnSync('unzip', ['-o', '-q', archive, ...members, '-d', dir], { stdio: 'inherit' })
    : spawnSync('tar', ['-xjf', archive, '-C', dir, ...members], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Could not unpack ${archive}`);
}

/** Keeps the single words of a pronunciation list, one "word sounds" per line, sorted by bytes so the app can search it without unpacking it. */
function words(data) {
  const lines = [];
  for (const l of data.toString('utf8').split('\n')) {
    const m = /^([a-z']+) \|\| (.+)$/.exec(l);
    if (m) lines.push(Buffer.from(`${m[1]} ${m[2].replace(/\s+/g, '')}`));
  }
  lines.sort(Buffer.compare);
  return Buffer.from(`${lines.join('\n')}\n`);
}

/**
 * The speech archive is rebuilt by its publisher now and then. Everything it learned stays the same, but six tables of
 * sines and cosines are worked out again and round differently in the last digit. So its files are pinned one by one,
 * with those tables blanked out and checked to hold nothing but numbers from -1 to 1.
 */
function checkContents(name, data, src) {
  const want = src.contents[name];
  if (!want) throw new Error(`No pinned checksum for ${name}`);
  const copy = Buffer.from(data);
  const { at = [], size = 0 } = src.tables?.[name] ?? {};
  for (const start of at) {
    if (start + size > copy.length) throw new Error(`${name} is too short`);
    for (let i = start; i < start + size; i += 4) if (!(Math.abs(copy.readFloatLE(i)) <= 1)) throw new Error(`Unexpected number in ${name} at ${i}`);
    copy.fill(0, start, start + size);
  }
  const got = createHash('sha256').update(copy).digest('hex');
  if (got !== want) throw new Error(`Checksum mismatch for ${name} in ${src.url}\n  expected ${want}\n  got      ${got}`);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const manifest = { format: 1, groups: {} };

for (const [group, def] of Object.entries(sources.groups)) {
  if (skip.has(group)) {
    console.log(`- ${group}: skipped`);
    continue;
  }
  const files = [];
  try {
    for (const src of def.sources) {
      const archive = join(cache, src.url.split('/').pop());
      if (!existsSync(archive) || (src.sha256 && sha(archive) !== src.sha256)) {
        console.log(`- ${group}: downloading ${src.url}`);
        await download(src.url, archive);
      }
      const got = sha(archive);
      if (src.sha256 && got !== src.sha256) throw new Error(`Checksum mismatch for ${src.url}\n  expected ${src.sha256}\n  got      ${got}`);
      if (!src.sha256 && !src.contents) console.log(`  no pinned checksum yet. Got ${got}`);
      const dir = src.members ? join(cache, `${archive.split('/').pop()}.d`) : cache;
      if (src.members) extract(archive, Object.keys(src.members), dir);
      for (const [member, name] of src.members ? Object.entries(src.members) : [[archive.split('/').pop(), src.name]]) {
        const path = join(dir, member);
        const data = src.convert === 'words' ? words(readFileSync(path)) : readFileSync(path);
        if (src.contents) checkContents(name, data, src);
        const parts = [];
        for (let i = 0, n = 0; i < data.length; i += PART, n++) {
          const chunk = data.subarray(i, i + PART);
          const hash = createHash('sha256').update(chunk).digest('hex');
          const file = `${group}/${name}.${n}.${hash.slice(0, 10)}.bin`;
          mkdirSync(dirname(join(out, file)), { recursive: true });
          writeFileSync(join(out, file), chunk);
          parts.push({ path: file, size: chunk.length, sha256: hash });
        }
        files.push({ name, size: data.length, parts });
      }
    }
  } catch (e) {
    if (!def.optional) throw e;
    console.warn(`! ${group} is optional and was left out: ${e.message}`);
    continue;
  }
  manifest.groups[group] = { title: def.title, license: def.license, size: files.reduce((a, f) => a + f.size, 0), files };
  console.log(`- ${group}: ${(manifest.groups[group].size / 1e6).toFixed(0)} MB ready`);
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest));
