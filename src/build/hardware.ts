import * as THREE from 'three';
import { THRONE } from '../model';
import { Bag, ball, cyl, plank, rod, v } from './geo';
import { leatherMaterial, rubberMaterial, standMaterial } from './materials';
import { hasPart, partGeometry, partMaterial } from './parts';

// Blender の部品（stand-parts.glb、blender/stand_dw.py）。寸法の基準はパイプの半径 12mm
const STAND_T = 0.012;
/** 三脚の種類: [脚の付け根の高さ, 床での脚先の半径, 下の支えの輪の高さ]。stand_dw.py の TRIPODS と同じ。脚の長さは種類ごとに決まっている。
 *  ハイハットは支柱の下にペダルの台座があるので、支えの輪をその上に置く */
const TRIPODS: Record<string, [number, number, number?]> = { cymbal: [0.34, 0.3], hihat: [0.4, 0.26, 0.19], snare: [0.26, 0.27], throne: [0.27, 0.28] };
function BRACE_LOWER(hubY: number, spread: number) {
  for (const [h, s, low] of Object.values(TRIPODS)) if (low !== undefined && Math.abs(h - hubY) < 1e-6 && Math.abs(s - spread) < 1e-6) return low;
  return Math.max(0.05, hubY * 0.3);
}

function tripodKind(hubY: number, spread: number) {
  for (const [k, [h, s]] of Object.entries(TRIPODS)) {
    if (Math.abs(h - hubY) < 1e-6 && Math.abs(s - spread) < 1e-6 && hasPart('legs_' + k)) return k;
  }
  return null;
}

/** 部品を p に置き、ローカル +X をワールドの角度 dir（(cos, 0, sin) の向き）へ回す */
function standM(p: THREE.Vector3, dir: number, scale = 1) {
  return new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
    .multiply(new THREE.Matrix4().makeRotationY(-dir))
    .multiply(new THREE.Matrix4().makeScale(scale, scale, scale));
}

function addPart(bag: Bag, name: string, M: THREE.Matrix4) {
  bag.add(partMaterial(name), partGeometry(name), M);
}

// スタンド類はすべてワールド座標で組み立てる（床は y=0）。

/** 締め付け部（カラー + 蝶ボルト）。dir はボルトの出る水平方向（ラジアン）。 */
export function clampJoint(bag: Bag, p: THREE.Vector3, tubeR: number, dir: number) {
  if (hasPart('stand_clamp')) {
    addPart(bag, 'stand_clamp', standM(p, dir, tubeR / STAND_T));
    return;
  }
  const chrome = standMaterial();
  const dx = Math.cos(dir), dz = Math.sin(dir);
  bag.add(chrome, cyl(p, tubeR + 0.0055, 0.03));
  const tip = v(p.x + dx * (tubeR + 0.03), p.y, p.z + dz * (tubeR + 0.03));
  bag.fine(() => {
    bag.add(chrome, rod(v(p.x + dx * tubeR, p.y, p.z + dz * tubeR), tip, 0.0032, 8));
    // 蝶ナットの羽
    bag.add(chrome, plank(v(tip.x, tip.y - 0.013, tip.z), v(tip.x, tip.y + 0.013, tip.z), 0.004, 0.012).applyMatrix4(
      new THREE.Matrix4().makeTranslation(tip.x, tip.y, tip.z).multiply(new THREE.Matrix4().makeRotationY(-dir)).multiply(new THREE.Matrix4().makeTranslation(-tip.x, -tip.y, -tip.z)),
    ));
  });
}

/**
 * メモリーロック: 高さを覚えておくためにパイプへ締める小さなリング。
 * 割り（スリット）の両側の耳と、それを締める小ボルトの頭が付く。
 */
export function memoryLock(bag: Bag, p: THREE.Vector3, tubeR: number, dir: number) {
  if (hasPart('stand_memlock')) {
    addPart(bag, 'stand_memlock', standM(p, dir, tubeR / STAND_T));
    return;
  }
  const chrome = standMaterial();
  const dx = Math.cos(dir), dz = Math.sin(dir);
  bag.add(chrome, cyl(p, tubeR + 0.0045, 0.012, 24));
  bag.fine(() => {
    const ear = (s: number) => {
      const tx = -dz * s * 0.0035, tz = dx * s * 0.0035; // スリットの左右
      const c = v(p.x + dx * (tubeR + 0.007) + tx, p.y, p.z + dz * (tubeR + 0.007) + tz);
      bag.add(chrome, plank(v(c.x - dx * 0.004, c.y, c.z - dz * 0.004), v(c.x + dx * 0.004, c.y, c.z + dz * 0.004), 0.003, 0.011));
    };
    ear(1);
    ear(-1);
    // 小ボルト（スリットをまたいで締める）。頭は六角。
    const a = v(p.x + dx * (tubeR + 0.008) - dz * 0.006, p.y, p.z + dz * (tubeR + 0.008) + dx * 0.006);
    const b = v(p.x + dx * (tubeR + 0.008) + dz * 0.008, p.y, p.z + dz * (tubeR + 0.008) - dx * 0.008);
    bag.add(chrome, rod(a, b, 0.0018, 6));
    bag.add(chrome, rod(b, v(b.x + dz * 0.003, b.y, b.z - dx * 0.003), 0.0033, 6));
  });
}

/** ダブルレッグの三脚 */
export function tripod(bag: Bag, base: THREE.Vector3, hubY: number, spread: number, phase = 0) {
  const kind = tripodKind(hubY, spread);
  if (kind && hasPart('tripod_hub') && hasPart('tripod_brace')) {
    // 脚の付け根（蝶ボルト付き）・下の支えの輪・脚・ゴム足は Blender の部品。脚の向きは phase から 120° おき
    addPart(bag, 'tripod_hub', standM(v(base.x, hubY, base.z), phase));
    addPart(bag, 'tripod_brace', standM(v(base.x, BRACE_LOWER(hubY, spread), base.z), phase));
    addPart(bag, 'legs_' + kind, standM(v(base.x, 0, base.z), phase));
    addPart(bag, 'feet_' + kind, standM(v(base.x, 0, base.z), phase));
    memoryLock(bag, v(base.x, hubY + 0.03, base.z), 0.012, phase + Math.PI / 3);
    return;
  }
  const chrome = standMaterial();
  const rubber = rubberMaterial();
  const hub = v(base.x, hubY, base.z);
  const lower = v(base.x, BRACE_LOWER(hubY, spread), base.z);
  for (let k = 0; k < 3; k++) {
    const a = phase + (k * Math.PI * 2) / 3;
    const foot = v(base.x + Math.cos(a) * spread, 0.016, base.z + Math.sin(a) * spread);
    const side = v(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.0075); // 脚の左右
    for (const s of [1, -1]) {
      const off = side.clone().multiplyScalar(s);
      bag.add(chrome, rod(hub.clone().add(off), foot.clone().add(off), 0.0036, 8));
      bag.add(chrome, rod(lower.clone().add(off), hub.clone().lerp(foot, 0.55).add(off), 0.003, 8));
    }
    // 脚先のゴム足
    const boot = new THREE.CapsuleGeometry(0.014, 0.022, 4, 10);
    boot.rotateZ(Math.PI / 2);
    boot.rotateY(-a);
    boot.translate(foot.x, 0.014, foot.z);
    bag.add(rubber, boot);
  }
  clampJoint(bag, hub, 0.012, phase + Math.PI / 3);
  memoryLock(bag, v(hub.x, hub.y + 0.03, hub.z), 0.012, phase + Math.PI / 3);
  bag.add(chrome, cyl(lower, 0.017, 0.028));
}

/** ブームスタンド: base に三脚を立て、attach までブームを伸ばす */
export function boomStand(bag: Bag, base: THREE.Vector3, attach: THREE.Vector3, phase = 0) {
  const chrome = standMaterial();
  const topY = Math.max(0.4, attach.y - 0.12);
  const hubY = Math.min(0.34, topY - 0.08);
  tripod(bag, base, hubY, 0.3, phase);
  const midY = Math.min(topY, Math.max(hubY + 0.1, topY * 0.6));
  bag.add(chrome, rod(v(base.x, 0.05, base.z), v(base.x, midY, base.z), 0.012, 20));
  bag.add(chrome, rod(v(base.x, midY - 0.02, base.z), v(base.x, topY, base.z), 0.009, 20));
  clampJoint(bag, v(base.x, midY, base.z), 0.012, phase + Math.PI);
  memoryLock(bag, v(base.x, midY + 0.032, base.z), 0.009, phase + Math.PI);
  const top = v(base.x, topY, base.z);
  // ブームの支点（ギア式ティルター）: ブームと直交する水平軸の円盤
  const horiz = v(attach.x - top.x, 0, attach.z - top.z);
  const dir = Math.atan2(horiz.z, horiz.x);
  const axis = v(-Math.sin(dir), 0, Math.cos(dir));
  if (hasPart('stand_tilter')) {
    // Blender のギア: 回転の軸がローカル +X。パイプを受ける筒（ローカル x = -6.8mm）がパイプの真上に来るようずらす
    const ax = Math.atan2(axis.z, axis.x);
    addPart(bag, 'stand_tilter', standM(top.clone().addScaledVector(axis, 0.0068), ax));
  } else {
    bag.add(chrome, rod(top.clone().addScaledVector(axis, -0.013), top.clone().addScaledVector(axis, 0.013), 0.021, 24));
    bag.add(chrome, rod(top.clone().addScaledVector(axis, 0.013), top.clone().addScaledVector(axis, 0.04), 0.0035, 8));
    bag.add(chrome, ball(top.clone().addScaledVector(axis, 0.043), 0.008));
  }
  // ブームは支点の反対側にも少し伸ばす
  const back = top.clone().add(top.clone().sub(attach).normalize().multiplyScalar(0.1));
  bag.add(chrome, rod(back, attach, 0.006));
  bag.add(rubberMaterial(), ball(back, 0.0075));
  bag.add(chrome, ball(attach, 0.011));
}

/**
 * ペダル。M のローカル座標: 原点=つま先側の支柱位置(床)、-Z=奏者（かかと）方向。
 * kick=true でビーターとフレームを付ける。
 */
/** ハイハットのペダル（支柱の真下が原点、-Z が奏者側）。
 *  支柱の下端の台座（中にばね）・台座から床へ降りる左右の枠・床の底板・踏み板・つま先から台座へ真っすぐ上がるチェーン */
const HIHAT_BASE_Y = 0.165;
/** ハイハットの支柱の下端の高さ（Blender のペダルがあるときはその受け口の上端） */
export function hihatBaseY() {
  return hasPart('hihat_pedal_alu') ? PEDAL_GLB.hihatTubeY : HIHAT_BASE_Y;
}
function hihatPedal(local: Bag, chrome: THREE.Material, rubber: THREE.Material) {
  const heel = v(0, 0.024, -0.31);
  const toe = v(0, 0.07, -0.012);
  // 床の底板とゴム
  local.add(chrome, plank(v(0, 0.007, -0.385), v(0, 0.007, -0.01), 0.1, 0.006));
  local.add(rubber, new THREE.BoxGeometry(0.104, 0.004, 0.38).translate(0, 0.002, -0.2));
  // かかとの受け（蝶番）と踏み板
  local.add(chrome, plank(v(0, 0.014, -0.38), v(0, 0.018, heel.z), 0.09, 0.012));
  local.add(chrome, rod(v(-0.047, heel.y, heel.z), v(0.047, heel.y, heel.z), 0.006, 16));
  local.add(chrome, plank(heel, toe, 0.086, 0.008));
  // 支柱の下端の台座（ばね入りの筒）と、上下の縁
  local.add(chrome, cyl(v(0, 0.135, 0), 0.024, 0.06));
  local.add(chrome, cyl(v(0, 0.104, 0), 0.028, 0.008));
  local.add(chrome, cyl(v(0, HIHAT_BASE_Y - 0.004, 0), 0.027, 0.008));
  // 台座から底板の前寄りへ降りる左右の枠と、底板側の受け
  for (const s of [1, -1]) {
    local.add(chrome, rod(v(s * 0.024, 0.11, 0), v(s * 0.05, 0.012, -0.04), 0.0065, 16));
    local.add(chrome, new THREE.BoxGeometry(0.014, 0.012, 0.03).translate(s * 0.05, 0.014, -0.04));
  }
  // つま先の留め金とチェーン（真っすぐ上へ）
  local.add(chrome, new THREE.BoxGeometry(0.03, 0.012, 0.018).translate(0, toe.y + 0.006, toe.z + 0.004));
  local.add(chrome, rod(v(0, toe.y + 0.012, -0.004), v(0, 0.1, -0.004), 0.003, 8));
}

const PEDAL_MATS = ['chrome', 'alu', 'black', 'rubber', 'felt'];
/** blender/pedal_dw.py と同じ値: ビーターの軸を留める部品の高さと、支柱の位置（奏者側が -Z） */
export const PEDAL_GLB = { hubY: 0.202, postZ: -0.03, hihatTubeY: 0.19 };

function addPedalParts(bag: Bag, prefix: string, M: THREE.Matrix4) {
  for (const m of PEDAL_MATS) if (hasPart(`${prefix}_${m}`)) addPart(bag, `${prefix}_${m}`, M);
}

export function pedal(bag: Bag, M: THREE.Matrix4, opts: { kick: boolean; beaterY?: number }) {
  // Blender で作ったペダル（DW 9000 / 9500 を参考）。読み込めなかったときは下のコードの形を使う
  if (opts.kick && hasPart('kick_pedal_alu') && hasPart('kick_beater_felt')) {
    addPedalParts(bag, 'kick_pedal', M);
    const by = opts.beaterY ?? 0.4;
    bag.add(standMaterial(), rod(v(0, PEDAL_GLB.hubY, PEDAL_GLB.postZ), v(0, by - 0.02, PEDAL_GLB.postZ), 0.0035, 12), M);
    addPedalParts(bag, 'kick_beater', M.clone().multiply(new THREE.Matrix4().makeTranslation(0, by, PEDAL_GLB.postZ)));
    return;
  }
  if (!opts.kick && hasPart('hihat_pedal_alu')) {
    addPedalParts(bag, 'hihat_pedal', M);
    return;
  }
  const chrome = standMaterial();
  const rubber = rubberMaterial();
  const local = new Bag();
  if (!opts.kick) {
    hihatPedal(local, chrome, rubber);
    const g = new THREE.Group();
    local.flush(g);
    for (const child of g.children as THREE.Mesh[]) bag.add(child.material as THREE.Material, child.geometry, M);
    return;
  }
  const len = 0.27;
  const toe = v(0, 0.075, -0.04);
  const heel = v(0, 0.02, -0.04 - len);
  local.add(chrome, plank(heel, toe, 0.085, 0.008));
  local.add(chrome, plank(v(0, 0.012, heel.z - 0.065), v(0, 0.02, heel.z), 0.085, 0.012));
  local.add(rubber, new THREE.BoxGeometry(0.1, 0.005, len + 0.14).translate(0, 0.0035, -0.04 - len / 2 - 0.02));
  {
    const axleY = 0.21;
    for (const s of [1, -1]) local.add(chrome, rod(v(s * 0.055, 0.005, -0.03), v(s * 0.055, axleY, -0.03), 0.007));
    local.add(chrome, rod(v(-0.06, axleY, -0.03), v(0.06, axleY, -0.03), 0.006));
    local.add(chrome, cyl(v(0, axleY, -0.03), 0.02, 0.016).rotateZ(0));
    local.add(chrome, rod(toe, v(0, axleY - 0.01, -0.045), 0.004, 8)); // チェーン
    const by = opts.beaterY ?? 0.4;
    const tip = v(0, by, -0.022);
    local.add(chrome, rod(v(0, axleY, -0.03), v(0, by + 0.01, -0.03), 0.0035, 8));
    const felt = new THREE.CylinderGeometry(0.026, 0.026, 0.034, 20);
    felt.rotateX(Math.PI / 2);
    felt.translate(tip.x, tip.y, tip.z);
    local.add(leatherMaterial(), felt);
  }
  const g = new THREE.Group();
  local.flush(g);
  for (const child of g.children as THREE.Mesh[]) bag.add(child.material as THREE.Material, child.geometry, M);
}

/** ドラムスローン（固定の飾り） */
export function buildThrone() {
  const bag = new Bag();
  const chrome = standMaterial();
  const base = v(THRONE.x, 0, THRONE.z);
  const seatY = 0.5;
  tripod(bag, base, 0.27, 0.28, Math.PI / 2);
  bag.add(chrome, rod(v(base.x, 0.06, base.z), v(base.x, seatY - 0.05, base.z), 0.014, 16));
  const cushion = new THREE.LatheGeometry(
    [[0, -0.04], [0.15, -0.04], [0.172, -0.028], [0.178, 0], [0.17, 0.028], [0.14, 0.04], [0, 0.043]].map(([r, y]) => new THREE.Vector2(r, y)),
    48,
  );
  cushion.translate(base.x, seatY, base.z);
  bag.add(leatherMaterial(), cushion);
  const g = new THREE.Group();
  bag.flush(g);
  return g;
}
