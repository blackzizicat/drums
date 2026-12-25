import * as THREE from 'three';
import { REAL } from '../assets';
import type { CymbalFinish, HardwareFinish, HeadType, ShellFinish } from '../model';

// テクスチャはすべて端末上で Canvas から手続き生成する（外部アセット・通信なし）。

const textures = new Map<string, THREE.CanvasTexture>();
const materials = new Map<string, THREE.Material>();

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tex(key: string, w: number, h: number, srgb: boolean, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
  let t = textures.get(key);
  if (t) return t;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!, w, h);
  t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  textures.set(key, t);
  return t;
}

/**
 * 環境の光を弱める素材（胴の内側など）。WebGPU の描画では、素材に envMap が無いと envMapIntensity が効かない
 * （シーンの environmentIntensity だけが使われる）ので、シーンの環境を素材に直接渡して強さを掛ける
 */
const dimmed: { mat: THREE.MeshStandardMaterial; k: number }[] = [];
let sceneEnv: { tex: THREE.Texture | null; intensity: number } = { tex: null, intensity: 1 };

function dimEnv<T extends THREE.MeshStandardMaterial>(mat: T, k: number): T {
  dimmed.push({ mat, k });
  if (sceneEnv.tex) {
    mat.envMap = sceneEnv.tex;
    mat.envMapIntensity = k * sceneEnv.intensity;
  }
  return mat;
}

/** シーンの環境が変わったとき（stage.ts）。弱めた素材にも同じ環境を渡す */
export function setSceneEnvironment(tex: THREE.Texture, intensity: number) {
  sceneEnv = { tex, intensity };
  for (const { mat, k } of dimmed) {
    mat.envMap = tex;
    mat.envMapIntensity = k * intensity;
  }
}

function cached<T extends THREE.Material>(key: string, make: () => T): T {
  let m = materials.get(key) as T | undefined;
  if (!m) materials.set(key, (m = make()));
  return m;
}

/** タイル状につながる滑らかな値ノイズ（0〜1）。cells はタイル 1 枚あたりの格子数。 */
function valueNoise(w: number, h: number, cells: number, seed: number) {
  const r = rng(seed);
  const grid = Array.from({ length: cells * cells }, () => r());
  const at = (i: number, j: number) => grid[((j % cells + cells) % cells) * cells + ((i % cells + cells) % cells)];
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * cells, fy = (y / h) * cells;
      const i = Math.floor(fx), j = Math.floor(fy);
      let tx = fx - i, ty = fy - j;
      tx = tx * tx * (3 - 2 * tx);
      ty = ty * ty * (3 - 2 * ty);
      const a = at(i, j) + (at(i + 1, j) - at(i, j)) * tx;
      const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** 高さ場から法線マップ（OpenGL 形式）を作る */
function normalFromHeight(c: CanvasRenderingContext2D, w: number, h: number, height: Float32Array, strength: number) {
  const img = c.createImageData(w, h);
  const H = (x: number, y: number) => height[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      img.data[i] = 128 + (-dx / len) * 127;
      img.data[i + 1] = 128 + (dy / len) * 127;
      img.data[i + 2] = 128 + (1 / len) * 127;
      img.data[i + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
}

/** 塗装のゆず肌（クリア層のわずかなうねり）。映り込みの輪郭が少し揺らぐ。 */
function orangePeelTex() {
  const t = tex('orange-peel', 512, 512, false, (c, w, h) => {
    const a = valueNoise(w, h, 64, 91), b = valueNoise(w, h, 23, 92);
    const height = a.map((v, i) => v * 0.7 + b[i] * 0.3);
    normalFromHeight(c, w, h, height, 6);
  });
  t.repeat.set(12, 4);
  return t;
}

/** 金属の細かな拭き傷と曇り（粗さマップ、G チャンネルが粗さに掛かる） */
function wipeTex() {
  return tex('wipe', 1024, 1024, false, (c, w, h) => {
    const r = rng(97);
    const n = valueNoise(w, h, 12, 98);
    const img = c.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const g = 105 + n[i] * 60 + (r() - 0.5) * 10;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g;
      img.data[i * 4 + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    // 布で拭いた向きのそろった細い傷
    for (let k = 0; k < 2200; k++) {
      const x = r() * w, y = r() * h, a = (r() < 0.7 ? 0 : Math.PI / 2) + (r() - 0.5) * 0.5, l = 6 + r() * 60;
      c.strokeStyle = `rgba(255,255,255,${0.05 + r() * 0.12})`;
      c.lineWidth = 0.5 + r() * 0.8;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  });
}

/** 革のシボ（細かい凹凸） */
function grainTex() {
  const t = tex('grain', 512, 512, false, (c, w, h) => {
    const a = valueNoise(w, h, 96, 101), b = valueNoise(w, h, 31, 102);
    const img = c.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const g = Math.round(255 * Math.min(1, Math.pow(a[i], 1.6) * 0.8 + b[i] * 0.2));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g;
      img.data[i * 4 + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  });
  t.repeat.set(4, 2);
  return t;
}

/** 木目の下地を描く（明度のみ。色は material.color で乗算） */
function drawWood(c: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  const r = rng(seed);
  c.fillStyle = '#e6e6e6';
  c.fillRect(0, 0, w, h);
  // 杢（もく）: 胴を一周する方向に明暗がゆらぐ帯
  for (let i = 0; i < 46; i++) {
    const x = r() * w, bw = 20 + r() * 90;
    const g = c.createLinearGradient(x - bw, 0, x + bw, 0);
    const tone = r() < 0.5 ? '255,255,255' : '40,22,8';
    g.addColorStop(0, `rgba(${tone},0)`);
    g.addColorStop(0.5, `rgba(${tone},${0.05 + r() * 0.07})`);
    g.addColorStop(1, `rgba(${tone},0)`);
    c.fillStyle = g;
    for (const ox of [-w, 0, w]) c.fillRect(x - bw + ox, 0, bw * 2, h);
  }
  // 年輪の筋（左右でつながるよう整数周期のうねり）
  for (let i = 0; i < 900; i++) {
    const y = r() * h;
    const amp = 1 + r() * 6;
    const k = 1 + Math.floor(r() * 3);
    const ph = r() * Math.PI * 2;
    c.strokeStyle = `rgba(${r() < 0.18 ? 255 : 34},${22},${10},${0.025 + r() * 0.09})`;
    c.lineWidth = 0.5 + r() * 2.4;
    c.beginPath();
    for (let x = 0; x <= w; x += 16) {
      const yy = y + Math.sin((x / w) * Math.PI * 2 * k + ph) * amp;
      if (x === 0) c.moveTo(x, yy);
      else c.lineTo(x, yy);
    }
    c.stroke();
  }
  // 導管（細かい点状の孔）
  for (let i = 0; i < 3500; i++) {
    c.fillStyle = `rgba(30,18,8,${0.03 + r() * 0.06})`;
    c.fillRect(r() * w, r() * h, 2 + r() * 5, 1);
  }
}

/** 実写の木目（あれば）。胴を一周する向きに貼る。 */
function veneerTex() {
  const set = REAL.textures.veneer;
  if (!set) return null;
  const t = set.map.clone();
  t.repeat.set(3, 1);
  t.needsUpdate = true;
  return t;
}

function woodTex() {
  const real = veneerTex();
  if (real) return real;
  return tex('wood', 2048, 1024, true, (c, w, h) => drawWood(c, w, h, 7));
}

/** バースト塗装: 木目の上で、上下の縁へ向かって濃く沈む */
function burstTex() {
  return tex('burst', 2048, 1024, true, (c, w, h) => {
    drawWood(c, w, h, 9);
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(8,4,2,0.96)');
    g.addColorStop(0.2, 'rgba(8,4,2,0.55)');
    g.addColorStop(0.42, 'rgba(8,4,2,0)');
    g.addColorStop(0.58, 'rgba(8,4,2,0)');
    g.addColorStop(0.8, 'rgba(8,4,2,0.55)');
    g.addColorStop(1, 'rgba(8,4,2,0.96)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
}

/** パール（真珠調のラップ）: 明暗の雲がうねる模様 */
function pearlTex() {
  const t = tex('pearl', 1024, 1024, true, (c, w, h) => {
    const r = rng(83);
    c.fillStyle = '#d8d8d8';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) {
      const x = r() * w, y = r() * h, rx = 26 + r() * 80, ry = rx * (0.25 + r() * 0.4), rot = r() * Math.PI;
      const light = r() < 0.55;
      for (const ox of [-w, 0, w]) {
        for (const oy of [-h, 0, h]) {
          c.save();
          c.translate(x + ox, y + oy);
          c.rotate(rot);
          c.scale(1, ry / rx);
          const g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
          g.addColorStop(0, light ? 'rgba(255,255,255,0.42)' : 'rgba(40,40,46,0.34)');
          g.addColorStop(0.6, light ? 'rgba(255,255,255,0.16)' : 'rgba(40,40,46,0.14)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          c.fillStyle = g;
          c.beginPath();
          c.arc(0, 0, rx, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
      }
    }
  });
  t.repeat.set(3, 1);
  return t;
}

/** スナッピーの 1 本（コイルばね）の巻き目。v 方向に輪の凹凸が並ぶ高さマップ。 */
function coilTex() {
  const t = tex('coil', 16, 256, false, (c, w, h) => {
    const img = c.createImageData(w, h);
    const turns = 64;
    for (let y = 0; y < h; y++) {
      const ph = (y / h) * turns;
      const g = Math.round(255 * Math.pow(Math.sin(Math.PI * (ph - Math.floor(ph))), 0.6));
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = g;
        img.data[i + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
  });
  return t;
}

function sparkleTex() {
  return tex('sparkle', 512, 512, true, (c, w, h) => {
    const r = rng(11);
    c.fillStyle = '#8a8a8a';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 26000; i++) {
      const g = 90 + Math.floor(r() * 165);
      c.fillStyle = `rgb(${g},${g},${g})`;
      const s = r() < 0.15 ? 2 : 1;
      c.fillRect(r() * w, r() * h, s, s);
    }
  });
}

function calfTex() {
  return tex('calf', 512, 512, true, (c, w, h) => {
    const r = rng(23);
    c.fillStyle = '#e7d8b4';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = r() * w, y = r() * h, rad = 30 + r() * 110;
      const g = c.createRadialGradient(x, y, 0, x, y, rad);
      const dark = r() < 0.6;
      g.addColorStop(0, dark ? 'rgba(150,105,55,0.10)' : 'rgba(255,248,225,0.12)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (let i = 0; i < 700; i++) {
      c.strokeStyle = `rgba(120,85,45,${0.02 + r() * 0.05})`;
      c.lineWidth = 0.6;
      const x = r() * w, y = r() * h, a = r() * Math.PI * 2, l = 8 + r() * 30;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  });
}

function coatedColorTex() {
  return tex('coated-color', 512, 512, true, (c, w, h) => {
    const r = rng(37);
    c.fillStyle = '#f6f6f6';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      const x = r() * w, y = r() * h, rad = 30 + r() * 120;
      const g = c.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, r() < 0.5 ? 'rgba(0,0,0,0.014)' : 'rgba(255,255,255,0.03)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (let i = 0; i < 14000; i++) {
      c.fillStyle = `rgba(0,0,0,${0.02 + r() * 0.05})`;
      c.fillRect(r() * w, r() * h, 1, 1);
    }
  });
}

function coatedTex() {
  return tex('coated', 256, 256, false, (c, w, h) => {
    const r = rng(31);
    const img = c.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const g = 110 + Math.floor(r() * 145);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g;
      img.data[i * 4 + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  });
}

/** シンバル表面。v 方向（中心→エッジ）に同心のレイジング溝、ドライはハンマー痕。 */
function cymbalTex(finish: CymbalFinish) {
  return tex(`cymbal-${finish}`, 1024, 1024, true, (c, w, h) => {
    const r = rng(finish === 'dry' ? 41 : finish === 'brilliant' ? 43 : 47);
    const base = finish === 'dry' ? 150 : 222;
    const spread = finish === 'dry' ? 26 : finish === 'brilliant' ? 22 : 62;
    let band = 0;
    for (let y = 0; y < h; y++) {
      if (y % 6 === 0) band = (r() - 0.5) * spread * 0.6;
      const g = Math.max(0, Math.min(255, base + band + (r() - 0.5) * spread));
      c.fillStyle = `rgb(${g},${g},${g})`;
      c.fillRect(0, y, w, 1);
    }
    const dimples = finish === 'dry' ? 1500 : finish === 'standard' ? 320 : 160;
    for (let i = 0; i < dimples; i++) {
      const x = r() * w, y = r() * h;
      const rx = 5 + r() * 12, ry = rx * (0.5 + r() * 0.5);
      const a = finish === 'dry' ? 0.16 + r() * 0.2 : 0.05 + r() * 0.07;
      const g = c.createRadialGradient(x, y, 0, x, y, rx);
      g.addColorStop(0, `rgba(25,20,12,${a})`);
      g.addColorStop(0.7, `rgba(25,20,12,${a * 0.5})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.save();
      c.translate(x, y);
      c.scale(1, ry / rx);
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, rx, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  });
}

/** シェルの塗装の画像（blender/shells.py）。drum.ts が GLB から渡す */
export interface ShellTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
}

/**
 * 塗装の画像 1 枚が表す実寸 [周の向きの幅, 高さ]（m）。blender/shells.py の TILES と同じ値。
 * 高さ 0 は胴の高さ全体（バースト）。drum.ts はこれで胴の UV を繰り返す
 */
export const SHELL_TILE: Record<ShellFinish, [number, number]> = {
  wood: [0.6, 0.3], burst: [0.6, 0], sparkle: [0.12, 0.06], pearl: [0.4, 0.2], satin: [0.2, 0.1], gloss: [0.2, 0.1],
};

function shellGlbMaterial(color: string, finish: ShellFinish, t: ShellTextures, gloss: ShellTextures | null) {
  return cached(`shell-glb-${color}-${finish}`, () => {
    const m = new THREE.MeshPhysicalMaterial({ name: `shell_${finish}`, color, side: THREE.DoubleSide, roughness: 1 });
    m.map = t.map;
    m.roughnessMap = t.roughnessMap;
    if (finish !== 'gloss') m.normalMap = t.normalMap;
    if (finish === 'satin') {
      m.clearcoat = 0.15;
      m.clearcoatRoughness = 0.5;
      return m;
    }
    // つや有りの塗膜（クリア）。ゆず肌の法線は gloss の画像を、塗装ごとの画像の大きさに合わせて繰り返す
    m.clearcoat = finish === 'wood' ? 0.85 : 1;
    m.clearcoatRoughness = finish === 'wood' ? 0.08 : 0.04;
    const peel = finish === 'gloss' ? t.normalMap : gloss?.normalMap;
    if (peel) {
      const [tw, th] = SHELL_TILE[finish];
      const n = peel.clone();
      n.repeat.set(tw / SHELL_TILE.gloss[0], (th || 0.3) / SHELL_TILE.gloss[1]);
      n.wrapS = n.wrapT = THREE.RepeatWrapping;
      n.needsUpdate = true;
      m.clearcoatNormalMap = n;
      // 画像は 30 倍の高さで保存してある（8bit で段々にならないため）。車の塗装のゆず肌はごく弱い
      m.clearcoatNormalScale.set(0.02, 0.02);
    }
    if (finish === 'sparkle') {
      m.metalness = 0.8;
    } else if (finish === 'pearl') {
      m.iridescence = 0.35;
      m.iridescenceIOR = 1.6;
    }
    return m;
  });
}

export function shellMaterial(color: string, finish: ShellFinish, glb?: ShellTextures | null, gloss?: ShellTextures | null) {
  if (glb) return shellGlbMaterial(color, finish, glb, gloss ?? null);
  return cached(`shell-${color}-${finish}`, () => {
    const m = new THREE.MeshPhysicalMaterial({ color, side: THREE.DoubleSide });
    if (finish === 'gloss') {
      m.roughness = 0.38;
      m.clearcoat = 1;
      m.clearcoatRoughness = 0.04;
    } else if (finish === 'pearl') {
      m.map = pearlTex();
      m.roughness = 0.3;
      m.clearcoat = 1;
      m.clearcoatRoughness = 0.05;
      m.iridescence = 0.35;
      m.iridescenceIOR = 1.6;
    } else if (finish === 'burst') {
      m.map = burstTex();
      m.roughness = 0.45;
      m.clearcoat = 1;
      m.clearcoatRoughness = 0.04;
    } else if (finish === 'satin') {
      m.roughness = 0.6;
      m.clearcoat = 0.15;
      m.clearcoatRoughness = 0.5;
    } else if (finish === 'wood') {
      m.map = woodTex();
      // 実写の木目は元から色が付いているので、塗装色は薄く重ねる
      if (REAL.textures.veneer) m.color.lerp(new THREE.Color('#ffffff'), 0.55);
      m.roughness = 0.5;
      m.clearcoat = 0.85;
      m.clearcoatRoughness = 0.08;
    } else {
      m.map = sparkleTex();
      m.map.repeat.set(5, 2);
      m.normalMap = flakeNormalTex();
      m.normalScale.set(0.45, 0.45);
      m.metalness = 0.8;
      m.roughness = 0.3;
      m.clearcoat = 1;
      m.clearcoatRoughness = 0.03;
    }
    if (finish !== 'satin') {
      m.clearcoatNormalMap = orangePeelTex();
      m.clearcoatNormalScale.set(0.018, 0.018); // 強いと映り込みがざらつく
    }
    return m;
  });
}

/** バスドラムの木製フープ。木目系の塗装ならメイプル地、それ以外は黒のラッカー。 */
/** スナッピーのワイヤー。length はワイヤー 1 本の長さ（m）で、巻きのピッチ約 1mm に合わせて貼る。 */
export function snareWireMaterial(length: number) {
  const key = `snare-wire-${Math.round(length * 1000)}`;
  return cached(key, () => {
    const bump = coilTex().clone();
    bump.repeat.set(1, length / 0.001 / 64);
    bump.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ color: '#d9dbde', metalness: 1, roughness: 0.22, bumpMap: bump, bumpScale: 1.5, roughnessMap: wipeTex() });
  });
}

export function snareMetalMaterial(kind: 'brass' | 'steel') {
  return cached(`snare-${kind}`, () =>
    new THREE.MeshPhysicalMaterial({
      color: kind === 'brass' ? '#d1a550' : '#c9cbce',
      metalness: 1,
      roughness: kind === 'brass' ? 0.17 : 0.11,
      side: THREE.DoubleSide,
    }),
  );
}

export function innerShellMaterial(wood?: ShellTextures | null) {
  if (wood) {
    // 胴の内側は塗装しない木地（シェルの木目の画像を使う。つやは無い）
    // 胴の中は外からの光がほとんど届かない（パストレースでは暗い）。環境の光を弱めて、クリアヘッド越しに
    // 中が明るく見えないようにする
    return cached('inner-glb', () => dimEnv(new THREE.MeshStandardMaterial({ name: 'shell_inner', color: '#7a5f3e', map: wood.map, normalMap: wood.normalMap, roughness: 0.8, side: THREE.DoubleSide }), 0.12));
  }
  return cached('inner', () => dimEnv(new THREE.MeshStandardMaterial({ name: 'shell_inner', color: '#7a5f3e', map: woodTex(), roughness: 0.75, side: THREE.DoubleSide }), 0.12));
}

const HARDWARE: Record<HardwareFinish, { color: string; roughness: number }> = {
  // 金属の基本色は実測値に寄せる（Filament の資料で鉄は sRGB #c4c6c6）。真っ白にすると銀色に見えて CG っぽくなる
  chrome: { color: '#c6c7c9', roughness: 0.06 },
  black: { color: '#1b1b1e', roughness: 0.28 },
  gold: { color: '#dcb55c', roughness: 0.12 },
  satin: { color: '#c9cacd', roughness: 0.42 },
};

export function hardwareSpec(finish: HardwareFinish) {
  return HARDWARE[finish];
}

export function hardwareMaterial(finish: HardwareFinish) {
  return cached(`hw-${finish}`, () => {
    const spec = HARDWARE[finish];
    // 粗さマップは 0.4〜0.65 前後なので、基準値を上げて元の平均に合わせる
    return new THREE.MeshStandardMaterial({ color: spec.color, roughness: spec.roughness * 1.9, roughnessMap: wipeTex(), metalness: 1, side: THREE.DoubleSide });
  });
}

export function standMaterial() {
  return cached('stand', () => new THREE.MeshStandardMaterial({ color: '#c6c7c9', metalness: 1, roughness: 0.19, roughnessMap: wipeTex() }));
}

export function badgeMaterial() {
  return cached('badge', () => new THREE.MeshStandardMaterial({ color: '#d9d4c6', metalness: 1, roughness: 0.42 }));
}

/** スナッピーのひも（透明の樹脂。DW の販売写真） */
export function strapMaterial() {
  return cached('strap', () => new THREE.MeshPhysicalMaterial({
    name: 'strap', color: '#f4f6f4', roughness: 0.3, transmission: 0.85, thickness: 0.0005, ior: 1.49,
  }));
}

/** スナッピーのコード（YAMAHA の写真では白っぽい細いコード） */
export function cordMaterial() {
  return cached('cord', () => new THREE.MeshStandardMaterial({ name: 'cord', color: '#e6e2d8', roughness: 0.85 }));
}

export function rubberMaterial() {
  return cached('rubber', () => new THREE.MeshPhysicalMaterial({ color: '#101010', roughness: 0.8, sheen: 0.5, sheenRoughness: 0.8, sheenColor: new THREE.Color('#2c2c2c') }));
}

export function feltMaterial() {
  // フェルトは繊維の毛羽で縁が白っぽく光る（sheen）
  return cached('felt', () => new THREE.MeshPhysicalMaterial({ color: '#3a3836', roughness: 1, sheen: 1, sheenRoughness: 0.7, sheenColor: new THREE.Color('#8a8580') }));
}

export function leatherMaterial() {
  return cached('leather', () => new THREE.MeshPhysicalMaterial({
    color: '#0e0e10', roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.6,
    bumpMap: grainTex(), bumpScale: 0.6, sheen: 0.4, sheenRoughness: 0.5, sheenColor: new THREE.Color('#3a3a40'), side: THREE.DoubleSide,
  }));
}

/** ヘッドの表面の画像（blender/heads.py）。drum.ts が GLB から渡す。UV はヘッドの全面 = 画像の全面 */
export interface HeadTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
}

/** reso = 叩かれない側（裏ヘッド・バスドラムの表）。画像はスティックの跡のない新品のものを渡す */
export function headMaterial(type: HeadType, glb?: HeadTextures | null, reso = false) {
  if (glb) {
    return cached(`head-glb-${type}${reso ? '-reso' : ''}`, () => {
      const t = { name: `head_${type === 'dot' ? 'clear' : type}`, map: glb.map, normalMap: glb.normalMap, roughnessMap: glb.roughnessMap, side: THREE.DoubleSide };
      switch (type) {
        case 'coated':
          // 白いザラ塗り（粒は法線、スティックの跡は色と粗さに入っている）
          return new THREE.MeshStandardMaterial({ ...t, color: '#ffffff', roughness: 1, metalness: 0 });
        case 'black':
          return new THREE.MeshPhysicalMaterial({ ...t, color: '#ffffff', roughness: 1, clearcoat: 0.25, clearcoatRoughness: 0.45 });
        case 'calf':
          return new THREE.MeshStandardMaterial({ ...t, color: '#ffffff', roughness: 1, metalness: 0 });
        default:
          // クリア / センタードット: 透けるフィルム。うねりと擦り傷（そこだけ曇る）は画像に入っている
          return new THREE.MeshPhysicalMaterial({
            ...t, color: '#f2f6f8', roughness: 1, transmission: 1, ior: 1.65, thickness: 0.0003,
            attenuationColor: new THREE.Color('#e8f0e4'), attenuationDistance: 0.02,
            clearcoat: 1, clearcoatRoughness: 0.04, specularIntensity: 1,
          });
      }
    });
  }
  return cached(`head-${type}`, () => {
    switch (type) {
      case 'coated':
        return new THREE.MeshStandardMaterial({ color: '#f4f2ec', map: coatedColorTex(), roughness: 0.9, bumpMap: coatedTex(), bumpScale: 0.5, side: THREE.DoubleSide });
      case 'black':
        return new THREE.MeshPhysicalMaterial({ color: '#0b0b0c', roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25, side: THREE.DoubleSide });
      case 'calf':
        return new THREE.MeshStandardMaterial({ color: '#ffffff', map: calfTex(), roughness: 0.8, side: THREE.DoubleSide });
      default:
        // クリア / センタードット（ドットは別メッシュ）
        // 透けるフィルム（屈折つき透過）。胴の内側や反対側のヘッドが実際に透けて見える。
        return new THREE.MeshPhysicalMaterial({
          color: '#f2f6f8', roughness: 0.07, transmission: 1, ior: 1.65, thickness: 0.0003,
          attenuationColor: new THREE.Color('#e8f0e4'), attenuationDistance: 0.02,
          clearcoat: 1, clearcoatRoughness: 0.04, specularIntensity: 1, side: THREE.DoubleSide,
        });
    }
  });
}

export function dotMaterial() {
  return cached('dot', () => new THREE.MeshPhysicalMaterial({ color: '#0a0a0b', roughness: 0.25, clearcoat: 0.8, side: THREE.DoubleSide }));
}

const CYMBAL: Record<CymbalFinish, { color: string; roughness: number; bump: number; aniso: number }> = {
  standard: { color: '#e2bb6c', roughness: 0.36, bump: 0.9, aniso: 0.75 },
  brilliant: { color: '#f3c865', roughness: 0.12, bump: 0.25, aniso: 0.5 },
  dry: { color: '#a08a62', roughness: 0.75, bump: 1.6, aniso: 0.2 },
};

/** シンバルの表面の画像（blender/cymbal.py）。cymbal.ts が GLB から渡す */
export interface CymbalTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  normalGain: number;
}

// 画像を使うときの仕上げごとの色と異方性（粗さは画像に入っている）
// 色は MEINL の公式写真の青銅（B20）に合わせて、黄色を抑えたシャンパンゴールド（以前は黄色すぎた）
const CYMBAL_GLB_LOOK: Record<CymbalFinish, { color: string; aniso: number }> = {
  standard: { color: '#dcbb84', aniso: 0.7 },
  brilliant: { color: '#ead09c', aniso: 0.5 },
  dry: { color: '#93805c', aniso: 0.1 },
};

export function cymbalMaterial(finish: CymbalFinish, glb?: CymbalTextures | null) {
  if (glb) {
    return cached(`cymbal-glb-${finish}`, () => {
      const look = CYMBAL_GLB_LOOK[finish];
      // ハンマー痕の凹凸を画像どおりの 2 倍に（アプリの画面で痕が見えにくかった。公式写真では光の帯の中ではっきり見える）
      const g = 2 / glb.normalGain;
      return new THREE.MeshPhysicalMaterial({
        color: look.color, metalness: 1, roughness: 1,
        map: glb.map, normalMap: glb.normalMap, normalScale: new THREE.Vector2(g, g), roughnessMap: glb.roughnessMap,
        anisotropy: look.aniso, anisotropyRotation: Math.PI / 2,
        side: THREE.DoubleSide,
      });
    });
  }
  return cached(`cymbal-${finish}`, () => {
    const spec = CYMBAL[finish];
    const map = cymbalTex(finish);
    return new THREE.MeshPhysicalMaterial({
      color: spec.color, metalness: 1, roughness: spec.roughness,
      map, bumpMap: map, bumpScale: spec.bump, roughnessMap: map,
      anisotropy: spec.aniso, anisotropyRotation: Math.PI / 2,
      side: THREE.DoubleSide,
    });
  });
}

/** フローリング（約 2m 角のタイル）。色は material.color で乗算。 */
export function plankTexture() {
  const t = tex('planks', 1024, 1024, true, (c, w, h) => {
    const r = rng(61);
    const rows = 10, rh = h / rows;
    for (let i = 0; i < rows; i++) {
      const joints = [0, ...Array.from({ length: 1 + Math.floor(r() * 2) }, () => r() * w).sort((a, b) => a - b), w];
      for (let j = 0; j < joints.length - 1; j++) {
        const g = 178 + Math.floor(r() * 62);
        c.fillStyle = `rgb(${g},${g - 6},${g - 14})`;
        c.fillRect(joints[j], i * rh, joints[j + 1] - joints[j], rh);
        for (let k = 0; k < 26; k++) {
          c.strokeStyle = `rgba(60,35,15,${0.03 + r() * 0.08})`;
          c.lineWidth = 0.5 + r() * 1.5;
          const y = i * rh + r() * rh;
          c.beginPath();
          c.moveTo(joints[j], y);
          c.bezierCurveTo(joints[j] + 80, y + (r() - 0.5) * 8, joints[j + 1] - 80, y + (r() - 0.5) * 8, joints[j + 1], y + (r() - 0.5) * 4);
          c.stroke();
        }
        c.fillStyle = 'rgba(20,12,6,0.55)';
        c.fillRect(joints[j], i * rh, 1.5, rh);
      }
      c.fillStyle = 'rgba(20,12,6,0.6)';
      c.fillRect(0, i * rh, w, 1.5);
    }
  });
  t.repeat.set(30, 30);
  return t;
}

/** コンクリート床のムラ（色と粗さの両方に使う） */
export function concreteTexture() {
  const t = tex('concrete', 1024, 1024, true, (c, w, h) => {
    const r = rng(67);
    c.fillStyle = '#c4c4c4';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const x = r() * w, y = r() * h, rad = 40 + r() * 220;
      const g = c.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, r() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      // 端でつながるように 4 方向へ複製
      for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) c.fillRect(x - rad + ox, y - rad + oy, rad * 2, rad * 2);
    }
    for (let i = 0; i < 9000; i++) {
      c.fillStyle = `rgba(${r() < 0.5 ? 0 : 255},${r() < 0.5 ? 0 : 255},${r() < 0.5 ? 0 : 255},0.05)`;
      c.fillRect(r() * w, r() * h, 1.5, 1.5);
    }
  });
  t.repeat.set(12, 12);
  return t;
}

/** ドラムラグ（毛足のノイズ + 縁取り）。色は material.color で乗算。 */
export function rugTexture() {
  return tex('rug', 1024, 1024, true, (c, w, h) => {
    const r = rng(71);
    c.fillStyle = '#cfcfcf';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 60000; i++) {
      const g = r() < 0.5 ? 0 : 255;
      c.fillStyle = `rgba(${g},${g},${g},${0.04 + r() * 0.1})`;
      c.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
    }
    c.strokeStyle = 'rgba(255,255,255,0.5)';
    c.lineWidth = 10;
    c.strokeRect(46, 46, w - 92, h - 92);
    c.strokeStyle = 'rgba(0,0,0,0.45)';
    c.lineWidth = 26;
    c.strokeRect(13, 13, w - 26, h - 26);
  });
}

function flakeNormalTex() {
  const t = tex('flake-normal', 512, 512, false, (c, w, h) => {
    const r = rng(73);
    const img = c.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      img.data[i * 4] = 128 + (r() - 0.5) * 150;
      img.data[i * 4 + 1] = 128 + (r() - 0.5) * 150;
      img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  });
  t.repeat.set(8, 3);
  return t;
}
