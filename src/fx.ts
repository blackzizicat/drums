// 見た目の効果の切り替え（端末に保存）。強さに好みが分かれるものだけをここに置く。

export interface Fx {
  /** 強い映り込みのまわりの光のにじみ */
  bloom: boolean;
  /** 後ろからの補助光による 2 つ目の薄い影 */
  rimShadow: boolean;
}

const KEY = 'drum-garage-fx';
const DEFAULT: Fx = { bloom: true, rimShadow: true };

export function loadFx(): Fx {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<Fx>) : {};
    return {
      bloom: typeof v.bloom === 'boolean' ? v.bloom : DEFAULT.bloom,
      rimShadow: typeof v.rimShadow === 'boolean' ? v.rimShadow : DEFAULT.rimShadow,
    };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveFx(fx: Fx) {
  try {
    localStorage.setItem(KEY, JSON.stringify(fx));
  } catch {
    // 保存できなくても表示は続ける
  }
}
