import * as THREE from 'three';

/**
 * 映り込み用の環境（撮影スタジオ）を正距円筒（エクイレクタングラー）の HDR 画像として CPU で描く。
 * 実写の HDRI があれば背景に使い、その上に大きなソフトボックスを並べる（HDRI だけでは光源が小さく、
 * ラッカーやクロームに映る光が点になって物足りない）。
 * 車の撮影と同じく、縦長のストリップを左右前方と後方に置くと、円筒の胴に縦の光の帯が映る。
 *
 * 以前はシーンを PMREM で焼いていたが、パストレース（写真モード）と画面内反射（SSR）は
 * CPU 側に画素を持つ正距円筒の画像を要るので、同じ画像を通常の描画にも使う。
 */

interface Panel {
  center: THREE.Vector3;
  normal: THREE.Vector3; // 原点（カメラ）へ向く面の法線
  u: THREE.Vector3; // 面内の横方向（単位）
  v: THREE.Vector3; // 面内の縦方向（単位）
  hw: number; // 半幅
  hh: number; // 半高
  rgb: [number, number, number];
}

/** 中央は均一に明るく、縁の 15% でなだらかに 0 へ落ちる（ソフトボックスの拡散布） */
function edge(t: number) {
  // t: -1〜1
  const a = 1 - Math.abs(t);
  if (a <= 0) return 0;
  const k = Math.min(1, a / 0.3); // 縁から 15%（片側の長さ 1 に対して 0.3）
  return k * k * (3 - 2 * k);
}

function panelLookingAt(center: THREE.Vector3, w: number, h: number, color: string, power: number, look = new THREE.Vector3(0, 0.8, 0)): Panel {
  const normal = look.clone().sub(center).normalize();
  const up = Math.abs(normal.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(up, normal).normalize();
  const v = new THREE.Vector3().crossVectors(normal, u).normalize();
  const c = new THREE.Color(color).multiplyScalar(power);
  return { center, normal, u, v, hw: w / 2, hh: h / 2, rgb: [c.r, c.g, c.b] };
}

function panels(): Panel[] {
  // azimuth: 真上から見た向き（0 = 客席側 +Z、正 = 客席から見て右 +X）。距離 9m に置き、キットの中心を向ける。
  const box = (w: number, h: number, color: string, power: number, azimuthDeg: number, y: number) => {
    const a = (azimuthDeg * Math.PI) / 180;
    return panelLookingAt(new THREE.Vector3(Math.sin(a) * 9, y, Math.cos(a) * 9), w, h, color, power);
  };
  const top = panelLookingAt(new THREE.Vector3(0, 7, 0.6), 7, 5, '#ffffff', 2.6, new THREE.Vector3(0, 0, 0.6));
  return [
    top, // 天井の大きなソフトボックス（シンバルの上面とヘッドに映る）
    box(2.2, 7.5, '#fff1de', 7, 42, 2.8), // キー側の縦ストリップ（客席右前）
    box(2.2, 7.5, '#e4eeff', 5, -38, 2.8), // 反対側（客席左前、やや青）
    // 正面の弱い大きな面。正面向きの金具（バスドラムのクローなど）が黒く沈まないよう広く
    box(20, 5.5, '#ffffff', 1.1, 0, 3),
    box(1.4, 6, '#ffffff', 4.5, 140, 2.6), // 後方のリムライト（輪郭を光らせる）
    box(1.4, 6, '#ffe6cc', 4, -145, 2.6),
    box(5, 1.2, '#ffffff', 3, 180, 4.2), // 奥の横長ストリップ（フープの上縁に映る）
  ];
}

/** HDRI（HDRLoader の結果）を方向で引く。データは上の行から下へ並ぶ */
function hdrSampler(hdr: THREE.DataTexture | null) {
  if (!hdr) return null;
  const img = hdr.image as { data: ArrayLike<number>; width: number; height: number };
  const { width: w, height: h } = img;
  const half = img.data instanceof Uint16Array;
  const data = img.data;
  const get = (i: number) => (half ? THREE.DataUtils.fromHalfFloat(data[i]) : data[i]);
  return (dir: THREE.Vector3, out: number[]) => {
    const u = Math.atan2(dir.z, dir.x) / (2 * Math.PI) + 0.5;
    const v = Math.asin(Math.max(-1, Math.min(1, dir.y))) / Math.PI + 0.5;
    const x = Math.min(w - 1, Math.floor(u * w));
    const y = Math.min(h - 1, Math.floor((1 - v) * h));
    const i = (y * w + x) * 4;
    out[0] = get(i);
    out[1] = get(i + 1);
    out[2] = get(i + 2);
  };
}

/**
 * スタジオの環境画像（RGBA Float32、正距円筒、1 行目が真下）を作る。
 * hdr が無ければ暗い壁と床の箱にする。
 */
/**
 * 下半分（床）の明るさ（線形）。null なら HDRI の床のまま。
 * HDRI の床は明るい木の床（茶色）で、画面の暗いスタジオの床と合わず、クロームが茶色く低いコントラストに見えた。
 * パストレースの画で測った床とラグの明るさに置き換える
 */
export interface Ground {
  rug: THREE.Color;
  floor: THREE.Color;
  /** 地平線のすぐ下の床。斜めから見る床はつやで明るく映る（パストレースの画で遠くの床は近くの約 3 倍） */
  grazing: THREE.Color;
}

export function buildStudioEquirect(hdr: THREE.DataTexture | null, ground: Ground | null = null, width = 1024, height = 512) {
  const ps = panels();
  const sample = hdrSampler(hdr);
  const data = new Float32Array(width * height * 4);
  const dir = new THREE.Vector3();
  const hit = new THREE.Vector3();
  const bg = [0, 0, 0];
  const wall = new THREE.Color('#30333a');
  const floor = new THREE.Color('#7d766f');
  for (let y = 0; y < height; y++) {
    const phi = ((y + 0.5) / height - 0.5) * Math.PI; // -π/2（下）〜 π/2（上）
    const cp = Math.cos(phi), sp = Math.sin(phi);
    for (let x = 0; x < width; x++) {
      const theta = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      dir.set(cp * Math.cos(theta), sp, cp * Math.sin(theta));
      if (sample) {
        sample(dir, bg);
        bg[0] *= 0.8;
        bg[1] *= 0.8;
        bg[2] *= 0.8;
      } else {
        const c = dir.y < -0.1 ? floor : wall;
        bg[0] = c.r;
        bg[1] = c.g;
        bg[2] = c.b;
      }
      if (ground && dir.y < 0) {
        // 水平に近いほど遠くの床（斜めから見るので明るめ）、真下に近いほどキットの下のラグ
        const dn = -dir.y;
        const k = Math.min(1, dn / 0.05); // 地平線のすぐ下でなだらかに切り替える
        const rr = Math.min(1, Math.max(0, (dn - 0.2) / 0.3));
        const gz = Math.min(1, dn / 0.6); // 0 = 地平線（つやで明るい床）、1 = 近くの床
        const flr = ground.grazing.r + (ground.floor.r - ground.grazing.r) * gz;
        const flg = ground.grazing.g + (ground.floor.g - ground.grazing.g) * gz;
        const flb = ground.grazing.b + (ground.floor.b - ground.grazing.b) * gz;
        const fr = flr + (ground.rug.r - flr) * rr;
        const fg = flg + (ground.rug.g - flg) * rr;
        const fb = flb + (ground.rug.b - flb) * rr;
        bg[0] += (fr - bg[0]) * k;
        bg[1] += (fg - bg[1]) * k;
        bg[2] += (fb - bg[2]) * k;
      }
      let r = bg[0], g = bg[1], b = bg[2];
      for (const p of ps) {
        // 原点からの光線と面の交点
        const den = dir.dot(p.normal);
        if (den >= -1e-4) continue; // 面の裏側
        const t = p.center.dot(p.normal) / den;
        if (t <= 0) continue;
        hit.copy(dir).multiplyScalar(t).sub(p.center);
        const su = hit.dot(p.u) / p.hw, sv = hit.dot(p.v) / p.hh;
        if (Math.abs(su) >= 1 || Math.abs(sv) >= 1) continue;
        const k = edge(su) * edge(sv);
        // ソフトボックスは不透明な面なので、背景を隠して置き換える
        r = r * (1 - k) + p.rgb[0] * k;
        g = g * (1 - k) + p.rgb[1] * k;
        b = b * (1 - k) + p.rgb[2] * k;
      }
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
