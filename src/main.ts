import * as THREE from 'three';
import { anyOverlap, findOverlaps } from './collide';
import { KitView } from './kitView';
import { THRONE, createItem, faceThrone, itemTitle, loadKit, placementLimits, presetKit, saveKit, clamp, type Kit, type KitItem } from './model';
import { BACKDROPS, Stage, probeGpu, type AimAround } from './stage';
import { UI, type Mode } from './ui';
import { loadRealAssets } from './assets';
import { loadParts } from './build/parts';

const RAD = Math.PI / 180;
const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

// 実写素材（HDRI・テクスチャ）と Blender で作った部品を先に読み込む。無ければコードで作った形と素材で動く。
await Promise.all([loadRealAssets(), loadParts(), probeGpu()]);
const stage = new Stage(document.getElementById('stage') as HTMLCanvasElement);
await stage.init();
let kit: Kit = loadKit() ?? presetKit();
const view = new KitView(kit);
stage.scene.add(view.group);
view.rebuildAll();
stage.setBackdrop(kit.background);
stage.onBeforeRender = () => view.updateDetail(stage.detailEye());
// 写真モード（視点が止まったら写真に近い画へ仕上げる）は使わない。動かすたび・止まるたびに見た目が大きく変わるのは
// 良くない（かつやさん 12-25）。普段の描画をパストレースの画に寄せる。?photo で試せるようにだけ残す
const PHOTO_MODE = new URLSearchParams(location.search).has('photo');
stage.photoEnabled = PHOTO_MODE;
stage.sceneVersion = () => view.version;
stage.probeTargets = () => view.probeTargets();
stage.kitBounds = () => view.bounds();
stage.beforePhoto = () => view.showAllDetail();

let selectedId: string | null = null;
const selected = () => kit.items.find((i) => i.id === selectedId) ?? null;
// 閲覧モードではパーツに触れない。カスタムは「ドラムのカスタム」「セッティングのカスタム」のモードに入ってから
let mode: Mode = 'view';
// セッティングのカスタムでの動かし方。circle = スローンを中心にした円の上を動く（向きも一緒に回る）、
// snap = マス目（円のときは角度 5°）に合わせる。どちらも次に開いたときのために覚えておく
const MOVE_KEY = 'drumgarage.move.v1';
const move: { circle: boolean; snap: boolean } = (() => {
  try {
    const m = JSON.parse(localStorage.getItem(MOVE_KEY) ?? 'null');
    if (m && typeof m.circle === 'boolean' && typeof m.snap === 'boolean') return m;
  } catch { /* 読めなければ既定値 */ }
  return { circle: true, snap: false };
})();

// ── 元に戻す・やり直す ──
// 変更を確定するたびに、変更前のキットを JSON で積む。スライダーを動かし続けている間などは 1 回にまとめる
const undoStack: string[] = [];
const redoStack: string[] = [];
let base = JSON.stringify(kit);
let lastGroup: string | null = null;
let lastAt = 0;

/** キットを保存し、変わっていれば元に戻せるよう記録する。group が同じ変更が続けて来たら 1 回にまとめる */
function persist(group: string | null = null) {
  saveKit(kit);
  const now = JSON.stringify(kit);
  if (now === base) return;
  const t = performance.now();
  const merge = group !== null && group === lastGroup && t - lastAt < 1500 && undoStack.length > 0;
  if (!merge) {
    undoStack.push(base);
    if (undoStack.length > 100) undoStack.shift();
  }
  lastGroup = group;
  lastAt = t;
  redoStack.length = 0;
  base = now;
  ui.setHistory(undoStack.length > 0, redoStack.length > 0);
}

function restore(json: string) {
  const background = kit.background; // 背景は元に戻す対象にしない
  kit = JSON.parse(json) as Kit;
  kit.background = background;
  view.kit = kit;
  view.rebuildAll();
  base = JSON.stringify(kit);
  lastGroup = null;
  saveKit(kit);
  ui.setHistory(undoStack.length > 0, redoStack.length > 0);
  const item = selected();
  if (item && mode !== 'view') ui.showEdit(item, kit, mode);
  else if (selectedId) backToOverview();
  else refreshHome();
  updateMarker();
}

function undo() {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(base);
  restore(prev);
  ui.toast('元に戻しました');
}

function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(base);
  restore(next);
  ui.toast('やり直しました');
}

/** 選んでいるパーツの足もとの目印を、いまの位置へ（セッティングのカスタムのとき） */
function updateMarker() {
  // ドラムのカスタムは選んだパーツへ寄るので要らない。セッティングのカスタムだけ出す
  stage.setMarker(selectedId && mode === 'setting' ? view.footprint(selectedId) : null);
}

/** いまのモードの最初の画面を描き直す（パーツ一覧の名前などを最新に） */
function refreshHome() {
  if (mode === 'view') ui.showOverview();
  else ui.showModeHome(mode, kit);
}

function select(id: string) {
  if (mode === 'view') return;
  const item = kit.items.find((i) => i.id === id);
  const sphere = view.focusSphere(id);
  if (!item || !sphere) return;
  selectedId = id;
  ui.showEdit(item, kit, mode);
  updateMarker();
  // セッティングのカスタムは真上・真横の視点のまま動かす（寄らない）
  if (mode === 'drum') stage.focus(sphere, (from) => view.occlusion(id, from, sphere));
}

/** パーツの編集を終えて、いまのモードの最初の画面へ */
function backToOverview() {
  selectedId = null;
  refreshHome();
  updateMarker();
  stage.unfocus();
}

// 細いスタンドやシンバルの縁も選べるよう、押した所に当たらなければ周り（半径 10・20 ピクセル）も調べる
// 指はマウスより太いので、指のときはさらに外側（30 ピクセル）まで調べる
const ring = (r: number) => Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4) * r, Math.sin((k * Math.PI) / 4) * r] as [number, number]);
const AROUND: [number, number][] = [[0, 0], ...ring(10), ...ring(20)];
const AROUND_TOUCH: [number, number][] = [...AROUND, ...ring(30)];
function pickAround(around: AimAround) {
  for (const [dx, dy] of around.touch ? AROUND_TOUCH : AROUND) {
    const hit = view.pickHit(around(dx, dy));
    if (hit) return hit;
  }
  return null;
}

function setMode(m: Mode) {
  const was = mode;
  mode = m;
  // セッティングのカスタムでは床をマス目にし、真上から図面のように見る
  if (m === 'setting' && was !== 'setting') stage.setFlat(true, 'top');
  if (m !== 'setting' && was === 'setting') stage.setFlat(false, 'quarter');
  stage.setGrid(m === 'setting');
  stage.photoEnabled = PHOTO_MODE && m !== 'setting';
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
  moveOptions: () => move,
  setMove: (patch) => {
    Object.assign(move, patch);
    try { localStorage.setItem(MOVE_KEY, JSON.stringify(move)); } catch { /* 保存できなくても動かせる */ }
    const item = selected();
    if (item && mode === 'setting') ui.showEdit(item, kit, mode);
    else if (mode === 'setting') ui.showModeHome(mode, kit);
  },
  nextBackdrop: () => {
    const ids = Object.keys(BACKDROPS);
    kit.background = ids[(ids.indexOf(kit.background) + 1) % ids.length];
    stage.setBackdrop(kit.background);
    saveKit(kit);
    base = JSON.stringify(kit); // 背景は元に戻す対象にしない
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
    persist();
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
    // 確認の画面は出さず、すぐ戻す。「元に戻す」で取り消せる
    const background = kit.background;
    kit = presetKit();
    kit.background = background;
    view.kit = kit;
    view.rebuildAll();
    persist();
    selectedId = null;
    refreshHome();
    updateMarker();
    ui.toast('プリセットに戻しました（元に戻すで取り消せます）');
  },
  done: backToOverview,
  remove: () => removeSelected(),
  edit: (fn, moved, group) => editSelected(fn, moved, group),
  editKit: (fn, group) => {
    fn(kit);
    view.rebuildAll();
    updateMarker();
    persist(group ?? null);
  },
  pick: (id) => select(id),
  undo,
  redo,
});
stage.onPhotoState = (state, progress) => ui.photoState(state, progress);

function removeSelected() {
  const item = selected();
  if (!item) return;
  kit.items = kit.items.filter((i) => i.id !== item.id);
  view.remove(item.id);
  if (item.kind === 'kick') view.rebuildAll(); // 載っていたタムのスタンドを組み直す
  persist();
  ui.toast(`${itemTitle(item)} を削除しました（元に戻すで取り消せます）`);
  backToOverview();
}

// パネルに隠れない所の真ん中にキットが来るよう、絵を横へずらす
ui.onLayout = (left, right) => stage.setInset(left, right);

/** 選んでいるパーツを書き換える。他のパーツに当たる変更は受け付けない */
function editSelected(fn: (item: KitItem) => void, moved?: boolean, group?: string) {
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
    if (moved && before && after && mode !== 'setting') stage.shift(new THREE.Vector3().subVectors(after, before));
    updateMarker();
    persist(group ? `${item.id}:${group}` : null);
}

// ── 選択中パーツのドラッグ移動 ──
type Pose = { x: number; z: number; yaw: number; height: number };
let dragFrom: (Pose & { r: number; th: number }) | null = null;
let dragTo: Pose | null = null;
let dragFrame = 0;
let dragFree = true; // 掴んだ時点で他と重なっていなかったか

/** スローンから見た角度（ラジアン。真正面 = 0、奏者の左 = +） */
const angleOf = (x: number, z: number) => Math.atan2(x - THRONE.x, z - THRONE.z);

function applyDrag() {
  dragFrame = 0;
  const item = selected();
  if (!item || !dragTo) return;
  const to = dragTo;
  dragTo = null;
  const from: Pose = { x: item.x, z: item.z, yaw: item.yaw, height: item.height };
  const put = (p: Pose) => Object.assign(item, p);
  // 円の上で動かすときは、その位置だけ試す（軸に沿って滑らせると円から外れる）。
  // 自由に動かすときは、ぶつかったら片方の軸だけ動かして障害物に沿って滑らせる
  const tries: Pose[] = move.circle
    ? [to]
    : [to, { ...to, z: from.z }, { ...to, x: from.x }];
  const moved = tries.some((p) => {
    if (p.x === from.x && p.z === from.z && p.yaw === from.yaw && p.height === from.height) return false;
    put(p);
    if (!dragFree || findOverlaps(kit, item.id).length === 0) return true;
    put(from);
    return false;
  });
  if (!moved) return;
  if (item.kind === 'kick') view.rebuildAll();
  else view.rebuildItem(item.id);
  ui.syncPlacement(item);
  updateMarker();
}

stage.dragStart = (_raycaster, around) => {
  if (mode !== 'setting') return null; // 位置を変えるのはセッティングのモードだけ
  // 選んでいないパーツも、押せばそのまま選んで動かせる（タップしてからドラッグ、の 2 段階にしない）
  const hit = pickAround(around);
  if (!hit) return null;
  return {
    point: hit.point,
    arm: () => {
      if (hit.id !== selectedId) select(hit.id);
      const item = selected();
      if (!item) return;
      dragFrom = { x: item.x, z: item.z, yaw: item.yaw, height: item.height, r: Math.hypot(item.x - THRONE.x, item.z - THRONE.z), th: angleOf(item.x, item.z) };
      dragFree = findOverlaps(kit, item.id).length === 0;
      if (move.circle) stage.showRing(THRONE, dragFrom.r);
    },
  };
};

stage.onDragMove = (dx, dz, dy) => {
  const item = selected();
  if (!item || !dragFrom) return;
  const f = dragFrom;
  const lim = placementLimits(item);
  const fine = (n: number) => Math.round(n * 200) / 200; // 0.5cm
  let x: number, z: number, yaw = f.yaw;
  if (move.circle) {
    // 指の位置のスローンからの角度へ、距離はそのまま。向きも同じだけ回してスローンとの向きの関係を保つ
    let th = angleOf(f.x + dx, f.z + dz);
    if (move.snap) th = Math.round(th / (5 * RAD)) * 5 * RAD;
    x = fine(clamp(THRONE.x + f.r * Math.sin(th), lim.pos.min, lim.pos.max));
    z = fine(clamp(THRONE.z + f.r * Math.cos(th), lim.pos.min, lim.pos.max));
    yaw = Math.round(wrapDeg(f.yaw + (th - f.th) / RAD));
  } else {
    const g = (n: number) => (move.snap ? Math.round(n * 10) / 10 : fine(n)); // マス目は 10cm
    x = g(clamp(f.x + dx, lim.pos.min, lim.pos.max));
    z = g(clamp(f.z + dz, lim.pos.min, lim.pos.max));
  }
  let height = f.height;
  if (dy && lim.height) {
    const hh = clamp(f.height + dy, lim.height.min, lim.height.max);
    height = move.snap ? Math.round(hh * 100) / 100 : fine(hh);
  }
  dragTo = { x, z, yaw, height };
  if (!dragFrame) dragFrame = requestAnimationFrame(applyDrag);
};

stage.onDragEnd = () => {
  if (dragFrame) cancelAnimationFrame(dragFrame);
  applyDrag();
  dragFrom = null;
  stage.showRing(null);
  persist();
};

stage.onTap = (_raycaster, around) => {
  const id = pickAround(around)?.id ?? null;
  if (id && id !== selectedId) select(id);
  // セッティングのカスタムでは、パーツの無い所をタップすると選ぶのをやめる
  else if (!id && selectedId && mode === 'setting') backToOverview();
};

// ── キーボード（Mac・iPad のキーボード） ──
// ⌘Z / Ctrl+Z: 元に戻す、⇧⌘Z / Ctrl+Y: やり直す、Esc: 戻る、Delete: 削除（セッティング）、矢印: 少しずつ動かす（セッティング）
window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') {
    e.preventDefault();
    if (mode === 'view') return;
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && k === 'y') {
    e.preventDefault();
    if (mode !== 'view') redo();
    return;
  }
  if (mod) return;
  if (e.key === 'Escape') {
    if (ui.closeOverlayIfOpen()) return;
    if (selectedId) backToOverview();
    else if (mode !== 'view') setMode('view');
    return;
  }
  const item = selected();
  if (!item || mode !== 'setting') return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    removeSelected();
    return;
  }
  const arrows: Record<string, [number, number]> = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [1, 0], ArrowRight: [-1, 0] };
  const a = arrows[e.key];
  if (!a) return;
  e.preventDefault();
  const big = e.shiftKey;
  editSelected((it) => {
    const lim = placementLimits(it);
    if (move.circle) {
      // 円: 左右で角度（1° / ⇧ 5°）、上下でスローンからの距離（1cm / ⇧ 5cm）。向きも角度と同じだけ回す
      const r = Math.hypot(it.x - THRONE.x, it.z - THRONE.z) + a[1] * (big ? 0.05 : 0.01);
      const th0 = angleOf(it.x, it.z);
      const th = th0 + a[0] * (big ? 5 : 1) * RAD;
      it.x = clamp(Math.round((THRONE.x + r * Math.sin(th)) * 200) / 200, lim.pos.min, lim.pos.max);
      it.z = clamp(Math.round((THRONE.z + r * Math.cos(th)) * 200) / 200, lim.pos.min, lim.pos.max);
      it.yaw = Math.round(wrapDeg(it.yaw + (th - th0) / RAD));
    } else {
      // 自由: 奏者から見て上 = 奥、左 = 左（1cm / ⇧ 10cm）
      const step = big ? 0.1 : 0.01;
      it.x = clamp(Math.round((it.x + a[0] * step) * 200) / 200, lim.pos.min, lim.pos.max);
      it.z = clamp(Math.round((it.z + a[1] * step) * 200) / 200, lim.pos.min, lim.pos.max);
    }
  }, true, 'keys');
  ui.syncPlacement(item);
});

ui.showOverview();
// 最初の 1 フレームが描けたら起動表示を消す
requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('boot')?.remove()));
if (import.meta.env.DEV) {
  console.info('重なり:', anyOverlap(kit));
  Object.assign(window, { __stage: stage }); // 開発時の調査用
}

// 画面の確認用（?debug を付けたときだけ）。撮影スクリプトから視点を直接動かす
if (new URLSearchParams(location.search).has('debug')) (window as unknown as { __drum: unknown }).__drum = { stage, view, THREE };
