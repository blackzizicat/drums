import * as THREE from 'three/webgpu';
import { float, max, mix, smoothstep, uniform, vec3, positionWorld, luminance } from 'three/tsl';
import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js';

/**
 * 間接光の焼き込み（光の回り込みと遮り）。
 *
 * 普段の描画は環境画像の光をどの面にも同じだけ当てるので、隣のドラムやスタンドに遮られる所も明るく、
 * 写真モード（パストレース）より平らに見えた。キットが変わったときだけ、キットのまわりに並べた点
 * （ライトプローブ）から 6 方向を小さく撮り、そこへ届く光（周りの面で跳ね返った光と、遮られずに届く
 * 環境の光）を 3D の表に焼き込む。描くときはその表を引くだけなので、毎フレームの重さはほぼ変わらない。
 *
 * - 表の中では、環境の拡散光をこの表の値に置き換える（足すと二重になる）
 * - 映り込み（つや）も、表の値が環境だけの明るさより暗い所（遮られている所）ほど弱める
 * - 表の端の近くでは、環境の光になめらかに戻す
 *
 * 焼き込みは 2 回に分ける: 1 回目は環境の光で照らした周りを撮り、2 回目は 1 回目の結果で照らした周りを撮る
 * （光が 2 回跳ね返るぶん）。
 */

/** 表の中でどれだけ表の値を使うか（焼き込みの 1 回目は 0 にして、環境の光で照らした周りを撮る） */
const strength = uniform(1);
const boundsMin = uniform(new THREE.Vector3(-1e9, -1e9, -1e9));
const boundsMax = uniform(new THREE.Vector3(1e9, 1e9, 1e9));
/** 表の端から内側へ、環境の光に戻していく幅（m） */
const FADE = 0.35;

let patched = false;

/**
 * 物理ベースの素材の「間接光」の計算に割り込み、表の中では環境の拡散光を表の値に置き換え、
 * つやを遮りに応じて弱める。three.js の PhysicalLightingModel.indirect を包む
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
function patchLightingModel() {
  if (patched) return;
  patched = true;
  const proto = (THREE as any).PhysicalLightingModel.prototype;
  const original = proto.indirect;
  proto.indirect = function (this: any, builder: any) {
    const ctx = builder.context;
    const grid = ctx.lightProbeIrradiance;
    if (grid !== undefined) {
      // 表の端から FADE の幅で 0 → 1
      const p: any = positionWorld;
      const d = p.sub(boundsMin).min(boundsMax.sub(p));
      const edge = smoothstep(0, FADE, d.x).mul(smoothstep(0, FADE, d.y)).mul(smoothstep(0, FADE, d.z));
      const w = edge.mul(strength).toVar();
      const env: any = vec3(ctx.iblIrradiance).toVar();
      // 遮りの割合: 表の値（周りの面と遮られた環境）÷ 環境だけの明るさ
      const occ: any = luminance(vec3(grid)).div(max(luminance(env), float(1e-4))).clamp(0, 1).toVar();
      // 拡散光 = w × 表の値 + (1 − w) × 環境（表の値は LightsNode がすでに irradiance に足している）
      ctx.irradiance.subAssign(vec3(grid).mul(float(1).sub(w)));
      ctx.iblIrradiance.mulAssign(float(1).sub(w));
      // つや: 遮られている所ほど周りの映り込みを弱める（真っ黒にはしない）。
      // パーツごとの映り込み（probes.ts）を持つ金属は、映り込みの画像がすでに遮りを含むので除く
      if (!builder.material?.envMap) {
        const spec = mix(float(1), occ.sqrt().max(0.25), w);
        ctx.radiance.mulAssign(spec);
        if (this.clearcoatRadiance) this.clearcoatRadiance.mulAssign(spec);
      }
    }
    original.call(this, builder);
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export class GlobalIllumination {
  readonly grid: LightProbeGrid;
  /** -2 = まだ一度も焼いていない */
  private version = -2;
  private changedAt = 0;
  private pending = false;
  private cursor: { pass: number; start: number } | null = null;
  private t0 = 0;
  /** 1 フレームに焼く点の数（8 点で 1 回の描画） */
  private perFrame = matchMedia('(pointer: coarse)').matches ? 8 : 32;
  /** 焼き込みにかかった時間（ms、確認用） */
  lastBakeMs = 0;

  constructor(
    private renderer: THREE.WebGPURenderer,
    private scene: THREE.Scene,
    private background: () => THREE.Texture,
    /** 焼き込みの前に隠すもの（目印など）を返し、後で戻す */
    private hideForBake: () => () => void,
    /** 焼き込みが終わったら（周りの映り込みを撮り直すため） */
    private onBaked: () => void,
  ) {
    patchLightingModel();
    // キットのまわり 4m × 2.4m × 4m に 12 × 7 × 12 点（およそ 33cm おき）
    // 確認用: ?gires=6x4x6 で点の数を変える
    const [rx, ry, rz] = (new URLSearchParams(location.search).get('gires') ?? '12x7x12').split('x').map(Number);
    this.grid = new LightProbeGrid(4, 2.4, 4, rx, ry, rz);
    this.grid.position.set(0, 1.2, -0.1);
    this.grid.updateBoundingBox();
    boundsMin.value.copy(this.grid.boundingBox.min);
    boundsMax.value.copy(this.grid.boundingBox.max);
    scene.add(this.grid);
  }

  /** キットの中心に表を合わせる */
  fit(box: THREE.Box3) {
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    this.grid.position.set(c.x, 1.2, c.z);
    this.grid.updateBoundingBox();
    boundsMin.value.copy(this.grid.boundingBox.min);
    boundsMax.value.copy(this.grid.boundingBox.max);
  }

  /** 毎フレーム呼ぶ。キットが変わってから少し待って、少しずつ焼き込む。焼いたフレームは true */
  step(version: number, kitBox: () => THREE.Box3, now: number): boolean {
    if (version !== this.version) {
      const first = this.version === -2;
      this.version = version;
      this.changedAt = now;
      this.pending = true;
      // 最初の 1 回は、画面が出る前に一度に焼く（出てから見た目が変わらないように）
      if (first) {
        this.pending = false;
        this.bake(kitBox());
        return true;
      }
      return false;
    }
    if (this.pending && now - this.changedAt > 400) {
      this.pending = false;
      this.fit(kitBox());
      this.cursor = { pass: 0, start: 0 };
      this.t0 = performance.now();
    }
    if (!this.cursor) return false;
    // 1 フレームに焼く点の数。iPhone などは少なめにして、焼いている間も滑らかに動かせるように
    const total = this.grid.resolution.x * this.grid.resolution.y * this.grid.resolution.z;
    const count = Math.min(this.perFrame, total - this.cursor.start);
    this.bakeRange(this.cursor.pass, this.cursor.start, count);
    this.cursor.start += count;
    if (this.cursor.start >= total) {
      if (this.cursor.pass === 0) this.cursor = { pass: 1, start: 0 };
      else {
        this.cursor = null;
        this.lastBakeMs = performance.now() - this.t0;
        this.onBaked();
      }
    }
    return true;
  }

  /** 焼き込みの途中なら true（確認用） */
  get baking() {
    return this.pending || !!this.cursor;
  }

  invalidate() {
    this.version = -1;
  }

  /** すぐに全部焼く（最初の表示と撮影スクリプト） */
  bake(kitBox: THREE.Box3) {
    const t0 = performance.now();
    this.fit(kitBox);
    this.cursor = null;
    const total = this.grid.resolution.x * this.grid.resolution.y * this.grid.resolution.z;
    this.bakeRange(0, 0, total);
    this.bakeRange(1, 0, total);
    this.lastBakeMs = performance.now() - t0;
    this.onBaked();
  }

  /**
   * pass 0: 周りの面は環境の光とライトで照らして撮る。
   * pass 1: 周りの面を pass 0 の表で照らして撮る（遮りと 2 回目の跳ね返り）
   */
  private bakeRange(pass: number, start: number, count: number) {
    const scene = this.scene;
    const bg = scene.background;
    const fog = scene.fog;
    const restore = this.hideForBake();
    const hidden = hideDetail(scene);
    scene.background = this.background();
    scene.fog = null;
    strength.value = pass === 0 ? 0 : 1;
    try {
      this.grid.bake(this.renderer, scene, { cubemapSize: 8, near: 0.02, far: 40, pass, start, count });
    } finally {
      strength.value = 1;
      scene.background = bg;
      scene.fog = fog;
      for (const m of hidden) m.visible = true;
      restore();
    }
  }
}

/**
 * 焼き込みで撮る周りの画は 1 面 8 画素と粗いので、細かい金属の部品（ラグ・フープ・ボルトなど、
 * 三角形の多いもの）は隠して撮る。光の回り込みにはほとんど効かず、焼き込みの重さの大半を占めていた
 */
function hideDetail(scene: THREE.Scene): THREE.Object3D[] {
  const hidden: THREE.Object3D[] = [];
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(mat) || (mat.metalness ?? 0) < 0.5) return;
    const g = mesh.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (tris > 4000) {
      mesh.visible = false;
      hidden.push(mesh);
    }
  });
  return hidden;
}
