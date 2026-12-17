import type { DrumKind, Kit, Maker } from '../model';

/**
 * メーカーごとの金属パーツの違い。各社の上位機種を手本にする。
 * 出典で確かめられたのは名前と種類まで（下の各行のコメント）。ラグなどの外形は写真で照合できておらず、近い形で作っている。
 */
export type LugStyle =
  | 'turret' // 上下別々の小さな鋳物ラグ
  | 'compact' // 上下別々の角ばったラグ
  | 'onePiece' // 上下をつなぐ 1 本の長いラグ
  | 'bridge' // 2 か所の小さな足で胴に留まる橋形のラグ
  | 'round' // 上下別々の丸い小型ラグ
  | 'slim' // 上下別々の細身のラグ（ネジ穴の間隔が狭い）
  | 'mini'; // 上下別々の小型で軽いラグ

export type HoopStyle = 'steel' | 'diecast';

export type TomMount =
  | 'band' // テンションボルトに留める帯（胴に穴を開けない）
  | 'ring' // フープの下でテンションボルトに留める吊り下げ式のマウント
  | 'shell' // 胴に直接付けるブラケット（接点を小さくしたもの）
  | 'hoop'; // フープに取り付けるマウント

export interface MakerSpec {
  series: string;
  lug: LugStyle;
  hoop: HoopStyle;
  /** スチールフープの板厚 [m]。diameter はインチ */
  steelT: (diameter: number) => number;
  mount: TomMount;
  /** マウントにゴムの緩衝材が付くか */
  mountRubber: boolean;
  /** クローの当て: フェルト / ゴム */
  clawPad: 'felt' | 'rubber';
  badge: 'oval' | 'round' | 'rect' | 'keystone';
  /** 片側のテンションボルト数。undefined なら共通の既定値 */
  lugs?: (kind: DrumKind, diameter: number) => number | undefined;
}

const STEEL_23 = (d: number) => (d <= 10 ? 0.0016 : 0.0023);

export const MAKER_SPECS: Record<Maker, MakerSpec> = {
  // DW Collector's: タレットラグ、True Hoop（8"・10" は 1.6mm、16" は 2.3mm）、STM、フェルト付きクロー
  dw: { series: "Collector's", lug: 'turret', hoop: 'steel', steelT: STEEL_23, mount: 'band', mountRubber: false, clawPad: 'felt', badge: 'oval' },
  // TAMA Starclassic Maple（販売店の仕様表）: 「Lugs: Proprietary」「Hoops: Die-cast」「Star-Cast mounting system」
  tama: { series: 'Starclassic Maple', lug: 'compact', hoop: 'diecast', steelT: STEEL_23, mount: 'hoop', mountRubber: true, clawPad: 'rubber', badge: 'rect' },
  // YAMAHA Recording Custom（公式仕様）: 一体型の高張力ラグ、タム・フロアは 1.6mm スチールのトリプルフランジ、
  // バスドラムは木製フープ、Y.E.S.S. マウント（ブラケットと胴の接点を最小にする）
  yamaha: { series: 'Recording Custom', lug: 'onePiece', hoop: 'steel', steelT: () => 0.0016, mount: 'shell', mountRubber: false, clawPad: 'rubber', badge: 'rect' },
  // Pearl Masters Maple Pure（公式）: CL Bridge Lug、MasterCast ダイキャストフープ、R2 Air サスペンション、
  // ゴムの当て付きクロー（D054）
  pearl: { series: 'Masters Maple Pure', lug: 'bridge', hoop: 'diecast', steelT: STEEL_23, mount: 'ring', mountRubber: true, clawPad: 'rubber', badge: 'oval' },
  // Gretsch USA Custom（公式）: 4mm ダイキャストフープ、GTS（専用ラグ付きのサスペンション）、パッド付きクロー。
  // ボルト数（両面の合計）: タム 8〜12" は 10、13" は 12、14〜15" は 16 / フロア 13" は 12、14〜16" は 16、18" は 20 /
  // バスドラム 16〜18" は 16、22〜26" は 20
  gretsch: {
    series: 'USA Custom', lug: 'round', hoop: 'diecast', steelT: STEEL_23, mount: 'ring', mountRubber: false, clawPad: 'rubber', badge: 'round',
    lugs: (kind, d) => {
      if (kind === 'tom') return d <= 12 ? 5 : d <= 13 ? 6 : 8;
      if (kind === 'floor') return d <= 13 ? 6 : d <= 16 ? 8 : 10;
      if (kind === 'kick') return d <= 18 ? 8 : 10;
      return undefined;
    },
  },
  // Ludwig Classic Maple（Ludwig のカタログ・Modern Drummer の紹介記事）: 小型で軽量の Mini-Classic ラグ、
  // トリプルフランジのスチールフープ（板厚の記載なし）、ラグの穴を使う Atlas マウント、絶縁付きクロー、
  // 鋳造真鍮の Keystone バッジ
  ludwig: { series: 'Classic Maple', lug: 'mini', hoop: 'steel', steelT: STEEL_23, mount: 'shell', mountRubber: false, clawPad: 'rubber', badge: 'keystone' },
  // SONOR SQ2（公式）: 片側用ラグ（ネジ穴の間隔 1-1/4"、販売店の部品表記）、ダイキャストフープを選べる、
  // T.A.R. タムホルダー、APS（木と金属の間にゴム）
  sonor: { series: 'SQ2', lug: 'slim', hoop: 'diecast', steelT: STEEL_23, mount: 'shell', mountRubber: true, clawPad: 'rubber', badge: 'rect' },
  // Canopus Neo-Vintage NV60-M2（公式）: 1.6mm スチールフープ、DSS タムマウント標準
  canopus: { series: 'Neo-Vintage', lug: 'turret', hoop: 'steel', steelT: () => 0.0016, mount: 'ring', mountRubber: true, clawPad: 'felt', badge: 'oval' },
};

export function makerOf(kit: Kit): Maker {
  return kit.maker ?? 'dw';
}

export function makerSpec(kit: Kit): MakerSpec {
  return MAKER_SPECS[makerOf(kit)];
}

/** タムアームを差す位置（ドラム本体の座標）。-Y が胴の奥、+Z が奏者と反対側 */
export function tomArmAttach(kit: Kit, R: number): { y: number; z: number } {
  switch (makerSpec(kit).mount) {
    case 'band': return { y: -0.058, z: R + 0.043 };
    case 'ring': return { y: -0.06, z: R + 0.05 };
    case 'shell': return { y: -0.07, z: R + 0.04 };
    case 'hoop': return { y: -0.045, z: R + 0.05 };
  }
}
