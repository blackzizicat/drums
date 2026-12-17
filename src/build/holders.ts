import * as THREE from 'three';
import type { Kit } from '../model';
import { Bag, ball, rod, v } from './geo';
import { clampJoint, memoryLock, tripod } from './hardware';
import { makerSpec } from './makers';
import { standMaterial } from './materials';
import { HOLDER_GLB as H, hasPart, partGeometry, partMaterial } from './parts';

// スネアスタンドのかご・バスドラムのタムホルダー・フロアタムの脚（DW 9000 シリーズの販売写真を手本）。
// 鋳物とゴムは Blender の部品（holder-parts.glb、blender/holder_dw.py）、長さがドラムで変わる棒はここで作る。
// 部品が読み込めていないときは false を返し、呼び出し側が従来の形を使う。

const RAD = Math.PI / 180;
const ARM_ANGLES = [30, 150, 270]; // かごの腕の向き（胴の角度。0° はスナッピーの留め具）
const TUBE_R = 0.0111; // 7/8" のパイプ
const L_ARM_R = 0.00635; // 1/2" の L アーム
const LEG_R = 0.0064; // フロアタムの脚（1/2"）

function addAll(bag: Bag, prefix: string, M: THREE.Matrix4) {
  for (const m of ['chrome', 'black', 'rubber']) {
    const name = `${prefix}_${m}`;
    if (hasPart(name)) bag.add(partMaterial(name), partGeometry(name), M);
  }
}

/** 直線を丸い角でつないだ管（a → 角 → … → b） */
function bentTube(pts: THREE.Vector3[], r: number, bend: number, radial = 14) {
  const path = new THREE.CurvePath<THREE.Vector3>();
  let cur = pts[0].clone();
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const din = p.clone().sub(pts[i - 1]);
    const dout = pts[i + 1].clone().sub(p);
    const rb = Math.min(bend, din.length() * 0.45, dout.length() * 0.45);
    const a = p.clone().addScaledVector(din.normalize(), -rb);
    const b = p.clone().addScaledVector(dout.normalize(), rb);
    path.add(new THREE.LineCurve3(cur, a));
    path.add(new THREE.QuadraticBezierCurve3(a, p.clone(), b));
    cur = b;
  }
  path.add(new THREE.LineCurve3(cur, pts[pts.length - 1].clone()));
  const len = path.getLength();
  return new THREE.TubeGeometry(path, Math.max(24, Math.round(len / 0.006)), r, radial, false);
}

/**
 * スネアスタンド。body = 胴の座標（Y = 胴の軸、打面が y=0、裏の打面が -D）、rootRot = 向きだけの回転。
 * かごの中心は裏の打面の下、ティルターは中心から奏者と反対側（胴の +Z）へずれ、そこからパイプが床へ下りる。
 */
export function snareStand(bag: Bag, kit: Kit, body: THREE.Matrix4, rootRot: THREE.Matrix4, R: number, D: number, yaw: number) {
  if (!hasPart('sb_hub_chrome') || !hasPart('sb_tilter_chrome') || !hasPart('sb_arm_chrome') || !hasPart('sb_tip_rubber')) return false;
  const chrome = standMaterial();
  const hubY = -D - 0.075;
  addAll(bag, 'sb_hub', body.clone().multiply(new THREE.Matrix4().makeTranslation(0, hubY, 0)));
  // フープの外の下の角（ゴムの受けの原点）
  const diecast = makerSpec(kit).hoop === 'diecast';
  const rh = R + (diecast ? 0.0118 : 0.0095);
  const cornerY = -D - (diecast ? 0.0068 : 0.008);
  for (const deg of ARM_ANGLES) {
    const a = deg * RAD;
    const c = Math.cos(a), s = Math.sin(a);
    const p = v(c * H.hubPivot, hubY, s * H.hubPivot);
    const q = v(c * (rh + H.tipPin[0]), cornerY + H.tipPin[1], s * (rh + H.tipPin[0]));
    const d = q.clone().sub(p);
    const x = d.clone().normalize();
    const z = v(-s, 0, c);
    const y = z.clone().cross(x);
    const arm = new THREE.Matrix4().makeBasis(x.multiplyScalar(d.length() / H.armL0), y, z).setPosition(p);
    addAll(bag, 'sb_arm', body.clone().multiply(arm));
    const tip = new THREE.Matrix4().makeRotationY(-a).multiply(new THREE.Matrix4().makeTranslation(rh, cornerY, 0));
    addAll(bag, 'sb_tip', body.clone().multiply(tip));
  }
  // ティルター（固定側は床に対して傾かない）
  const T = v(H.hubRing[0] + H.tilterX, hubY + H.hubRing[1], H.hubRing[2]).applyMatrix4(body);
  addAll(bag, 'sb_tilter', new THREE.Matrix4().makeTranslation(T.x, T.y, T.z).multiply(rootRot));
  // パイプと三脚: 下の太いパイプに上のパイプが差し込まれ、継ぎ目を蝶ボルトとメモリーロックで留める
  const top = T.y + H.tilterCollar + 0.004;
  const base = v(T.x, 0, T.z);
  const legHub = Math.max(0.1, Math.min(0.26, top - 0.06));
  tripod(bag, base, legHub, 0.27, yaw);
  if (top - legHub > 0.1) {
    const joint = legHub + Math.min(0.13, (top - legHub) * 0.5);
    bag.add(chrome, rod(v(base.x, 0.04, base.z), v(base.x, joint, base.z), 0.0135, 20));
    bag.add(chrome, rod(v(base.x, joint, base.z), v(base.x, top, base.z), TUBE_R, 20));
    clampJoint(bag, v(base.x, joint, base.z), 0.0135, yaw + Math.PI);
    memoryLock(bag, v(base.x, joint + 0.03, base.z), TUBE_R, yaw + Math.PI);
  } else {
    bag.add(chrome, rod(v(base.x, 0.04, base.z), v(base.x, top, base.z), TUBE_R, 20));
  }
  return true;
}

/**
 * バスドラムに載せるタムホルダー。kickX・kickZ・kr・kd = バスドラムの中心・半径・奥行き、cy = 中心の高さ、
 * attach = タムのブラケットの口（ワールド）、up = タムの胴の軸（ワールド、上向き）、out = タムの中心からブラケットへの水平方向。
 * 台はブラケットの少し外側の下（胴の上に載る範囲）に置き、パイプの上の玉の締め具から L アームの短い側が
 * タムの方へ出て、長い側がタムの軸に沿ってブラケットへ入る。
 */
export function tomHolder(bag: Bag, kickX: number, kickZ: number, kr: number, kd: number, cy: number,
  attach: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3) {
  if (!hasPart('th_base_chrome') || !hasPart('th_head_chrome')) return false;
  const chrome = standMaterial();
  const want = attach.clone().addScaledVector(out, 0.07);
  const lx = Math.max(-0.07, Math.min(0.07, want.x - kickX));
  const lz = Math.max(-kd / 2 + 0.06, Math.min(kd / 2 - 0.06, want.z - kickZ));
  const th = Math.asin(lx / kr);
  const col = v(Math.sin(th), Math.cos(th), 0); // パイプの軸（胴の表面に垂直）
  const basePos = v(kickX + kr * Math.sin(th), cy + kr * Math.cos(th), kickZ + lz);
  const tilt = new THREE.Matrix4().makeRotationZ(-th);
  addAll(bag, 'th_base', new THREE.Matrix4().makeTranslation(basePos.x, basePos.y, basePos.z).multiply(tilt));
  const b0 = basePos.clone().addScaledVector(col, H.thBaseTop);
  // 玉の高さ: L アームの長い側が 12cm ほどになる所（パイプは見えて 3〜25cm）
  const minH = -H.thHeadCollar + 0.014;
  const h = Math.max(minH, Math.min(0.32, (attach.y - 0.12 - b0.y) / col.y));
  const C = b0.clone().addScaledVector(col, h);
  bag.add(chrome, rod(b0.clone().addScaledVector(col, -0.004), C.clone().addScaledVector(col, H.thHeadCollar + 0.004), TUBE_R, 20));
  memoryLock(bag, b0.clone().addScaledVector(col, 0.022), TUBE_R, Math.PI / 2);
  // L アーム: 長い側 = タムの軸、短い側 = それに直交（L の角は 90°）
  const u = up.clone().normalize();
  const ll = Math.max(0.04, attach.clone().sub(C).dot(u));
  const B = attach.clone().addScaledVector(u, -ll);
  const sv = B.clone().sub(C);
  const sh = sv.lengthSq() > 1e-6 ? sv.clone().normalize() : v(1, 0, 0);
  const psi = Math.atan2(-sh.z, sh.x);
  addAll(bag, 'th_head', new THREE.Matrix4().makeTranslation(C.x, C.y, C.z).multiply(tilt).multiply(new THREE.Matrix4().makeRotationY(psi)));
  const start = C.clone().addScaledVector(sh, -0.012);
  const end = attach.clone().addScaledVector(u, 0.03);
  bag.add(chrome, bentTube([start, B, end], L_ARM_R, 0.022));
  return true;
}

/**
 * フロアタムの脚 1 本とブラケット。bracket = ブラケットを置く行列（胴の表面、+X = 外向き、Y = 胴の軸）、
 * p = 脚の軸がブラケットを通る点（ワールド）、out = 外向きの水平方向。
 * まっすぐな棒が床の近くで外へ折れ、もう一度まっすぐ下へ折れてゴムの先に入る（DW の脚の形）。
 */
export function floorLeg(bag: Bag, bracket: THREE.Matrix4, p: THREE.Vector3, out: THREE.Vector3) {
  if (!hasPart('ft_tip_rubber') || !hasPart('ft_bracket_chrome')) return false;
  const chrome = standMaterial();
  addAll(bag, 'ft_bracket', bracket);
  const top = v(p.x, p.y + 0.085, p.z);
  const k1y = Math.min(0.125, p.y - 0.06);
  const k1 = v(p.x, k1y, p.z);
  const k2 = v(p.x + out.x * 0.05, k1y - 0.055, p.z + out.z * 0.05);
  const f = v(k2.x, H.ftTipTop - 0.004, k2.z);
  bag.add(chrome, bentTube([top, k1, k2, f], LEG_R, 0.022, 16));
  bag.add(chrome, ball(top, LEG_R, 0.6));
  addAll(bag, 'ft_tip', new THREE.Matrix4().makeTranslation(f.x, 0, f.z));
  if (hasPart('ft_lock_chrome')) {
    const psi = Math.atan2(-out.z, out.x);
    const y = p.y - H.ftBracketHalf - 0.0075;
    addAll(bag, 'ft_lock', new THREE.Matrix4().makeTranslation(p.x, y, p.z).multiply(new THREE.Matrix4().makeRotationY(psi)));
  }
  return true;
}
