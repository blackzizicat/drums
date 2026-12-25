import * as THREE from 'three/webgpu';
import { pass, mrt, output, normalView, packNormalToRGB, unpackRGBToNormal, diffuseColor, metalness, roughness, velocity, vec2, vec3, vec4, float, sample, screenUV, smoothstep, length, renderOutput, texture, transmission } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { buildStudioEquirect } from './studioEnv';
import { ReflectionProbes } from './probes';
import { GlobalIllumination } from './gi';
import { buildThrone } from './build/hardware';
import { concreteTexture, plankTexture, rugTexture, setSceneEnvironment } from './build/materials';
import { REAL, applySet } from './assets';

/** 指の位置から dx, dy ピクセルずらした所へのレイ（細いパーツを指で押しやすくするため、周りも調べる） */
export type AimAround = ((dx: number, dy: number) => THREE.Raycaster) & { touch: boolean };

/** 掴めるパーツの、掴んだ点と、実際に掴むときに呼ぶ関数（選ぶ・動かし始めの位置を覚える） */
export interface Grab {
  point: THREE.Vector3;
  arm: () => void;
}

export type CameraPreset = 'quarter' | 'front' | 'player' | 'top' | 'elevFront' | 'elevBack' | 'elevLeft' | 'elevRight';

const PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  quarter: { pos: [2.3, 1.7, 3.3], target: [0, 0.62, -0.15] },
  front: { pos: [0, 1.15, 4.3], target: [0, 0.68, -0.1] },
  player: { pos: [0.05, 1.55, -1.75], target: [0, 0.6, 0.25] },
  // 奏者目線の真上: スローンが画面の下、ハイハット（奏者の左）が画面の左に来る向き
  top: { pos: [0, 5.2, -0.31], target: [0, 0, -0.3] },
  // セッティングのカスタムの真横 4 方向（水平な視線。左右は奏者から見た向き）
  elevFront: { pos: [0, 0.7, 4.3], target: [0, 0.7, -0.3] },
  elevBack: { pos: [0, 0.7, -4.9], target: [0, 0.7, -0.3] },
  elevLeft: { pos: [4.6, 0.7, -0.3], target: [0, 0.7, -0.3] },
  elevRight: { pos: [-4.6, 0.7, -0.3], target: [0, 0.7, -0.3] },
};

/** 図面に近い見え方（セッティングのカスタム）の画角。遠くから狭い画角で見て、遠近の歪みを小さくする */
const FOV = 32;
const FLAT_FOV = 12;
const FLAT_K = Math.tan((FOV * Math.PI) / 360) / Math.tan((FLAT_FOV * Math.PI) / 360);

// 後処理（画面内の反射・間接光・時間方向のアンチエイリアス）込みで滑らかに動くよう、画素の密度は 2 倍まで
const PIXEL_RATIO = Math.min(window.devicePixelRatio, 2);
/**
 * 写真モードで 1 画素あたりに追う光の数。ここまで来たらノイズ除去をかけて止める。
 * 64 では Mac のブラウザでも仕上がりが遅かった（かつやさん）。ノイズ除去が効くので 24 で十分
 */
const PHOTO_SAMPLES = 24;
/**
 * 写真モードの解像度。Retina や iPhone の細かい画素（2 倍）では、画面の 1 点に 4 画素を追うことになり遅い。
 * 画面の点の数（CSS ピクセル）に合わせて追い、ノイズ除去のあと引き伸ばす
 */
const PHOTO_SCALE = 1 / PIXEL_RATIO;
/** 1 フレームに進める光の経路の数。既定（25 万）では Retina の画面 1 枚分に数十フレームかかった。止まっている間なので多めに */
const PHOTO_FRAME_BUDGET = matchMedia('(pointer: coarse)').matches ? 600_000 : 1_200_000;
/** 視点が止まってから写真モードに入るまで（ms） */
const PHOTO_DELAY = 700;

interface Backdrop {
  label: string;
  bg: string;
  floor: string;
  floorRough: number;
  wood?: boolean;
  plain?: boolean;
  rug: string;
  env: number;
  key: number;
  spots?: boolean;
}

export const BACKDROPS: Record<string, Backdrop> = {
  studio: { label: 'スタジオ', bg: '#14161b', floor: '#2a2c31', floorRough: 0.75, rug: '#3a332d', env: 0.85, key: 3.0 },
  white: { label: 'ホワイト', bg: '#e6e8ec', floor: '#dfe1e5', floorRough: 0.7, plain: true, rug: '#3b3f48', env: 1.15, key: 2.2 },
  stage: { label: 'ステージ', bg: '#040407', floor: '#141418', floorRough: 0.4, rug: '#131316', env: 0.45, key: 1.6, spots: true },
  loft: { label: 'ウッド', bg: '#2a2019', floor: '#b48a58', floorRough: 0.55, wood: true, rug: '#5a1d1f', env: 0.95, key: 2.8 },
};

interface Fly {
  t0: number;
  ms: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromFov: number;
  toFov: number;
}

/**
 * WebGPU の上限のうち、写真モード（パストレース）が要るものを端末が許す範囲で上げる。
 * 既定の 128MB ではキット全体の形とその探索用の木が 1 つのバッファに入らない
 */
let gpuLimits: Record<string, number> | undefined;
export async function probeGpu() {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ limits: Record<string, number> } | null> } }).gpu;
    const a = gpu ? await gpu.requestAdapter() : null;
    if (a) gpuLimits = { maxStorageBufferBindingSize: a.limits.maxStorageBufferBindingSize, maxBufferSize: a.limits.maxBufferSize };
  } catch { /* WebGPU が無ければ WebGL2 で描く */ }
}

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  readonly renderer: THREE.WebGPURenderer;
  readonly controls: OrbitControls;
  /** 画面タップ（ドラッグではない）時に呼ばれる。around(dx, dy) は指の位置から dx, dy ピクセルずらしたレイ */
  onTap: (raycaster: THREE.Raycaster, around: AimAround) => void = () => {};
  /** 指を置いた位置がドラッグできるパーツなら、その掴んだ点を返す */
  dragStart: (raycaster: THREE.Raycaster, around: AimAround) => Grab | null = () => null;
  /** true: 選んだパーツを押した瞬間に掴む（セッティングのモード）。false: 長押ししてから掴む */
  immediateDrag = false;
  /** パーツを掴んだ（true）・離した（false）とき */
  onDragArm: (on: boolean) => void = () => {};
  /** 掴んだ点からの移動量（メートル）。dy は真横の視点で縦に動かした量（高さ）。真上や斜めの視点では 0 */
  onDragMove: (dx: number, dz: number, dy: number) => void = () => {};
  onDragEnd: () => void = () => {};
  /** 毎フレーム、描画の直前に呼ばれる */
  onBeforeRender: () => void = () => {};
  /**
   * 写真モード: 視点が止まると、光の経路を 1 本ずつ追う描画（パストレース）に切り替えて、
   * 数秒かけて写真に近い画に仕上げる（周りのドラムの映り込み、光が回り込んだ陰影、透けるヘッド）。
   * 触ればすぐ通常の描画へ戻る。WebGPU が使える端末だけ。
   */
  photoEnabled = false;
  /** シーンの形の版（変わったら写真モードが取り込み直す） */
  sceneVersion: () => number = () => 0;
  /** キット全体の箱（kitView.bounds） */
  kitBounds: () => THREE.Box3 = () => new THREE.Box3();
  /** 周りの映り込みを撮るパーツ（kitView.probeTargets） */
  probeTargets: () => { id: string; center: THREE.Vector3; objects: THREE.Object3D[]; assign: THREE.Object3D[] }[] = () => [];
  /** 写真モードに入る直前（小物をすべて出すなど） */
  beforePhoto: () => void = () => {};
  /** 写真モードの状態が変わったとき。progress は 0〜1 */
  onPhotoState: (state: 'off' | 'tracing' | 'done', progress?: number) => void = () => {};

  private pipeline!: THREE.RenderPipeline;
  private raycaster = new THREE.Raycaster();
  private fly: Fly | null = null;
  private key: THREE.DirectionalLight;
  private rim: THREE.DirectionalLight;
  private spots = new THREE.Group();
  private floorMat = new THREE.MeshStandardMaterial();
  private rugMat = new THREE.MeshStandardMaterial({ roughness: 1, map: rugTexture(), bumpMap: rugTexture(), bumpScale: 1.2 });
  private planks = plankTexture();
  private concrete = concreteTexture();
  private saved: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  /** 図面に近い見え方（狭い画角）か */
  private flat = false;
  private grid = new THREE.Group();
  private gridMats: THREE.LineBasicMaterial[] = [];
  private ring: THREE.LineLoop;
  /** 選んでいるパーツの足もとに出す目印 */
  private marker = new THREE.Group();
  private markerMats: THREE.MeshBasicMaterial[] = [];
  /** パネルに隠れない所の真ん中へ絵をずらす量（ピクセル。目標と今の値） */
  private inset = { want: 0, now: 0 };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private photo: { pt: any; version: number; active: boolean; busy: boolean; done: boolean; samples: number } | null | undefined = null;
  private photoLoading = false;
  private probes: ReflectionProbes | null = null;
  /** 間接光の焼き込み（gi.ts） */
  gi: GlobalIllumination | null = null;
  private lastMove = 0;
  private pointerDown = false;
  /** 後処理の重さ（0: すべて、1: 間接光なし） */
  private quality = 0;
  private frameTimes: number[] = [];
  private lastFrame = 0;
  /** 映り込み用の環境画像（正距円筒・HDR）。通常の描画・画面内反射・写真モードで共有する */
  envMap: THREE.DataTexture;

  constructor(private canvas: HTMLCanvasElement) {
    // WebGPU で描く（使えない端末では three.js が自動で WebGL2 に切り替える）。
    // 輪郭のギザギザは MSAA ではなく時間方向のアンチエイリアス（TRAA）で消す（画面内の反射・間接光のノイズも一緒に均す）
    const r = (this.renderer = new THREE.WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', requiredLimits: gpuLimits, trackTimestamp: true, forceWebGL: new URLSearchParams(location.search).has('webgl') }));
    r.setPixelRatio(PIXEL_RATIO);
    r.toneMapping = THREE.NeutralToneMapping; // 選んだ色が濁らない
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;

    // 確認用: ?hdrifloor で HDRI の床のまま（以前の見た目）
    const params = new URLSearchParams(location.search);
    const ground = params.has('hdrifloor') ? null : {
      // パストレースの画（スタジオの背景）で測った床とラグの明るさを目安に、クロームの脚の明るさが
      // パストレースの画に近くなるよう約 2 倍にした値（測った値そのままでは脚が黒く沈んだ）
      rug: new THREE.Color(0.085, 0.062, 0.045),
      floor: new THREE.Color(0.075, 0.077, 0.085),
      grazing: new THREE.Color(0.55, 0.57, 0.62),
    };
    this.envMap = buildStudioEquirect(REAL.env, ground);
    this.scene.environment = this.envMap;
    this.scene.environmentRotation.y = REAL.envRotation;
    if (REAL.textures.rug) {
      applySet(this.rugMat, REAL.textures.rug, 2.7, 2.3);
      this.rugMat.bumpMap = null;
    }

    // ライト
    // 半球光は使わない。どこにも同じだけ当たる光なので陰影が平らになり、写真モード（パストレースは
    // 半球光を扱わない）より全体が明るく見えていた。補助光は環境の光と間接光の焼き込み（gi.ts）が受け持つ
    const key = (this.key = new THREE.DirectionalLight('#fff4e6', 2.6));
    key.position.set(2.6, 5, 3.2);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.012;
    key.shadow.radius = 4;
    Object.assign(key.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 0.5, far: 14 });
    this.scene.add(key);
    const rim = (this.rim = new THREE.DirectionalLight('#bcd4ff', 0.9 / Math.PI));
    rim.position.set(-3, 2.5, -3);
    // 実際のスタジオのように影が 2 方向に出る。こちらは薄く大きくぼかす
    rim.castShadow = true;
    rim.shadow.mapSize.set(2048, 2048);
    rim.shadow.bias = -0.0004;
    rim.shadow.normalBias = 0.02;
    rim.shadow.radius = 9;
    rim.shadow.intensity = 0.55;
    Object.assign(rim.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 0.5, far: 12 });
    this.scene.add(rim);
    for (const [color, x] of [['#ff2d86', -2.4], ['#2d6bff', 2.4]] as const) {
      const s = new THREE.SpotLight(color, 26, 12, 0.55, 0.8, 1.4);
      s.position.set(x, 3.6, -1.8);
      s.target.position.set(-x * 0.2, 0.5, 0);
      this.spots.add(s, s.target);
    }
    this.scene.add(this.spots);

    // 床・ラグ・スローン
    const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    const rug = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.008, 2.3), this.rugMat);
    rug.position.set(0, 0.004, -0.2);
    rug.receiveShadow = true;
    this.scene.add(rug);
    this.scene.add(buildThrone());

    // セッティングのカスタムで出す床のマス目（細線 10cm・太線 50cm）と、ドラッグ中の円の道筋
    const minor = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.13, depthWrite: false });
    const major = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.38, depthWrite: false });
    this.gridMats = [minor, major];
    const lines = (step: number, mat: THREE.LineBasicMaterial, y: number) => {
      const pts: number[] = [];
      const x0 = -2, x1 = 2, z0 = -2.3, z1 = 1.7;
      for (let x = x0; x <= x1 + 1e-6; x += step) pts.push(x, y, z0, x, y, z1);
      for (let z = z0; z <= z1 + 1e-6; z += step) pts.push(x0, y, z, x1, y, z);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const seg = new THREE.LineSegments(g, mat);
      seg.renderOrder = 2;
      return seg;
    };
    this.grid.add(lines(0.1, minor, 0.011), lines(0.5, major, 0.012));
    this.grid.visible = false;
    this.scene.add(this.grid);
    const ringPts: THREE.Vector3[] = [];
    for (let k = 0; k < 160; k++) ringPts.push(new THREE.Vector3(Math.sin((k / 160) * Math.PI * 2), 0.014, Math.cos((k / 160) * Math.PI * 2)));
    this.ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ringPts), new THREE.LineBasicMaterial({ color: '#ff9a3c', transparent: true, opacity: 0.9, depthWrite: false }));
    this.ring.renderOrder = 3;
    this.ring.visible = false;
    this.scene.add(this.ring);
    const disc = new THREE.MeshBasicMaterial({ color: '#ff9a3c', transparent: true, opacity: 0.14, depthWrite: false });
    const edge = new THREE.MeshBasicMaterial({ color: '#ff9a3c', transparent: true, opacity: 0.85, depthWrite: false });
    this.markerMats = [disc, edge];
    const discMesh = new THREE.Mesh(new THREE.CircleGeometry(1, 64), disc);
    const rimMesh = new THREE.Mesh(new THREE.RingGeometry(0.965, 1, 96), edge);
    for (const m of [discMesh, rimMesh]) {
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 3;
      this.marker.add(m);
    }
    rimMesh.position.y = 0.001;
    this.marker.position.y = 0.016;
    this.marker.visible = false;
    this.scene.add(this.marker);

    // カメラ操作（1 本指: 回転 / 2 本指: ズーム・移動）
    const c = (this.controls = new OrbitControls(this.camera, canvas));
    c.enableDamping = true;
    c.dampingFactor = 0.09;
    c.minDistance = 0.35;
    c.maxDistance = 8;
    c.maxPolarAngle = Math.PI / 2 - 0.04;
    c.zoomSpeed = 0.9;
    c.addEventListener('change', () => { this.lastMove = performance.now(); });
    canvas.addEventListener('pointerdown', () => { this.pointerDown = true; this.lastMove = performance.now(); });
    window.addEventListener('pointerup', () => { this.pointerDown = false; this.lastMove = performance.now(); });
    canvas.addEventListener('wheel', () => { this.lastMove = performance.now(); }, { passive: true });
    this.jump('quarter');

    this.bindTap();
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  /** 描画の準備（WebGPU の初期化と後処理の組み立て）。描画の前に一度だけ待つ */
  async init() {
    await this.renderer.init();
    // 確認用: ?noprobe で周りの映り込みを止める
    if (!new URLSearchParams(location.search).has('noprobe')) this.probes = new ReflectionProbes(this.renderer, this.scene, () => this.envMap);
    // 確認用: ?nogi で間接光の焼き込みを止める
    if (!new URLSearchParams(location.search).has('nogi')) {
      try {
        this.gi = new GlobalIllumination(
          this.renderer,
          this.scene,
          () => this.envMap,
          () => {
            const v = this.marker.visible;
            this.marker.visible = false;
            return () => { this.marker.visible = v; };
          },
          () => this.probes?.invalidate(),
        );
      } catch (e) {
        console.warn('間接光の焼き込みを使えません', e);
        this.gi = null;
      }
    }
    this.buildPipeline();
    this.resize();
    // 確認用: ?noloop なら描画のループを回さない（撮影スクリプトが snapshot で描く）
    if (!new URLSearchParams(location.search).has('noloop')) this.renderer.setAnimationLoop((t) => this.frame(t));
  }


  /**
   * 後処理の組み立て。
   * 1. シーンを描き、同時に法線・素材の色・金属度/粗さ・動きの量を別の画像に書く（MRT）
   * 2. 画面内の間接光と陰（SSGI）: 赤い胴の色がクロームや床にうっすら移り、物どうしの接するところが暗くなる
   * 3. 画面内の反射（SSR）: クロームのラグやスタンドに、となりのドラムやシンバルが映る（環境画像だけでは周りが映らない）
   * 4. 時間方向のアンチエイリアス（TRAA）: 輪郭と 2・3 のノイズを数フレームで均す
   * 5. 周辺減光（にじみ＝ブルームは実写の製品写真にはほとんど無いのでやめた）
   */
  private buildPipeline() {
    const scenePass = pass(this.scene, this.camera);
    // WebGPU の既定の上限（1 画素あたり 32 バイト）に収めるため、金属度は色の、粗さは法線の 4 つ目に入れる
    scenePass.setMRT(mrt({
      output,
      diffuseColor: vec4(diffuseColor.rgb.mul(float(1).sub(transmission)), metalness), // 透けるヘッドは拡散反射しない
      normal: vec4(packNormalToRGB(normalView), roughness),
      velocity,
    }));
    for (const n of ['diffuseColor', 'normal'] as const) scenePass.getTexture(n).type = THREE.UnsignedByteType;
    const color = scenePass.getTextureNode('output');
    const diffuse = scenePass.getTextureNode('diffuseColor');
    const depth = scenePass.getTextureNode('depth');
    const normalTex = scenePass.getTextureNode('normal');
    const vel = scenePass.getTextureNode('velocity');
    const normal = sample((uv) => unpackRGBToNormal(normalTex.sample(uv).rgb));

    // 間接光と陰。半径はメートルではなく画面上の大きさ（useScreenSpaceSampling）
    // 重い端末では quality を下げて組み直す（1: 間接光なし）
    const q = this.quality;
    let lit: THREE.Node<'vec4'> = color;
    let gi: ReturnType<typeof ssgi> | null = null;
    // 画面から陰と間接光を推定する処理（SSGI）は、間接光の焼き込み（gi.ts）が使えないときだけ使う。
    // 焼き込みと二重になるうえ、遠くの床まで暗くしていた（写真モードの画と比べて約半分）。iPhone でも軽くなる
    if (q < 1 && !this.gi) {
      gi = ssgi(color, depth, normal, this.camera);
      gi.sliceCount.value = 2;
      gi.stepCount.value = 8;
      gi.radius.value = 6;
      gi.giIntensity.value = 3;
      gi.aoIntensity.value = 1;
      gi.thickness.value = 0.5;
      // 間接光は拡散反射の色にだけ掛ける（金属は拡散反射しない）
      lit = vec4(color.rgb.mul(gi.a).add(diffuse.rgb.mul(float(1).sub(diffuse.a)).mul(gi.rgb)), color.a);
    }

    // 画面内の反射（SSR）は使わない。隣のドラムの映り込みはパーツごとの映り込み（probes.ts）が受け持つ。
    // SSR はシンバルの縁の外へ黒くにじみ、裏側の縁に黒い筋も出た（パストレースの画には無い）。iPhone で軽くもなる
    const withRefl: THREE.Node<'vec4'> = lit;

    const aa = traa(withRefl, depth, vel, this.camera);
    // TRAA は毎フレーム視点を少しずらす（setViewOffset）ので、パネルを避けて絵をずらす量（inset）をその上に足し、
    // 描き終わったら inset だけに戻す（タップの当たり判定も inset のある投影で行うため）
    const jit = aa as unknown as { setViewOffset(w: number, h: number): void; clearViewOffset(): void };
    const aaSet = jit.setViewOffset.bind(aa);
    jit.setViewOffset = (width: number, height: number) => {
      aaSet(width, height);
      const v = this.camera.view;
      if (v && Math.abs(this.inset.now) >= 0.5) {
        v.offsetX += this.inset.now * (width / window.innerWidth);
        this.camera.updateProjectionMatrix();
      }
    };
    const aaClear = jit.clearViewOffset.bind(aa);
    jit.clearViewOffset = () => {
      aaClear();
      this.applyInset();
    };
    const d = length(screenUV.sub(0.5).mul(vec2(1, 0.8)));
    const vignette = float(1).sub(smoothstep(0.28, 0.72, d).mul(0.38));
    this.pipeline?.dispose();
    const pipeline = new THREE.RenderPipeline(this.renderer);
    const final = vec4(aa.rgb.mul(vignette), 1);
    pipeline.outputNode = final;
    this.pipeline = pipeline;
    // 確認用: ?pp=raw|lit|refl|gi|aa で途中の画像を出す
    const pp = new URLSearchParams(location.search).get('pp');
    const debug: Record<string, unknown> = { raw: color, lit, refl: withRefl, aa };
    if (gi) Object.assign(debug, { gi: vec4(gi.rgb, 1), ao: vec4(vec3(gi.a), 1) });
    if (pp && debug[pp]) pipeline.outputNode = debug[pp] as typeof final;
  }

  private stepGi(now: number): boolean {
    if (!this.gi) return false;
    try {
      return this.gi.step(this.sceneVersion(), this.kitBounds, now);
    } catch (e) {
      console.warn('間接光の焼き込みに失敗したので止めます', e);
      this.scene.remove(this.gi.grid);
      this.gi = null;
      return false;
    }
  }

  /** すぐに間接光を焼く（最初の表示と撮影スクリプト） */
  bakeGiNow() {
    if (!this.gi) return;
    try {
      this.gi.bake(this.kitBounds());
    } catch (e) {
      console.warn('間接光の焼き込みに失敗したので止めます', e);
      this.scene.remove(this.gi.grid);
      this.gi = null;
    }
  }

  /**
   * 確認用: 画面ではなく画像に n フレーム描いて PNG の data URL を返す
   * （ヘッドレスのブラウザでは WebGPU の画面への表示ができないため）
   */
  async snapshot(n = 12) {
    if (this.gi) {
      this.stepGi(performance.now());
      if (this.gi?.baking) this.bakeGiNow();
    }
    this.probes?.flush(this.sceneVersion(), this.probeTargets());
    const w = this.canvas.width, h = this.canvas.height;
    const rt = new THREE.RenderTarget(w, h, { type: THREE.UnsignedByteType });
    // 後処理の最後でトーンマッピングと sRGB 化は済んでいるので、そのままの値で受ける
    rt.texture.colorSpace = THREE.NoColorSpace;
    this.renderer.setRenderTarget(rt);
    for (let i = 0; i < n; i++) {
      this.controls.update();
      this.onBeforeRender();
      this.pipeline.render();
    }
    const px = (await this.renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h)) as Uint8Array;
    this.renderer.setRenderTarget(null);
    rt.dispose();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    const img = g.createImageData(w, h);
    // WebGPU は上の行から、WebGL は下の行から並ぶ
    const flip = !(this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend;
    for (let y = 0; y < h; y++) {
      const src = (flip ? h - 1 - y : y) * w * 4;
      img.data.set(px.subarray(src, src + w * 4), y * w * 4);
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  /**
   * 試作: パストレースで静止画を作る（写真モード）。samples は 1 画素あたりの光線の数の目安。
   * 線形の値を受けてから、通常の描画と同じトーンマッピングと sRGB 化をして PNG にする
   */
  async pathTraceSnapshot(samples = 64, onProgress?: (s: number) => void) {
    const [{ WebGPUPathTracer, OIDNDenoiser }, { initUNetFromURL }] = await Promise.all([import('three-gpu-pathtracer/webgpu'), import('oidn-webgpu')]);
    const w = this.canvas.width, h = this.canvas.height;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pt: any = new WebGPUPathTracer(this.renderer);
    pt.renderToCanvas = false;
    pt.synchronizeRenderSize = false;
    pt.setSize(w, h);
    pt.dynamicLowRes = false;
    pt.renderDelay = 0;
    pt.maxBounces = 8;
    pt.maxSamples = samples;
    // 少ない光線の数でもざらつきを消す（Intel Open Image Denoise の学習済みの重み、public/oidn）
    const base = `${import.meta.env.BASE_URL}oidn/`;
    pt.setDenoiser(new OIDNDenoiser({ initUNetFromURL, auxWeightsUrl: `${base}rt_hdr_alb_nrm_small.tza`, colorWeightsUrl: `${base}rt_hdr_small.tza` }));
    this.controls.update();
    this.camera.updateMatrixWorld();
    this.onBeforeRender();
    await pt.setScene(this.scene, this.camera);
    let done = false;
    pt.addEventListener('complete', () => { done = true; });
    let n = 0;
    while (!done) {
      pt.renderSample();
      await new Promise((r) => setTimeout(r, 0));
      if (++n % 20 === 0) {
        const c = await pt.getSampleCountsAsync();
        onProgress?.(c.avg);
      }
    }
    const lin = new THREE.RenderTarget(w, h, { type: THREE.HalfFloatType });
    pt.renderTo(lin, { output: 'beauty' });
    const out = new THREE.RenderTarget(w, h, { type: THREE.UnsignedByteType });
    out.texture.colorSpace = THREE.NoColorSpace;
    const mat = new THREE.NodeMaterial();
    mat.fragmentNode = renderOutput(texture(lin.texture), this.renderer.toneMapping, THREE.SRGBColorSpace);
    const quad = new THREE.QuadMesh(mat);
    this.renderer.setRenderTarget(out);
    quad.render(this.renderer);
    const px = (await this.renderer.readRenderTargetPixelsAsync(out, 0, 0, w, h)) as Uint8Array;
    this.renderer.setRenderTarget(null);
    pt.dispose();
    lin.dispose();
    out.dispose();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    const img = g.createImageData(w, h);
    img.data.set(px.subarray(0, w * h * 4));
    g.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  /** 確認用: n フレーム描く（TRAA を収束させる） */
  renderFrames(n = 1) {
    for (let i = 0; i < n; i++) {
      this.onBeforeRender();
      this.pipeline.render();
    }
  }

  setBackdrop(id: string) {
    const b = BACKDROPS[id] ?? BACKDROPS.studio;
    this.scene.background = new THREE.Color(b.bg);
    for (const m of this.gridMats) m.color.set(b.plain ? '#20242c' : '#ffffff');
    // 図面に近い見え方では遠くから見るので、霧もその分だけ遠ざける
    const k = this.flat ? FLAT_K : 1;
    // 霧は遠くの床の端を隠すだけにする（近くに掛けると床が暗く沈み、霧の無いパストレースの画と違った）
    // 床の半径は 30m。20m から掛け始めて床の端（30m）で背景の色になる
    this.scene.fog = new THREE.Fog(b.bg, 20 * k, 31 * k);
    this.scene.environmentIntensity = b.env * (REAL.env ? REAL.envIntensity : 1);
    // 胴の内側など、環境の光を弱めた素材にも同じ環境を渡す（WebGPU では素材に渡さないと強さが効かない）。
    // 床とラグは弱めない（パストレースは素材の映り込みの強さを使わないので、それに合わせる）
    setSceneEnvironment(this.envMap, this.scene.environmentIntensity);
    // 床だけ環境の光を強める。照明の明るさを写真モードに合わせると床が写真モードの約半分の明るさになったので、
    // 写真モードの画で測った遠くの床の明るさ（線形で約 0.1）に合わせた値
    this.floorMat.envMap = this.envMap;
    this.floorMat.envMapIntensity = this.scene.environmentIntensity * 1.7;
    this.probes?.invalidate(); // 床の色が変わったので周りの映り込みを撮り直す
    this.floorMat.color.set(b.floor);
    this.floorMat.roughness = b.floorRough;
    // 実写テクスチャがあればそれを使い、なければ手続き生成のものへ戻す
    const real = b.wood ? REAL.textures.floorWood : b.plain ? undefined : REAL.textures.floorConcrete;
    if (real) {
      applySet(this.floorMat, real, 60); // 床は半径 30m の円
      this.floorMat.roughness = 1; // 粗さはテクスチャ側に任せる
      this.floorMat.color.set(b.wood ? '#ffffff' : b.floor).lerp(new THREE.Color('#ffffff'), 0.6);
    } else {
      this.floorMat.map = b.wood ? this.planks : b.plain ? null : this.concrete;
      this.floorMat.normalMap = null;
      this.floorMat.roughnessMap = null;
    }
    this.floorMat.needsUpdate = true;
    // 実写のラグは元の色を生かし、背景ごとの色味を半分だけ重ねる
    this.rugMat.color.set(b.rug);
    if (REAL.textures.rug) this.rugMat.color.lerp(new THREE.Color('#ffffff'), 0.5);
    // 太陽光のような点の光は、クロームに小さく白い点として飛んで映る。影を落とす役が主なので弱め、
    // 映り込みはソフトボックスの環境に任せる。
    // 写真モード（パストレース）と同じ明るさにするため π で割る。照明だけにして両方で撮ると、
    // 普段の描画のほうが約 3 倍明るかった（ヘッドの明るさ 0.68 対 0.20）
    this.key.intensity = (b.key * 0.7) / Math.PI;
    this.rim.intensity = 0.9 / Math.PI;
    this.spots.visible = !!b.spots;
  }

  preset(p: CameraPreset) {
    const s = PRESETS[p];
    const target = new THREE.Vector3(...s.target);
    const pos = new THREE.Vector3(...s.pos);
    if (this.flat) pos.sub(target).multiplyScalar(FLAT_K).add(target);
    this.saved = null;
    this.flyTo(pos, target);
  }

  /**
   * 小物を出すかの距離の判定に使う目の位置。図面に近い見え方では遠くから見ているが、
   * 画面の上の大きさはふつうの画角で近くから見たときと同じなので、その距離に換算する。
   */
  detailEye() {
    if (!this.flat) return this.camera.position;
    return this.camera.position.clone().sub(this.controls.target).divideScalar(FLAT_K).add(this.controls.target);
  }

  /** 床のマス目を出す・消す */
  setGrid(on: boolean) {
    this.grid.visible = on;
  }

  /** 選んでいるパーツの目印。box はパーツ全体（スタンド込み）の箱。null で消す */
  setMarker(box: THREE.Box3 | null) {
    this.marker.visible = !!box && !box.isEmpty();
    if (!box || box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const r = THREE.MathUtils.clamp(Math.max(size.x, size.z) / 2 + 0.04, 0.16, 0.75);
    this.marker.position.set(c.x, 0.016, c.z);
    this.marker.scale.set(r, 1, r);
  }

  /**
   * 左右のパネルに隠れていない所の真ん中が絵の真ん中になるよう、絵を横へずらす（ピクセル）。
   * 左のパネルの幅 left、右のパネルの幅 right。滑らかに動かす
   */
  setInset(left: number, right: number) {
    this.inset.want = (right - left) / 2;
  }

  /** ドラッグ中の円の道筋（中心・半径）。null で消す */
  showRing(center: { x: number; z: number } | null, r = 0) {
    this.ring.visible = !!center && r > 0.01;
    if (center) {
      this.ring.position.set(center.x, 0, center.z);
      this.ring.scale.set(r, 1, r);
    }
  }

  /**
   * 図面に近い見え方（狭い画角で遠くから）にする・戻す。視点は next の向きへ飛ぶ。
   * 真横の視点が水平になるよう、見下ろし角の制限もこの間だけ外す。
   */
  setFlat(on: boolean, next: CameraPreset) {
    this.flat = on;
    this.saved = null;
    this.controls.maxDistance = on ? 8 * FLAT_K : 8;
    this.controls.minDistance = on ? 0.35 * FLAT_K : 0.35;
    this.controls.maxPolarAngle = on ? Math.PI / 2 : Math.PI / 2 - 0.04;
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.near = 20 * (on ? FLAT_K : 1);
      fog.far = 31 * (on ? FLAT_K : 1);
    }
    this.preset(next);
  }

  /**
   * パーツへクローズアップ。全景の視点は覚えておく。
   * cost(カメラ位置) が小さい向きを選ぶ（他のパーツに隠れない角度を探すため）。
   */
  focus(sphere: THREE.Sphere, cost: (from: THREE.Vector3) => number = () => 0) {
    if (!this.saved) this.saved = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
    const cur = this.camera.position.clone().sub(this.controls.target);
    const az0 = Math.atan2(cur.x, cur.z);
    const dist = Math.max(0.75, (sphere.radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 1.45);
    let best: THREE.Vector3 | null = null;
    let bestScore = Infinity;
    const turns = [0, 30, -30, 60, -60, 100, -100, 140, -140, 180];
    [0.5, 0.9].forEach((elev, ei) => {
      turns.forEach((deg, ti) => {
        const az = az0 + (deg * Math.PI) / 180;
        const pos = new THREE.Vector3(Math.sin(az) * Math.cos(elev), Math.sin(elev), Math.cos(az) * Math.cos(elev)).multiplyScalar(dist).add(sphere.center);
        const score = cost(pos) * 100 + ti + ei * 4; // 隠れないこと最優先、次にいまの向きに近いこと
        if (score < bestScore) {
          bestScore = score;
          best = pos;
        }
      });
    });
    this.flyTo(best!, sphere.center.clone());
  }

  /** 全景へ戻る */
  unfocus() {
    if (!this.saved) return;
    this.flyTo(this.saved.pos, this.saved.target);
    this.saved = null;
  }

  /** 編集中のパーツが動いた分だけ視点も平行移動する */
  shift(delta: THREE.Vector3) {
    if (this.fly) {
      this.fly.toPos.add(delta);
      this.fly.toTarget.add(delta);
    } else {
      this.camera.position.add(delta);
      this.controls.target.add(delta);
    }
  }

  /** 注視点を center へ滑らかに移す（視点の向きと距離は保つ） */
  recenter(center: THREE.Vector3) {
    const delta = center.clone().sub(this.controls.target);
    this.flyTo(this.camera.position.clone().add(delta), center, 320);
  }

  /** いまの画面を JPEG の data URL で返す */
  capture() {
    if (this.photo?.active) this.photo.pt.renderSample(); // 写真モードの画（仕上がっていればノイズ除去後）
    else this.pipeline.render();
    return this.canvas.toDataURL('image/jpeg', 0.92);
  }

  private jump(p: CameraPreset) {
    this.camera.position.set(...PRESETS[p].pos);
    this.controls.target.set(...PRESETS[p].target);
    this.controls.update();
  }

  private flyTo(pos: THREE.Vector3, target: THREE.Vector3, ms = 650) {
    this.fly = {
      t0: performance.now(), ms,
      fromPos: this.camera.position.clone(), toPos: pos.clone(),
      fromTarget: this.controls.target.clone(), toTarget: target.clone(),
      fromFov: this.camera.fov, toFov: this.flat ? FLAT_FOV : FOV,
    };
    this.controls.enabled = false;
  }

  private frame(now: number) {
    if (this.fly) {
      const f = this.fly;
      const t = Math.min(1, (now - f.t0) / f.ms);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.camera.position.lerpVectors(f.fromPos, f.toPos, e);
      this.controls.target.lerpVectors(f.fromTarget, f.toTarget, e);
      if (f.fromFov !== f.toFov) {
        this.camera.fov = f.fromFov + (f.toFov - f.fromFov) * e;
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(this.controls.target);
      if (t >= 1) {
        this.fly = null;
        this.controls.enabled = true;
      }
    }
    if (!this.fly) {
      this.controls.update();
      this.keepTargetNearKit();
    }
    const ins = this.inset;
    if (Math.abs(ins.want - ins.now) > 0.3) {
      ins.now += (ins.want - ins.now) * 0.18;
      this.applyInset();
    } else if (ins.now !== ins.want) {
      ins.now = ins.want;
      this.applyInset();
    }
    if (this.marker.visible) this.markerMats[1].opacity = 0.6 + 0.3 * Math.sin(now / 260);
    const idle = !this.fly && !this.pointerDown && now - this.lastMove > PHOTO_DELAY;
    if (this.photoEnabled && idle && this.photo !== undefined) {
      try {
        if (this.photoStep()) return;
      } catch (e) {
        // 写真モードで問題が出たら、以後は通常の描画だけにする
        console.warn('写真モードを止めます', e);
        this.photo = undefined;
        this.onPhotoState('off');
      }
    }
    if (this.photo?.active) {
      this.photo.active = false;
      this.onPhotoState('off');
    }
    // 間接光を焼いたフレームは映り込みを撮らない（1 フレームの仕事を減らす。次のフレームから撮り直す）
    const baked = this.stepGi(now);
    if (!baked) this.probes?.step(this.sceneVersion(), this.probeTargets, now);
    this.onBeforeRender();
    this.pipeline.render();
    this.watchSpeed(now);
  }

  /**
   * 描画が重い端末では後処理を軽くする。通常の描画の 90 フレームの間隔の中央値が 28ms（約 36fps）を超えたら、
   * 間接光を外して組み直す
   */
  private watchSpeed(now: number) {
    const dt = now - this.lastFrame;
    this.lastFrame = now;
    if (dt <= 0 || dt > 200 || this.quality >= 1) return; // タブの切り替えなどの空白は数えない
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 90) return;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    this.frameTimes = [];
    if (sorted[45] > 28) {
      this.quality++;
      this.buildPipeline();
    }
  }

  private get webgpu() {
    return !!(this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend;
  }

  /** 写真モードを 1 フレーム進める。パストレースの画を出したら true（出せないうちは通常の描画） */
  private photoStep() {
    if (!this.webgpu || this.marker.visible) return false; // 選んだパーツの目印が出ている間は通常の描画
    const ph = this.photo;
    if (!ph) {
      if (!this.photoLoading) {
        this.photoLoading = true;
        void this.createPathTracer();
      }
      return false;
    }
    if (ph.busy) return false;
    if (!ph.active) {
      this.beforePhoto();
      const v = this.sceneVersion();
      if (v !== ph.version) {
        // 形が変わったので取り込み直す（形の探索用の木は別スレッドで作る）。その間は通常の描画
        ph.busy = true;
        this.camera.updateMatrixWorld();
        void ph.pt.setScene(this.scene, this.camera).then(() => {
          ph.version = v;
          ph.busy = false;
        }, (e: unknown) => {
          console.warn('写真モードを止めます', e);
          this.photo = undefined;
        });
        return false;
      }
      ph.pt.updateTransforms();
      ph.pt.updateCamera();
      ph.active = true;
      ph.done = false;
      ph.samples = 0;
      this.onPhotoState('tracing', 0);
    }
    ph.pt.renderSample();
    if (!ph.done && ++ph.samples % 30 === 0) {
      void ph.pt.getSampleCountsAsync().then((c: { avg: number }) => {
        if (ph.active && !ph.done) this.onPhotoState('tracing', Math.min(1, c.avg / PHOTO_SAMPLES));
      });
    }
    return true;
  }

  private async createPathTracer() {
    try {
      const [{ WebGPUPathTracer, OIDNDenoiser }, { initUNetFromURL }, { GenerateMeshBVHWorker }] = await Promise.all([
        import('three-gpu-pathtracer/webgpu'),
        import('oidn-webgpu'),
        import('three-mesh-bvh/worker'),
      ]);
      const pt = new WebGPUPathTracer(this.renderer);
      pt.maxBounces = 5; // クロームどうしの映り込みも 5 回で足りる（8 回より速い）
      pt.maxSamples = PHOTO_SAMPLES;
      pt.renderScale = PHOTO_SCALE;
      pt.frameBudget = PHOTO_FRAME_BUDGET;
      // 端末が GPU の時間を測れるなら、1 フレーム 30ms に収まる範囲で経路の数を自動で増減する
      pt.adaptiveFrameBudget = true;
      pt.targetFrameTime = 30;
      pt.minSamples = 2;
      pt.renderDelay = 120;
      pt.fadeDuration = 400;
      pt.setBVHWorker(GenerateMeshBVHWorker);
      // 少ない光の数でもざらつきを消す（Intel Open Image Denoise の学習済みの重み、public/oidn）
      const base = `${import.meta.env.BASE_URL}oidn/`;
      pt.setDenoiser(new OIDNDenoiser({ initUNetFromURL, auxWeightsUrl: `${base}rt_hdr_alb_nrm_small.tza`, colorWeightsUrl: `${base}rt_hdr_small.tza` }));
      const ph = { pt, version: -1, active: false, busy: false, done: false, samples: 0 };
      pt.addEventListener('complete', () => {
        ph.done = true;
        if (ph.active) this.onPhotoState('done', 1);
      });
      this.photo = ph;
    } catch (e) {
      console.warn('写真モードを使えません', e);
      this.photo = undefined;
    }
  }

  /** 2 本指などで視点を平行に動かしすぎて、キットが画面から消えないようにする */
  private keepTargetNearKit() {
    const t = this.controls.target;
    const k = this.flat ? 1.6 : 1;
    const x = THREE.MathUtils.clamp(t.x, -1.6 * k, 1.6 * k);
    const y = THREE.MathUtils.clamp(t.y, 0, 1.7);
    const z = THREE.MathUtils.clamp(t.z, -2.0 * k, 1.3 * k);
    if (x === t.x && y === t.y && z === t.z) return;
    const d = new THREE.Vector3(x - t.x, y - t.y, z - t.z);
    t.add(d);
    this.camera.position.add(d);
  }

  private applyInset() {
    const w = window.innerWidth, h = window.innerHeight;
    if (Math.abs(this.inset.now) < 0.5) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, this.inset.now, 0, w, h);
    this.camera.updateProjectionMatrix();
  }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.applyInset();
  }

  private bindTap() {
    let start: { x: number; y: number; t: number; id: number } | null = null;
    let touches = 0;
    const el = this.canvas;
    const aim = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      return this.raycaster;
    };
    const around = (e: PointerEvent): AimAround => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const f = (dx: number, dy: number) => {
        const r = new THREE.Raycaster();
        r.setFromCamera(new THREE.Vector2(((x + dx) / rect.width) * 2 - 1, -((y + dy) / rect.height) * 2 + 1), this.camera);
        return r;
      };
      return Object.assign(f, { touch: e.pointerType === 'touch' });
    };

    // パーツのドラッグ移動。掴めるのは dragStart が点を返したとき（セッティングのモードで選んだパーツ）だけ。
    // immediateDrag なら押した瞬間に掴む。そうでなければ長押し（約 0.35 秒、ほぼ動かさない）か Shift / Alt で掴み、
    // それまではふつうに視点を回す（かつやさんの指摘: 視点を回そうとしたらバスドラムが動いた）
    let drag: { id: number; plane: THREE.Plane; origin: THREE.Vector3; orbit: boolean; side: boolean } | null = null;
    // quick = 指でセッティングのパーツを押したとき。少し待つか指が動き出したら掴む。その前に 2 本目の指が来たら、
    // ピンチ・2 本指の操作として視点に任せる（1 本目がパーツの上でもズームできるように）
    let pending: { id: number; x: number; y: number; timer: number; grab: Grab; quick: boolean; pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
    const HOLD_MS = 350, HOLD_SLOP = 6, QUICK_MS = 90;
    const begin = (id: number, g: Grab, orbit: boolean) => {
      g.arm();
      const grab = g.point;
      // 掴んだ高さの水平面上を滑らせる。真横に近い視点では、画面に平行な縦の面の上で動かす（縦の動きは高さ）。
      // 視点の操作はドラッグの間だけ止める
      const look = this.camera.getWorldDirection(new THREE.Vector3());
      const side = Math.abs(look.y) < 0.5;
      const normal = side ? new THREE.Vector3(look.x, 0, look.z).normalize() : new THREE.Vector3(0, 1, 0);
      drag = { id, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, grab), origin: grab, orbit, side };
      this.controls.enabled = false;
      try { el.setPointerCapture(id); } catch { /* 指がもう離れている */ }
      el.style.cursor = 'grabbing';
      navigator.vibrate?.(12);
      this.onDragArm(true);
    };
    const cancelPending = () => {
      if (pending) clearTimeout(pending.timer);
      pending = null;
    };
    /** 指で掴むのが決まったとき: 待っている間に視点の操作が少し回した分を戻してから掴む */
    const grabQuick = () => {
      const p = pending;
      if (!p) return;
      clearTimeout(p.timer);
      pending = null;
      if (touches !== 1) return;
      this.camera.position.copy(p.pos);
      this.controls.target.copy(p.target);
      const c = this.controls as unknown as { _sphericalDelta: THREE.Spherical; _panOffset: THREE.Vector3; _scale: number };
      c._sphericalDelta?.set(0, 0, 0);
      c._panOffset?.set(0, 0, 0);
      c._scale = 1;
      begin(p.id, p.grab, true);
    };
    el.addEventListener('pointerdown', (e) => {
      // 2 本目の指が来たら、掴むのをやめて視点の操作（ピンチ・2 本指）にする
      if (pending && e.pointerId !== pending.id) cancelPending();
      if (drag || pending || touches > 0 || this.fly) return;
      const grab = this.dragStart(aim(e), around(e));
      if (!grab) return;
      if (this.immediateDrag && e.pointerType === 'touch') {
        const id = e.pointerId;
        pending = { id, x: e.clientX, y: e.clientY, grab, quick: true, pos: this.camera.position.clone(), target: this.controls.target.clone(),
          timer: window.setTimeout(() => { if (pending?.id === id) grabQuick(); }, QUICK_MS) };
        return; // 視点の操作にも指を知らせておく（2 本目が来たらそのままピンチになる）
      }
      if (this.immediateDrag || e.shiftKey || e.altKey) {
        e.stopImmediatePropagation();
        begin(e.pointerId, grab, false);
        return;
      }
      // 視点の回転はそのまま始める。指を動かさずに待てば、パーツを掴む
      const id = e.pointerId;
      pending = { id, x: e.clientX, y: e.clientY, grab, quick: false, pos: this.camera.position.clone(), target: this.controls.target.clone(), timer: window.setTimeout(() => {
        if (!pending || pending.id !== id) return;
        const g = pending.grab;
        pending = null;
        if (touches === 1) begin(id, g, true);
      }, HOLD_MS) };
    }, { capture: true });
    el.addEventListener('pointermove', (e) => {
      if (pending && e.pointerId === pending.id && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP) {
        if (pending.quick) grabQuick(); // 指が動き出したら、待たずに掴む
        else cancelPending();
      }
      if (!drag || e.pointerId !== drag.id) return;
      e.stopImmediatePropagation();
      const ray = aim(e).ray;
      if (!drag.side && Math.abs(ray.direction.y) < 0.06) return; // ほぼ水平な視線では床の上の位置が定まらない
      const p = ray.intersectPlane(drag.plane, new THREE.Vector3());
      if (p) this.onDragMove(p.x - drag.origin.x, p.z - drag.origin.z, drag.side ? p.y - drag.origin.y : 0);
    }, { capture: true });
    const drop = (e: PointerEvent) => {
      if (pending && e.pointerId === pending.id) cancelPending();
      if (!drag || e.pointerId !== drag.id) return;
      // 長押しで掴んだときは視点の操作も指を置いたのを知っているので、離したことも伝える（伝えないと指が残ったままになる）
      if (!drag.orbit) e.stopImmediatePropagation();
      drag = null;
      this.controls.enabled = true;
      el.style.cursor = '';
      this.onDragArm(false);
      this.onDragEnd();
    };
    el.addEventListener('pointerup', drop, { capture: true });
    el.addEventListener('pointercancel', drop, { capture: true });
    el.addEventListener('pointerdown', (e) => {
      touches += 1;
      start = touches === 1 ? { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId } : null;
    });
    const end = (e: PointerEvent, cancelled: boolean) => {
      touches = Math.max(0, touches - 1);
      const s = start;
      if (!s || s.id !== e.pointerId) return;
      start = null;
      if (cancelled || this.fly) return;
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8 || performance.now() - s.t > 400) return;
      this.onTap(aim(e), around(e));
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
  }
}
