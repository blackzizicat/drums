import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { HardwareFinish } from '../model';
import { hardwareSpec } from './materials';

// Blender で作り込んだ部品（public/models/snare-parts.glb、blender/snare_dw.py で生成）を読み込む。
// 部品は「原点 = 胴の表面、+X = 外向き、Y = 胴の軸」で作ってあり、ringM でそのまま置ける。
// 読み込めなかったときは PARTS が空のままになり、drum.ts は従来のコードで作った形を使う。

// snare-parts.glb: スネアの部品（blender/snare_dw.py）、kit-parts.glb: バスドラムなどの金具（blender/kit_dw.py）、
// stand-parts.glb: スタンドの金具と三脚の脚（blender/stand_dw.py）、pedal-parts.glb: キックとハイハットのペダル（blender/pedal_dw.py）、
// lug-parts.glb: メーカーごとのラグ（blender/lugs.py）、holder-parts.glb: スネアスタンドのかご・タムホルダー・フロアタムの脚の部品（blender/holder_dw.py）、
// cymbal-parts.glb: シンバルの表面のテクスチャ（blender/cymbal.py）、hoop-parts.glb: DW True Hoop の耳（blender/hoops.py）
const URLS = ['snare-parts.glb', 'kit-parts.glb', 'stand-parts.glb', 'pedal-parts.glb', 'lug-parts.glb', 'holder-parts.glb', 'cymbal-parts.glb', 'hoop-parts.glb', 'head-parts.glb', 'shell-parts.glb', 'strainer-parts.glb'].map((f) => `${import.meta.env.BASE_URL}models/${f}`);

interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

const PARTS = new Map<string, Part>();

/** GLB の寸法の決まりごと（blender/snare_dw.py と同じ値） */
export const SNARE_GLB = {
  flangeTop: 0.0185 - 0.0023, // ヘッド面から下フランジの上面（ワッシャーの座面）まで
  clampAbove: 0.030, // 胴の下端から、ストレイナー・バットプレートのひもの出口まで（DW の販売写真から目分量）
  strainerStrapX: 0.031, // 胴の表面から、ストレイナーを出たひもまで（snare_dw.py の ST_STRAP_X）
  buttStrapX: 0.0215, // 同じくバットプレート（BP_STRAP_X）
  lugHeight: 0.048,
  threadPitch: 0.0008,
  coilPitch: 0.0003,
  coilRadius: 0.0007,
};

export async function loadParts() {
  await Promise.all(URLS.map(async (url) => {
    try {
      const gltf = await new GLTFLoader().loadAsync(url);
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const material = mesh.material as THREE.MeshStandardMaterial;
        const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        // テクスチャを使わない部品は UV・接線を捨てる（同じ素材の部品どうしを 1 つにまとめられるように）
        if (!material.map && !material.normalMap && !material.roughnessMap && !material.aoMap) {
          geometry.deleteAttribute('uv');
          geometry.deleteAttribute('tangent');
        }
        PARTS.set(mesh.name, { geometry, material });
      });
    } catch (e) {
      console.warn(`${url} を読み込めませんでした。コードで作った形を使います。`, e);
    }
  }));
}

/** かご・タムホルダー・脚の部品の寸法の決まりごと（blender/holder_dw.py と同じ値。Three.js の座標） */
export const HOLDER_GLB = {
  hubPivot: 0.026, // かごの中心から腕の軸まで
  hubRing: [0, -0.03, 0.05] as const, // かごの中心からティルターの輪の中心まで（胴の座標: x, 胴の軸, z）
  tilterX: 0.022, // 輪の中心からティルターの原点まで
  tilterCollar: -0.066, // ティルターの原点から、パイプを受ける筒の下端まで
  armL0: 0.1,
  tipPin: [-0.004, -0.015] as const, // フープの外の下の角から腕の先の軸まで（外向き, 上向き）
  thBaseTop: 0.128, // タムホルダーの台: 胴との接点から柱の上の締め具の上端まで
  thHeadCollar: -0.056, // タムホルダーの上の締め具: 玉の高さから下の筒の下端まで
  thHeadBallX: 0.047, // 左右の玉の中心（±X）
  thTrack: [-0.032, 0.118] as const, // レールの範囲（Blender の Y。+Y = 奏者側 = Three.js の -Z）
  thFlute: 0.1, // L アームの先の溝の長さ
  tb12H: 0.064, // タムのブラケット（tb12）の高さ（差し口から上端まで）
  ftTipTop: 0.03,
  ftBracketLeg: 0.033, // フロアタムのブラケット: 胴の表面から脚の軸まで
  ftBracketHalf: 0.02,
};

/** シンバルの表面のテクスチャ（blender/cymbal.py と同じ値）。UV は u = 角度、v = 半径 / 縁の半径 */
export const CYMBAL_GLB = {
  normalGain: 4, // 法線マップの傾きは 4 倍で保存してある
};

/** 部品の素材に付いたテクスチャ（色・法線・粗さ）。部品が無ければ null */
export function partTextures(name: string) {
  const m = PARTS.get(name)?.material;
  if (!m || !m.map) return null;
  return { map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap };
}

/** バスドラムの部品の寸法の決まりごと（blender/kit_dw.py と同じ値。ロッドの軸から・ヘッド面から外へ） */
export const KICK_GLB = {
  hoopTop: 0.012, // 木製フープの上面
  padT: 0.0016, // クローとフープの間の当て
  padX: -0.011, // 当ての中心（ロッドの軸から見て内側）
  bossBottom: 0.004, // ロッドが通る筒の下端
};

/** その部品が読み込めたか */
export function hasPart(name: string) {
  return PARTS.has(name);
}

/** スネアの部品（snare-parts.glb）が読み込めたか */
export function hasParts() {
  return PARTS.has('lug');
}

/** 部品の形（呼び出し側で変形してよい複製） */
export function partGeometry(name: string) {
  const p = PARTS.get(name);
  if (!p) throw new Error(`part not found: ${name}`);
  return p.geometry.clone();
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();

/**
 * 金具の素材。焼き込んだ法線・AO はそのままに、色と粗さだけを金具の仕上げ（クローム・黒・金など）に合わせる。
 * repeatY を渡すと、テクスチャを長さ方向に繰り返す（ネジ山・コイルをコードで作った円柱に貼るとき）。
 */
export function partMaterial(name: string, finish?: HardwareFinish, repeatY?: number) {
  const key = `${name}|${finish ?? ''}|${repeatY ? repeatY.toFixed(1) : ''}`;
  let m = matCache.get(key);
  if (m) return m;
  const src = PARTS.get(name)?.material;
  if (!src) throw new Error(`part not found: ${name}`);
  m = src.clone();
  if (finish) {
    const spec = hardwareSpec(finish);
    m.color.set(spec.color);
    m.roughness = spec.roughness * (m.roughnessMap ? 1.6 : 1.35);
    m.metalness = 1;
  }
  if (repeatY) {
    for (const k of ['map', 'normalMap', 'roughnessMap', 'aoMap', 'metalnessMap'] as const) {
      const t = m[k];
      if (!t) continue;
      const c = t.clone();
      c.wrapS = c.wrapT = THREE.RepeatWrapping;
      c.repeat.set(1, repeatY);
      c.needsUpdate = true;
      m[k] = c;
    }
  }
  matCache.set(key, m);
  return m;
}
