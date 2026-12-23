import {
  CYMBAL_SIZES, DRUM_SIZES, FINISH_LABEL, HARDWARE_LABEL, HEAD_LABEL, KIND_LABEL, MAKERS, MAKER_LABEL, SHELL_SWATCHES, SNARE_LABEL, TOM_MOUNT_LABEL,
  clamp, faceThrone, itemTitle, placementLimits,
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
  /** 選択中パーツを書き換える。moved=true は位置の変更。 */
  edit(fn: (item: KitItem) => void, moved?: boolean): void;
  /** キット全体（カラー等）を書き換える */
  editKit(fn: (kit: Kit) => void): void;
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

export class UI {
  private root = document.getElementById('ui')!;
  private left = h('div', { class: 'col left' });
  private right = h('div', { class: 'col right' });
  private overlay = h('div', { class: 'overlay' });
  private toastEl = h('div', { class: 'toast' });
  private toastTimer = 0;
  private placement: Partial<Record<'x' | 'z' | 'height' | 'yaw' | 'tilt', (n: number) => void>> = {};

  constructor(private act: UIActions) {
    this.root.append(this.left, this.right, this.overlay, this.toastEl);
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
  }

  /** カスタムのモードの最初の画面（パーツを選ぶ前） */
  showModeHome(mode: Exclude<Mode, 'view'>) {
    this.closeOverlay();
    this.cameraRail();
    this.right.className = 'col right rail wide';
    const items: Node[] = [h('div', { class: 'rail-label' }, mode === 'drum' ? 'ドラムのカスタム' : 'セッティング')];
    if (mode === 'setting') {
      items.push(
        h('button', { class: 'pill', onclick: () => this.openAddMenu() }, '＋ 追加'),
        h('button', { class: 'pill quiet', onclick: () => this.act.reset() }, 'リセット'),
        h('div', { class: 'rail-gap' }),
      );
    }
    items.push(h('button', { class: 'pill accent', onclick: () => this.act.mode('view') }, '完了'));
    this.right.replaceChildren(...items);
    this.hint(mode === 'drum' ? 'カスタムするパーツをタップ' : '動かすパーツをタップ');
  }

  private cameraRail() {
    this.left.className = 'col left rail';
    this.left.replaceChildren(
      h('div', { class: 'rail-label' }, 'カメラ'),
      ...CAMERAS.map(([p, label]) => h('button', { class: 'pill', onclick: () => this.act.camera(p) }, label)),
      h('div', { class: 'rail-gap' }),
      h('button', { class: 'pill', onclick: () => this.toast(`背景: ${this.act.nextBackdrop()}`) }, '背景'),
    );
  }

  private hint(text: string) {
    this.root.querySelector('.hint')?.remove();
    this.root.append(h('div', { class: 'hint' }, text));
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
      this.hint('パーツをドラッグして移動・ほかの所のドラッグで視点を回転');
      this.left.className = 'col left panel';
      this.renderPlacement(item);
      this.right.className = 'col right panel compact';
      this.right.replaceChildren(
        h('div', { class: 'panel-title' }, itemTitle(item)),
        h('div', { class: 'sec-note' }, 'サイズや色は「ドラムのカスタム」で変えます'),
        h('div', { class: 'row foot' },
          h('button', { class: 'pill danger', onclick: () => this.act.remove() }, '削除'),
          h('button', { class: 'pill accent grow', onclick: () => this.act.done() }, '戻る'),
        ),
      );
      return;
    }
    // ドラムのカスタム: 右にサイズ・ヘッド・色など。位置は変えない（パーツは動かない）
    this.hint('ドラッグで視点を回転');
    this.cameraRail();
    this.right.className = 'col right panel';
    this.right.replaceChildren();
    this.renderDetail(item, kit);
  }

  /** ドラッグなどパネル外で動かした値を、スライダー表示へ反映する */
  syncPlacement(item: KitItem) {
    for (const key of ['x', 'z', 'height', 'yaw', 'tilt'] as const) this.placement[key]?.(item[key]);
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
        this.act.edit((it) => { it[key] = n; }, moved);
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
    slider('左右', 'x', lim.pos.min, lim.pos.max, 0.005, cm, true);
    slider('前後', 'z', lim.pos.min, lim.pos.max, 0.005, cm, true);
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
    const swatches = (cur: { color: string; finish: ShellFinish }, apply: (c: { color: string; finish: ShellFinish }) => void) =>
      h('div', { class: 'swatches' },
        ...SHELL_SWATCHES.map((s) => h('button', {
          class: s.color === cur.color && s.finish === cur.finish ? `sw ${s.finish} on` : `sw ${s.finish}`,
          style: `--c:${s.color}`, title: s.name, 'aria-label': s.name,
          onclick: () => { apply({ color: s.color, finish: s.finish }); rerender(); },
        })),
        h('label', { class: 'sw custom', title: '好きな色' },
          h('input', {
            type: 'color', value: cur.color,
            oninput: (e: Event) => apply({ color: (e.target as HTMLInputElement).value, finish: cur.finish === 'wood' || cur.finish === 'burst' ? 'gloss' : cur.finish }),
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
          kind === 'paint' && swatches(own, (c) => this.act.edit((it) => { (it as DrumItem).shellColor = c; })),
          kind === 'matched' && h('div', { class: 'sec-note' }, 'タム・フロアタム・バスドラムと同じ色です。色はそれらを選んで変えます'),
        );
      } else {
        const follows = kit.items.some((i) => i.type === 'drum' && i.kind === 'snare' && (i.snareShell ?? 'matched') === 'matched');
        section('胴の色（タム・フロアタム・バスドラム共通）',
          swatches(kit.shell, (c) => this.act.editKit((k) => { k.shell = c; })),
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
