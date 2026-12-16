// Poly Haven（CC0）から HDRI と PBR テクスチャを取得し、public/media/ へ置く。
// 使い方: node scripts/fetch-assets.mjs
// 取得する素材は assets.config.json で指定する。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'media');
const config = JSON.parse(await readFile(join(root, 'assets.config.json'), 'utf8'));
const res = config.resolution ?? '2k';
const headers = { 'User-Agent': 'drum-garage-asset-fetch' };

async function json(url) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

async function download(url, file) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await r.arrayBuffer()));
  console.log('  ', file.replace(root + '/', ''));
}

/** files API の中から、指定解像度（なければ近いもの）の url を取る */
function pick(entry, ext) {
  const order = [res, '2k', '1k', '4k'];
  for (const k of order) if (entry?.[k]?.[ext]?.url) return entry[k][ext].url;
  throw new Error(`no ${ext} file`);
}

const manifest = { textures: {} };
const credits = ['# 素材の出典', '', 'すべて Poly Haven（https://polyhaven.com）の CC0 素材です。', ''];

if (config.hdri) {
  const { id, rotation = 0, intensity = 1 } = config.hdri;
  console.log('HDRI', id);
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  await download(pick(files.hdri, 'hdr'), join(out, 'hdri', `${id}.hdr`));
  manifest.hdri = { file: `hdri/${id}.hdr`, rotation, intensity };
  credits.push(`- HDRI: ${id} — https://polyhaven.com/a/${id}`);
}

for (const [slot, { id, size }] of Object.entries(config.textures ?? {})) {
  console.log('texture', slot, id);
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const dir = join(out, 'tex', slot);
  await download(pick(files.Diffuse, 'jpg'), join(dir, 'diff.jpg'));
  if (files.nor_gl) await download(pick(files.nor_gl, 'jpg'), join(dir, 'nor.jpg'));
  if (files.Rough) await download(pick(files.Rough, 'jpg'), join(dir, 'rough.jpg'));
  manifest.textures[slot] = { dir: `tex/${slot}`, size };
  credits.push(`- ${slot}: ${id} — https://polyhaven.com/a/${id}`);
}

await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
await writeFile(join(out, 'CREDITS.md'), credits.join('\n') + '\n');
console.log('done');
