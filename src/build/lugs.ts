import type { LugStyle } from './makers';
import { hasPart } from './parts';

// メーカーごとのラグ（public/models/lug-parts.glb、blender/lugs.py で生成）の寸法の決まりごと。
// 部品は「原点 = 胴の表面、+X = 外向き、+Y = ヘッド（フープ）側」。下側のヘッド用は X 軸まわりに半回転して置く。
// 片側用ラグは原点がフープ側の端で、胴の中央へ -Y に len だけ伸びる。タレットは原点が中心で、上下どちらからもボルトが入る。

export interface LugParts {
  name: string;
  gasket?: string;
  nut?: string;
  /** 胴の軸方向の長さ（片側用はフープ側の端から、一体型は台座の端から棒につながるところまで） */
  len: number;
  /** 原点から見た、テンションボルトの入口（+ = フープ側） */
  top: number;
  /** 中心が原点の部品（タレット） */
  centered: boolean;
  /** 一体型の台座。間の棒は bar を伸ばして置く */
  bar?: string;
  /** Canopus のスネア: 中央の円柱を貫く 1 本の筒（長さ 1m の部品を伸ばして置く） */
  tube?: string;
  /** 浅い胴で上下の片側用ラグが重なるときに、各列の中央に 1 個だけ置く部品（DW のタム） */
  center?: LugParts;
}

interface Meta { glb: string; len: number; lenKick: number; top: number; centered?: boolean; bar?: boolean; snareTube?: boolean }

const META: Record<LugStyle, Meta> = {
  // DW: スネアは中央に 1 個（両側から）、タム・バスドラムは筒がフープ側へ出る片側用（lug_turret_single）
  turret: { glb: 'turret_single', len: 0.0499, lenKick: 0.0499, top: 0 },
  compact: { glb: 'compact', len: 0.0412, lenKick: 0.0432, top: 0 },
  bridge: { glb: 'bridge', len: 0.053, lenKick: 0.0647, top: 0 },
  onePiece: { glb: 'onepiece', len: 0.026, lenKick: 0.026, top: 0, bar: true },
  round: { glb: 'round', len: 0.045, lenKick: 0.056, top: 0 },
  mini: { glb: 'mini', len: 0.0506, lenKick: 0.0566, top: 0 },
  slim: { glb: 'slim', len: 0.0588, lenKick: 0.0588, top: 0 },
  tube: { glb: 'tube', len: 0.032, lenKick: 0.032, top: 0, snareTube: true },
};

/** そのメーカーのラグの部品。lug-parts.glb を読み込めなかったときは null（drum.ts はコードで作った形を使う） */
export function lugParts(style: LugStyle, kick: boolean, snare = false): LugParts | null {
  const m = META[style];
  if (style === 'turret') {
    const k = kick ? '_kick' : '';
    const center: LugParts | undefined = hasPart(`lug_turret${k}`)
      ? { name: `lug_turret${k}`, gasket: hasPart(`gasket_turret${k}`) ? `gasket_turret${k}` : undefined, len: 0.040, top: 0.020, centered: true }
      : undefined;
    if (snare) return center ?? null;
    const single = lugPartsOf(m, kick);
    if (single) single.center = center;
    return single;
  }
  if (m.snareTube && snare) {
    if (!hasPart('lug_tube_post') || !hasPart('lug_tube_bar')) return null;
    return { name: 'lug_tube_post', gasket: hasPart('gasket_tube_post') ? 'gasket_tube_post' : undefined, len: 0, top: 0, centered: true, tube: 'lug_tube_bar' };
  }
  return lugPartsOf(m, kick);
}

function lugPartsOf(m: Meta, kick: boolean): LugParts | null {
  const k = kick ? '_kick' : '';
  const name = `lug_${m.glb}${k}`;
  if (!hasPart(name)) return null;
  const gasket = `gasket_${m.glb}${k}`;
  const nut = `lug_${m.glb}_nut${k}`;
  return {
    name,
    gasket: hasPart(gasket) ? gasket : undefined,
    nut: hasPart(nut) ? nut : undefined,
    len: kick ? m.lenKick : m.len,
    top: m.top,
    centered: !!m.centered,
    bar: m.bar && hasPart('lug_onepiece_bar') ? 'lug_onepiece_bar' : undefined,
  };
}
