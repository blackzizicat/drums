import * as THREE from 'three';
import { INCH, type CymbalItem, type CymbalKind } from '../model';
import { Bag, ball, cyl, rod, v } from './geo';
import { cymbalMaterial, feltMaterial, standMaterial } from './materials';
import { CYMBAL_GLB, partTextures } from './parts';

// カップの半径 / 縁の半径。MEINL の 18" クラッシュの公式写真でカップの直径は全体の約 0.26（以前の 0.2 は小さすぎた）。ほかは目分量
const BELL: Record<CymbalKind, number> = { ride: 0.3, crash: 0.27, splash: 0.3, hihat: 0.31, china: 0.3 };
const THICK = 0.0013;

/** シンバルの全高（カップ頂点〜エッジ） */
export function cymbalHeight(kind: CymbalKind, diameter: number) {
  const R = (diameter * INCH) / 2;
  const rb = R * BELL[kind];
  return rb * 0.42 + R * (kind === 'china' ? 0.06 : 0.085);
}

/** 断面（カップ→ボウ→エッジ）を回転体にする。原点=カップ頂点の穴。 */
function cymbalGeometry(kind: CymbalKind, diameter: number) {
  const R = (diameter * INCH) / 2;
  const rb = R * BELL[kind];
  const hb = rb * 0.42;
  const bow = R * (kind === 'china' ? 0.06 : 0.085);
  const top: THREE.Vector2[] = [];
  const r0 = 0.005;
  const NB = 12, NW = 30;
  for (let i = 0; i <= NB; i++) {
    const t = i / NB;
    const shape = kind === 'china' ? Math.pow(t, 3) : 1 - Math.cos((t * Math.PI) / 2);
    top.push(new THREE.Vector2(r0 + (rb - r0) * t, -hb * shape));
  }
  for (let i = 1; i <= NW; i++) {
    const s = i / NW;
    let y = -hb - bow * (0.55 * s + 0.45 * s * s);
    if (kind === 'china' && s > 0.8) y += ((s - 0.8) / 0.2) ** 1.4 * R * 0.09; // 反り返ったエッジ
    top.push(new THREE.Vector2(rb + (R - rb) * s, y));
  }
  // 厚みはカップ付近が厚く、エッジへ向けて薄くなる（実物は約 2.5mm → 0.7mm）。エッジは丸める。
  const thick = (x: number) => {
    const s = Math.min(1, Math.max(0, (x - r0) / (R - r0)));
    return THICK * (1.9 - 1.35 * s);
  };
  const under = top.slice().reverse().map((p) => new THREE.Vector2(p.x, p.y - thick(p.x)));
  const last = top[top.length - 1];
  const tEdge = thick(last.x);
  const lip = [0.35, 0.7].map((k) => new THREE.Vector2(last.x + tEdge * 0.45 * Math.sin(k * Math.PI), last.y - tEdge * k));
  const pts = [...top, ...lip, ...under];
  const g = new THREE.LatheGeometry(pts, 192);
  // UV: u = 周の角度（LatheGeometry のまま）、v = 中心からの距離 / R（表と裏で同じ模様。blender/cymbal.py の画像の並び）
  const pos = g.attributes.position as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setY(i, Math.min(1, Math.hypot(pos.getX(i), pos.getZ(i)) / R));
  // 接線（周の向き）を頂点に持たせる。持たないと描画の側で画素ごとの微分から作り、縁すれすれに見たときに
  // 長さ 0 になって異方性の反射が無限大の値（黒い点）を出した（周りの映り込みを撮ると全体が黒くなった）
  const nor = g.attributes.normal as THREE.BufferAttribute;
  const tan = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const phi = uv.getX(i) * Math.PI * 2;
    const tx = Math.cos(phi), tz = -Math.sin(phi);
    // 従接線（v が増える向き = 外向き）が cross(法線, 接線) と同じ向きなら +1
    const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
    const bx = ny * tz, bz = -ny * tx; // cross(n, t) の x・z（t の y は 0）
    void nx; void nz;
    const w = bx * Math.sin(phi) + bz * Math.cos(phi) >= 0 ? 1 : -1;
    tan.set([tx, 0, tz, w], i * 4);
  }
  g.setAttribute('tangent', new THREE.BufferAttribute(tan, 4));
  return g;
}

function surfaceMaterial(item: CymbalItem) {
  const t = partTextures(`cymbal_${item.finish}`);
  return cymbalMaterial(item.finish, t ? { ...t, normalGain: CYMBAL_GLB.normalGain } : null);
}

/** シンバル本体（ハイハットは上下 2 枚）。原点=（トップ）カップ頂点。 */
export function buildCymbalBody(item: CymbalItem) {
  const bag = new Bag();
  const mat = surfaceMaterial(item);
  const chrome = standMaterial();
  const felt = feltMaterial();
  const h = cymbalHeight(item.kind, item.diameter);

  bag.add(mat, cymbalGeometry(item.kind, item.diameter));
  if (item.kind === 'hihat') {
    const bottom = cymbalGeometry(item.kind, item.diameter);
    bottom.scale(1, -1, 1);
    bottom.translate(0, -(2 * h + 0.012), 0);
    bag.add(mat, bottom);
    // クラッチ
    bag.add(felt, cyl(v(0, 0.007, 0), 0.016, 0.012));
    bag.add(felt, cyl(v(0, -0.009, 0), 0.016, 0.012));
    bag.add(chrome, cyl(v(0, 0.03, 0), 0.011, 0.034));
    bag.add(chrome, rod(v(0.011, 0.034, 0), v(0.03, 0.034, 0), 0.003, 8));
    bag.fine(() => {
      bag.add(chrome, ball(v(0.031, 0.034, 0), 0.0045)); // 留めねじのつまみ
      // フェルトの下: ねじ軸・ワッシャー・2 つの六角ナット（ダブルナットで緩み止め）
      bag.add(chrome, rod(v(0, -0.03, 0), v(0, 0.013, 0), 0.0032, 10));
      bag.add(chrome, cyl(v(0, -0.0158, 0), 0.0125, 0.0012, 24));
      bag.add(chrome, cyl(v(0, -0.0192, 0), 0.0085, 0.0052, 6));
      bag.add(chrome, cyl(v(0, -0.0252, 0), 0.0085, 0.0052, 6));
    });
  } else {
    // ティルター軸・フェルト・ウイングナット
    bag.add(chrome, rod(v(0, -0.04, 0), v(0, 0.03, 0), 0.003, 8));
    bag.add(felt, cyl(v(0, 0.008, 0), 0.018, 0.013));
    bag.add(felt, cyl(v(0, -0.011, 0), 0.018, 0.013));
    bag.add(chrome, cyl(v(0, -0.022, 0), 0.012, 0.008));
    bag.fine(() => {
      bag.add(chrome, cyl(v(0, 0.02, 0), 0.006, 0.008, 6));
      bag.add(chrome, new THREE.BoxGeometry(0.028, 0.004, 0.006).translate(0, 0.025, 0));
    });
  }

  const body = new THREE.Group();
  bag.flush(body);
  return { body, h };
}
