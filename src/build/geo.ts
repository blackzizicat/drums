import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const ONE = new THREE.Vector3(1, 1, 1);

/**
 * マテリアルごとにジオメトリを集め、最後に 1 メッシュへまとめる（描画コール削減）。
 * fine() の中で足した部品（ネジ・ナットなどの小物）は別メッシュにし、userData.fine を付ける。
 * 遠くから見ているときはそれだけを隠せる。
 */
export class Bag {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private fineParts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private fineDepth = 0;

  add(mat: THREE.Material, geo: THREE.BufferGeometry, m?: THREE.Matrix4) {
    if (m) geo.applyMatrix4(m);
    const map = this.fineDepth > 0 ? this.fineParts : this.parts;
    let list = map.get(mat);
    if (!list) map.set(mat, (list = []));
    list.push(geo);
    return this;
  }

  /** fn の中で add した部品を「小物」として扱う */
  fine(fn: () => void) {
    this.fineDepth += 1;
    try {
      fn();
    } finally {
      this.fineDepth -= 1;
    }
    return this;
  }

  flush(target: THREE.Object3D) {
    for (const [map, fine] of [[this.parts, false], [this.fineParts, true]] as const) {
      for (const [mat, geos] of map) {
        const flat = geos.map((g) => {
          if (!g.index) return g;
          const n = g.toNonIndexed();
          g.dispose();
          return n;
        });
        const merged = flat.length === 1 ? flat[0] : mergeGeometries(flat, false);
        if (!merged) continue;
        if (flat.length > 1) flat.forEach((g) => g.dispose());
        const mesh = new THREE.Mesh(merged, mat);
        // 透けるもの（アルファや透過フィルム）は影を落とさない
        mesh.castShadow = !mat.transparent && !((mat as THREE.MeshPhysicalMaterial).transmission > 0);
        mesh.receiveShadow = true;
        if (mat.transparent) mesh.renderOrder = 2;
        if (fine) mesh.userData.fine = true;
        target.add(mesh);
      }
      map.clear();
    }
  }
}

export function v(x: number, y: number, z: number) {
  return new THREE.Vector3(x, y, z);
}

/** 2 点を結ぶ丸棒 */
export function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 12) {
  const d = b.clone().sub(a);
  const len = Math.max(d.length(), 1e-4);
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(Y, d.normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, ONE));
  return g;
}

/** 2 点を結ぶ板（幅は X 方向） */
export function plank(a: THREE.Vector3, b: THREE.Vector3, width: number, thick: number) {
  const d = b.clone().sub(a);
  const len = Math.max(d.length(), 1e-4);
  const g = new THREE.BoxGeometry(width, thick, len);
  const q = new THREE.Quaternion().setFromUnitVectors(Z, d.normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, ONE));
  return g;
}

export function ball(p: THREE.Vector3, r: number, sy = 1) {
  const g = new THREE.SphereGeometry(r, 16, 12);
  g.scale(1, sy, 1);
  g.translate(p.x, p.y, p.z);
  return g;
}

export function cyl(p: THREE.Vector3, r: number, h: number, seg = 20) {
  const g = new THREE.CylinderGeometry(r, r, h, seg);
  g.translate(p.x, p.y, p.z);
  return g;
}

/** 半径方向を +X として作った部品を、軸まわり angle・半径 radius・高さ y に置く行列 */
export function ringM(angle: number, radius: number, y: number) {
  return new THREE.Matrix4().makeRotationY(angle).multiply(new THREE.Matrix4().makeTranslation(radius, y, 0));
}

export function disposeTree(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) mesh.geometry.dispose();
  });
}
