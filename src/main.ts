import * as THREE from 'three';
import { anyOverlap, findOverlaps } from './collide';
import { KitView } from './kitView';
import { createItem, faceThrone, itemTitle, loadKit, placementLimits, presetKit, saveKit, clamp, type Kit, type KitItem } from './model';
import { BACKDROPS, Stage } from './stage';
import { UI, type Mode } from './ui';
import { loadRealAssets } from './assets';
import { loadParts } from './build/parts';

// 実写素材（HDRI・テクスチャ）と Blender で作った部品を先に読み込む。無ければコードで作った形と素材で動く。
await Promise.all([loadRealAssets(), loadParts()]);
const stage = new Stage(document.getElementById('stage') as HTMLCanvasElement);
let kit: Kit = loadKit() ?? presetKit();
const view = new KitView(kit);
stage.scene.add(view.group);
view.rebuildAll();
stage.setBackdrop(kit.background);
stage.onBeforeRender = () => view.updateDetail(stage.camera.position);

let selectedId: string | null = null;
const selected = () => kit.items.find((i) => i.id === selectedId) ?? null;
// 閲覧モードではパーツに触れない。カスタムは「ドラムのカスタム」「セッティングのカスタム」のモードに入ってから
let mode: Mode = 'view';

function select(id: string) {
  if (mode === 'view') return;
  const item = kit.items.find((i) => i.id === id);
  const sphere = view.focusSphere(id);
  if (!item || !sphere) return;
  selectedId = id;
  ui.showEdit(item, kit, mode);
  stage.focus(sphere, (from) => view.occlusion(id, from, sphere));
}

/** パーツの編集を終えて、いまのモードの最初の画面へ */
function backToOverview() {
  selectedId = null;
  if (mode === 'view') ui.showOverview();
  else ui.showModeHome(mode);
  stage.unfocus();
}

function setMode(m: Mode) {
  mode = m;
  // セッティングのモードでは、選んだパーツをそのままドラッグで動かせる（長押しは要らない）
  stage.immediateDrag = m === 'setting';
  backToOverview();
}

/** サイズ変更などで可動範囲を外れた値を収める */
function normalize(item: KitItem) {
  const lim = placementLimits(item);
  if (lim.height) item.height = clamp(item.height, lim.height.min, lim.height.max);
  if (lim.tilt) item.tilt = clamp(item.tilt, lim.tilt.min, lim.tilt.max);
}

function dataUrlToFile(dataUrl: string, name: string) {
  const bin = atob(dataUrl.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: 'image/jpeg' });
}

/** OS の共有シートへ。使えない環境では画像をダウンロードする。 */
async function shareImage(dataUrl: string) {
  const file = dataUrlToFile(dataUrl, 'drum-kit.jpg');
  const payload = { files: [file], title: 'My Drum Kit', text: '理想のドラムキットを組んでみた #DrumGarage' };
  try {
    if (navigator.canShare?.(payload)) {
      await navigator.share(payload);
      return;
    }
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return; // ユーザーが閉じただけ
  }
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = file.name;
  a.click();
  ui.toast('画像を保存しました');
}

const ui = new UI({
  camera: (p) => stage.preset(p),
  mode: setMode,
  nextBackdrop: () => {
    const ids = Object.keys(BACKDROPS);
    kit.background = ids[(ids.indexOf(kit.background) + 1) % ids.length];
    stage.setBackdrop(kit.background);
    saveKit(kit);
    return BACKDROPS[kit.background].label;
  },
  add: (kind) => {
    const item = createItem(kind, kit);
    kit.items.push(item);
    // 置き場所が他と重なるなら、空いている場所を周囲に探す
    const home = { x: item.x, z: item.z };
    for (let k = 1; k <= 60 && findOverlaps(kit, item.id).length; k++) {
      const { pos } = placementLimits(item);
      item.x = clamp(home.x + Math.cos(k * 0.9) * (0.12 + k * 0.035), pos.min, pos.max);
      item.z = clamp(home.z + Math.sin(k * 0.9) * (0.12 + k * 0.035), pos.min, pos.max);
      if (item.kind !== 'kick') item.yaw = faceThrone(item.x, item.z);
    }
    view.rebuildItem(item.id);
    saveKit(kit);
    select(item.id);
  },
  shot: () => {
    view.showAllDetail(); // 写真には小物まで写す
    const url = stage.capture();
    ui.showShot(url, () => void shareImage(url));
  },
  share: () => {
    view.showAllDetail();
    void shareImage(stage.capture());
  },
  reset: () => {
    if (!confirm('プリセットのキットに戻しますか？（現在の編集内容は消えます）')) return;
    kit = presetKit();
    view.kit = kit;
    view.rebuildAll();
    stage.setBackdrop(kit.background);
    saveKit(kit);
  },
  done: backToOverview,
  remove: () => {
    const item = selected();
    if (!item) return;
    kit.items = kit.items.filter((i) => i.id !== item.id);
    view.remove(item.id);
    if (item.kind === 'kick') view.rebuildAll(); // 載っていたタムのスタンドを組み直す
    saveKit(kit);
    ui.toast(`${itemTitle(item)} を削除しました`);
    backToOverview();
  },
  edit: (fn, moved) => {
    const item = selected();
    if (!item) return;
    const before = view.focusSphere(item.id)?.center;
    // もともと重なっていなかったパーツは、重なる変更を受け付けない
    const snapshot = { ...item };
    const wasFree = findOverlaps(kit, item.id).length === 0;
    fn(item);
    normalize(item);
    const blockers = wasFree ? findOverlaps(kit, item.id) : [];
    if (blockers.length) {
      Object.assign(item, snapshot);
      ui.syncPlacement(item);
      ui.toast(`${blockers[0]}に当たります`);
      return;
    }
    // バスドラムはタムのマウント元なので、動かしたら全体を組み直す
    if (item.kind === 'kick') view.rebuildAll();
    else view.rebuildItem(item.id);
    const after = view.focusSphere(item.id)?.center;
    if (moved && before && after) stage.shift(new THREE.Vector3().subVectors(after, before));
    saveKit(kit);
  },
  editKit: (fn) => {
    fn(kit);
    view.rebuildAll();
    saveKit(kit);
  },
});

// ── 選択中パーツのドラッグ移動 ──
let dragFrom: { x: number; z: number } | null = null;
let dragTo: { x: number; z: number } | null = null;
let dragFrame = 0;
let dragFree = true; // 掴んだ時点で他と重なっていなかったか

function applyDrag() {
  dragFrame = 0;
  const item = selected();
  if (!item || !dragTo) return;
  const to = dragTo;
  dragTo = null;
  // ぶつかる場合は、片方の軸だけ動かして障害物に沿って滑らせる
  const from = { x: item.x, z: item.z };
  const moved = [[to.x, to.z], [to.x, from.z], [from.x, to.z]].some(([x, z]) => {
    if (x === from.x && z === from.z) return false;
    item.x = x;
    item.z = z;
    if (!dragFree || findOverlaps(kit, item.id).length === 0) return true;
    item.x = from.x;
    item.z = from.z;
    return false;
  });
  if (!moved) return;
  if (item.kind === 'kick') view.rebuildAll();
  else view.rebuildItem(item.id);
  ui.syncPlacement(item);
}

stage.dragStart = (raycaster) => {
  if (mode !== 'setting') return null; // 位置を変えるのはセッティングのモードだけ
  const item = selected();
  const hit = view.pickHit(raycaster);
  if (!item || !hit || hit.id !== item.id) return null;
  dragFrom = { x: item.x, z: item.z };
  dragFree = findOverlaps(kit, item.id).length === 0;
  return hit.point;
};

stage.onDragMove = (dx, dz) => {
  const item = selected();
  if (!item || !dragFrom) return;
  const { pos } = placementLimits(item);
  // 0.5cm 刻みに丸め、描画は 1 フレームに 1 回へまとめる
  const snap = (n: number) => Math.round(clamp(n, pos.min, pos.max) * 200) / 200;
  dragTo = { x: snap(dragFrom.x + dx), z: snap(dragFrom.z + dz) };
  if (!dragFrame) dragFrame = requestAnimationFrame(applyDrag);
};

stage.onDragEnd = () => {
  if (dragFrame) cancelAnimationFrame(dragFrame);
  applyDrag();
  dragFrom = null;
  saveKit(kit);
  // 動かした先が画面の中心に来るよう視点を追従させる
  const sphere = selectedId ? view.focusSphere(selectedId) : null;
  if (sphere) stage.recenter(sphere.center);
};

stage.onTap = (raycaster) => {
  const id = view.pick(raycaster);
  if (id && id !== selectedId) select(id);
};

ui.showOverview();
// 最初の 1 フレームが描けたら起動表示を消す
requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('boot')?.remove()));
if (import.meta.env.DEV) {
  console.info('重なり:', anyOverlap(kit));
  Object.assign(window, { __stage: stage }); // 開発時の調査用
}
