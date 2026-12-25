import * as THREE from 'three';
import { INCH, THRONE, type DrumItem, type Kit, type KitItem } from './model';
import { buildCymbalBody, cymbalHeight } from './build/cymbal';
import { FLOOR_LEG_PHASE, buildDrumBody, lugCount } from './build/drum';
import { tomArmAttach } from './build/makers';
import { kickMountFor, kickToms, tomMountAngle } from './build/mount';

import { Bag, ball, cyl, disposeTree, ringM, rod, v } from './build/geo';
import { HOLDER_GLB } from './build/parts';
import { boomStand, clampJoint, memoryLock, hihatBaseY, pedal, tripod } from './build/hardware';
import { floorLeg, kickTomHolder, snareStand, type MountedTom } from './build/holders';
import { hasPart } from './build/parts';
import { rubberMaterial, standMaterial } from './build/materials';

const RAD = Math.PI / 180;
const KICK_LIFT = 0.016;

interface Node {
  root: THREE.Group; // 床上の位置 + 向き
  tilt: THREE.Group; // 高さ + 傾き。この中が本体
  stand: THREE.Group; // スタンド類（ワールド座標）
  fine: THREE.Mesh[]; // ネジ・ナットなどの小物（遠くでは隠す）
}

// 小物を出す距離（m）。行き来でちらつかないよう、出す距離と隠す距離をずらす
const FINE_SHOW = 2.4;
const FINE_HIDE = 2.7;
const _c = new THREE.Vector3();

/** Kit データ → 3D オブジェクト。パーツ単位で作り直せる。 */
export class KitView {
  readonly group = new THREE.Group();
  private nodes = new Map<string, Node>();
  // バスドラムに載せるタムホルダー（バスドラムの id ごと）。載せるタムが変わるたびに組み直す
  private holders = new Map<string, THREE.Group>();

  /** 形が変わるたびに増える（写真モードがシーンを取り込み直す目安） */
  version = 0;

  constructor(public kit: Kit) {}

  rebuildAll() {
    this.version++;
    for (const id of [...this.nodes.keys()]) this.removeNode(id);
    for (const item of this.kit.items) this.build(item);
    this.rebuildHolders();
  }

  rebuildItem(id: string) {
    this.version++;
    const item = this.kit.items.find((i) => i.id === id);
    this.removeNode(id);
    if (item) this.build(item);
    this.rebuildHolders();
  }

  remove(id: string) {
    this.version++;
    this.removeNode(id);
    this.rebuildHolders();
  }

  private removeNode(id: string) {
    const node = this.nodes.get(id);
    if (!node) return;
    for (const g of [node.root, node.stand]) {
      disposeTree(g);
      this.group.remove(g);
    }
    this.nodes.delete(id);
  }

  /** バスドラムのタムホルダー（柱・上の締め具・L アーム）を、載っているタムに合わせて組み直す */
  private rebuildHolders() {
    for (const g of this.holders.values()) {
      disposeTree(g);
      this.group.remove(g);
    }
    this.holders.clear();
    for (const kick of this.kit.items) {
      if (kick.type !== 'drum' || kick.kind !== 'kick') continue;
      const toms: MountedTom[] = [];
      for (const tom of kickToms(this.kit, kick)) {
        const node = this.nodes.get(tom.id);
        if (!node) continue;
        const at = tomArmAttach(this.kit, (tom.diameter * INCH) / 2);
        const c = tomMountAngle(this.kit, tom, lugCount('tom', tom.diameter, this.kit));
        toms.push({
          attach: v(Math.cos(c) * at.z, at.y, -Math.sin(c) * at.z).applyMatrix4(node.tilt.matrixWorld),
          up: v(0, 1, 0).transformDirection(node.tilt.matrixWorld),
        });
      }
      const bag = new Bag();
      const kr = (kick.diameter * INCH) / 2;
      if (!kickTomHolder(bag, kick.x, kick.z, kr, kick.depth * INCH, kr + KICK_LIFT, toms)) continue;
      const g = new THREE.Group();
      g.userData.itemId = kick.id;
      bag.flush(g);
      this.group.add(g);
      this.holders.set(kick.id, g);
    }
  }

  /** カメラから遠い小物を隠す（毎フレーム呼ぶ） */
  updateDetail(eye: THREE.Vector3) {
    for (const node of this.nodes.values()) {
      for (const mesh of node.fine) {
        _c.copy(mesh.geometry.boundingSphere!.center).applyMatrix4(mesh.matrixWorld);
        const d = _c.distanceTo(eye) - mesh.geometry.boundingSphere!.radius * 0.5;
        if (mesh.visible && d > FINE_HIDE) mesh.visible = false;
        else if (!mesh.visible && d < FINE_SHOW) mesh.visible = true;
      }
    }
  }

  /** 撮影用: 小物をすべて出す（次のフレームで距離に応じた表示へ戻る） */
  showAllDetail() {
    for (const node of this.nodes.values()) for (const mesh of node.fine) mesh.visible = true;
  }

  /** レイが当たったパーツの id */
  pick(raycaster: THREE.Raycaster): string | null {
    return this.pickHit(raycaster)?.id ?? null;
  }

  /** レイが当たったパーツの id と、当たった位置 */
  pickHit(raycaster: THREE.Raycaster): { id: string; point: THREE.Vector3 } | null {
    const hit = raycaster.intersectObjects(this.group.children, true)[0];
    const id = hit ? this.ownerOf(hit.object) : null;
    return hit && id ? { id, point: hit.point.clone() } : null;
  }

  /** クローズアップ用の注視球（本体のみ） */
  focusSphere(id: string): THREE.Sphere | null {
    const node = this.nodes.get(id);
    if (!node) return null;
    return new THREE.Box3().setFromObject(node.tilt).getBoundingSphere(new THREE.Sphere());
  }

  /**
   * 周りの映り込み（probes.ts）の撮影の単位。パーツごとに本体の中心と、そのパーツの形（本体・スタンド・
   * バスドラムなら載っているタムホルダー）を返す
   */
  probeTargets(): { id: string; center: THREE.Vector3; objects: THREE.Object3D[]; assign: THREE.Object3D[] }[] {
    const out: { id: string; center: THREE.Vector3; objects: THREE.Object3D[]; assign: THREE.Object3D[] }[] = [];
    for (const [id, node] of this.nodes) {
      const box = new THREE.Box3().setFromObject(node.tilt);
      if (box.isEmpty()) continue;
      const objects: THREE.Object3D[] = [node.root, node.stand];
      const holder = this.holders.get(id);
      if (holder) objects.push(holder);
      // 映すのは本体まわり（ラグ・フープ・ホルダー・シンバル）だけ。スタンドの脚は撮った位置から遠く、
      // 本体の位置で撮った周りを映すと床や暗がりばかり映って黒く見えたので、スタジオの環境のままにする
      const assign: THREE.Object3D[] = [node.root];
      if (holder) assign.push(holder);
      out.push({ id, center: box.getCenter(new THREE.Vector3()), objects, assign });
    }
    return out;
  }

  /** 本体（太鼓の胴・シンバル）の箱。選んだ目印をその真下に出す */
  /** キット全体の箱（間接光の表を合わせる） */
  bounds(): THREE.Box3 {
    return new THREE.Box3().setFromObject(this.group);
  }

  footprint(id: string): THREE.Box3 | null {
    const node = this.nodes.get(id);
    return node ? new THREE.Box3().setFromObject(node.tilt) : null;
  }

  /** from から見たとき、パーツ id が他のパーツに隠れる度合い（0〜5） */
  occlusion(id: string, from: THREE.Vector3, sphere: THREE.Sphere) {
    const fwd = sphere.center.clone().sub(from).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd);
    const r = sphere.radius * 0.55;
    const targets = [
      sphere.center.clone(),
      sphere.center.clone().addScaledVector(right, r),
      sphere.center.clone().addScaledVector(right, -r),
      sphere.center.clone().addScaledVector(up, r),
      sphere.center.clone().addScaledVector(up, -r),
    ];
    const ray = new THREE.Raycaster();
    let blocked = 0;
    for (const t of targets) {
      const dir = t.clone().sub(from);
      const len = dir.length();
      ray.set(from, dir.normalize());
      ray.far = len - sphere.radius * 0.5;
      const hit = ray.intersectObjects(this.group.children, true)[0];
      if (hit && this.ownerOf(hit.object) !== id) blocked += 1;
    }
    return blocked;
  }

  private ownerOf(o: THREE.Object3D | null): string | null {
    while (o) {
      if (o.userData.itemId) return o.userData.itemId as string;
      o = o.parent;
    }
    return null;
  }

  private build(item: KitItem) {
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    const stand = new THREE.Group();
    root.userData.itemId = stand.userData.itemId = item.id;
    root.position.set(item.x, 0, item.z);
    root.rotation.y = item.yaw * RAD;
    root.add(tilt);

    if (item.type === 'drum') {
      const { body, R, D } = buildDrumBody(item, this.kit);
      if (item.kind === 'kick') {
        // 寝かせて、打面を奏者側(-Z)へ。胴の中心を配置点に合わせる
        body.rotation.x = -Math.PI / 2;
        body.position.z = -D / 2;
        tilt.position.y = R + KICK_LIFT;
      } else {
        tilt.position.y = item.height;
        tilt.rotation.x = -item.tilt * RAD;
      }
      tilt.add(body);
    } else {
      tilt.position.y = item.height;
      tilt.rotation.x = item.kind === 'hihat' ? 0 : -item.tilt * RAD;
      tilt.add(buildCymbalBody(item).body);
    }

    this.group.add(root, stand);
    root.updateMatrixWorld(true);
    const node: Node = { root, tilt, stand, fine: [] };
    this.buildStand(item, node);
    for (const g of [root, stand]) {
      g.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.userData.fine) {
          mesh.geometry.computeBoundingSphere();
          node.fine.push(mesh);
        }
      });
    }
    this.nodes.set(item.id, node);
  }

  private buildStand(item: KitItem, node: Node) {
    const bag = new Bag();
    const chrome = standMaterial();
    const rubber = rubberMaterial();
    const rootW = (x: number, y: number, z: number) => v(x, y, z).applyMatrix4(node.root.matrixWorld);
    const bodyW = (x: number, y: number, z: number) => v(x, y, z).applyMatrix4(node.tilt.matrixWorld);
    const yaw = item.yaw * RAD;

    if (item.type === 'cymbal') {
      if (item.kind === 'hihat') {
        const h = cymbalHeight(item.kind, item.diameter);
        const base = v(item.x, 0, item.z);
        const cupY = item.height - 2 * h - 0.02;
        // 脚は奥に 1 本・手前の左右に 2 本。ペダル（奏者側）は手前の 2 本の間に入る
        tripod(bag, base, 0.4, 0.26, Math.PI / 2 - yaw);
        // 下の太いパイプに上のパイプが差し込まれ、継ぎ目を蝶ボルトとメモリーロックで留める
        const joint = Math.max(0.52, Math.min(cupY - 0.08, 0.66));
        bag.add(chrome, rod(v(base.x, hihatBaseY(), base.z), v(base.x, joint, base.z), 0.0135, 16));
        bag.add(chrome, rod(v(base.x, joint, base.z), v(base.x, cupY, base.z), 0.011, 16));
        clampJoint(bag, v(base.x, joint, base.z), 0.0135, -yaw + Math.PI / 2);
        memoryLock(bag, v(base.x, joint + 0.03, base.z), 0.011, -yaw + Math.PI / 2);
        bag.add(chrome, cyl(v(base.x, cupY, base.z), 0.022, 0.012));
        bag.add(chrome, rod(v(base.x, cupY, base.z), v(base.x, item.height + 0.12, base.z), 0.0035, 8));
        pedal(bag, node.root.matrixWorld, { kick: false });
      } else {
        const attach = bodyW(0, -0.04, 0);
        boomStand(bag, standFoot(attach, 0.3), attach, yaw);
      }
    } else if (item.kind === 'kick') {
      const R = (item.diameter * INCH) / 2;
      const D = item.depth * INCH;
      const cy = R + KICK_LIFT;
      for (const s of [1, -1]) {
        // 伸縮式のスパー: 太い外筒から細い内棒が伸び、継ぎ目を蝶ボルトで留める
        const a = rootW(s * (R + 0.012), cy - R * 0.25, D / 2 - 0.11);
        const b = rootW(s * (R + 0.17), 0.012, D / 2 + 0.05);
        const m = a.clone().lerp(b, 0.42);
        bag.add(chrome, rod(a, m, 0.0095, 16));
        bag.add(chrome, rod(m, b, 0.0063, 12));
        bag.add(chrome, rod(m.clone().lerp(a, 0.06), m, 0.0118, 16));
        bag.add(rubber, ball(b, 0.014));
      }
      const M = node.root.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -D / 2 - 0.03));
      pedal(bag, M, { kick: true, beaterY: Math.min(cy, 0.42) });
    } else if (item.kind === 'snare') {
      const R = (item.diameter * INCH) / 2;
      const D = item.depth * INCH;
      const rootRot = new THREE.Matrix4().extractRotation(node.root.matrixWorld);
      if (snareStand(bag, this.kit, node.tilt.matrixWorld, rootRot, R, D, yaw)) {
        bag.flush(node.stand);
        return;
      }
      const hub = bodyW(0, -D - 0.09, 0);
      const base = v(hub.x, 0, hub.z);
      const legHub = Math.max(0.1, Math.min(0.26, hub.y - 0.06));
      tripod(bag, base, legHub, 0.27, yaw);
      bag.add(chrome, rod(v(base.x, 0.04, base.z), hub, 0.011, 16));
      if (hub.y - legHub > 0.11) {
        // 高さ調整の継ぎ目
        const joint = (legHub + hub.y) / 2;
        clampJoint(bag, v(base.x, joint, base.z), 0.011, yaw + Math.PI);
        memoryLock(bag, v(base.x, joint + 0.028, base.z), 0.011, yaw + Math.PI);
      }
      // バスケットの角度を締めるつまみ
      const knobDir = yaw + Math.PI / 2;
      const kx = Math.cos(knobDir), kz = Math.sin(knobDir);
      bag.fine(() => {
        bag.add(chrome, rod(hub, v(hub.x + kx * 0.05, hub.y, hub.z + kz * 0.05), 0.0035, 8));
        bag.add(rubber, rod(v(hub.x + kx * 0.045, hub.y, hub.z + kz * 0.045), v(hub.x + kx * 0.065, hub.y, hub.z + kz * 0.065), 0.009, 16));
      });
      bag.add(chrome, ball(hub, 0.02));
      for (let k = 0; k < 3; k++) {
        const a = Math.PI / 6 + (k * Math.PI * 2) / 3;
        const c = Math.cos(a) * (R + 0.016), s = Math.sin(a) * (R + 0.016);
        const p1 = bodyW(c, -D - 0.024, s);
        const p2 = bodyW(c, -D + 0.012, s);
        bag.add(chrome, rod(hub, p1, 0.005, 8));
        bag.add(rubber, rod(p1, p2, 0.007, 10));
      }
    } else if (item.kind === 'tom') {
      const R = (item.diameter * INCH) / 2;
      const D = item.depth * INCH;
      // タムマウントのブラケットの口にアームが入る（位置はメーカーごと）
      const at = tomArmAttach(this.kit, R);
      const mc = tomMountAngle(this.kit, item, lugCount('tom', item.diameter, this.kit));
      const attach = bodyW(Math.cos(mc) * at.z, at.y, -Math.sin(mc) * at.z);
      const kick = kickMountFor(this.kit, item);
      if (kick) {
        // バスドラムのタムホルダーから生やす（Blender の部品があれば、柱と L アームは rebuildHolders が作る）
        const kr = (kick.diameter * INCH) / 2;
        if (hasPart('th_head_chrome')) {
          // ホルダーに載るのは 2 つまで。3 つ目からは単独スタンド
          if (!kickToms(this.kit, kick).some((t) => t.id === item.id)) boomStand(bag, tomStandFoot(this.kit, item, attach), attach, yaw);
          bag.flush(node.stand);
          return;
        }
        const top = kr * 2 + KICK_LIFT - 0.004;
        const dx = attach.x - kick.x;
        const post = v(kick.x + Math.sign(dx) * Math.min(Math.abs(dx), 0.05), top, kick.z);
        const elbow = v(post.x, Math.max(attach.y, top + 0.06), post.z);
        bag.add(chrome, cyl(v(post.x, top + 0.006, post.z), 0.032, 0.014));
        bag.add(chrome, cyl(v(post.x, top + 0.02, post.z), 0.02, 0.016)); // ホルダーの受け口
        clampJoint(bag, v(post.x, top + 0.02, post.z), 0.011, Math.sign(dx || 1) > 0 ? 0 : Math.PI);
        bag.add(chrome, rod(post, elbow, 0.011, 16));
        if (elbow.y - top > 0.07) memoryLock(bag, v(post.x, top + 0.05, post.z), 0.011, Math.sign(dx || 1) > 0 ? 0 : Math.PI);
        bag.add(chrome, ball(elbow, 0.016));
        bag.add(chrome, rod(elbow, attach, 0.0065));
        bag.add(chrome, ball(attach, 0.012));
      } else {
        boomStand(bag, tomStandFoot(this.kit, item, attach), attach, yaw);
      }
    } else {
      // フロアタムの 3 本脚
      const R = (item.diameter * INCH) / 2;
      const D = item.depth * INCH;
      const center = bodyW(0, -D * 0.45, 0);
      for (let k = 0; k < 3; k++) {
        const a = FLOOR_LEG_PHASE + (k * Math.PI * 2) / 3;
        const p = bodyW(Math.cos(a) * (R + 0.03), -D * 0.45, -Math.sin(a) * (R + 0.03));
        const out = v(p.x - center.x, 0, p.z - center.z).normalize();
        const bracket = node.tilt.matrixWorld.clone().multiply(ringM(a, R + 0.03 - HOLDER_GLB.ftBracketLeg, -D * 0.45));
        if (floorLeg(bag, bracket, p, out)) continue;
        const knee = v(p.x, Math.min(0.16, p.y - 0.02), p.z);
        const foot = v(p.x + out.x * 0.075, 0.014, p.z + out.z * 0.075);
        bag.add(chrome, rod(v(p.x, p.y + 0.09, p.z), knee, 0.0055));
        bag.add(chrome, rod(knee, foot, 0.0055));
        bag.add(rubber, ball(foot, 0.016, 0.85));
      }
    }
    bag.flush(node.stand);
  }

}

export { kickMountFor, kickToms } from './build/mount';

/** 奏者から見て外側へ dist だけ離れた床上の点（スタンドの足元） */
/**
 * スタンドに付けたタムの脚の位置。近くにバスドラムがあれば、その左右の少し前に立てる
 * （DW 公式の 5 点キットの写真では、タムスタンドはバスドラムの両脇に立ち、腕を内側へ伸ばしている）。
 * standFoot のままだとバスドラムの前（客席側）に立ち、腕がフロントヘッドの前を横切ってしまう。
 */
export function tomStandFoot(kit: Kit, tom: DrumItem, attach: THREE.Vector3) {
  let kick: DrumItem | null = null;
  let best = 0.7;
  for (const i of kit.items) {
    if (i.type !== 'drum' || i.kind !== 'kick') continue;
    const d = Math.hypot(i.x - tom.x, i.z - tom.z);
    if (d < best) {
      best = d;
      kick = i;
    }
  }
  if (!kick) return standFoot(attach, 0.3);
  const kr = (kick.diameter * INCH) / 2;
  const sx = Math.sign(tom.x - kick.x) || 1;
  return v(kick.x + sx * (kr + 0.2), 0, Math.max(attach.z + 0.1, kick.z));
}

export function standFoot(p: THREE.Vector3, dist: number) {
  const d = v(p.x - THRONE.x, 0, p.z - (THRONE.z + 0.5));
  if (d.lengthSq() < 1e-4) d.set(0, 0, 1);
  d.normalize().multiplyScalar(dist);
  return v(p.x + d.x, 0, p.z + d.z);
}
