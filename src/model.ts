// キットのデータモデル。長さはメートル、角度は度、口径・深さはインチで保持する。

export const INCH = 0.0254;

export type DrumKind = 'kick' | 'snare' | 'tom' | 'floor';
export type CymbalKind = 'hihat' | 'crash' | 'ride' | 'splash' | 'china';
export type ItemKind = DrumKind | CymbalKind;
export type HeadType = 'coated' | 'clear' | 'dot' | 'black' | 'calf';
export type SnareShell = 'brass' | 'steel' | 'wood' | 'paint' | 'matched';
export type CymbalFinish = 'standard' | 'dry' | 'brilliant';
export type ShellFinish = 'gloss' | 'satin' | 'wood' | 'sparkle' | 'pearl' | 'burst';
export type HardwareFinish = 'chrome' | 'black' | 'gold' | 'satin';
export type Maker = 'dw' | 'tama' | 'yamaha' | 'pearl' | 'gretsch' | 'ludwig' | 'sonor' | 'canopus';

interface Placement {
  id: string;
  x: number; // 左右（客席から見て右が +）
  z: number; // 前後（客席側が +）
  height: number; // ドラム: 打面中心の高さ / シンバル: カップ頂点の高さ
  yaw: number; // 向き
  tilt: number; // 傾き（向きの方向へ倒す）
}

export interface DrumItem extends Placement {
  type: 'drum';
  kind: DrumKind;
  diameter: number;
  depth: number;
  head: HeadType;
  snareShell?: SnareShell;
  /** スネアだけの胴の色（snareShell が 'paint' のとき） */
  shellColor?: { color: string; finish: ShellFinish };
  /** タムの取り付け。'kick' = 近くのバスドラムのホルダー（なければスタンド）、'stand' = 単独のスタンド。未指定は 'kick' */
  tomMount?: TomMount;
}

export type TomMount = 'kick' | 'stand';

export interface CymbalItem extends Placement {
  type: 'cymbal';
  kind: CymbalKind;
  diameter: number;
  finish: CymbalFinish;
}

export type KitItem = DrumItem | CymbalItem;

export interface Kit {
  version: 1;
  shell: { color: string; finish: ShellFinish };
  hardware: HardwareFinish;
  /** ラグなど金属パーツの形を決めるメーカー（古い保存データには無いので DW とみなす） */
  maker?: Maker;
  background: string;
  items: KitItem[];
}

export const THRONE = { x: 0.05, z: -0.98 };

export const KIND_LABEL: Record<ItemKind, string> = {
  kick: 'バスドラム',
  snare: 'スネア',
  tom: 'タム',
  floor: 'フロアタム',
  hihat: 'ハイハット',
  crash: 'クラッシュ',
  ride: 'ライド',
  splash: 'スプラッシュ',
  china: 'チャイナ',
};

export const HEAD_LABEL: Record<HeadType, string> = {
  coated: 'コーテッド',
  clear: 'クリア',
  dot: 'センタードット',
  black: 'ブラック',
  calf: 'カーフスキン',
};

export const TOM_MOUNT_LABEL: Record<TomMount, string> = { kick: 'バスドラム', stand: 'スタンド' };

export const SNARE_LABEL: Record<SnareShell, string> = {
  brass: '金属（金）',
  steel: '金属（銀）',
  wood: '木目',
  paint: 'スネアだけの色',
  matched: 'ほかの太鼓と同じ色',
};

export const FINISH_LABEL: Record<CymbalFinish, string> = {
  standard: '標準',
  dry: 'ドライ',
  brilliant: 'ブリリアント',
};

export const HARDWARE_LABEL: Record<HardwareFinish, string> = {
  chrome: 'クローム',
  black: 'ブラック',
  gold: 'ゴールド',
  satin: 'サテン',
};

export const MAKERS: Maker[] = ['dw', 'tama', 'yamaha', 'pearl', 'gretsch', 'ludwig', 'sonor', 'canopus'];
export const MAKER_LABEL: Record<Maker, string> = {
  dw: 'DW',
  tama: 'TAMA',
  yamaha: 'YAMAHA',
  pearl: 'Pearl',
  gretsch: 'Gretsch',
  ludwig: 'Ludwig',
  sonor: 'SONOR',
  canopus: 'Canopus',
};

export const SHELL_SWATCHES: { name: string; color: string; finish: ShellFinish }[] = [
  { name: 'ピアノブラック', color: '#0b0b0d', finish: 'gloss' },
  { name: 'ヴィンテージホワイト', color: '#e8e2d2', finish: 'gloss' },
  { name: 'チェリーレッド', color: '#7d0f14', finish: 'gloss' },
  { name: 'オーシャンブルー', color: '#123a6b', finish: 'gloss' },
  { name: 'エメラルド', color: '#0e4d3a', finish: 'gloss' },
  { name: 'サンセットオレンジ', color: '#c2551a', finish: 'gloss' },
  { name: 'マットグレー', color: '#4a4d52', finish: 'satin' },
  { name: 'ナチュラルメイプル', color: '#d2a468', finish: 'wood' },
  { name: 'ウォルナット', color: '#6b4226', finish: 'wood' },
  { name: 'タバコバースト', color: '#d08a2e', finish: 'burst' },
  { name: 'チェリーバースト', color: '#b3261e', finish: 'burst' },
  { name: 'ホワイトパール', color: '#efece2', finish: 'pearl' },
  { name: 'ブラックパール', color: '#3a3a40', finish: 'pearl' },
  { name: 'シルバースパークル', color: '#c9ccd2', finish: 'sparkle' },
  { name: 'ゴールドスパークル', color: '#c79a3a', finish: 'sparkle' },
  { name: 'レッドスパークル', color: '#a3161c', finish: 'sparkle' },
];

interface Range {
  min: number;
  max: number;
  step: number;
}

export const DRUM_SIZES: Record<DrumKind, { diameter: Range; depth: Range }> = {
  kick: { diameter: { min: 16, max: 26, step: 2 }, depth: { min: 12, max: 20, step: 1 } },
  snare: { diameter: { min: 10, max: 15, step: 1 }, depth: { min: 3, max: 8, step: 0.5 } },
  tom: { diameter: { min: 6, max: 14, step: 1 }, depth: { min: 5, max: 12, step: 0.5 } },
  floor: { diameter: { min: 14, max: 18, step: 1 }, depth: { min: 12, max: 18, step: 1 } },
};

export const CYMBAL_SIZES: Record<CymbalKind, Range> = {
  hihat: { min: 12, max: 16, step: 1 },
  crash: { min: 14, max: 20, step: 1 },
  ride: { min: 18, max: 24, step: 1 },
  splash: { min: 6, max: 12, step: 1 },
  china: { min: 12, max: 22, step: 1 },
};

export function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

/** 配置スライダーの可動範囲 */
export function placementLimits(item: KitItem) {
  const pos = { min: -1.6, max: 1.6 };
  let height: { min: number; max: number } | null;
  let tilt: { min: number; max: number } | null;
  if (item.type === 'cymbal') {
    height = { min: 0.5, max: 1.9 };
    tilt = item.kind === 'hihat' ? null : { min: -15, max: 50 };
  } else if (item.kind === 'kick') {
    height = null;
    tilt = null;
  } else if (item.kind === 'floor') {
    height = { min: item.depth * INCH + 0.12, max: 1.0 };
    tilt = { min: -8, max: 12 };
  } else if (item.kind === 'snare') {
    height = { min: item.depth * INCH + 0.28, max: 1.0 };
    tilt = { min: -15, max: 25 };
  } else {
    height = { min: 0.45, max: 1.4 };
    tilt = { min: -10, max: 45 };
  }
  return { pos, height, tilt };
}

/** 奏者（スローン）の方を向く yaw（度） */
export function faceThrone(x: number, z: number) {
  const dx = THRONE.x - x;
  const dz = THRONE.z - z;
  return Math.round((Math.atan2(-dx, -dz) * 180) / Math.PI);
}

let seq = 0;
export function newId() {
  seq += 1;
  return `i${Date.now().toString(36)}${seq}`;
}

function drum(kind: DrumKind, diameter: number, depth: number, x: number, z: number, height: number, tilt: number, extra: Partial<DrumItem> = {}): DrumItem {
  return {
    id: newId(), type: 'drum', kind, diameter, depth, x, z, height, tilt,
    yaw: kind === 'kick' ? 0 : faceThrone(x, z),
    head: kind === 'snare' ? 'coated' : 'clear',
    ...(kind === 'snare' ? { snareShell: 'steel' as SnareShell } : {}),
    ...extra,
  };
}

function cymbal(kind: CymbalKind, diameter: number, x: number, z: number, height: number, tilt: number): CymbalItem {
  return { id: newId(), type: 'cymbal', kind, diameter, finish: 'standard', x, z, height, tilt, yaw: faceThrone(x, z) };
}

/** 標準的な 5 点キット + ハイハット / クラッシュ×2 / ライド */
export function presetKit(): Kit {
  return {
    version: 1,
    shell: { color: '#7d0f14', finish: 'gloss' },
    hardware: 'chrome',
    maker: 'dw',
    background: 'studio',
    items: [
      // DW 公式の 5 点キット（22/10/12/16 と 14 のスネア）の写真を手本にした配置。
      // タムはバスドラムのすぐ上で並べ、クラッシュはタムの上、ライドはフロアタムの外側の少し低い位置。
      drum('kick', 22, 16, 0, 0.04, 0, 0, { head: 'coated' }),
      drum('snare', 14, 5.5, 0.26, -0.48, 0.64, 4),
      drum('tom', 10, 7, 0.16, -0.02, 0.8, 12),
      drum('tom', 12, 8, -0.15, -0.02, 0.82, 12),
      drum('floor', 16, 16, -0.46, -0.44, 0.64, 2),
      cymbal('hihat', 14, 0.56, -0.4, 0.86, 0),
      cymbal('crash', 16, 0.32, 0.12, 1.16, 14),
      cymbal('crash', 18, -0.3, 0.16, 1.2, 14),
      cymbal('ride', 20, -0.62, -0.24, 0.98, 12),
    ],
  };
}

// 追加するときの置き場所。デフォルト配置（DW 公式の 5 点キットの写真が手本）のすぐ外側で、スローンから手の届く距離（約 0.9〜1.2m）に置く。
// 重なるときは main.ts の add が周りの空いた所を探す
const ADD_DEFAULTS: Record<ItemKind, () => KitItem> = {
  kick: () => drum('kick', 22, 16, -0.6, 0.04, 0, 0, { head: 'coated' }), // 2 台目はいまのバスドラムの右隣
  snare: () => drum('snare', 13, 5, 0.6, -0.1, 0.7, 4), // サブスネアはハイハットの外側の奥
  tom: () => drum('tom', 13, 9, -0.45, -0.04, 0.84, 12), // 12" タムの右隣
  floor: () => drum('floor', 14, 14, -0.8, -0.2, 0.62, 2), // 16" フロアタムの右奥
  hihat: () => cymbal('hihat', 12, -0.8, -0.62, 0.9, 0), // リモートハイハットはフロアタムの右
  crash: () => cymbal('crash', 17, 0.62, -0.2, 1.25, 14), // ハイハットの上の外側
  ride: () => cymbal('ride', 20, 0.72, -0.1, 1.02, 12),
  splash: () => cymbal('splash', 10, 0.05, 0.12, 1.1, 14), // 2 枚のクラッシュの間、タムの奥
  china: () => cymbal('china', 18, -0.58, -0.05, 1.28, 14), // 右のクラッシュの外側
};

export function createItem(kind: ItemKind, kit: Kit): KitItem {
  const item = ADD_DEFAULTS[kind]();
  // 同じ場所に重ならないよう、同種の数だけ少しずらす
  const same = kit.items.filter((i) => i.kind === kind).length;
  item.x = clamp(item.x + (item.x >= 0 ? 1 : -1) * same * 0.12, -1.6, 1.6);
  item.z = clamp(item.z + same * 0.1, -1.6, 1.6);
  if (item.kind !== 'kick') item.yaw = faceThrone(item.x, item.z);
  return item;
}

export function itemTitle(item: KitItem) {
  const size = item.type === 'drum' ? `${item.diameter}"×${item.depth}"` : `${item.diameter}"`;
  return `${KIND_LABEL[item.kind]} ${size}`;
}

const STORAGE_KEY = 'drumgarage.kit.v1';

export function saveKit(kit: Kit) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kit));
  } catch {
    /* 保存できなくても編集は続けられる */
  }
}

export function loadKit(): Kit | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const kit = JSON.parse(raw) as Kit;
    return kit.version === 1 && Array.isArray(kit.items) ? kit : null;
  } catch {
    return null;
  }
}
