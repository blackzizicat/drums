import * as THREE from 'three/webgpu';

/**
 * 周りの映り込み（パーツごとの反射用の環境）。
 *
 * 環境画像（スタジオ）だけを映すと、クロームのラグやスタンドに隣のドラムやシンバルが映らず作り物っぽい。
 * キットが変わったら、パーツごとにその中心から周りを 6 方向に撮り（そのパーツ自身は隠す）、
 * そのパーツの金属の面にだけ映す。撮るのはキットが変わったときだけで、1 フレームに 1 パーツずつ進める
 * ので、動かしている間の重さはほぼ変わらない。
 * 視点が止まったときの写真モード（パストレース）は本当の反射を追うので、これは使わない。
 */

/** 確認用: ?probeall で金属以外（胴・ヘッド）にも周りの光を使う（ライトプローブ） */
const ALL = new URLSearchParams(location.search).has('probeall');
const SIZE = 128; // 1 面の画素。荒い映り込みで十分（金属の粗さでぼける）
const DEBOUNCE = 400; // キットが変わってから撮り始めるまで（ms）。ドラッグ中に撮り続けないため

interface Probe {
  rt: THREE.CubeRenderTarget;
  cam: THREE.CubeCamera;
  /** 粗さごとにぼかした映り込み（PMREM）。素材にはこちらを渡す */
  pmrem: THREE.CubeRenderTarget | null;
  /** 元の素材 → このパーツ用の複製（映り込みだけ差し替え） */
  clones: Map<THREE.Material, THREE.Material>;
}

export class ReflectionProbes {
  private probes = new Map<string, Probe>();
  private queue: { id: string; center: THREE.Vector3; objects: THREE.Object3D[]; assign: THREE.Object3D[] }[] = [];
  private version = -1;
  private changedAt = 0;
  private pending = false;
  private pmremGen: THREE.PMREMGenerator;

  constructor(
    private renderer: THREE.WebGPURenderer,
    private scene: THREE.Scene,
    /** 撮るときの背景（スタジオの環境画像） */
    private background: () => THREE.Texture,
  ) {
    this.pmremGen = new THREE.PMREMGenerator(renderer);
    this.pmremGen.compileCubemapShader();
  }

  /**
   * 毎フレーム呼ぶ。version はキットの形の版。変わってから少し待って、パーツを 1 つずつ撮る
   */
  step(version: number, targets: () => { id: string; center: THREE.Vector3; objects: THREE.Object3D[]; assign: THREE.Object3D[] }[], now: number) {
    if (version !== this.version) {
      this.version = version;
      this.changedAt = now;
      this.pending = true;
      this.queue = [];
      return;
    }
    if (this.pending && now - this.changedAt > DEBOUNCE) {
      this.pending = false;
      const list = targets();
      const ids = new Set(list.map((t) => t.id));
      for (const [id, p] of this.probes) {
        if (!ids.has(id)) {
          p.rt.dispose();
          p.pmrem?.dispose();
          for (const m of p.clones.values()) m.dispose();
          this.probes.delete(id);
        }
      }
      this.queue = list;
    }
    const t = this.queue.shift();
    if (t) this.capture(t);
  }

  /** 環境や背景が変わったので撮り直す */
  invalidate() {
    this.version = -1;
  }

  /** すぐに全部撮る（撮影スクリプトの確認用） */
  flush(version: number, targets: { id: string; center: THREE.Vector3; objects: THREE.Object3D[]; assign: THREE.Object3D[] }[]) {
    this.version = version;
    this.pending = false;
    this.queue = [];
    for (const t of targets) this.capture(t);
  }

  private capture(t: { id: string; center: THREE.Vector3; objects: THREE.Object3D[]; assign: THREE.Object3D[] }) {
    let p = this.probes.get(t.id);
    if (!p) {
      const rt = new THREE.CubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      const cam = new THREE.CubeCamera(0.05, 30, rt);
      p = { rt, cam, pmrem: null, clones: new Map() };
      this.probes.set(t.id, p);
    }
    // そのパーツ自身は隠して、背景はスタジオの環境画像に、霧は外して撮る
    const vis = t.objects.map((o) => o.visible);
    for (const o of t.objects) o.visible = false;
    // 透けるヘッドと胴の内側も隠す（透過の計算は重いうえ、外から見えるのはどちらもヘッド越しだけなので、
    // 映り込みはほぼ変わらない）。なお撮った画像に無限大の値が 1 画素でもあると、ぼかした映り込み全体が黒くなる
    // （シンバルの接線が無かったときに起きた。cymbal.ts）
    const clear: THREE.Mesh[] = [];
    this.scene.traverseVisible((m) => {
      const mesh = m as THREE.Mesh;
      const mat = mesh.material as THREE.MeshPhysicalMaterial | undefined;
      if (mesh.isMesh && mat && !Array.isArray(mat) && ((mat.transmission ?? 0) > 0 || mat.name === 'shell_inner')) clear.push(mesh);
    });
    for (const m of clear) m.visible = false;
    const { background, fog } = this.scene;
    this.scene.background = this.background();
    this.scene.fog = null;
    p.cam.position.copy(t.center);
    p.cam.update(this.renderer, this.scene);
    this.scene.background = background;
    this.scene.fog = fog;
    for (const m of clear) m.visible = true;
    t.objects.forEach((o, i) => { o.visible = vis[i]; });
    // 粗さごとのぼかしはここで作っておく（描画の途中で作られると、別の撮影の最中に重なって真っ黒になった）
    // 最初の 1 回は中身の無い（黒い）結果になったので、初回だけ 2 回作る
    if (!p.pmrem) p.pmrem = this.pmremGen.fromCubemap(p.rt.texture) as unknown as THREE.CubeRenderTarget;
    p.pmrem = this.pmremGen.fromCubemap(p.rt.texture, p.pmrem as THREE.CubeRenderTarget) as unknown as THREE.CubeRenderTarget;
    // そのパーツの金属の面に映す。素材は他のパーツと共有なので、パーツごとに複製して差し替える
    const tex = p.pmrem.texture;
    for (const o of t.assign) {
      o.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const next = mats.map((mat) => this.probed(p!, mat, tex));
        mesh.material = Array.isArray(mesh.material) ? next : next[0];
      });
    }
  }

  private probed(p: Probe, mat: THREE.Material, tex: THREE.Texture) {
    const std = mat as THREE.MeshStandardMaterial;
    if (!std.isMeshStandardMaterial) return mat;
    // すでにこのパーツ用の複製なら映り込みを差し替えるだけ
    for (const c of p.clones.values()) {
      if (c === mat) {
        (c as THREE.MeshStandardMaterial).envMap = tex;
        return mat;
      }
    }
    if ((std.metalness ?? 0) < 0.5 && !ALL) return mat;
    if ((std as THREE.MeshPhysicalMaterial).transmission > 0) return mat; // 透けるヘッドはそのまま
    let c = p.clones.get(mat) as THREE.MeshStandardMaterial | undefined;
    if (!c) {
      c = std.clone();
      p.clones.set(mat, c);
    }
    c.envMap = tex;
    // 素材に envMap を渡すとシーンの environmentIntensity が掛からないので、ここで掛ける
    c.envMapIntensity = (std.envMapIntensity ?? 1) * this.scene.environmentIntensity;
    return c;
  }
}
