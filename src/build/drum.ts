import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { INCH, type DrumItem, type DrumKind, type Kit, type ShellFinish } from '../model';
import { Bag, plank, ringM, v } from './geo';
import { makerOf, makerSpec, tomArmAttach, type LugStyle } from './makers';
import { tomMountAngle } from './mount';
import { lugParts } from './lugs';
import { KICK_GLB, SNARE_GLB, hasPart, hasParts, partGeometry, partMaterial, partTextures } from './parts';
import { SHELL_TILE } from './materials';
import {
  badgeMaterial, dotMaterial, feltMaterial, hardwareMaterial, headMaterial, innerShellMaterial, rubberMaterial,
  shellMaterial, snareMetalMaterial, snareWireMaterial, strapMaterial, cordMaterial,
} from './materials';
import { STRAINERS } from './strainers';

/**
 * タム・スネアのテンションボルトの軸の、R（ヘッドの半径）からのずれ。胴の表面（R - 3mm）からは 20mm。
 * TAMA MSL-SCT の部品写真（台座の下から約 18mm + ガスケット）に合わせた。フープの耳もこの位置に穴が来る
 */
export const ROD_OFF = 0.017;

export function lugCount(kind: DrumKind, diameter: number, kit?: Kit) {
  const own = kit ? makerSpec(kit).lugs?.(kind, diameter) : undefined;
  if (own) return own;
  if (kind === 'snare') return diameter >= 14 ? 10 : 8;
  if (kind === 'kick') return diameter >= 22 ? 10 : 8;
  // DW の交換用フープ（True Hoop）の穴数: 8"・10"・12" は 6、16" は 8、13" は 6 と 8 の両方がある。
  // 7" 以下は資料なし。
  if (diameter <= 7) return 4;
  return diameter <= 13 ? 6 : 8;
}

/** 閉じた断面の各コーナーを丸める（ハイライトが乗るように） */
function bevel(pts: [number, number][], r: number): [number, number][] {
  const n = pts.length - 1; // 末尾は先頭と同じ点
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, la / 2.5), rb = Math.min(r, lb / 2.5);
    const ua = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], ub = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
    out.push([p[0] + ua[0] * ra, p[1] + ua[1] * ra]);
    out.push([p[0] + (ua[0] * ra + ub[0] * rb) * 0.29, p[1] + (ua[1] * ra + ub[1] * rb) * 0.29]);
    out.push([p[0] + ub[0] * rb, p[1] + ub[1] * rb]);
  }
  out.push(out[0]);
  return out;
}

/** 断面 [半径方向のオフセット, ヘッド面からの高さ] を回転体にする。side=-1 は裏側（上下反転）。 */
function lathe(R: number, y0: number, side: 1 | -1, pts: [number, number][], seg = 128) {
  return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(R + r, y0 + side * y)), seg);
}

/**
 * スチールフープ（トリプルフランジ）の断面。t は板厚。
 * DW の True Hoop は 8"・10" が 1.6mm、16" が 2.3mm（販売店の部品表記）。12" 以上は 2.3mm とみなす。
 */
function steelHoop(t: number) {
  return bevel([
    [0.004, 0.006], [0.0095, 0.008], [0.0095, 0.008 - t], [0.004 + t, 0.0065 - t], [0.004 + t, -0.0185 + t],
    [0.0145, -0.0185 + t], [0.0145, -0.0185], [0.004, -0.0185], [0.004, 0.006],
  ], Math.min(0.0011, t * 0.45));
}
/** トリプルフランジのフープの上の縁の、ヘッド面からの高さ */
export const TRUE_HOOP_TOP = 0.0052;
/** フープの下の縁の下面の、ヘッド面からの深さ。全体の高さは約 20mm（以前は 27mm で高すぎた） */
export const TRUE_HOOP_BOTTOM = 0.015;
/** ボルトの座（下の縁のくぼみの上面）の、ヘッド面からの深さ */
export const TRUE_HOOP_SEAT = 0.0127;

/**
 * トリプルフランジのスチールフープの断面（Gibraltar の 2.3mm トリプルフランジの販売写真と、かつやさんの指摘を手本）。
 * 1 枚の板が、上で外へ丸く折り返して少し垂れ（上の縁）、壁をまっすぐ下りる。下の縁は、
 * 耳と耳の間（dip = 0）では小さく外へ段を付けてから下へ曲がり、シェルに沿う帯になる。
 * ボルトの所（dip = 1）だけ外へ平らに張り出してボルトの座（耳）になる。間は斜めにつながる。
 * 点の数は dip によらず同じ（周に沿って混ぜるため）。寸法は写真からの目分量
 */
function tripleFlange(t: number, dip: number, round = false, gate = false): [number, number][] {
  const wi = 0.004, wo = wi + t;
  // DW True Hoop は上の縁が「完全に丸い」（販売店の DW の説明文）。折り返しを詰めて短くし、丸い玉縁に近づける
  const ri = round ? 0.0003 : 0.0008, drop = round ? 0.0022 : 0.004, flare = round ? 0 : 0.0003;
  const cz = TRUE_HOOP_TOP - ri - t, cx = wo + ri;
  const B = -TRUE_HOOP_BOTTOM;
  const lerp = (p: number, q: number) => p + (q - p) * dip;
  const out = lerp(wo + 0.0028, ROD_OFF + 0.005); // 段（耳）の先。ボルトの軸は R から ROD_OFF
  const yl = lerp(-0.0082, -TRUE_HOOP_SEAT);   // 段（耳）の上面
  const fr = 0.0011, fo = 0.0009, n = 12, m = 8;
  const pts: [number, number][] = [[wi + 0.0006, yl - t - fr * 0.6], [wi, yl - t + fr * 0.2]];
  // スネアゲートの窓の上下の縁（壁の内面）。窓のある所もない所も同じ点の数にする
  if (gate) pts.push([wi, GATE_Y0], [wi, GATE_Y1]);
  pts.push([wi, cz]);
  // 上の縁（外側の面）
  for (let k = 1; k <= n; k++) {
    const th = Math.PI - (Math.PI * k) / n;
    pts.push([cx + (ri + t) * Math.cos(th), cz + (ri + t) * Math.sin(th)]);
  }
  pts.push([cx + ri + t + flare, cz - drop + t * 0.3], [cx + ri + t + flare - t * 0.3, cz - drop], [cx + ri + flare, cz - drop + t * 0.2]);
  // 上の縁（内側の面）
  for (let k = 0; k <= n; k++) {
    const th = (Math.PI * k) / n;
    pts.push([cx + ri * Math.cos(th), cz + ri * Math.sin(th)]);
  }
  // 壁の外面を下りて（スネアゲートの窓の縁を通り）、外へ丸く折れる
  if (gate) pts.push([wo, GATE_Y1], [wo, GATE_Y0]);
  for (let k = 0; k <= 4; k++) {
    const th = Math.PI - (Math.PI / 2) * (k / 4);
    pts.push([wo + fr + fr * Math.cos(th), yl + fr - fr * Math.sin(th)]);
  }
  // 段（耳）の上面
  const r0 = wo + fr, r1 = out - fo;
  for (let k = 1; k < m; k++) pts.push([r0 + ((r1 - r0) * k) / m, yl]);
  // 先の角を丸めて下へ。耳と耳の間はシェルに沿う帯、耳では板の端だけ
  for (let k = 0; k <= 4; k++) {
    const th = Math.PI / 2 - (Math.PI / 2) * (k / 4);
    pts.push([r1 + fo * Math.cos(th), yl - fo + fo * Math.sin(th)]);
  }
  pts.push([out, B + 0.0004], [out - 0.0004, B], [out - t + 0.0002, B], [out - t, B + 0.0003]);
  // 帯の内側を上がって、段の裏を壁へ戻る
  const yu = yl - t;
  pts.push([out - t, Math.min(yu - fo * 0.3 * (1 - dip), B + 0.0003)]);
  for (let k = 1; k < m; k++) {
    const r = out - t - ((out - t - (wi + fr)) * k) / m;
    pts.push([r, yu]);
  }
  return pts;
}

/**
 * スネアゲート（スナッピー側のフープの壁に開いた窓。ひもがここを通って中へ入る）。DW Collector's の販売写真で、
 * ストレイナーとバットプレートの真下の壁に横長の窓がある。幅 50mm・高さ 3.5mm は写真からの目分量。
 * Y はフープの断面の高さ（ヘッド面から外へ正、胴側へ負）
 */
const GATE_Y0 = -0.0055, GATE_Y1 = -0.002, GATE_HALF = 0.025;
/** ダイキャストのスネアゲート（TAMA Starclassic の販売写真で、ストレイナーの下の壁に窓がある）。壁の外面の上の縁から棚までの間 */
const DC_GATE_Y0 = -0.0088, DC_GATE_Y1 = -0.0032;
type Gate = { centers: number[]; half: number; y0: number; y1: number };

/**
 * フープを周に沿って作る。断面 profAt(s) は、いちばん近いボルトからの周方向の距離 s（ボルトの軸の半径で測る）で変わる。
 * 角度はボルトの近く（|s| < win）だけ細かく刻む（耳やくぼみの形を出すため）。UV の u は周方向（磨き目の向き）
 */
function sweepHoop(R: number, y0: number, side: 1 | -1, rodAngles: number[], rep: number,
  profAt: (s: number) => [number, number][], win: number, gate?: Gate) {
  const rr = R + ROD_OFF;
  const TAU = Math.PI * 2;
  const set = new Set<number>();
  const coarse = Math.max(128, Math.round((TAU * R) / 0.004));
  for (let i = 0; i < coarse; i++) set.add((i / coarse) * TAU);
  for (const a of rodAngles) {
    for (let k = -16; k <= 16; k++) set.add((((a + ((k / 16) * win) / rr) % TAU) + TAU) % TAU);
  }
  const norm = (a: number) => ((a % TAU) + TAU) % TAU;
  const gateDist = (phi: number) => {
    let best = Infinity;
    for (const c of gate?.centers ?? []) {
      let d = Math.abs(norm(phi) - norm(c));
      if (d > Math.PI) d = TAU - d;
      best = Math.min(best, d);
    }
    return best;
  };
  if (gate) {
    for (const c of gate.centers) for (let k = -8; k <= 8; k++) set.add(norm(c + (k / 8) * gate.half));
  }
  const angs = [...set].sort((p, q) => p - q);
  const sAt = (phi: number) => {
    let best = Math.PI;
    for (const a of rodAngles) {
      let d = Math.abs(phi - a) % TAU;
      if (d > Math.PI) d = TAU - d;
      best = Math.min(best, d);
    }
    return best * rr;
  };
  const np = profAt(1).length;
  const cols = angs.length + 1;
  const pos = new Float32Array(cols * (np + 1) * 3);
  const uv = new Float32Array(cols * (np + 1) * 2);
  for (let j = 0; j < cols; j++) {
    const phi = j < angs.length ? angs[j] : TAU;
    const prof = profAt(sAt(phi % TAU));
    const c = Math.cos(phi), sn = Math.sin(phi);
    for (let i = 0; i <= np; i++) {
      const [r, y] = prof[i % np];
      const o = j * (np + 1) + i;
      pos[o * 3] = (R + r) * c;
      pos[o * 3 + 1] = y0 + side * y;
      pos[o * 3 + 2] = -(R + r) * sn;
      uv[o * 2] = (phi / TAU) * rep;
      uv[o * 2 + 1] = i / np;
    }
  }
  // スネアゲート: 窓の範囲の壁（内面・外面）の面を抜き、窓の上下と両脇の面を別に足す
  let gi = -1, go = -1;
  if (gate) {
    const p0 = profAt(1);
    for (let i = 0; i < np - 1; i++) {
      if (p0[i][1] === gate.y0 && p0[i + 1][1] === gate.y1) gi = i;
      if (p0[i][1] === gate.y1 && p0[i + 1][1] === gate.y0) go = i;
    }
  }
  const inGate = (j: number) => gi >= 0 && gateDist(((j < angs.length ? angs[j] : TAU) + (j + 1 < angs.length ? angs[j + 1] : TAU)) / 2) < gate!.half - 1e-6;
  const idx: number[] = [];
  for (let j = 0; j < cols - 1; j++) {
    const cut = inGate(j);
    for (let i = 0; i < np; i++) {
      if (cut && (i === gi || i === go)) continue;
      const a = j * (np + 1) + i, b = a + 1, c2 = a + (np + 1), d = c2 + 1;
      if (side === 1) idx.push(a, c2, b, b, c2, d); else idx.push(a, b, c2, b, d, c2);
    }
  }
  const extra: number[] = [];
  if (gi >= 0) {
    const P = (j: number, i: number) => new THREE.Vector3(pos[(j * (np + 1) + i) * 3], pos[(j * (np + 1) + i) * 3 + 1], pos[(j * (np + 1) + i) * 3 + 2]);
    const quad = (q: THREE.Vector3[], want: THREE.Vector3) => {
      const n = q[1].clone().sub(q[0]).cross(q[2].clone().sub(q[0]));
      const o = n.dot(want) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const k of o) extra.push(q[k].x, q[k].y, q[k].z);
    };
    const tangent = (phi: number) => new THREE.Vector3(-Math.sin(phi), 0, -Math.cos(phi));
    for (let j = 0; j < cols - 1; j++) {
      if (!inGate(j)) continue;
      // 窓の上の縁（G1）と下の縁（G0）
      quad([P(j, gi + 1), P(j + 1, gi + 1), P(j + 1, go), P(j, go)], new THREE.Vector3(0, -side, 0));
      quad([P(j, gi), P(j + 1, gi), P(j + 1, go + 1), P(j, go + 1)], new THREE.Vector3(0, side, 0));
      const phiA = j < angs.length ? angs[j] : TAU, phiB = j + 1 < angs.length ? angs[j + 1] : TAU;
      if (j === 0 || !inGate(j - 1)) quad([P(j, gi), P(j, gi + 1), P(j, go), P(j, go + 1)], tangent(phiA));
      if (j + 1 >= cols - 1 || !inGate(j + 1)) quad([P(j + 1, gi), P(j + 1, gi + 1), P(j + 1, go), P(j + 1, go + 1)], tangent(phiB).negate());
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (!extra.length) return g;
  // 窓の縁は平らな面（隣の面と法線を平均しない）
  const ng = g.toNonIndexed();
  const jamb = new THREE.BufferGeometry();
  jamb.setAttribute('position', new THREE.Float32BufferAttribute(extra, 3));
  jamb.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((extra.length / 3) * 2).fill(0), 2));
  jamb.computeVertexNormals();
  return mergeGeometries([ng, jamb])!;
}

/** 0（s >= taper）〜 1（s <= flat）のなめらかな山 */
function bump(s: number, flat: number, taper: number, linear = false) {
  if (s <= flat) return 1;
  if (s >= taper) return 0;
  const u = (s - flat) / (taper - flat);
  return linear ? 1 - u : 1 - u * u * (3 - 2 * u);
}

/** トリプルフランジのフープ（ボルトの所だけ外へ平らに張り出す耳、ほかはシェルに沿って下へ曲がる帯） */
function tripleFlangeHoop(R: number, y0: number, side: 1 | -1, t: number, rodAngles: number[], rep: number, round: boolean, gateAt?: number[]) {
  const gate = gateAt?.length ? { centers: gateAt, half: GATE_HALF / (R + 0.007), y0: GATE_Y0, y1: GATE_Y1 } : undefined;
  return sweepHoop(R, y0, side, rodAngles, rep, (s) => tripleFlange(t, bump(s, 0.0055, 0.0095), round, !!gate), 0.0115, gate);
}

/** ダイキャストフープのボルトの座（耳の上面）の、ヘッド面からの深さ */
export const DIECAST_SEAT = 0.0125;

/**
 * ダイキャストフープの断面（TAMA・Pearl・Gretsch の販売店の写真を手本）。厚い一体の鋳物で、
 * 上の縁は外へ丸く張り出し、下には途切れない低い棚があり、ボルトの所だけ棚が耳として外へ張り出す。
 * ear = 耳の出かた（0〜1）、notch = ボルトの上の、上の縁の切り欠き（ドラムキーを通す。TAMA・Pearl）。寸法は目分量
 */
function diecastProfile(ear: number, notch: number, gate = false): [number, number][] {
  const wi = 0.004, wo = 0.0082, top = 0.0068, B = -0.0185;
  const lip = 0.0118 - (0.0118 - (wo + 0.0006)) * notch;   // 上の縁の先
  const shelfTop = -DIECAST_SEAT;
  const shelf = 0.0106 + (ROD_OFF + 0.0053 - 0.0106) * ear;  // 棚（耳）の先（ボルトの軸より 5mm 外）
  const c = 0.0013, n = 4;
  const pts: [number, number][] = [];
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
    for (let k = 0; k <= n; k++) {
      const a = a0 + ((a1 - a0) * k) / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  pts.push([wi, B + c]);
  if (gate) pts.push([wi, DC_GATE_Y0], [wi, DC_GATE_Y1]);        // スネアゲートの窓の縁（壁の内面）
  pts.push([wi, top - c]);
  arc(wi + c, top - c, c, Math.PI, Math.PI / 2);                 // 内側の上の角
  arc(lip - c, top - c, c, Math.PI / 2, -Math.PI / 2 * 0.6);     // 外側の上の角（丸い）
  pts.push([lip - 0.0008, 0.0032], [wo + 0.0012, 0.0012]);         // 上の縁の裏
  pts.push([wo, -0.0005]);
  if (gate) pts.push([wo, DC_GATE_Y1], [wo, DC_GATE_Y0]);        // 窓の縁（壁の外面）
  pts.push([wo, shelfTop + c]);
  arc(wo + c, shelfTop + c, c, Math.PI, Math.PI * 1.5);          // 壁から棚へ
  pts.push([shelf - c, shelfTop]);
  arc(shelf - c, shelfTop - c, c, Math.PI / 2, 0);               // 棚の先の上の角
  pts.push([shelf, B + c]);
  arc(shelf - c, B + c, c, 0, -Math.PI / 2);                      // 棚の先の下の角
  pts.push([wi + c, B]);
  return pts;
}

/** ダイキャストフープ。ear: 'round'（丸い耳: TAMA・Gretsch）か 'tri'（三角の耳: Pearl）、notch: 上の縁の切り欠き */
function diecastHoop(R: number, y0: number, side: 1 | -1, rodAngles: number[], rep: number, ear: 'round' | 'tri', notch: boolean, gateAt?: number[]) {
  const gate = gateAt?.length ? { centers: gateAt, half: GATE_HALF / (R + 0.0082), y0: DC_GATE_Y0, y1: DC_GATE_Y1 } : undefined;
  return sweepHoop(R, y0, side, rodAngles, rep, (s) => diecastProfile(
    // 丸い耳は上から見て半円（s = 耳の半径 8mm で棚に戻る）、三角の耳は先へ向かってまっすぐ細くなる
    ear === 'tri' ? bump(s, 0.0015, 0.012, true) : Math.sqrt(Math.max(0, 1 - (s / 0.008) ** 2)),
    notch ? bump(s, 0.0035, 0.0065) : 0,
    !!gate,
  ), 0.013, gate);
}

/** ダイキャストフープの断面。厚い一枚の壁で、上端が外へ丸く張り出す（Gretsch は 4mm と公表）。 */
const DIECAST_HOOP = bevel([
  [0.004, 0.0068], [0.0118, 0.0068], [0.0118, 0.003], [0.0082, 0.0008], [0.0082, -0.0185], [0.004, -0.0185], [0.004, 0.0068],
], 0.0013);
const WOOD_HOOP = bevel([[0.004, 0.012], [0.016, 0.012], [0.016, -0.026], [0.004, -0.026], [0.004, 0.012]], 0.003);
// ヘッドの縁: ベアリングエッジで折れてフープの内側へ落ちるカラー
const HEAD_COLLAR: [number, number][] = [
  [-0.0042, 0.0015], [-0.002, 0.0013], [0.0002, 0.0003], [0.002, -0.002], [0.0031, -0.0055], [0.0033, -0.013],
];

/** 角を丸めた箱（鋳物・プレス部品の縁にハイライトが乗る） */
function rbox(w: number, h: number, d: number, r = Math.min(w, h, d) * 0.3) {
  return new RoundedBoxGeometry(w, h, d, 2, r);
}

function stadium(w: number, h: number) {
  const s = new THREE.Shape();
  const k = h / 2 - w / 2;
  s.absarc(0, k, w / 2, 0, Math.PI, false);
  s.absarc(0, -k, w / 2, Math.PI, Math.PI * 2, false);
  s.closePath();
  return s;
}

/**
 * バスドラムのクローの上面。平らな板だと正面から見たとき鏡のように暗い背景だけを映して黒い四角に見えるので、
 * 実物どおり角の丸い四角の舌のように盛り上げる（上面がなだらかに曲がり、天井や照明が映る）。
 * 原点 = 底面の中心、+X = 外向き（幅 26mm）、Z = 円周方向（46mm）、+Y = 上（高さ 4.5mm）。
 */
let clawTemplate: THREE.BufferGeometry | null = null;
function clawTop() {
  if (!clawTemplate) {
    const g = new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    const pos = g.attributes.position;
    const sq = (v: number, p: number) => Math.sign(v) * Math.pow(Math.abs(v), 2 / p);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const rho = Math.min(1, Math.hypot(x, z));
      const th = Math.atan2(z, x);
      // 足元の形を角の丸い四角に（超楕円）、断面は丸い山にして、いろいろな向きの照明が映るようにする
      pos.setXYZ(i, rho * sq(Math.cos(th), 5), Math.pow(Math.max(0, 1 - rho * rho), 0.5), rho * sq(Math.sin(th), 5));
    }
    g.scale(0.013, 0.0045, 0.023);
    g.computeVertexNormals();
    clawTemplate = g;
  }
  return clawTemplate.clone();
}

// ラグは面取りした鋳物の形。作るのが重いので雛形を使い回す。
let lugTemplate: THREE.BufferGeometry | null = null;
let gasketTemplate: THREE.BufferGeometry | null = null;

/** ラグ本体。原点=シェル表面、+X=外向き、Y=胴の軸方向。 */
function lugBody(radialScale = 1, lengthScale = 1) {
  if (!lugTemplate) {
    lugTemplate = new THREE.ExtrudeGeometry(stadium(0.0155, 0.042), {
      depth: 0.0105, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.0038, bevelSegments: 4, curveSegments: 12,
    });
    lugTemplate.rotateY(Math.PI / 2);
    lugTemplate.translate(0.0036, 0, 0);
  }
  return lugTemplate.clone().scale(radialScale, lengthScale, 1);
}

/** 上下を 1 本でつなぐ長いラグ（長さ len）。長さごとに作って使い回す。 */
const longLugCache = new Map<number, THREE.BufferGeometry>();
function longLug(len: number) {
  const key = Math.round(len * 1000);
  let g = longLugCache.get(key);
  if (!g) {
    g = new THREE.ExtrudeGeometry(stadium(0.0145, key / 1000), {
      depth: 0.0085, bevelEnabled: true, bevelSize: 0.0028, bevelThickness: 0.0034, bevelSegments: 3, curveSegments: 10,
    });
    g.rotateY(Math.PI / 2);
    g.translate(0.0034, 0, 0);
    longLugCache.set(key, g);
  }
  return g.clone();
}

/** 片側用ラグの形と高さ。原点=シェル表面、+X=外向き。 */
function sideLug(style: LugStyle, kick: boolean): { geo: THREE.BufferGeometry; h: number; gasket: number } {
  const k = kick ? 1.45 : 1;
  switch (style) {
    case 'compact': {
      const g = rbox(0.0125 * k, 0.04, 0.0165, 0.0038);
      g.translate((0.0125 * k) / 2, 0, 0);
      return { geo: g, h: 0.04, gasket: 0.88 };
    }
    case 'round': {
      const g = new THREE.CapsuleGeometry(0.0078, 0.02, 6, 16);
      g.scale(0.95 * k, 1, 1);
      g.translate(0.0022 * k, 0, 0);
      return { geo: g, h: 0.0356, gasket: 0.78 };
    }
    case 'mini':
      return { geo: lugBody(0.92 * k, 0.74), h: 0.036, gasket: 0.78 };
    case 'slim': {
      const g = lugBody(0.9 * k, 0.86);
      g.scale(1, 1, 0.82);
      return { geo: g, h: 0.041, gasket: 0.86 };
    }
    default:
      return { geo: lugBody(kick ? 1.55 : 1), h: 0.048, gasket: 1 };
  }
}

/** 2 点 p→q を結ぶ丸棒 */
function segment(p: THREE.Vector3, q: THREE.Vector3, r: number, seg = 10) {
  const len = p.distanceTo(q);
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.clone().sub(p).normalize()),
  ));
  g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
  return g;
}

/** 胴の座標で、角度 a・半径 r・高さ y の点 */
function ringP(a: number, r: number, y: number) {
  return new THREE.Vector3(r * Math.cos(a), y, -r * Math.sin(a));
}

/** ラグの下に敷く黒いガスケット */
function lugGasket(lengthScale = 1) {
  if (!gasketTemplate) {
    gasketTemplate = new THREE.ExtrudeGeometry(stadium(0.0245, 0.051), { depth: 0.0012, bevelEnabled: false, curveSegments: 12 });
    gasketTemplate.rotateY(Math.PI / 2);
  }
  return gasketTemplate.clone().scale(1, lengthScale, 1);
}

/** 平らな円形の膜。hole を渡すと穴あき（バスドラムのポートホール）。UV は 0〜1 の平面投影。 */
function film(radius: number, hole?: { x: number; y: number; r: number }) {
  if (!hole) return new THREE.CircleGeometry(radius, 96);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, radius, 0, Math.PI * 2, false);
  const port = new THREE.Path();
  port.absarc(hole.x, hole.y, hole.r, 0, Math.PI * 2, true);
  shape.holes.push(port);
  const g = new THREE.ShapeGeometry(shape, 96);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / (radius * 2) + 0.5, uv.getY(i) / (radius * 2) + 0.5);
  return g;
}

/**
 * ドラム本体。原点=打面ヘッド中心、軸=Y（胴は -Y 方向へ伸びる）。
 * バスドラムは呼び出し側で寝かせる（寝かせた後はローカル +Z が上、-Y が客席側）。
 */
export function buildDrumBody(item: DrumItem, kit: Kit) {
  const R = (item.diameter * INCH) / 2;
  const D = item.depth * INCH;
  const Rs = R - 0.003;
  const isKick = item.kind === 'kick';
  const isSnare = item.kind === 'snare';
  const snareShell = isSnare ? item.snareShell ?? 'matched' : null;
  const metalShell = snareShell === 'brass' || snareShell === 'steel';
  const bag = new Bag();
  const spec = makerSpec(kit);
  const metal = hardwareMaterial(kit.hardware);
  const rubber = rubberMaterial();
  const felt = feltMaterial();
  const head = headMaterial(item.head, partTextures(item.head === 'dot' ? 'head_clear' : `head_${item.head}`));
  const snareSideHead = isSnare ? headMaterial('clear', partTextures('head_clear_reso') ?? partTextures('head_clear'), true) : head;
  // 叩かれない側（タムの裏・バスドラムの表）は、スティックの跡のない新品の画像
  const resoName = item.head === 'dot' ? 'clear' : item.head;
  const resoTex = partTextures(`head_${resoName}_reso`);
  const resoHead = resoTex ? headMaterial(item.head, resoTex, true) : head;
  // シェルの塗装（Blender の画像があれば使う）
  const shellTex = (f: ShellFinish) => partTextures(`shell_${f}`);
  const glossTex = partTextures('shell_gloss');
  const kitShell = shellMaterial(kit.shell.color, kit.shell.finish, shellTex(kit.shell.finish), glossTex);
  const own = snareShell === 'paint' ? item.shellColor ?? kit.shell : null;
  const shellFinish: ShellFinish = snareShell === 'wood' ? 'wood' : own ? own.finish : kit.shell.finish;
  const shell = metalShell ? snareMetalMaterial(snareShell)
    : snareShell === 'wood' ? shellMaterial('#c8975a', 'wood', shellTex('wood'), glossTex)
    : own ? shellMaterial(own.color, own.finish, shellTex(own.finish), glossTex)
    : kitShell;
  const lining = metalShell ? shell : innerShellMaterial(shellTex('wood'));
  // 塗装の画像を実寸で貼るための UV の繰り返し（周は整数回にしてつなぎ目を消す）
  const shellUV = (g: THREE.BufferGeometry, f: ShellFinish, radius: number, height: number, vScale?: number) => {
    const [tw, th] = SHELL_TILE[f];
    const ru = Math.max(1, Math.round((2 * Math.PI * radius) / tw));
    const rv = vScale ?? (th ? height / th : 1);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv);
    return g;
  };
  // Blender で作った DW Collector's の部品（GLB）を使うスネア。ストレイナーの高さが要るので 5" 以上の深さに限る
  const turretLike = spec.lug === 'turret' || spec.lug === 'tube';
  const glb = isSnare && turretLike && hasParts() && item.depth >= 5;
  const flip = new THREE.Matrix4().makeRotationX(Math.PI);
  // バスドラムのクローと角頭ボルトは Blender の部品（kit-parts.glb）。形はメーカー共通
  const kickGlb = isKick && hasPart('kick_claw') && hasPart('kick_bolt');
  // タレットラグのタム・フロアタム・浅いスネアも、スネアと同じ Blender のラグ・ボルト・ワッシャーを使う
  // （ロッドの軸が胴の表面から 13.5mm で同じ。バスドラムはロッドが外にあるので従来の形）
  const lugGlb = glb || (!isKick && turretLike && hasParts());
  // DW True Hoop（耳だけ張り出すフープ）。耳の部品があるときだけ
  const earHoop = !isKick && spec.hoop === 'steel';
  // ボルトの角度（下のラグの並びと同じ式）。トリプルフランジの下の縁のくぼみの位置に使う
  const rodAngles: number[] = [];
  {
    const nl = lugCount(item.kind, item.diameter, kit);
    const ph = item.kind === 'tom' ? (0.75 * nl - 0.5) - Math.floor(0.75 * nl - 0.5) : 0.5;
    for (let i = 0; i < nl; i++) rodAngles.push(((i + ph) / nl) * Math.PI * 2);
  }

  // ── シェル ──
  if (metalShell) {
    // 金属スネア: 両端のフランジと中央のビード（補強の膨らみ）
    const pts: [number, number][] = [[-0.0045, -0.0008], [-0.002, -0.0018], [0, -0.005]];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      pts.push([Math.sin(t * Math.PI) ** 2 * 0.0034, -D / 2 + 0.009 - t * 0.018]);
    }
    pts.push([0, -D + 0.005], [-0.002, -D + 0.0018], [-0.0045, -D + 0.0008]);
    bag.add(shell, lathe(Rs, 0, 1, pts, 128));
  } else {
    const outer = new THREE.CylinderGeometry(Rs, Rs, D, 128, 1, true);
    outer.translate(0, -D / 2, 0);
    bag.add(shell, shellUV(outer, shellFinish, Rs, D));
  }
  const inner = shellUV(new THREE.CylinderGeometry(Rs - 0.006, Rs - 0.006, D - 0.002, 64, 1, true), 'wood', Rs, D);
  inner.translate(0, -D / 2, 0);
  bag.add(lining, inner);
  for (const y of [-0.0005, -D + 0.0005]) {
    const edge = new THREE.RingGeometry(Rs - 0.006, Rs, 96);
    edge.rotateX(-Math.PI / 2);
    edge.translate(0, y, 0);
    bag.add(lining, edge);
  }

  // ── ヘッドとフープ ──
  const port = isKick && R > 0.2 ? { x: R * 0.5, y: -R * 0.45, r: 0.062 } : undefined;
  for (const side of [1, -1] as const) {
    const y0 = side === 1 ? 0 : -D;
    const skin = film(R - 0.0042, side === -1 ? port : undefined);
    skin.rotateX((-side * Math.PI) / 2);
    skin.translate(0, y0 + side * 0.0015, 0);
    // スネアの裏（スナッピー側）は薄い透明のヘッド（DW Collector's の販売写真で中が透けて見える）
    // 叩くのは side 1（スネア・タムの上、バスドラムの奏者側）。side -1（裏・バスドラムの表のポート側）は叩かれない
    const skinMat = isSnare && side === -1 ? snareSideHead : side === -1 ? resoHead : head;
    bag.add(skinMat, skin);
    // カラーの UV はヘッドの画像の外周（円の外 = 縁の色）を指すように、真上から見た位置で付ける
    const collar = lathe(R, y0, side, HEAD_COLLAR);
    {
      const p = collar.attributes.position as THREE.BufferAttribute, uv = collar.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (2 * R) + 0.5, 0.5 - (side * p.getZ(i)) / (2 * R));
    }
    bag.add(skinMat, collar);
    if (item.head === 'dot' && side === 1) {
      const dot = new THREE.CircleGeometry(R * 0.42, 64);
      dot.rotateX(-Math.PI / 2);
      dot.translate(0, 0.0022, 0);
      bag.add(dotMaterial(), dot);
    }
    if (isKick) {
      // 胴と同じ仕上げの木製フープ。DW（"matching wood bass drum hoops"）・YAMAHA（"Wood hoop"）は公式に記載。
      // 他社は記載を確かめられていないが、上位機種は木製が多いので同じにしている。
      // バーストのフープは縁の濃い色（画像の端）を使う
      bag.add(kitShell, shellUV(lathe(R, y0, side, WOOD_HOOP), kit.shell.finish, R, 0.038, kit.shell.finish === 'burst' ? 0.05 : undefined));
    } else if (glb && item.diameter === 14 && !earHoop) {
      // 14" は Blender で作ったフープ（ボルト穴、スナッピー側はスネアゲート付き）
      const name = side === 1 ? 'hoop14_batter' : 'hoop14_snare';
      bag.add(partMaterial(name, kit.hardware), partGeometry(name), new THREE.Matrix4().makeTranslation(0, y0, 0));
    } else {
      const prof = spec.hoop === 'diecast' ? DIECAST_HOOP : steelHoop(spec.steelT(item.diameter, item.kind));
      const rep = (6 * R) / (7 * INCH);
      const hoopMat = hasPart('hoop14_batter') ? partMaterial('hoop14_batter', kit.hardware) : metal;
      if (earHoop) {
        // トリプルフランジ（ボルトの所だけ下の縁が耳になるので、回転体ではなく周に沿って作る）
        // スネアのスナッピー側は、ストレイナー（0°）とバットプレート（180°）の下にスネアゲートの窓
        const gateAt = isSnare && side === -1 ? [0, Math.PI] : undefined;
        bag.add(hoopMat, tripleFlangeHoop(R, y0, side, spec.steelT(item.diameter, item.kind), rodAngles, rep, !!spec.roundTop, gateAt));
      } else if (spec.hoop === 'diecast') {
        bag.add(hoopMat, diecastHoop(R, y0, side, rodAngles, rep, spec.diecastEar ?? 'round', !!spec.diecastNotch, isSnare && side === -1 ? [0, Math.PI] : undefined));
      } else if (hasPart('hoop14_batter')) {
        // 断面は Blender のフープと同じなので形はコードで回し、素材（周方向の磨き目のラフネス）を Blender のフープから借りる。
        // 磨き目の細かさをそろえるため、UV の周方向を直径に比例して繰り返す（14" で 6 回 = Blender と同じ）
        const g = lathe(R, y0, side, prof, 256);
        const uv = g.attributes.uv as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * rep);
        bag.add(partMaterial('hoop14_batter', kit.hardware), g);
      } else {
        bag.add(metal, lathe(R, y0, side, prof));
      }
    }
  }
  if (port) {
    // ポートホールの縁取り（寝かせる前: 膜の y が ローカル +Z）
    const ring = new THREE.TorusGeometry(port.r, 0.0028, 10, 48);
    ring.rotateX(Math.PI / 2);
    ring.translate(port.x, -D - 0.0015, port.y);
    bag.add(rubber, ring);
  }

  // ── ラグ・テンションボルト ──
  // 片側用ラグ: 中心はヘッド面から約 6cm（DW のタム用ボルト M5 × 1.65" から）。浅い胴では上下のラグが重なるので、
  // 中央に 1 個のラグを置き、上下から長いボルトをねじ込む（浅いスネアと同じ形）。
  // 一体型（YAMAHA）は上下を 1 本のラグでつなぐ。橋形（Pearl）は両端近くの小さな足で胴に留まる。
  const n = lugCount(item.kind, item.diameter, kit);
  const rodR = isKick ? R + 0.021 : R + ROD_OFF;
  const style = spec.lug;
  const lugAt = isKick ? 0.088 : 0.06; // 片側用ラグの中心の、ヘッド面からの距離
  const side1 = sideLug(style, isKick);
  const separate = style !== 'onePiece' && style !== 'bridge';
  // GLB のスネアは DW の浅いスネアと同じく、各列の中央に 1 個のタレットラグを置き、上下からボルトをねじ込む
  const centerLug = glb ? D < 0.17 : separate && !isKick && D < 2 * lugAt + 0.0065;
  const longFrom = isKick ? 0.06 : 0.032; // 一体型・橋形のラグの端の、ヘッド面からの距離
  const longLen = Math.max(0.03, D - 2 * longFrom);
  const footAt = Math.min(longFrom + 0.012, D / 2 - 0.008);
  // ダイキャストフープはボルトを通す耳が厚いので、ワッシャーが少し上になる
  const washerD = !isKick && spec.hoop === 'diecast' ? 0.0118 : 0.0133;
  // Blender で作ったメーカーごとのラグ（lug-parts.glb）。読めたときは上の従来の形の代わりに使う
  let LP = lugParts(style, isKick, isSnare);
  // 浅い胴で上下の片側用ラグが重なるなら、中央に 1 個の部品にする（DW のタム）
  const lpForceCenter = !!(LP && LP.center && !LP.centered && D < 2 * (0.017 + LP.len) + 0.002);
  if (LP && lpForceCenter && LP.center) LP = LP.center;
  let lpAt = 0; // 片側用: フープ側の端、タレット: 中心、一体型: 台座の端の、ヘッド面からの距離
  let lpCenter = false; // タレットを各列の中央に 1 個だけ置く（浅い胴）
  let barLen = 0;
  let tubeFrom = 0; // Canopus のスネア: 筒の端の、ヘッド面からの距離
  if (LP) {
    if (LP.tube) {
      lpCenter = true;
      lpAt = D / 2;
      tubeFrom = Math.max(0.02, Math.min(0.032, D / 2 - 0.012));
      barLen = D - 2 * tubeFrom;
    } else if (LP.centered) {
      const at = Math.min(lugAt, D / 2 - LP.top - 0.0015);
      lpCenter = lpForceCenter || (isSnare ? D < 0.17 : at < 0.035);
      lpAt = lpCenter ? D / 2 : at;
    } else if (LP.bar) {
      lpAt = Math.max(0.017, Math.min(longFrom, D / 2 - LP.len));
      barLen = D - 2 * (lpAt + LP.len - 0.002);
    } else {
      // 浅い胴では上下のラグを中央で背中合わせにする
      lpAt = Math.max(0.017, Math.min(isKick ? 0.064 : 0.036, D / 2 - LP.len - 0.0005));
    }
  }
  const addLug = (m: THREE.Matrix4) => {
    if (!LP) return;
    bag.add(partMaterial(LP.name, kit.hardware), partGeometry(LP.name), m.clone());
    if (LP.gasket) bag.add(partMaterial(LP.gasket), partGeometry(LP.gasket), m.clone());
    const nut = LP.nut;
    if (nut) bag.fine(() => bag.add(partMaterial(nut), partGeometry(nut), m.clone()));
  };
  // ラグの並びの位相。タムはタムマウント（ローカル +Z = 角度 -π/2、円周の 3/4）がラグとラグの真ん中に来るようにする。
  const frac = (x: number) => x - Math.floor(x);
  const phase = item.kind === 'tom' ? frac(0.75 * n - 0.5) : 0.5;
  const kickOff = isKick ? Math.PI / 2 : 0;
  for (let i = 0; i < n; i++) {
    // バスドラムは真下（床側）と真上にラグが来ないようにずらす
    const a = ((i + phase) / n) * Math.PI * 2 + kickOff;
    for (const sd of [1, -1] as const) {
      const y = (d: number) => (sd === 1 ? -d : -D + d); // ヘッド面からの距離 → y
      if (kickGlb) {
        // 原点 = ロッドの軸とヘッド面の交点、+Y = ヘッドから外へ
        const at = ringM(a, rodR, y(0)).multiply(sd === 1 ? new THREE.Matrix4() : flip);
        bag.add(partMaterial('kick_claw', kit.hardware), partGeometry('kick_claw'), at.clone());
        bag.fine(() => {
          bag.add(partMaterial('kick_bolt', kit.hardware), partGeometry('kick_bolt'), at.clone());
          bag.add(spec.clawPad === 'felt' ? felt : rubber, rbox(0.013, KICK_GLB.padT, 0.032, 0.0005),
            ringM(a, rodR + KICK_GLB.padX, y(-(KICK_GLB.hoopTop + KICK_GLB.padT / 2))));
        });
      } else if (isKick) {
        // フープに掛かるダイキャストのクロー。DW の部品は長さ 2-1/4"・幅 2"。当てはフェルトかゴム
        bag.add(metal, clawTop(), ringM(a, R + 0.0125, y(-0.0136)).multiply(sd === 1 ? new THREE.Matrix4() : flip));
        bag.add(metal, rbox(0.006, 0.012, 0.04, 0.002), ringM(a, R + 0.0035, y(-0.007)));
        bag.add(metal, rbox(0.009, 0.05, 0.02), ringM(a, R + 0.021, y(0.0105)));
        bag.fine(() => {
          // 当てはクローとフープの間に挟まり、縁が少し見える程度（大きいと黒い板に見える）
          bag.add(spec.clawPad === 'felt' ? felt : rubber, rbox(0.014, 0.0016, 0.044, 0.0006), ringM(a, R + 0.010, y(-0.0128)));
          // T 字のテンションロッド（手で回す取っ手）
          bag.add(metal, new THREE.CylinderGeometry(0.0036, 0.0036, 0.009, 4), ringM(a, rodR, y(-0.0225)));
          bag.add(metal, new THREE.CylinderGeometry(0.0032, 0.0032, 0.012, 10), ringM(a, rodR, y(-0.033)));
          const handle = new THREE.CylinderGeometry(0.0042, 0.0042, 0.05, 12);
          handle.rotateX(Math.PI / 2);
          bag.add(metal, handle, ringM(a, rodR, y(-0.04)));
          for (const e of [1, -1]) bag.add(metal, new THREE.SphereGeometry(0.0046, 12, 8).translate(0, 0, e * 0.025), ringM(a, rodR, y(-0.04)));
        });
      } else if (glb) {
        // M5 の四角頭ボルトとワッシャー（Blender の部品）。原点 = 下フランジ上面の座面、軸は胴の内側へ
        const seat = ringM(a, rodR, y(earHoop ? TRUE_HOOP_SEAT : SNARE_GLB.flangeTop)).multiply(sd === 1 ? new THREE.Matrix4() : flip);
        bag.fine(() => {
          bag.add(partMaterial('bolt', kit.hardware), partGeometry('bolt'), seat.clone());
          bag.add(partMaterial('washer', kit.hardware), partGeometry('washer'), seat.clone());
        });
      } else if (lugGlb) {
        // 原点 = ワッシャーの座面（コードの形のワッシャーの下面と同じ高さ）
        const seat = ringM(a, rodR, y(earHoop ? TRUE_HOOP_SEAT : washerD + 0.0007)).multiply(sd === 1 ? new THREE.Matrix4() : flip);
        bag.fine(() => {
          bag.add(partMaterial('bolt', kit.hardware), partGeometry('bolt'), seat.clone());
          bag.add(partMaterial('washer', kit.hardware), partGeometry('washer'), seat.clone());
        });
      } else {
        // ワッシャー + 四角頭のテンションボルト
        bag.fine(() => {
          bag.add(metal, new THREE.CylinderGeometry(0.0058, 0.0058, 0.0014, 14), ringM(a, rodR, y(washerD)));
          bag.add(metal, new THREE.CylinderGeometry(0.0036, 0.0036, 0.008, 4), ringM(a, rodR, y(washerD - 0.0047)));
        });
      }
      // ボルトの見えている部分: ワッシャーの下からラグの上端まで
      const rodEnd = LP?.tube ? tubeFrom + 0.005
        : LP ? lpAt - LP.top + 0.003
        : style === 'onePiece' ? longFrom + 0.002
        : style === 'bridge' ? footAt - 0.004
          : (centerLug ? D / 2 : lugAt) - (lugGlb ? SNARE_GLB.lugHeight : side1.h) / 2 + 0.002;
      // Blender のクローはロッドが通る筒の中からロッドが出る（ヘッド面より外）
      const rodStart = earHoop ? TRUE_HOOP_SEAT : glb ? SNARE_GLB.flangeTop : kickGlb ? -KICK_GLB.bossBottom - 0.002 : 0.014;
      if (lugGlb || (kickGlb && hasPart('thread_sample'))) {
        // ネジ山は焼き込んだ法線マップ（1 ピッチ = 1 枚）を長さ方向に繰り返して貼る
        const len = rodEnd - rodStart;
        bag.add(partMaterial('thread_sample', kit.hardware, len / SNARE_GLB.threadPitch), new THREE.CylinderGeometry(0.0025, 0.0025, len, 12, 1, true), ringM(a, rodR, y((rodStart + rodEnd) / 2)));
      } else if (rodEnd > rodStart) {
        bag.add(metal, new THREE.CylinderGeometry(0.0025, 0.0025, rodEnd - rodStart, 8), ringM(a, rodR, y((rodStart + rodEnd) / 2)));
      }
      if (LP) {
        if (!lpCenter) addLug(ringM(a, Rs, y(lpAt)).multiply(sd === 1 ? new THREE.Matrix4() : flip));
      } else if (separate && !centerLug && lugGlb) {
        const at = ringM(a, Rs, y(lugAt)).multiply(sd === 1 ? new THREE.Matrix4() : flip);
        bag.add(partMaterial('lug', kit.hardware), partGeometry('lug'), at.clone());
        bag.add(partMaterial('lug_gasket'), partGeometry('lug_gasket'), at.clone());
      } else if (separate && !centerLug) {
        bag.add(metal, side1.geo.clone(), ringM(a, Rs, y(lugAt)));
        bag.add(rubber, lugGasket(side1.gasket), ringM(a, Rs - 0.0002, y(lugAt)));
      }
      if (style === 'bridge' && !LP) {
        // 橋の足（胴との接点）と、ボルトを受ける端のナット
        bag.add(metal, rbox(0.0105, 0.012, 0.013, 0.0035), ringM(a, Rs + 0.0052, y(footAt)));
        bag.add(rubber, rbox(0.0012, 0.0135, 0.0145, 0.0005), ringM(a, Rs + 0.0001, y(footAt)));
        bag.add(metal, new THREE.CylinderGeometry(0.0052, 0.0052, 0.012, 14), ringM(a, rodR, y(footAt - 0.002)));
      }
    }
    if (LP) {
      if (lpCenter) addLug(ringM(a, Rs, -D / 2));
      if (LP.tube && barLen > 0) {
        bag.add(partMaterial(LP.tube, kit.hardware), partGeometry(LP.tube).scale(1, barLen, 1), ringM(a, Rs, -D / 2));
      }
      if (LP.bar && barLen > 0) {
        bag.add(partMaterial(LP.bar, kit.hardware), partGeometry(LP.bar).scale(1, barLen, 1), ringM(a, Rs, -D / 2));
      }
    } else if (centerLug && lugGlb) {
      bag.add(partMaterial('lug', kit.hardware), partGeometry('lug'), ringM(a, Rs, -D / 2));
      bag.add(partMaterial('lug_gasket'), partGeometry('lug_gasket'), ringM(a, Rs, -D / 2));
    } else if (centerLug) {
      bag.add(metal, side1.geo.clone(), ringM(a, Rs, -D / 2));
      bag.add(rubber, lugGasket(side1.gasket), ringM(a, Rs - 0.0002, -D / 2));
    }
    if (style === 'onePiece' && !LP) {
      bag.add(metal, longLug(isKick ? longLen : longLen), ringM(a, Rs, -D / 2));
      bag.add(rubber, lugGasket((longLen + 0.009) / 0.051), ringM(a, Rs - 0.0002, -D / 2));
    }
    if (style === 'bridge' && !LP) {
      // 足と足の間を渡る棒（胴から浮いている）
      const span = D - 2 * footAt + 0.004;
      bag.add(metal, new THREE.CylinderGeometry(0.0042, 0.0042, span, 12), ringM(a, rodR, -D / 2));
    }
  }

  // ── バッジ（中央がエアベント） ──
  // ラグとラグの間。タムはマウントの一つ隣、バスドラムは上面の一つ隣の隙間。
  const badgeFrac = item.kind === 'tom' ? 0.75 - 1 / n : isKick ? 0.75 - 1 / n : 1 - 1 / n;
  const badgeA = badgeFrac * Math.PI * 2;
  const badgeY = -D / 2;
  let badge: THREE.BufferGeometry;
  if (spec.badge === 'rect') {
    badge = rbox(0.0018, 0.026, 0.04, 0.0008);
  } else if (spec.badge === 'keystone') {
    const ks = new THREE.Shape();
    ks.moveTo(-0.019, 0.017);
    ks.lineTo(-0.008, 0.021);
    ks.lineTo(0.008, 0.021);
    ks.lineTo(0.019, 0.017);
    ks.lineTo(0.013, -0.02);
    ks.lineTo(-0.013, -0.02);
    ks.closePath();
    badge = new THREE.ExtrudeGeometry(ks, { depth: 0.0012, bevelEnabled: true, bevelSize: 0.0006, bevelThickness: 0.0004, bevelSegments: 1 });
    badge.rotateY(Math.PI / 2);
    badge.translate(-0.0006, 0, 0);
  } else {
    badge = new THREE.CylinderGeometry(0.015, 0.015, 0.0018, 32);
    badge.rotateZ(Math.PI / 2);
    if (spec.badge === 'oval') badge.scale(1, 1, 1.3);
    else badge.scale(1, 1.1, 1.1);
  }
  bag.add(badgeMaterial(), badge, ringM(badgeA, Rs + 0.0006, badgeY));
  bag.fine(() => {
    const grommet = new THREE.TorusGeometry(0.0042, 0.0014, 8, 20);
    grommet.rotateY(Math.PI / 2);
    bag.add(metal, grommet, ringM(badgeA, Rs + 0.0018, badgeY));
    bag.add(rubber, new THREE.CylinderGeometry(0.0034, 0.0034, 0.0006, 16).rotateZ(Math.PI / 2), ringM(badgeA, Rs + 0.0017, badgeY));
  });

  // ストレイナー（0°）とバットプレート（180°）。メーカーごとに Blender で作った部品（strainers.ts）。
  // 原点 = 胴の表面で、ひもが留め具の下から出る高さ。ひもは真下へ下りて、フープの壁の窓（スネアゲート）を通る
  const st = isSnare ? STRAINERS[makerOf(kit)] : undefined;
  const stGlb = !!st && hasPart(st.part) && hasPart(st.butt) && hasPart('coil_sample') && hasPart('snare_plate')
    && D >= st.clampAbove + st.height + 0.008;
  if (st && stGlb) {
    const clampY = -D + st.clampAbove;
    bag.add(partMaterial(st.part, kit.hardware), partGeometry(st.part), ringM(0, Rs, clampY));
    bag.add(partMaterial(st.butt, kit.hardware), partGeometry(st.butt), ringM(Math.PI, Rs, clampY));
    // 胴との間の黒いガスケット
    for (const [a, g] of [[0, st.gasket], [Math.PI, st.buttGasket]] as const) {
      bag.add(rubber, rbox(0.0024, g[1], g[0], 0.0008), ringM(a, Rs + 0.0007, clampY + g[2]));
    }
    // スナッピー: 細いコイルの線（本数はメーカーの公表値。コイルは焼き込んだ法線マップを繰り返す）と端板
    const px = R * 0.86;
    const wireLen = 2 * px - 0.012;
    const bandW = ((st.strands - 1) * 0.044) / 19;
    const coil = partMaterial('coil_sample', undefined, wireLen / SNARE_GLB.coilPitch);
    bag.fine(() => {
      for (let k = 0; k < st.strands; k++) {
        const z = (k / (st.strands - 1) - 0.5) * bandW;
        const wire = new THREE.CylinderGeometry(SNARE_GLB.coilRadius, SNARE_GLB.coilRadius, wireLen, 8, 1, true);
        wire.rotateZ(Math.PI / 2);
        wire.translate(0, -D - 0.0023, z); // 裏ヘッドにほぼ接する
        bag.add(coil, wire);
      }
    });
    const plateMat = partMaterial('snare_plate', st.brassPlate ? 'gold' : kit.hardware);
    const plateScale = Math.max(1, (bandW + 0.008) / 0.052);
    // ひもが窓を通る高さ（スネアゲートの窓の中ほど）
    const gate = spec.hoop === 'diecast' ? [DC_GATE_Y0, DC_GATE_Y1] : [GATE_Y0, GATE_Y1];
    const gateY = -D - (gate[0] + gate[1]) / 2;
    const strapMat = st.strap === 'clear' ? strapMaterial() : st.strap === 'black' ? rubber : cordMaterial();
    for (const s of [1, -1]) {
      const m = new THREE.Matrix4().makeTranslation(s * px, -D - 0.0038, 0);
      if (s < 0) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
      m.multiply(new THREE.Matrix4().makeScale(1, 1, plateScale));
      bag.add(plateMat, partGeometry('snare_plate'), m);
      // 留め具から真下へ → スネアゲートの窓を通って中へ → フープの内側を下りて → 端板へ
      const sx = Rs + (s > 0 ? st.strapX : st.buttStrapX);
      const pts = [v(s * sx, clampY, 0), v(s * sx, gateY, 0), v(s * (R + 0.0022), gateY, 0), v(s * (R + 0.0022), -D - 0.0047, 0), v(s * (px + 0.004), -D - 0.0047, 0)];
      for (let k = 0; k < pts.length - 1; k++) {
        if (st.strap === 'cord') {
          // YAMAHA は 2 本の細いコード
          for (const dz of [-0.004, 0.004]) {
            const p0 = pts[k].clone().setZ(dz), p1 = pts[k + 1].clone().setZ(dz);
            bag.add(strapMat, plank(p0, p1, 0.0014, 0.0014));
          }
        } else {
          bag.add(strapMat, plank(pts[k], pts[k + 1], 0.012, 0.0005));
        }
      }
    }
  } else if (isSnare) {
    // ストレイナー（レバーとノブ付き）/ バットプレート
    const sh = Math.min(0.06, D * 0.62);
    bag.add(metal, lugBody(1.15, sh / 0.05), ringM(0, Rs, -D / 2));
    bag.add(rubber, lugGasket(sh / 0.05), ringM(0, Rs - 0.0002, -D / 2));
    bag.add(metal, new THREE.CylinderGeometry(0.0055, 0.0055, 0.012, 14), ringM(0, Rs + 0.014, -D / 2 + sh / 2 + 0.006)); // 張り調整ノブ
    const lever = rbox(0.006, 0.034, 0.011);
    lever.rotateZ(-0.5);
    bag.add(metal, lever, ringM(0, Rs + 0.026, -D / 2 + 0.006));
    bag.add(metal, lugBody(0.8, Math.min(0.035, D * 0.36) / 0.05), ringM(Math.PI, Rs, -D * 0.66));
    // スナッピー: 細いコイルばねが 20 本並ぶ。両端はプレートに留まる
    const wireLen = R * 1.72 - 0.012;
    const wireMat = snareWireMaterial(wireLen);
    const strands = 20;
    bag.fine(() => {
      for (let k = 0; k < strands; k++) {
        const z = (k / (strands - 1) - 0.5) * 0.044;
        const wire = new THREE.CylinderGeometry(0.0007, 0.0007, wireLen, 6, 1, true);
        wire.rotateZ(Math.PI / 2);
        wire.translate(0, -D - 0.0023, z); // 裏ヘッドにほぼ接する
        bag.add(wireMat, wire);
      }
    });
    for (const s of [1, -1]) {
      const plate = rbox(0.014, 0.0016, 0.05, 0.0006);
      plate.translate(s * R * 0.86, -D - 0.0038, 0);
      bag.add(metal, plate);
    }
  }
  if (item.kind === 'tom') {
    // ブラケットの向き: バスドラムに載るタムはホルダーの方を向いたラグの間、ほかは奏者と反対側（ローカル +Z）
    const c = tomMountAngle(kit, item, n);
    const span = (Math.PI * 2) / n;
    const at = tomArmAttach(kit, R);
    // タムアームを差すブラケット（メモリーロック付き）と、アームが入る口
    const bracket = () => {
      bag.add(metal, rbox(0.026, 0.04, 0.03, 0.004), ringM(c, at.z - 0.013, at.y + 0.022));
      bag.add(metal, new THREE.CylinderGeometry(0.0125, 0.0125, 0.006, 20), ringM(c, at.z, at.y));
      bag.fine(() => {
        const wing = new THREE.CylinderGeometry(0.0032, 0.0032, 0.03, 8);
        wing.rotateX(Math.PI / 2);
        bag.add(metal, wing, ringM(c, at.z - 0.011, at.y + 0.034));
      });
    };
    if (spec.mount === 'band' && hasPart('tb12_chrome')) {
      // DW STM（サスペンション・タムマウント、DW 公式の写真を手本）: 打面のフープの下で、隣り合う 2 本のテンションボルトが
      // 黒いゴムの輪を通して貫く平たい弧の板。その中央から Collector's のブラケット（tb12、holder-parts.glb）を吊る
      const bandY = -0.026, t = 0.0026;
      const r0 = rodR - 0.0072, r1 = rodR + 0.0095;
      const a0 = c - span / 2 - 0.07, a1 = c + span / 2 + 0.07;
      const sh = new THREE.Shape();
      const N = 24;
      // ringM の角度 a の点は (r cos a, -r sin a)。形は (x, z) で描き、あとで水平に倒す
      for (let i = 0; i <= N; i++) {
        const a = a0 + ((a1 - a0) * i) / N;
        if (i === 0) sh.moveTo(r1 * Math.cos(a), -r1 * Math.sin(a));
        else sh.lineTo(r1 * Math.cos(a), -r1 * Math.sin(a));
      }
      for (let i = N; i >= 0; i--) {
        const a = a0 + ((a1 - a0) * i) / N;
        sh.lineTo(r0 * Math.cos(a), -r0 * Math.sin(a));
      }
      for (const e of [-1, 1]) {
        const a = c + (e * span) / 2;
        const hole = new THREE.Path();
        hole.absarc(rodR * Math.cos(a), -rodR * Math.sin(a), 0.0052, 0, Math.PI * 2, true);
        sh.holes.push(hole);
        // 穴の黒いゴムの輪（ボルトが金属に触れない）
        const ring = new THREE.TorusGeometry(0.0056, 0.0015, 8, 24);
        ring.rotateX(Math.PI / 2);
        bag.add(rubber, ring, ringM(a, rodR, bandY - t / 2));
      }
      const plate = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: true, bevelSize: 0.0006, bevelThickness: 0.0006, bevelSegments: 2, curveSegments: 12 });
      // 形の (x, y) → (x, z)、押し出し → -y
      plate.rotateX(Math.PI / 2);
      plate.translate(0, bandY, 0);
      bag.add(metal, plate);
      bag.add(partMaterial('tb12_chrome', kit.hardware), partGeometry('tb12_chrome'), ringM(c, at.z, at.y));
      for (const k of ['black', 'rubber']) if (hasPart(`tb12_${k}`)) bag.add(partMaterial(`tb12_${k}`), partGeometry(`tb12_${k}`), ringM(c, at.z, at.y));
    } else if (spec.mount === 'band') {
      // DW STM（サスペンション・タムマウント）: 胴に穴を開けず、打面側のテンションボルトの受けに留める帯。
      // その中央にタムアームを差す TB12 ブラケットが付く。帯の正確な形は資料で確かめられていない。
      const bandY = -0.028, bandR = rodR + 0.0065;
      // CylinderGeometry の角度 0 は +Z なので、開始角は c + π/2 - span/2
      const t0 = c + Math.PI / 2 - span / 2;
      for (const r of [bandR, bandR - 0.003]) {
        const band = new THREE.CylinderGeometry(r, r, 0.011, 32, 1, true, t0, span);
        band.translate(0, bandY, 0);
        bag.add(metal, band);
      }
      for (const e of [-1, 1]) bag.add(metal, rbox(0.014, 0.011, 0.013, 0.002), ringM(c + e * span / 2, rodR + 0.003, bandY));
      bracket();
    } else if (spec.mount === 'ring') {
      // 吊り下げ式（Pearl R2 Air・Gretsch GTS・Canopus DSS）: フープのすぐ下で、両脇のテンションボルトに
      // 留めた平たい腕から、ブラケットを吊る。腕の正確な形は資料で確かめられていない。
      const armY = -0.025;
      for (const e of [-1, 1]) {
        const ear = c + e * span / 2;
        bag.add(metal, rbox(0.013, 0.008, 0.014, 0.002), ringM(ear, rodR + 0.002, armY));
        if (spec.mountRubber) bag.add(rubber, new THREE.CylinderGeometry(0.0062, 0.0062, 0.005, 14), ringM(ear, rodR + 0.002, armY + 0.0065));
        const p = ringP(ear, rodR + 0.008, armY);
        const q = ringP(c + e * 0.012, at.z - 0.018, at.y + 0.034);
        bag.add(metal, segment(p, q, 0.0042, 12));
      }
      bracket();
    } else if (spec.mount === 'shell') {
      // 胴に直接付けるブラケット（YAMAHA Y.E.S.S.・SONOR T.A.R.・Ludwig Atlas）。
      // 接点を小さくする台座の上にブラケットが載る。台座の正確な形は資料で確かめられていない。
      const baseY = at.y + 0.022;
      bag.add(metal, rbox(0.006, 0.034, 0.024, 0.0025), ringM(c, Rs + 0.003, baseY));
      if (spec.mountRubber) bag.add(rubber, rbox(0.0016, 0.037, 0.027, 0.0006), ringM(c, Rs + 0.0002, baseY));
      bag.add(metal, rbox(0.012, 0.014, 0.014, 0.003), ringM(c, Rs + 0.011, baseY));
      bracket();
    } else {
      // フープに取り付けるマウント（TAMA Star-Cast）: 打面フープの耳 2 か所から、腕でブラケットを支える。
      // 腕の正確な形は資料で確かめられていない。
      for (const e of [-1, 1]) {
        const ear = c + e * span / 2;
        bag.add(metal, rbox(0.014, 0.012, 0.016, 0.003), ringM(ear, rodR + 0.006, -0.012));
        if (spec.mountRubber) bag.add(rubber, rbox(0.0015, 0.013, 0.017, 0.0005), ringM(ear, rodR - 0.0012, -0.012));
        const p = ringP(ear, rodR + 0.012, -0.014);
        const q = ringP(c + e * 0.012, at.z - 0.018, at.y + 0.034);
        bag.add(metal, segment(p, q, 0.0045, 12));
      }
      bracket();
    }
  }
  if (item.kind === 'floor' && !hasPart('ft_bracket_chrome')) {
    // 脚のブラケットは holder-parts.glb があればスタンドの側（src/build/holders.ts）で作る
    for (let k = 0; k < 3; k++) {
      const a = FLOOR_LEG_PHASE + (k * Math.PI * 2) / 3;
      bag.add(metal, lugBody(1.9, 1), ringM(a, Rs, -D * 0.45));
      bag.add(rubber, lugGasket(1), ringM(a, Rs - 0.0002, -D * 0.45));
      const wing = new THREE.CylinderGeometry(0.0032, 0.0032, 0.03, 8);
      wing.rotateX(Math.PI / 2);
      bag.add(metal, wing, ringM(a, Rs + 0.018, -D * 0.45));
    }
  }
  if (isKick) {
    // ビーターの当たる位置のインパクトパッチ
    const patch = new THREE.CircleGeometry(0.042, 40);
    patch.rotateX(-Math.PI / 2);
    patch.translate(0, 0.0024, Math.min(0, 0.42 - (R + 0.016)));
    bag.add(dotMaterial(), patch);
    // スパーのブラケット（左右の側面、中心より少し下）。DW の部品のネジ穴は横 2-1/2"・縦 1-3/4" 間隔
    for (const a of [Math.asin(0.25), Math.PI - Math.asin(0.25)]) {
      bag.add(metal, rbox(0.012, 0.078, 0.058, 0.005), ringM(a, Rs + 0.006, -D + 0.11));
      bag.add(rubber, rbox(0.0012, 0.082, 0.062, 0.0005), ringM(a, Rs + 0.0002, -D + 0.11));
      bag.add(metal, new THREE.CylinderGeometry(0.012, 0.012, 0.03, 20).rotateZ(Math.PI / 2), ringM(a, Rs + 0.022, -D + 0.11)); // スパーの受け
      bag.fine(() => {
        for (const [dy, dz] of [[-0.0318, -0.0222], [-0.0318, 0.0222], [0.0318, -0.0222], [0.0318, 0.0222]]) {
          bag.add(metal, new THREE.CylinderGeometry(0.0035, 0.0035, 0.002, 12).rotateZ(Math.PI / 2), ringM(a, Rs + 0.0125, -D + 0.11 + dy).multiply(new THREE.Matrix4().makeTranslation(0, 0, dz)));
        }
      });
    }
  }

  const body = new THREE.Group();
  bag.flush(body);
  return { body, R, D, Rs };
}

export const FLOOR_LEG_PHASE = Math.PI / 6;

