import type { Maker } from '../model';

/** スナッピーのひもの種類。clear = 透明の樹脂（DW の写真）、black = 黒い帯（TAMA の写真）、cord = 細いコード（YAMAHA の写真） */
export type StrapKind = 'clear' | 'black' | 'cord';

/**
 * メーカーごとのストレイナー（スロウオフ）とバットプレート。部品は Blender で作った GLB
 * （DW は snare-parts.glb、ほかは blender/strainers.py の strainer-parts.glb）。
 * 原点 = 胴の表面で、ひもが留め具から下へ出る高さ。寸法は販売写真からの目分量（型番は strainers.py の説明）。
 */
export interface StrainerSpec {
  part: string;
  butt: string;
  /** 胴の表面から、留め具を出たひもまで（ストレイナー側 / バット側） */
  strapX: number;
  buttStrapX: number;
  /** 胴の下端から、ひもの出口まで */
  clampAbove: number;
  /** ひもの出口から部品のいちばん上まで（浅い胴に入るかの判定） */
  height: number;
  /** 胴との間のガスケット: [周方向の幅, 高さ, 中心の高さ（出口から）] */
  gasket: [number, number, number];
  buttGasket: [number, number, number];
  strap: StrapKind;
  /** スナッピーの本数（公表値。わからないものは 20） */
  strands: number;
  /** 端板が真鍮か（DW は公式に "brass end clips"）。ほかは金具と同じ色 */
  brassPlate: boolean;
}

export const STRAINERS: Record<Maker, StrainerSpec> = {
  dw: { part: 'strainer', butt: 'buttplate', strapX: 0.031, buttStrapX: 0.0215, clampAbove: 0.030, height: 0.060,
    gasket: [0.036, 0.058, 0.029], buttGasket: [0.062, 0.026, 0.012], strap: 'clear', strands: 20, brassPlate: true },
  // MLS50A / MLS50B、スナッピー MS20RL14C（20 本）
  tama: { part: 'strainer_tama', butt: 'butt_tama', strapX: 0.018, buttStrapX: 0.017, clampAbove: 0.028, height: 0.084,
    gasket: [0.026, 0.040, 0.031], buttGasket: [0.024, 0.034, 0.028], strap: 'black', strands: 20, brassPlate: false },
  // Q タイプ / DC3 タイプ、SN1425H（25 本）
  yamaha: { part: 'strainer_yamaha', butt: 'butt_yamaha', strapX: 0.016, buttStrapX: 0.016, clampAbove: 0.028, height: 0.062,
    gasket: [0.026, 0.040, 0.029], buttGasket: [0.024, 0.032, 0.025], strap: 'cord', strands: 25, brassPlate: false },
  // SR017、SN1420I（20 本）
  pearl: { part: 'strainer_pearl', butt: 'butt_pearl', strapX: 0.017, buttStrapX: 0.016, clampAbove: 0.028, height: 0.078,
    gasket: [0.028, 0.050, 0.036], buttGasket: [0.030, 0.024, 0.011], strap: 'clear', strands: 20, brassPlate: false },
  // Lightning、木の USA Custom は 20 本か 42 本を選べる（20 本にしている）
  gretsch: { part: 'strainer_gretsch', butt: 'butt_gretsch', strapX: 0.016, buttStrapX: 0.016, clampAbove: 0.028, height: 0.072,
    gasket: [0.027, 0.040, 0.025], buttGasket: [0.024, 0.022, 0.011], strap: 'clear', strands: 20, brassPlate: false },
  // P85AC と P32、20 本
  ludwig: { part: 'strainer_ludwig', butt: 'butt_ludwig', strapX: 0.015, buttStrapX: 0.015, clampAbove: 0.026, height: 0.092,
    gasket: [0.026, 0.060, 0.041], buttGasket: [0.028, 0.024, 0.019], strap: 'clear', strands: 20, brassPlate: false },
  // Dual Glide System
  sonor: { part: 'strainer_sonor', butt: 'butt_sonor', strapX: 0.016, buttStrapX: 0.016, clampAbove: 0.028, height: 0.075,
    gasket: [0.034, 0.040, 0.045], buttGasket: [0.032, 0.018, 0.028], strap: 'clear', strands: 20, brassPlate: false },
  // CSA-20S
  canopus: { part: 'strainer_canopus', butt: 'butt_canopus', strapX: 0.016, buttStrapX: 0.016, clampAbove: 0.028, height: 0.081,
    gasket: [0.024, 0.050, 0.034], buttGasket: [0.024, 0.024, 0.019], strap: 'clear', strands: 20, brassPlate: false },
};
