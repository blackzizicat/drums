import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

// 実写ベースの素材（HDRI・PBR テクスチャ）を読み込む。
// ファイルは public/media/ に置く（scripts/fetch-assets.mjs で Poly Haven から取得）。
// 見つからない素材は null のままにし、各所で従来の手続き生成テクスチャへ戻す。

const BASE = `${import.meta.env.BASE_URL}media/`;

/** 1 組の PBR テクスチャ。size は 1 枚が表す実寸（メートル）。 */
export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  size: number;
}

export type TextureSlot = 'floorWood' | 'floorConcrete' | 'rug' | 'veneer';

interface Manifest {
  hdri?: { file: string; rotation?: number; intensity?: number };
  textures?: Partial<Record<TextureSlot, { dir: string; size: number }>>;
}

export const REAL = {
  env: null as THREE.DataTexture | null,
  envRotation: 0,
  envIntensity: 1,
  textures: {} as Partial<Record<TextureSlot, PbrSet>>,
};

const loader = new THREE.TextureLoader();

function loadTex(url: string, srgb: boolean) {
  return new Promise<THREE.Texture | null>((resolve) => {
    loader.load(
      url,
      (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        resolve(t);
      },
      undefined,
      () => resolve(null),
    );
  });
}

async function loadSet(dir: string, size: number): Promise<PbrSet | null> {
  const [map, normalMap, roughnessMap] = await Promise.all([
    loadTex(`${BASE}${dir}/diff.jpg`, true),
    loadTex(`${BASE}${dir}/nor.jpg`, false),
    loadTex(`${BASE}${dir}/rough.jpg`, false),
  ]);
  return map ? { map, normalMap, roughnessMap, size } : null;
}

/** manifest.json に書かれた素材をすべて読み込む。失敗しても例外は投げない。 */
export async function loadRealAssets() {
  let manifest: Manifest;
  try {
    const res = await fetch(`${BASE}manifest.json`);
    if (!res.ok) return;
    manifest = (await res.json()) as Manifest;
  } catch {
    return;
  }
  const jobs: Promise<void>[] = [];
  if (manifest.hdri) {
    const { file, rotation = 0, intensity = 1 } = manifest.hdri;
    jobs.push(
      new HDRLoader()
        .setDataType(THREE.HalfFloatType)
        .loadAsync(`${BASE}${file}`)
        .then((t) => {
          t.mapping = THREE.EquirectangularReflectionMapping;
          REAL.env = t;
          REAL.envRotation = (rotation * Math.PI) / 180;
          REAL.envIntensity = intensity;
        })
        .catch(() => {}),
    );
  }
  for (const [slot, spec] of Object.entries(manifest.textures ?? {}) as [TextureSlot, { dir: string; size: number }][]) {
    jobs.push(loadSet(spec.dir, spec.size).then((set) => { if (set) REAL.textures[slot] = set; }));
  }
  await Promise.all(jobs);
}

/** PBR セットを material へ当てる。repeat は貼る面の実寸（メートル）から決める。 */
export function applySet(m: THREE.MeshStandardMaterial, set: PbrSet, widthM: number, heightM = widthM) {
  const rx = widthM / set.size, ry = heightM / set.size;
  for (const key of ['map', 'normalMap', 'roughnessMap'] as const) {
    const src = set[key];
    if (!src) {
      m[key] = null;
      continue;
    }
    const t = src.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    m[key] = t;
  }
  m.needsUpdate = true;
}
