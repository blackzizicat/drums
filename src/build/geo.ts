import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const ONE = new THREE.Vector3(1, 1, 1);

/** マテリアルごとにジオメトリを集め、最後に 1 メッシュへまとめる（描画コール削減） */
export class Bag {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(mat: THREE.Material, geo: THREE.BufferGeometry, m?: THREE.Matrix4) {
    if (m) geo.applyMatrix4(m);
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, (list = []));
    list.push(geo);
    return this;
  }

  flush(target: THREE.Object3D) {
    for (const [mat, geos] of this.parts) {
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
      target.add(mesh);
    }
    this.parts.clear();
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
