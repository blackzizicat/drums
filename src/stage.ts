import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { buildThrone } from './build/hardware';
import { concreteTexture, plankTexture, rugTexture } from './build/materials';
import { REAL, applySet } from './assets';

/** 指の位置から dx, dy ピクセルずらした所へのレイ（細いパーツを指で押しやすくするため、周りも調べる） */
export type AimAround = (dx: number, dy: number) => THREE.Raycaster;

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

// 後処理込みで 60fps を保つため 2 倍まで（4x MSAA があるので輪郭は十分滑らか）
const PIXEL_RATIO = Math.min(window.devicePixelRatio, 2);

/** 画面の四隅をわずかに落として視線を中央へ集める */
const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, strength: { value: 0.38 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float strength; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float d = length((vUv - 0.5) * vec2(1.0, 0.8));
      c.rgb *= 1.0 - strength * smoothstep(0.28, 0.72, d);
      gl_FragColor = c;
    }`,
};

/** 縁がなだらかに暗くなる面光源の模様（ソフトボックスの拡散布）。映り込みの輪郭が自然になる。 */
let softboxTex: THREE.Texture | null = null;
function softbox() {
  if (softboxTex) return softboxTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 128, 128);
    // 中央は均一に明るく、縁の 15% ほどで落ちる
    for (const [axis, len] of [[0, 128], [1, 128]] as const) {
      const grad = axis === 0 ? g.createLinearGradient(0, 0, len, 0) : g.createLinearGradient(0, 0, 0, len);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.15, 'rgba(255,255,255,1)');
      grad.addColorStop(0.85, 'rgba(255,255,255,1)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.globalCompositeOperation = axis === 0 ? 'source-over' : 'destination-in';
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    }
  }
  softboxTex = new THREE.CanvasTexture(c);
  softboxTex.colorSpace = THREE.SRGBColorSpace;
  return softboxTex;
}

/**
 * 映り込み用の環境。撮影スタジオのように大きなソフトボックスを並べる。
 * 実写の HDRI があれば背景に使い、その上にソフトボックスを足す（HDRI だけでは光源が小さく、
 * ラッカーやクロームに映る光が点になって物足りない）。
 * 車の撮影と同じく、縦長のストリップを左右前方と後方に置くと、円筒の胴に縦の光の帯が映る。
 */
function studioEnvironment(renderer: THREE.WebGLRenderer, hdr: THREE.Texture | null) {
  const env = new THREE.Scene();
  if (hdr) {
    env.background = hdr;
    env.backgroundIntensity = 0.8;
  } else {
    env.add(new THREE.Mesh(new THREE.BoxGeometry(24, 12, 24), new THREE.MeshBasicMaterial({ color: '#30333a', side: THREE.BackSide })));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshBasicMaterial({ color: '#7d766f' }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1;
    env.add(floor);
  }
  // azimuth: 真上から見た向き（0 = 客席側 +Z、正 = 客席から見て右 +X）。距離 9m に置き、キットの中心を向ける。
  const box = (w: number, h: number, color: string, power: number, azimuthDeg: number, y: number) => {
    const a = (azimuthDeg * Math.PI) / 180;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), map: softbox(), side: THREE.DoubleSide }),
    );
    m.position.set(Math.sin(a) * 9, y, Math.cos(a) * 9);
    m.lookAt(0, 0.8, 0);
    env.add(m);
  };
  // 天井の大きなソフトボックス（シンバルの上面とヘッドに映る）
  const top = new THREE.Mesh(new THREE.PlaneGeometry(7, 5), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(2.6), map: softbox(), side: THREE.DoubleSide }));
  top.position.set(0, 7, 0.6);
  top.rotation.x = Math.PI / 2;
  env.add(top);
  box(2.2, 7.5, '#fff1de', 7, 42, 2.8); // キー側の縦ストリップ（客席右前）
  box(2.2, 7.5, '#e4eeff', 5, -38, 2.8); // 反対側（客席左前、やや青）
  // 正面の弱い大きな面。正面向きの金具（バスドラムのクローなど）が黒く沈まないよう、
  // 斜めのカメラ（方位 +35°・見下ろし 15°）の向きまで覆う幅にする（左右 ±48°、見上げ 30° まで）
  box(20, 5.5, '#ffffff', 1.1, 0, 3);
  box(1.4, 6, '#ffffff', 4.5, 140, 2.6); // 後方のリムライト（輪郭を光らせる）
  box(1.4, 6, '#ffe6cc', 4, -145, 2.6);
  box(5, 1.2, '#ffffff', 3, 180, 4.2); // 奥の横長ストリップ（フープの上縁に映る）
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0.015).texture;
  pmrem.dispose();
  env.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  });
  return tex;
}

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

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  /** 画面タップ（ドラッグではない）時に呼ばれる。around(dx, dy) は指の位置から dx, dy ピクセルずらしたレイ */
  onTap: (raycaster: THREE.Raycaster, around: AimAround) => void = () => {};
  /** 指を置いた位置がドラッグできるパーツなら、その掴んだ点を返す */
  dragStart: (raycaster: THREE.Raycaster, around: AimAround) => THREE.Vector3 | null = () => null;
  /** true: 選んだパーツを押した瞬間に掴む（セッティングのモード）。false: 長押ししてから掴む */
  immediateDrag = false;
  /** パーツを掴んだ（true）・離した（false）とき */
  onDragArm: (on: boolean) => void = () => {};
  /** 掴んだ点からの移動量（メートル）。dy は真横の視点で縦に動かした量（高さ）。真上や斜めの視点では 0 */
  onDragMove: (dx: number, dz: number, dy: number) => void = () => {};
  onDragEnd: () => void = () => {};
  /** 毎フレーム、描画の直前に呼ばれる */
  onBeforeRender: () => void = () => {};

  private composer!: EffectComposer;
  private raycaster = new THREE.Raycaster();
  private fly: Fly | null = null;
  private key: THREE.DirectionalLight;
  private spots = new THREE.Group();
  private floorMat = new THREE.MeshStandardMaterial({ envMapIntensity: 0.35 });
  private rugMat = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.25, map: rugTexture(), bumpMap: rugTexture(), bumpScale: 1.2 });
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

  constructor(private canvas: HTMLCanvasElement) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(PIXEL_RATIO);
    r.toneMapping = THREE.NeutralToneMapping; // 選んだ色が濁らない
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    // PCFSoftShadowMap は r186 で廃止。PCF + shadow.radius でぼかす
    r.shadowMap.type = THREE.PCFShadowMap;

    this.scene.environment = studioEnvironment(r, REAL.env);
    this.scene.environmentRotation.y = REAL.envRotation;
    if (REAL.textures.rug) {
      applySet(this.rugMat, REAL.textures.rug, 2.7, 2.3);
      this.rugMat.bumpMap = null;
    }

    // 後処理: MSAA → 接地の陰影(GTAO) → 周辺減光 → トーンマッピング
    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const gtao = new GTAOPass(this.scene, this.camera, 1, 1);
    gtao.updateGtaoMaterial({ radius: 0.16, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 16 });
    // ノイズ除去を強めに（弱いと暗部に白い点が残る）
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 12, radiusExponent: 1, rings: 3, samples: 16 });
    this.composer.addPass(gtao);
    // 金属やラッカーに映る光源のきらめきだけを、レンズのにじみとして足す（トーンマッピング前の明るさで判定）。
    // しきい値が低いとシンバルの縁などが光って見えるので、ソフトボックスの映り込み（明るさ 5〜7）より上だけにする。
    // 点光源（キーライト）がシンバルやクロームに作るごく小さな映り込みは、明るさが数百にもなり、そのままでは
    // 大きな光の玉ににじんで作り物っぽく見えた（アプリの画面を撮って確認）。にじませる明るさに上限を設け、にじみも狭くする
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.06, 0.12, 8);
    const hp = bloom.materialHighPassFilter;
    hp.fragmentShader = hp.fragmentShader.replace(
      'gl_FragColor = mix( outputColor, texel, alpha );',
      'vec4 c = mix( outputColor, texel, alpha ); float l = max( max( c.r, c.g ), c.b ); gl_FragColor = l > 10.0 ? c * ( 10.0 / l ) : c;',
    );
    hp.needsUpdate = true;
    this.composer.addPass(bloom);
    this.composer.addPass(new ShaderPass(VignetteShader));
    this.composer.addPass(new OutputPass());

    // ライト
    // 環境マップが主な補助光なので、半球光は控えめに（強いと陰影が平らになる）
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#30281f', 0.18));
    const key = (this.key = new THREE.DirectionalLight('#fff4e6', 2.6));
    key.position.set(2.6, 5, 3.2);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.012;
    key.shadow.radius = 4;
    Object.assign(key.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 0.5, far: 14 });
    this.scene.add(key);
    const rim = new THREE.DirectionalLight('#bcd4ff', 0.9);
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
    this.jump('quarter');

    this.bindTap();
    window.addEventListener('resize', () => this.resize());
    this.resize();
    r.setAnimationLoop((t) => this.frame(t));
  }

  setBackdrop(id: string) {
    const b = BACKDROPS[id] ?? BACKDROPS.studio;
    this.scene.background = new THREE.Color(b.bg);
    for (const m of this.gridMats) m.color.set(b.plain ? '#20242c' : '#ffffff');
    // 図面に近い見え方では遠くから見るので、霧もその分だけ遠ざける
    const k = this.flat ? FLAT_K : 1;
    this.scene.fog = new THREE.Fog(b.bg, 4.5 * k, 13 * k);
    this.scene.environmentIntensity = b.env * (REAL.env ? REAL.envIntensity : 1);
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
    this.key.intensity = b.key * 0.7;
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
      fog.near = 4.5 * (on ? FLAT_K : 1);
      fog.far = 13 * (on ? FLAT_K : 1);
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
    this.composer.render();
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
    this.onBeforeRender();
    this.composer.render();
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
    this.composer.setPixelRatio(PIXEL_RATIO);
    this.composer.setSize(w, h);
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
      return (dx, dy) => {
        const r = new THREE.Raycaster();
        r.setFromCamera(new THREE.Vector2(((x + dx) / rect.width) * 2 - 1, -((y + dy) / rect.height) * 2 + 1), this.camera);
        return r;
      };
    };

    // パーツのドラッグ移動。掴めるのは dragStart が点を返したとき（セッティングのモードで選んだパーツ）だけ。
    // immediateDrag なら押した瞬間に掴む。そうでなければ長押し（約 0.35 秒、ほぼ動かさない）か Shift / Alt で掴み、
    // それまではふつうに視点を回す（かつやさんの指摘: 視点を回そうとしたらバスドラムが動いた）
    let drag: { id: number; plane: THREE.Plane; origin: THREE.Vector3; orbit: boolean; side: boolean } | null = null;
    let pending: { id: number; x: number; y: number; timer: number; grab: THREE.Vector3 } | null = null;
    const HOLD_MS = 350, HOLD_SLOP = 6;
    const begin = (id: number, grab: THREE.Vector3, orbit: boolean) => {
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
    el.addEventListener('pointerdown', (e) => {
      if (drag || pending || touches > 0 || this.fly) return;
      const grab = this.dragStart(aim(e), around(e));
      if (!grab) return;
      if (this.immediateDrag || e.shiftKey || e.altKey) {
        e.stopImmediatePropagation();
        begin(e.pointerId, grab, false);
        return;
      }
      // 視点の回転はそのまま始める。指を動かさずに待てば、パーツを掴む
      const id = e.pointerId;
      pending = { id, x: e.clientX, y: e.clientY, grab, timer: window.setTimeout(() => {
        if (!pending || pending.id !== id) return;
        const g = pending.grab;
        pending = null;
        if (touches === 1) begin(id, g, true);
      }, HOLD_MS) };
    }, { capture: true });
    el.addEventListener('pointermove', (e) => {
      if (pending && e.pointerId === pending.id && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP) cancelPending();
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
