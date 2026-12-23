import type { DrumItem, Kit } from '../model';

// タムをどこに載せるか・タムのブラケットをどちらへ向けるか（kitView・drum.ts・collide.ts で共通）

const RAD = Math.PI / 180;

/** タムを載せるバスドラム（近くにあれば）。なければ単独スタンドになる。 */
export function kickMountFor(kit: Kit, tom: DrumItem): DrumItem | null {
  if (tom.tomMount === 'stand') return null;
  let best: DrumItem | null = null;
  let bestD = 0.45;
  for (const i of kit.items) {
    if (i.type !== 'drum' || i.kind !== 'kick') continue;
    const d = Math.hypot(i.x - tom.x, i.z - tom.z);
    if (d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

/** バスドラムのダブルタムホルダーに載せるタム（近い順に 2 つまで）。残りは単独スタンドになる */
export function kickToms(kit: Kit, kick: DrumItem): DrumItem[] {
  const list = kit.items.filter((i): i is DrumItem => i.type === 'drum' && i.kind === 'tom' && kickMountFor(kit, i)?.id === kick.id);
  return list.sort((a, b) => Math.hypot(a.x - kick.x, a.z - kick.z) - Math.hypot(b.x - kick.x, b.z - kick.z)).slice(0, 2);
}

/**
 * タムのブラケットの向き（胴の角度。ringM の角度で、-π/2 が奏者と反対側）。n = ラグの数。
 * バスドラムに載るタムは、ホルダー（バスドラムの中心の少し奥）の方を向いた、隣り合う 2 本のラグの間に付ける。
 * 実物のキットでも、ブラケットはホルダーのある内側の奥に向けて付ける。
 */
export function tomMountAngle(kit: Kit, tom: DrumItem, n: number) {
  const kick = kickMountFor(kit, tom);
  if (!kick) return -Math.PI / 2;
  const dx = kick.x - tom.x;
  const dz = kick.z + 0.12 - tom.z;
  const th = tom.yaw * RAD;
  // 向きを胴の座標へ（root は Y 軸まわりに yaw 回っている）
  const lx = dx * Math.cos(th) - dz * Math.sin(th);
  const lz = dx * Math.sin(th) + dz * Math.cos(th);
  const want = Math.atan2(-lz, lx);
  // drum.ts のタムのラグの並び（(i + phase) / n 周）の、隣り合うラグのちょうど間
  const phase = (0.75 * n - 0.5) - Math.floor(0.75 * n - 0.5);
  const j = Math.round((want / (Math.PI * 2)) * n - phase - 0.5);
  return ((j + phase + 0.5) / n) * Math.PI * 2;
}
