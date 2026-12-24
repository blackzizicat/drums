// 部品の GLB に、すき間や奥まった所の暗さ（アンビエントオクルージョン）を頂点の色（COLOR_0）として焼き込む。
// 使い方: node scripts/bake-vertex-ao.mjs public/models/lug-parts.glb [...]
//
// 各メッシュの自分自身の形だけで計算する（部品の中のすき間・溝・重なり）。部品どうしが接する所の陰は
// 描画の側（画面内の陰 SSGI と写真モード）が受け持つ。
// UV もテクスチャも要らないので、テクスチャを持たない金具の GLB（ラグ・ホルダー・ペダル・ストレイナー）に使う。
// すでに COLOR_0 がある GLB は飛ばす（二重に焼かない）。Blender で GLB を作り直したら、もう一度実行する。
import fs from 'node:fs';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const RAYS = 64;
const MIN_AO = 0.3;

const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function readGlb(path) {
  const b = fs.readFileSync(path);
  const jsonLen = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  const binLen = b.readUInt32LE(20 + jsonLen);
  const bin = Buffer.from(b.subarray(binStart, binStart + binLen));
  return { json, bin };
}

function accessorArray(json, bin, idx) {
  const a = json.accessors[idx];
  const bv = json.bufferViews[a.bufferView];
  const T = COMP[a.componentType];
  const n = NCOMP[a.type];
  const stride = bv.byteStride ?? 0;
  const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  if (stride && stride !== n * T.BYTES_PER_ELEMENT) {
    const out = new T(a.count * n);
    for (let i = 0; i < a.count; i++) {
      const src = new T(bin.buffer, bin.byteOffset + off + i * stride, n);
      out.set(src, i * n);
    }
    return out;
  }
  return new T(bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + a.count * n * T.BYTES_PER_ELEMENT));
}

/** 半球の中の向き（法線に沿ったコサイン分布）。低食い違い列で毎回同じ並び */
function hemisphereDirs(n) {
  const dirs = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n);
    const phi = i * golden;
    dirs.push([r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(1 - r * r)]);
  }
  return dirs;
}

function bakeMesh(pos, nor, index) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (index) geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  const radius = geo.boundingSphere.radius;
  // 調べる距離は部品の大きさに合わせる（小さなネジは浅く、大きなかごは深く）
  const maxDist = THREE.MathUtils.clamp(radius * 0.35, 0.003, 0.025);
  const bvh = new MeshBVH(geo);
  const dirs = hemisphereDirs(RAYS);
  const ray = new THREE.Ray();
  const n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  const count = pos.length / 3;
  const ao = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    n.set(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]).normalize();
    // 法線に直交する 2 本
    t.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize();
    b.crossVectors(n, t);
    let hit = 0;
    for (const [x, y, z] of dirs) {
      d.copy(t).multiplyScalar(x).addScaledVector(b, y).addScaledVector(n, z);
      ray.origin.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).addScaledVector(n, 2e-5).addScaledVector(d, 2e-5);
      ray.direction.copy(d);
      const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, maxDist);
      // 近くで当たるほど暗い
      if (h) hit += 1 - h.distance / maxDist;
    }
    ao[i] = Math.max(MIN_AO, 1 - hit / RAYS);
  }
  return ao;
}

function bakeFile(path) {
  const { json, bin } = readGlb(path);
  if (json.meshes.some((m) => m.primitives.some((p) => p.attributes.COLOR_0 !== undefined))) {
    console.log(`${path}: すでに焼き込み済みなので飛ばします`);
    return;
  }
  const chunks = [bin];
  let binLen = bin.length;
  const t0 = Date.now();
  let verts = 0;
  for (const mesh of json.meshes) {
    for (const prim of mesh.primitives) {
      const pos = accessorArray(json, bin, prim.attributes.POSITION);
      const nor = prim.attributes.NORMAL !== undefined ? accessorArray(json, bin, prim.attributes.NORMAL) : null;
      if (!nor) continue;
      const index = prim.indices !== undefined ? accessorArray(json, bin, prim.indices) : null;
      const ao = bakeMesh(new Float32Array(pos), new Float32Array(nor), index ? new Uint32Array(index) : null);
      verts += ao.length;
      // RGB の 8 ビット（0〜255）で持つ（glTF の COLOR_0 は正規化した UNSIGNED_BYTE を許す）
      const rgba = new Uint8Array(ao.length * 4);
      for (let i = 0; i < ao.length; i++) {
        const v = Math.round(ao[i] * 255);
        rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v;
        rgba[i * 4 + 3] = 255;
      }
      const pad = (4 - (binLen % 4)) % 4;
      if (pad) {
        chunks.push(Buffer.alloc(pad));
        binLen += pad;
      }
      json.bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: rgba.length, byteStride: 4, target: 34962 });
      json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5121, normalized: true, count: ao.length, type: 'VEC4' });
      chunks.push(Buffer.from(rgba.buffer));
      binLen += rgba.length;
      prim.attributes.COLOR_0 = json.accessors.length - 1;
    }
  }
  let newBin = Buffer.concat(chunks);
  const binPad = (4 - (newBin.length % 4)) % 4;
  if (binPad) newBin = Buffer.concat([newBin, Buffer.alloc(binPad)]);
  json.buffers[0].byteLength = newBin.length;
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + newBin.length, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jsonBuf.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(newBin.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(path, Buffer.concat([header, jh, jsonBuf, bh, newBin]));
  console.log(`${path}: ${verts} 頂点, ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
}

for (const p of process.argv.slice(2)) bakeFile(p);
