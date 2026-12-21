import * as THREE from 'three';
import type { Kit } from '../model';
import { Bag, ball, rod, v } from './geo';
import { clampJoint, memoryLock, tripod } from './hardware';
import { TRUE_HOOP_TOP } from './drum';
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
  const trueHoop = !diecast && !!makerSpec(kit).trueHoop && hasPart('hoop_ear');
  const cornerY = -D - (diecast ? 0.0068 : trueHoop ? TRUE_HOOP_TOP : 0.008);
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

/** バスドラムに載せるタムの L アームの差し口（ワールド）と、タムの胴の軸（上向き） */
export interface MountedTom {
  attach: THREE.Vector3;
  up: THREE.Vector3;
}

/**
 * バスドラムに載せるダブルタムホルダー（DW 9900BD の販売写真を手本）。kickX・kickZ・kr・kd = バスドラムの中心・半径・奥行き、
 * cy = 中心の高さ、toms = 載せるタム（2 つまで。x の小さい方が左の玉）。
 * 胴の上の溝形のレールに柱が 1 本立ち、パイプの上の締め具の左右の玉から L アームの短い側が横へ出て、
 * 長い側がタムの軸に沿ってブラケットへ入る。
 */
export function kickTomHolder(bag: Bag, kickX: number, kickZ: number, kr: number, kd: number, cy: number, toms: MountedTom[]) {
  if (!hasPart('th_base_chrome') || !hasPart('th_head_chrome') || toms.length === 0) return false;
  const chrome = standMaterial();
  // 柱の位置: ブラケットの奥行きの平均の近く。レールが胴の上（フープの内側）に収まる範囲
  const meanZ = toms.reduce((t, m) => t + m.attach.z, 0) / toms.length;
  const zMin = kickZ - kd / 2 + 0.03 + H.thTrack[1];
  const zMax = kickZ + kd / 2 - 0.03 + H.thTrack[0];
  const bz = zMin < zMax ? Math.max(zMin, Math.min(zMax, meanZ)) : kickZ;
  const top = cy + kr;
  addAll(bag, 'th_base', new THREE.Matrix4().makeTranslation(kickX, top, bz));
  // 上の締め具の高さ: 一番低いブラケットより 13cm ほど下。柱の上に最低 2cm のパイプ
  const lowest = Math.min(...toms.map((m) => m.attach.y));
  const hy = Math.max(top + H.thBaseTop + 0.02 - H.thHeadCollar, Math.min(top + 0.45, lowest - 0.13));
  const head = v(kickX, hy, bz);
  addAll(bag, 'th_head', new THREE.Matrix4().makeTranslation(head.x, head.y, head.z));
  bag.add(chrome, rod(v(kickX, top + H.thBaseTop - 0.004, bz), v(kickX, hy + H.thHeadCollar + 0.004, bz), TUBE_R, 20));
  memoryLock(bag, v(kickX, top + H.thBaseTop + 0.01, bz), TUBE_R, Math.PI / 2);
  const sorted = toms.slice().sort((a, b) => a.attach.x - b.attach.x);
  sorted.forEach((m, i) => {
    const side = sorted.length === 1 ? (m.attach.x >= kickX ? 1 : -1) : i === 0 ? -1 : 1;
    const C = head.clone().add(v(side * H.thHeadBallX, 0, 0));
    const u = m.up.clone().normalize();
    const ll = Math.max(0.06, m.attach.clone().sub(C).dot(u));
    const B = m.attach.clone().addScaledVector(u, -ll);
    const sv = B.clone().sub(C);
    const sh = sv.lengthSq() > 1e-6 ? sv.clone().normalize() : v(side, 0, 0);
    const tip = m.attach.clone().addScaledVector(u, 0.03);
    const fluteEnd = tip.clone().addScaledVector(u, -H.thFlute + 0.002);
    const end = fluteEnd.clone().sub(B).dot(u) > 0.03 ? fluteEnd : tip;
    bag.add(chrome, bentTube([C.clone().addScaledVector(sh, -0.008), B, end], L_ARM_R, 0.02));
    if (hasPart('th_flute_chrome')) {
      const q = new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), u);
      addAll(bag, 'th_flute', new THREE.Matrix4().compose(tip, q, v(1, 1, 1)));
      // ブラケットの口のすぐ下のメモリーロック（脚のものと同じ 1/2" 用）
      if (hasPart('ft_lock_chrome')) addAll(bag, 'ft_lock', new THREE.Matrix4().compose(m.attach.clone().addScaledVector(u, -0.0075), q, v(1, 1, 1)));
    }
  });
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
