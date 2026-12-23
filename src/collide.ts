import * as THREE from 'three';
import { cymbalHeight } from './build/cymbal';
import { kickMountFor, standFoot, tomStandFoot } from './kitView';
import { INCH, THRONE, itemTitle, type Kit, type KitItem } from './model';

// パーツ同士の重なり判定。
// 各パーツを「円柱の集まり」で近似する（胴・シンバルの円盤・スタンドの支柱・ブーム）。
// 三脚の脚どうしは実際のセッティングでも交差させるので、判定に含めない。

const RAD = Math.PI / 180;

interface Cyl {
  a: THREE.Vector3; // 軸の始点
  axis: THREE.Vector3; // 単位ベクトル
  len: number;
  r: number;
  samples: THREE.Vector3[]; // 表面と軸上の代表点
}

function cylinder(a: THREE.Vector3, b: THREE.Vector3, r: number): Cyl {
  const axis = b.clone().sub(a);
  const len = Math.max(axis.length(), 1e-4);
  axis.divideScalar(len);
  const samples: THREE.Vector3[] = [];
  const n = Math.max(2, Math.ceil(len / 0.04));
  for (let i = 0; i <= n; i++) samples.push(a.clone().addScaledVector(axis, (len * i) / n));
  if (r > 0.03) {
    const u = new THREE.Vector3(1, 0, 0);
    if (Math.abs(axis.x) > 0.9) u.set(0, 0, 1);
    u.cross(axis).normalize();
    const w = new THREE.Vector3().crossVectors(axis, u);
    for (const t of len < 0.08 ? [0, 1] : [0, 0.5, 1]) {
      for (const rr of [r, r * 0.55]) {
        for (let k = 0; k < 20; k++) {
          const ang = (k / 20) * Math.PI * 2;
          samples.push(a.clone().addScaledVector(axis, len * t).addScaledVector(u, Math.cos(ang) * rr).addScaledVector(w, Math.sin(ang) * rr));
        }
      }
    }
  }
  return { a, axis, len, r, samples };
}

const tmp = new THREE.Vector3();
function inside(p: THREE.Vector3, c: Cyl) {
  tmp.subVectors(p, c.a);
  const t = tmp.dot(c.axis);
  if (t < 0 || t > c.len) return false;
  const radial = Math.sqrt(Math.max(0, tmp.lengthSq() - t * t));
  return radial < c.r - 0.004; // 軽く触れる程度は許す
}

function hit(a: Cyl[], b: Cyl[]) {
  for (const ca of a) {
    for (const cb of b) {
      if (ca.samples.some((p) => inside(p, cb)) || cb.samples.some((p) => inside(p, ca))) return true;
    }
  }
  return false;
}

/** ブームスタンドの支柱とブーム */
function boomColliders(attach: THREE.Vector3, base = standFoot(attach, 0.3)): Cyl[] {
  const top = new THREE.Vector3(base.x, Math.max(0.4, attach.y - 0.12), base.z);
  return [cylinder(new THREE.Vector3(base.x, 0.05, base.z), top, 0.013), cylinder(top, attach, 0.008)];
}

function collidersOf(item: KitItem, kit: Kit): Cyl[] {
  const root = new THREE.Matrix4().makeTranslation(item.x, 0, item.z).multiply(new THREE.Matrix4().makeRotationY(item.yaw * RAD));
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  if (item.type === 'cymbal') {
    const R = (item.diameter * INCH) / 2;
    const h = cymbalHeight(item.kind, item.diameter);
    if (item.kind === 'hihat') {
      return [
        cylinder(v(item.x, item.height + 0.01, item.z), v(item.x, item.height - 2 * h - 0.02, item.z), R),
        cylinder(v(item.x, 0.1, item.z), v(item.x, item.height + 0.12, item.z), 0.013),
      ];
    }
    const body = root.clone().multiply(new THREE.Matrix4().makeTranslation(0, item.height, 0)).multiply(new THREE.Matrix4().makeRotationX(-item.tilt * RAD));
    return [cylinder(v(0, 0.006, 0).applyMatrix4(body), v(0, -h - 0.006, 0).applyMatrix4(body), R), ...boomColliders(v(0, -0.04, 0).applyMatrix4(body))];
  }

  const R = (item.diameter * INCH) / 2;
  const D = item.depth * INCH;
  if (item.kind === 'kick') {
    const cy = R + 0.016;
    return [cylinder(v(0, cy, -D / 2 - 0.014).applyMatrix4(root), v(0, cy, D / 2 + 0.014).applyMatrix4(root), R + 0.016)];
  }
  const body = root.clone().multiply(new THREE.Matrix4().makeTranslation(0, item.height, 0)).multiply(new THREE.Matrix4().makeRotationX(-item.tilt * RAD));
  const top = v(0, 0.012, 0).applyMatrix4(body);
  const bottom = v(0, -D - 0.012, 0).applyMatrix4(body);
  const out = [cylinder(top, bottom, R + 0.016)];
  if (item.kind === 'snare') {
    const hub = v(0, -D - 0.09, 0).applyMatrix4(body);
    out.push(cylinder(hub, v(hub.x, 0.05, hub.z), 0.013));
  } else if (item.kind === 'floor') {
    out.push(cylinder(bottom, v(bottom.x, 0.02, bottom.z), R + 0.03)); // 脚の内側
  } else if (!kickMountFor(kit, item)) {
    const at = v(0, -D / 2, R + 0.03).applyMatrix4(body);
    out.push(...boomColliders(at, tomStandFoot(kit, item, at)));
  }
  return out;
}

const throne = [cylinder(new THREE.Vector3(THRONE.x, 0.08, THRONE.z), new THREE.Vector3(THRONE.x, 0.55, THRONE.z), 0.18)];

/** id のパーツと重なっているものの名前（なければ空配列） */
export function findOverlaps(kit: Kit, id: string): string[] {
  const item = kit.items.find((i) => i.id === id);
  if (!item) return [];
  const mine = collidersOf(item, kit);
  const out: string[] = [];
  for (const other of kit.items) {
    if (other.id !== id && hit(mine, collidersOf(other, kit))) out.push(itemTitle(other));
  }
  if (hit(mine, throne)) out.push('イス');
  return out;
}

/** キット全体で重なっている組があるか（プリセットの検証用） */
export function anyOverlap(kit: Kit) {
  return kit.items.flatMap((i) => findOverlaps(kit, i.id).map((o) => `${itemTitle(i)} × ${o}`));
}
