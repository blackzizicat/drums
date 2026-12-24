import {
  CYMBAL_SIZES, DRUM_SIZES, FINISH_LABEL, HARDWARE_LABEL, HEAD_LABEL, KIND_LABEL, MAKERS, MAKER_LABEL, SHELL_SWATCHES, SNARE_LABEL, TOM_MOUNT_LABEL,
  THRONE, clamp, faceThrone, itemTitle, placementLimits,
  type CymbalItem, type CymbalKind, type DrumItem, type ItemKind, type Kit, type KitItem, type ShellFinish,
} from './model';
import type { CameraPreset } from './stage';
import { MAKER_SPECS } from './build/makers';

/** 画面のモード。view = 閲覧（視点の操作だけ）、drum = ドラムのカスタム（サイズ・ヘッド・色など）、
 * setting = セッティングのカスタム（位置・高さ・向き、追加・削除） */
export type Mode = 'view' | 'drum' | 'setting';

export interface UIActions {
  camera(p: CameraPreset): void;
  /** モードを切り替える（view へ戻ると選択も解く） */
  mode(m: Mode): void;
  nextBackdrop(): string; // 次の背景へ切り替え、その名前を返す
  add(kind: ItemKind): void;
  shot(): void;
  share(): void;
  reset(): void;
  /** パーツの編集を終えて、いまのモードの最初の画面へ戻る */
  done(): void;
  remove(): void;
  /** 選択中パーツを書き換える。moved=true は位置の変更。group が同じ変更が続くと、元に戻すときに 1 回にまとめる */
  edit(fn: (item: KitItem) => void, moved?: boolean, group?: string): void;
  /** キット全体（カラー等）を書き換える */
  editKit(fn: (kit: Kit) => void, group?: string): void;
  /** パーツを選ぶ（一覧から） */
  pick(id: string): void;
  undo(): void;
  redo(): void;
  /** セッティングのカスタムでの動かし方（円の上か自由か、マス目に合わせるか） */
  moveOptions(): MoveOptions;
  setMove(patch: Partial<MoveOptions>): void;
}

export interface MoveOptions {
  circle: boolean;
  snap: boolean;
}

type Child = Node | string | null | false | undefined;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, val] of Object.entries(attrs)) {
    if (k.startsWith('on') && typeof val === 'function') el.addEventListener(k.slice(2), val as EventListener);
    else if (k === 'class') el.className = String(val);
    else if (k === 'style') el.setAttribute('style', String(val));
    else if (val !== false && val != null) el.setAttribute(k, String(val));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const ADD_KINDS: ItemKind[] = ['tom', 'floor', 'snare', 'kick', 'hihat', 'crash', 'ride', 'splash', 'china'];
const CAMERAS: [CameraPreset, string][] = [['quarter', '斜め'], ['front', '正面'], ['player', '奏者'], ['top', '真上']];
// セッティングのカスタムの視点: 真上と真横 4 方向（左右は奏者から見た向き）
const SETTING_CAMERAS: [CameraPreset, string][] = [['top', '真上'], ['elevFront', '正面'], ['elevBack', '奏者側'], ['elevLeft', '左から'], ['elevRight', '右から']];
const RAD = Math.PI / 180;
/** スローンから見た角度（度。真正面 = 0、奏者の左 = +）と距離 */
const polar = (x: number, z: number) => ({ ang: Math.atan2(x - THRONE.x, z - THRONE.z) / RAD, dist: Math.hypot(x - THRONE.x, z - THRONE.z) });
const angLabel = (n: number) => (Math.abs(n) < 0.5 ? '正面' : `${n > 0 ? '左' : '右'} ${Math.round(Math.abs(n))}°`);

export class UI {
  private root = document.getElementById('ui')!;
  private left = h('div', { class: 'col left' });
  private right = h('div', { class: 'col right' });
  private overlay = h('div', { class: 'overlay' });
  private toastEl = h('div', { class: 'toast' });
  private toastTimer = 0;
  // 元に戻す・やり直す（カスタムのモードの間だけ画面の上に出す）
  private undoBtn = h('button', { class: 'pill', 'aria-label': '元に戻す', title: '元に戻す（⌘Z）', onclick: () => this.act.undo() }, '↶ 元に戻す');
  private redoBtn = h('button', { class: 'pill', 'aria-label': 'やり直す', title: 'やり直す（⇧⌘Z）', onclick: () => this.act.redo() }, '↷');
  private histBar = h('div', { class: 'histbar' }, this.undoBtn, this.redoBtn);
  /** 左右のパネルの幅が変わったとき（絵をずらすため） */
  onLayout: (left: number, right: number) => void = () => {};
  private placement: Partial<Record<'x' | 'z' | 'height' | 'yaw' | 'tilt' | 'dist' | 'ang', (n: number) => void>> = {};

  constructor(private act: UIActions) {
    this.root.append(this.left, this.right, this.histBar, this.overlay, this.toastEl);
    this.setHistory(false, false);
    this.showHistory(false);
    window.addEventListener('resize', () => this.layoutChanged());
  }

  setHistory(canUndo: boolean, canRedo: boolean) {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
  }

  private showHistory(on: boolean) {
    this.histBar.classList.toggle('show', on);
  }

  /** パネルの幅を測って知らせる（描き直しの後、次のフレームで） */
  private layoutChanged() {
    requestAnimationFrame(() => {
      const l = this.left.childElementCount ? this.left.getBoundingClientRect().right : 0;
      const r = this.right.childElementCount ? window.innerWidth - this.right.getBoundingClientRect().left : 0;
      this.onLayout(l, r);
    });
  }

  /** 開いているシートがあれば閉じて true */
  closeOverlayIfOpen() {
    if (!this.overlay.classList.contains('show')) return false;
    this.closeOverlay();
    return true;
  }

  private photoEl = h('div', { class: 'photo-state' });
  private photoTimer = 0;

  /** 写真モードの進み具合（画面の下の小さな表示） */
  photoState(state: 'off' | 'tracing' | 'done', progress = 0) {
    const el = this.photoEl;
    if (!el.isConnected) this.root.append(el);
    clearTimeout(this.photoTimer);
    if (state === 'off') {
      el.classList.remove('show');
      return;
    }
    el.textContent = state === 'done' ? '写真の画質' : `写真の画質に仕上げ中 ${Math.round(progress * 100)}%`;
    el.classList.add('show');
    if (state === 'done') this.photoTimer = window.setTimeout(() => el.classList.remove('show'), 1800);
  }

  toast(msg: string) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 1600);
  }

  // ───────── 閲覧モード ─────────
  /** 閲覧: 視点の操作と撮影だけ。パーツには触れない。カスタムは 2 つのボタンからモードに入る */
  showOverview() {
    this.closeOverlay();
    this.cameraRail();
    this.right.className = 'col right rail wide';
    this.right.replaceChildren(
      h('button', { class: 'pill accent tall', onclick: () => this.act.mode('drum') }, 'ドラムの', h('br'), 'カスタム'),
      h('button', { class: 'pill accent tall', onclick: () => this.act.mode('setting') }, 'セッティング', h('br'), 'のカスタム'),
      h('div', { class: 'rail-gap' }),
      h('button', { class: 'pill', onclick: () => this.act.shot() }, '撮影'),
      h('button', { class: 'pill', onclick: () => this.act.share() }, 'シェア'),
    );
    this.hint('ドラッグで視点を回転・ピンチでズーム');
    this.showHistory(false);
    this.layoutChanged();
  }

  /** カスタムのモードの最初の画面（パーツを選ぶ前） */
  showModeHome(mode: Exclude<Mode, 'view'>, kit: Kit) {
    this.closeOverlay();
    this.cameraRail(mode);
    this.right.className = 'col right rail wide';
    const items: Node[] = [
      h('div', { class: 'rail-label' }, mode === 'drum' ? 'ドラムのカスタム' : 'セッティング'),
      // 小さいパーツや奥に隠れたパーツも選べるように、名前の一覧からも選べる
      h('button', { class: 'pill', onclick: () => this.openPartsMenu(kit) }, '一覧から選ぶ'),
    ];
    if (mode === 'setting') {
      items.push(
        h('button', { class: 'pill', onclick: () => this.openAddMenu() }, '＋ 追加'),
        h('button', { class: 'pill quiet', onclick: () => this.act.reset() }, 'リセット'),
        h('div', { class: 'rail-gap' }),
        ...this.moveControls(),
        h('div', { class: 'rail-gap' }),
      );
    }
    items.push(h('button', { class: 'pill accent', onclick: () => this.act.mode('view') }, '完了'));
    this.right.replaceChildren(...items);
    this.hint(mode === 'drum' ? 'カスタムするパーツをタップ' : 'パーツをドラッグして動かす・タップで選ぶ');
    this.showHistory(true);
    this.layoutChanged();
  }

  private cameraRail(mode: Mode = 'view') {
    this.left.className = 'col left rail';
    if (mode === 'setting') {
      this.left.replaceChildren(
        h('div', { class: 'rail-label' }, '視点'),
        ...SETTING_CAMERAS.map(([p, label]) => h('button', { class: 'pill', onclick: () => this.act.camera(p) }, label)),
      );
      return;
    }
    this.left.replaceChildren(
      h('div', { class: 'rail-label' }, 'カメラ'),
      ...CAMERAS.map(([p, label]) => h('button', { class: 'pill', onclick: () => this.act.camera(p) }, label)),
      h('div', { class: 'rail-gap' }),
      h('button', { class: 'pill', onclick: () => this.toast(`背景: ${this.act.nextBackdrop()}`) }, '背景'),
    );
  }

  /** 動かし方の切り替え（円の上・自由、マス目に合わせる） */
  private moveControls(): Node[] {
    const m = this.act.moveOptions();
    return [
      h('div', { class: 'rail-label' }, '動かし方'),
      h('div', { class: 'seg' },
        h('button', { class: `pill ${m.circle ? 'on' : ''}`, onclick: () => this.act.setMove({ circle: true }) }, '円'),
        h('button', { class: `pill ${m.circle ? '' : 'on'}`, onclick: () => this.act.setMove({ circle: false }) }, '自由'),
      ),
      h('button', { class: `pill small ${m.snap ? 'on' : ''}`, onclick: () => this.act.setMove({ snap: !m.snap }) }, m.snap ? 'スナップ ON' : 'スナップ OFF'),
    ];
  }

  private hint(text: string) {
    this.root.querySelector('.hint')?.remove();
    this.root.append(h('div', { class: 'hint' }, text));
  }

  /** キットのパーツを名前で並べたシート。押すとそのパーツを選ぶ */
  private openPartsMenu(kit: Kit) {
    const order: ItemKind[] = ['kick', 'snare', 'tom', 'floor', 'hihat', 'crash', 'ride', 'splash', 'china'];
    // 同じ種類は奏者の左から（1 タム、2 タム…の順）
    const list = [...kit.items].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.x - a.x);
    const titles = list.map(itemTitle);
    // 名前が同じものが並ぶときは、奏者から見た左右を添える
    const label = (it: KitItem, i: number) => {
      if (titles.filter((t) => t === titles[i]).length < 2) return titles[i];
      return `${titles[i]}（${it.x - THRONE.x >= 0 ? '左' : '右'}）`;
    };
    this.overlay.replaceChildren(
      h('div', { class: 'sheet', onclick: (e: Event) => e.stopPropagation() },
        h('div', { class: 'sheet-title' }, 'パーツを選ぶ'),
        h('div', { class: 'grid' },
          ...list.map((it, i) => h('button', { class: 'tile', onclick: () => { this.closeOverlay(); this.act.pick(it.id); } }, label(it, i))),
        ),
      ),
    );
    this.overlay.classList.add('show');
    this.overlay.onclick = () => this.closeOverlay();
  }

  private openAddMenu() {
    this.overlay.replaceChildren(
      h('div', { class: 'sheet', onclick: (e: Event) => e.stopPropagation() },
        h('div', { class: 'sheet-title' }, '追加するパーツ'),
        h('div', { class: 'grid' },
          ...ADD_KINDS.map((k) => h('button', { class: 'tile', onclick: () => { this.closeOverlay(); this.act.add(k); } }, KIND_LABEL[k])),
        ),
      ),
    );
    this.overlay.classList.add('show');
    this.overlay.onclick = () => this.closeOverlay();
  }

  /** 撮影結果のプレビュー */
  showShot(dataUrl: string, onShare: () => void) {
    this.overlay.replaceChildren(
      h('div', { class: 'sheet shot', onclick: (e: Event) => e.stopPropagation() },
        h('img', { src: dataUrl, alt: '撮影したドラムキット' }),
        h('div', { class: 'row' },
          h('button', { class: 'pill', onclick: () => this.closeOverlay() }, '閉じる'),
          h('button', { class: 'pill accent', onclick: onShare }, '保存・シェア'),
        ),
      ),
    );
    this.overlay.classList.add('show');
    this.overlay.onclick = () => this.closeOverlay();
  }

  closeOverlay() {
    this.overlay.classList.remove('show');
    this.overlay.replaceChildren();
  }

  // ───────── 編集ビュー ─────────
  showEdit(item: KitItem, kit: Kit, mode: Exclude<Mode, 'view'>) {
    this.closeOverlay();
    if (mode === 'setting') {
      // セッティング: 左に配置のスライダー、右は名前と削除・戻るだけ。選んだパーツはドラッグで動かせる
      const m = this.act.moveOptions();
      this.hint(m.circle ? 'ドラッグでスローンを囲む円の上を動かす' : 'ドラッグで動かす');
      this.showHistory(true);
      this.left.className = 'col left panel';
      this.renderPlacement(item);
      this.right.className = 'col right panel compact';
      this.right.replaceChildren(
        h('div', { class: 'panel-title' }, itemTitle(item)),
        h('div', { class: 'sec-note' }, 'サイズや色は「ドラムのカスタム」で変えます'),
        h('div', { class: 'sec-title' }, '視点'),
        h('div', { class: 'seg wrap' }, ...SETTING_CAMERAS.map(([p, label]) => h('button', { class: 'pill', onclick: () => this.act.camera(p) }, label))),
        ...this.moveControls(),
        h('div', { class: 'row foot' },
          h('button', { class: 'pill danger', onclick: () => this.act.remove() }, '削除'),
          h('button', { class: 'pill accent grow', onclick: () => this.act.done() }, '戻る'),
        ),
      );
      this.layoutChanged();
      return;
    }
    // ドラムのカスタム: 右にサイズ・ヘッド・色など。位置は変えない（パーツは動かない）
    this.hint('ドラッグで視点を回転');
    this.cameraRail();
    this.right.className = 'col right panel';
    this.right.replaceChildren();
    this.renderDetail(item, kit);
    this.showHistory(true);
    this.layoutChanged();
  }

  /** ドラッグなどパネル外で動かした値を、スライダー表示へ反映する */
  syncPlacement(item: KitItem) {
    for (const key of ['x', 'z', 'height', 'yaw', 'tilt'] as const) this.placement[key]?.(item[key]);
    const p = polar(item.x, item.z);
    this.placement.dist?.(p.dist);
    this.placement.ang?.(p.ang);
  }

  /** 左: 配置（位置・高さ・向き・傾き） */
  private renderPlacement(item: KitItem) {
    const lim = placementLimits(item);
    const rows: Node[] = [h('div', { class: 'panel-title' }, '配置')];
    this.placement = {};
    const slider = (label: string, key: 'x' | 'z' | 'height' | 'yaw' | 'tilt', min: number, max: number, step: number, fmt: (n: number) => string, moved: boolean) => {
      const out = h('span', { class: 'val' }, fmt(item[key]));
      const input = h('input', { type: 'range', min, max, step, value: clamp(item[key], min, max) });
      input.addEventListener('input', () => {
        const n = Number(input.value);
        out.textContent = fmt(n);
        this.act.edit((it) => { it[key] = n; }, moved, `slider:${key}`);
      });
      rows.push(h('label', { class: 'slider' }, h('span', { class: 'lab' }, label), out, input));
      this.placement[key] = (n) => {
        input.value = String(n);
        out.textContent = fmt(n);
      };
      return { input, out };
    };
    const cm = (n: number) => `${Math.round(n * 100)} cm`;
    const deg = (n: number) => `${Math.round(n)}°`;
    if (this.act.moveOptions().circle) {
      // 円の動かし方では、スローンからの距離と角度で置く（角度を変えると向きも同じだけ回る）
      const polarSlider = (label: string, key: 'dist' | 'ang', min: number, max: number, step: number, fmt: (n: number) => string) => {
        const p0 = polar(item.x, item.z);
        const out = h('span', { class: 'val' }, fmt(p0[key]));
        const input = h('input', { type: 'range', min, max, step, value: clamp(p0[key], min, max) });
        input.addEventListener('input', () => {
          const n = Number(input.value);
          out.textContent = fmt(n);
          this.act.edit((it) => {
            const p = polar(it.x, it.z);
            const dist = key === 'dist' ? n : p.dist;
            const ang = key === 'ang' ? n : p.ang;
            it.x = clamp(Math.round((THRONE.x + dist * Math.sin(ang * RAD)) * 200) / 200, lim.pos.min, lim.pos.max);
            it.z = clamp(Math.round((THRONE.z + dist * Math.cos(ang * RAD)) * 200) / 200, lim.pos.min, lim.pos.max);
            if (key === 'ang') it.yaw = Math.round((((it.yaw + ang - p.ang + 180) % 360) + 360) % 360 - 180);
          }, true, `slider:${key}`);
          this.placement.yaw?.(item.yaw);
        });
        rows.push(h('label', { class: 'slider' }, h('span', { class: 'lab' }, label), out, input));
        this.placement[key] = (n) => {
          input.value = String(n);
          out.textContent = fmt(n);
        };
      };
      polarSlider('スローンからの距離', 'dist', 0.25, 2.2, 0.005, cm);
      polarSlider('角度', 'ang', -180, 180, 1, angLabel);
    } else {
      slider('左右', 'x', lim.pos.min, lim.pos.max, 0.005, cm, true);
      slider('前後', 'z', lim.pos.min, lim.pos.max, 0.005, cm, true);
    }
    if (lim.height) slider('高さ', 'height', lim.height.min, lim.height.max, 0.005, cm, true);
    const yaw = slider('向き', 'yaw', -180, 180, 1, deg, false);
    if (lim.tilt) slider('傾き', 'tilt', lim.tilt.min, lim.tilt.max, 1, deg, false);
    if (item.kind !== 'kick') {
      rows.push(h('button', {
        class: 'pill small',
        onclick: () => {
          this.act.edit((it) => { it.yaw = faceThrone(it.x, it.z); });
          yaw.input.value = String(item.yaw);
          yaw.out.textContent = deg(item.yaw);
        },
      }, '奏者に向ける'));
    }
    this.left.replaceChildren(...rows);
  }

  /** 右: サイズ・種類・カラーなど */
  private renderDetail(item: KitItem, kit: Kit) {
    const rerender = () => this.renderDetail(item, kit);
    const body = h('div', { class: 'scroll' });
    const section = (title: string, ...children: Child[]) => body.append(h('div', { class: 'section' }, h('div', { class: 'sec-title' }, title), ...children));

    const stepper = (value: number, range: { min: number; max: number; step: number }, apply: (n: number) => void) => {
      const set = (n: number) => { apply(clamp(n, range.min, range.max)); rerender(); };
      return h('div', { class: 'stepper' },
        h('button', { disabled: value <= range.min, onclick: () => set(value - range.step) }, '−'),
        h('span', {}, `${value}"`),
        h('button', { disabled: value >= range.max, onclick: () => set(value + range.step) }, '＋'),
      );
    };
    const chips = <T extends string>(labels: Record<T, string>, keys: T[], current: T, apply: (k: T) => void) =>
      h('div', { class: 'chips' },
        ...keys.map((k) => h('button', { class: k === current ? 'chip on' : 'chip', onclick: () => { apply(k); rerender(); } }, labels[k])),
      );

    // 色の見本の並び。選ぶと apply に色と仕上げを渡す（好きな色はつやありにする）
    const swatches = (cur: { color: string; finish: ShellFinish }, apply: (c: { color: string; finish: ShellFinish }, group?: string) => void) =>
      h('div', { class: 'swatches' },
        ...SHELL_SWATCHES.map((s) => h('button', {
          class: s.color === cur.color && s.finish === cur.finish ? `sw ${s.finish} on` : `sw ${s.finish}`,
          style: `--c:${s.color}`, title: s.name, 'aria-label': s.name,
          onclick: () => { apply({ color: s.color, finish: s.finish }); rerender(); },
        })),
        h('label', { class: 'sw custom', title: '好きな色' },
          h('input', {
            type: 'color', value: cur.color,
            oninput: (e: Event) => apply({ color: (e.target as HTMLInputElement).value, finish: cur.finish === 'wood' || cur.finish === 'burst' ? 'gloss' : cur.finish }, 'color'),
            onchange: rerender,
          }),
        ),
      );

    if (item.type === 'drum') {
      const size = DRUM_SIZES[item.kind];
      section('口径', stepper(item.diameter, size.diameter, (n) => this.act.edit((it) => { (it as DrumItem).diameter = n; })));
      section('深さ', stepper(item.depth, size.depth, (n) => this.act.edit((it) => { (it as DrumItem).depth = n; })));
      section('ヘッド', chips(HEAD_LABEL, ['coated', 'clear', 'dot', 'black', 'calf'], item.head,
        (k) => this.act.edit((it) => { (it as DrumItem).head = k; })));
      if (item.kind === 'tom') {
        const onKick = (item.tomMount ?? 'kick') === 'kick';
        section('取り付け', chips(TOM_MOUNT_LABEL, ['kick', 'stand'], item.tomMount ?? 'kick',
          (k) => this.act.edit((it) => { (it as DrumItem).tomMount = k; })),
          h('div', { class: 'sec-note' }, onKick
            ? 'バスドラムのホルダーに載せます（バスドラムから離すとスタンドになります。ホルダーに載るのは 2 つまで）'
            : '床に立てたスタンドに付けます'));
      }
      if (item.kind === 'snare') {
        // スネアの胴はスネアだけの設定。「ほかの太鼓と同じ色」のときだけキットの色に従う
        const kind = item.snareShell ?? 'matched';
        const own = item.shellColor ?? kit.shell;
        section('胴（このスネアだけ）',
          chips(SNARE_LABEL, ['steel', 'brass', 'wood', 'paint', 'matched'], kind, (k) => this.act.edit((it) => {
            const d = it as DrumItem;
            d.snareShell = k;
            if (k === 'paint' && !d.shellColor) d.shellColor = { ...kit.shell };
          })),
          kind === 'paint' && swatches(own, (c, g) => this.act.edit((it) => { (it as DrumItem).shellColor = c; }, false, g)),
          kind === 'matched' && h('div', { class: 'sec-note' }, 'タム・フロアタム・バスドラムと同じ色です。色はそれらを選んで変えます'),
        );
      } else {
        const follows = kit.items.some((i) => i.type === 'drum' && i.kind === 'snare' && (i.snareShell ?? 'matched') === 'matched');
        section('胴の色（タム・フロアタム・バスドラム共通）',
          swatches(kit.shell, (c, g) => this.act.editKit((k) => { k.shell = c; }, g)),
          h('div', { class: 'sec-note' }, follows
            ? 'スネアは「ほかの太鼓と同じ色」にしているので、スネアも一緒に変わります'
            : 'スネアは別の胴にしているので変わりません'),
        );
      }
      body.append(h('div', { class: 'sec-group' }, 'キット全体の設定（すべての太鼓に効きます）'));
      section('メーカー', chips(MAKER_LABEL, MAKERS, kit.maker ?? 'dw',
        (k) => this.act.editKit((kk) => { kk.maker = k; })),
        h('div', { class: 'sec-note' }, `手本: ${MAKER_SPECS[kit.maker ?? 'dw'].series}（ラグ・フープ・タムマウントなど）`));
      section('太鼓の金属パーツの色（ラグ・フープ）', chips(HARDWARE_LABEL, ['chrome', 'black', 'gold', 'satin'], kit.hardware,
        (k) => this.act.editKit((kk) => { kk.hardware = k; })));
    } else {
      if (item.kind !== 'hihat') {
        section('種類', chips(KIND_LABEL as Record<CymbalKind, string>, ['crash', 'ride', 'splash', 'china'], item.kind, (k) =>
          this.act.edit((it) => {
            const c = it as CymbalItem;
            c.kind = k;
            c.diameter = clamp(c.diameter, CYMBAL_SIZES[k].min, CYMBAL_SIZES[k].max);
          })));
      }
      section('口径', stepper(item.diameter, CYMBAL_SIZES[item.kind], (n) => this.act.edit((it) => { (it as CymbalItem).diameter = n; })));
      section('仕上げ', chips(FINISH_LABEL, ['standard', 'dry', 'brilliant'], item.finish,
        (k) => this.act.edit((it) => { (it as CymbalItem).finish = k; })));
    }

    // 再描画してもスクロール位置を保つ
    const scrollTop = this.right.querySelector('.scroll')?.scrollTop ?? 0;
    requestAnimationFrame(() => { body.scrollTop = scrollTop; });
    this.right.replaceChildren(
      h('div', { class: 'panel-title' }, itemTitle(item)),
      body,
      h('div', { class: 'row foot' },
        h('button', { class: 'pill accent grow', onclick: () => this.act.done() }, '戻る'),
      ),
    );
  }
}
