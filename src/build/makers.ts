import { HOLDER_GLB, hasPart } from './parts';
import type { DrumKind, Kit, Maker } from '../model';

/**
 * メーカーごとの金属パーツの違い。各社の上位機種を手本にする。
 * 出典で確かめられたのは名前と種類まで（下の各行のコメント）。
 * ラグの外形は各社の上位機種の写真（販売店の商品写真・公式サイト）と照合し、blender/lugs.py で作った（lug-parts.glb）。
 */
export type LugStyle =
  | 'turret' // DW Collector's: 胴から突き出た円い糸巻き形。くびれをボルトが縦に貫く
  | 'compact' // TAMA Starclassic（MSL-SCT / MSL-SCB）: フープ側が高く、胴の中央へ 1/4 円で下がる。裾に段
  | 'onePiece' // YAMAHA Recording Custom: 上下の端が涙形にふくらみ、間を細い棒がつなぐ 1 本のラグ
  | 'bridge' // Pearl Masters（CL-100 / CL-250）: 片側ずつ、2 つの足で胴に乗る橋形。フープ側に真鍮のナット
  | 'round' // Gretsch USA Custom: 小さな卵形。フープ側が高く、なだらかに下がる
  | 'slim' // SONOR SQ2: ゴムの円座（APS）に立つ太い円柱を軸方向の角棒が貫き、フープ側に短い角の筒
  | 'tube' // Canopus Neo-Vintage: 真鍮の円柱を縦の筒が貫く。スネアは 1 本の長い筒、タム・バスドラムは上下に分かれる
  | 'mini'; // Ludwig Classic Maple（Mini Classic P2246D）: フープ側が広く高い台形で、先へ弧を描いて下がる。上面に溝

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
  steelT: (diameter: number, kind?: DrumKind) => number;
  /** スチールフープの上の縁が丸い玉縁（DW True Hoop） */
  roundTop?: boolean;
  /** ダイキャストフープの耳の形（丸い / 三角）と、ボルトの上の上の縁の切り欠き */
  diecastEar?: 'round' | 'tri';
  diecastNotch?: boolean;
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
  dw: { series: "Collector's", lug: 'turret', hoop: 'steel', roundTop: true, steelT: (d, kind) => (kind === 'snare' ? 0.003 : d <= 10 ? 0.0016 : 0.0023), mount: 'band', mountRubber: false, clawPad: 'felt', badge: 'oval' },
  // TAMA Starclassic Maple（販売店の仕様表）: 「Lugs: Proprietary」「Hoops: Die-cast」「Star-Cast mounting system」
  tama: { series: 'Starclassic Maple', lug: 'compact', hoop: 'diecast', diecastEar: 'round', diecastNotch: true, steelT: STEEL_23, mount: 'hoop', mountRubber: true, clawPad: 'rubber', badge: 'rect' },
  // YAMAHA Recording Custom（公式仕様）: 一体型の高張力ラグ、タム・フロアは 1.6mm スチールのトリプルフランジ、
  // バスドラムは木製フープ、Y.E.S.S. マウント（ブラケットと胴の接点を最小にする）
  yamaha: { series: 'Recording Custom', lug: 'onePiece', hoop: 'steel', steelT: () => 0.0016, mount: 'shell', mountRubber: false, clawPad: 'rubber', badge: 'rect' },
  // Pearl Masters Maple Pure（公式）: CL Bridge Lug、MasterCast ダイキャストフープ、R2 Air サスペンション、
  // ゴムの当て付きクロー（D054）
  pearl: { series: 'Masters Maple Pure', lug: 'bridge', hoop: 'diecast', diecastEar: 'tri', diecastNotch: true, steelT: STEEL_23, mount: 'ring', mountRubber: true, clawPad: 'rubber', badge: 'oval' },
  // Gretsch USA Custom（公式）: 4mm ダイキャストフープ、GTS（専用ラグ付きのサスペンション）、パッド付きクロー。
  // ボルト数（両面の合計）: タム 8〜12" は 10、13" は 12、14〜15" は 16 / フロア 13" は 12、14〜16" は 16、18" は 20 /
  // バスドラム 16〜18" は 16、22〜26" は 20
  gretsch: {
    series: 'USA Custom', lug: 'round', hoop: 'diecast', diecastEar: 'round', steelT: STEEL_23, mount: 'ring', mountRubber: false, clawPad: 'rubber', badge: 'round',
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
  // SONOR SQ2（公式）: 片側用ラグ（ネジ穴の間隔 1-1/4"、販売店の部品表記）、T.A.R. タムホルダー、APS（木と金属の間にゴム）。
  // フープは販売店の仕様で 2.3mm の Power Hoop（トリプルフランジ）。ダイキャストは注文時の選択肢
  sonor: { series: 'SQ2', lug: 'slim', hoop: 'steel', steelT: STEEL_23, mount: 'shell', mountRubber: true, clawPad: 'rubber', badge: 'rect' },
  // Canopus Neo-Vintage NV60-M2（公式）: 1.6mm のプレスのスチールフープ（トリプルフランジかは未確認、形は同じにしている）、DSS タムマウント標準
  canopus: { series: 'Neo-Vintage', lug: 'tube', hoop: 'steel', steelT: () => 0.0016, mount: 'ring', mountRubber: true, clawPad: 'felt', badge: 'oval' },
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
    // band（DW STM）: Blender のブラケット（tb12）は帯の下に吊るので、差し口はさらに下。上端 = 帯の下面
    case 'band': return hasPart('tb12_chrome') ? { y: -0.026 - 0.0026 - HOLDER_GLB.tb12H, z: R + 0.040 } : { y: -0.058, z: R + 0.043 };
    case 'ring': return { y: -0.06, z: R + 0.05 };
    case 'shell': return { y: -0.07, z: R + 0.04 };
    case 'hoop': return { y: -0.045, z: R + 0.05 };
  }
}
