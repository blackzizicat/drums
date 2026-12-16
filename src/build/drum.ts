import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { INCH, type DrumItem, type DrumKind, type Kit } from '../model';
import { Bag, ringM } from './geo';
import {
  badgeMaterial, dotMaterial, feltMaterial, hardwareMaterial, headMaterial, innerShellMaterial, rubberMaterial,
  shellMaterial, snareMetalMaterial, snareWireMaterial,
} from './materials';

export function lugCount(kind: DrumKind, diameter: number) {
  if (kind === 'snare') return diameter >= 14 ? 10 : 8;
  if (kind === 'kick') return diameter >= 22 ? 10 : 8;
  // DW の交換用フープ（True Hoop）の穴数: 8"・10"・12" は 6、16" は 8、13" は 6 と 8 の両方がある。
  // 7" 以下は資料なし。
  if (diameter <= 7) return 4;
  return diameter <= 13 ? 6 : 8;
}

/** 閉じた断面の各コーナーを丸める（ハイライトが乗るように） */
function bevel(pts: [number, number][], r: number): [number, number][] {
  const n = pts.length - 1; // 末尾は先頭と同じ点
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, la / 2.5), rb = Math.min(r, lb / 2.5);
    const ua = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], ub = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
    out.push([p[0] + ua[0] * ra, p[1] + ua[1] * ra]);
    out.push([p[0] + (ua[0] * ra + ub[0] * rb) * 0.29, p[1] + (ua[1] * ra + ub[1] * rb) * 0.29]);
    out.push([p[0] + ub[0] * rb, p[1] + ub[1] * rb]);
  }
  out.push(out[0]);
  return out;
}

/** 断面 [半径方向のオフセット, ヘッド面からの高さ] を回転体にする。side=-1 は裏側（上下反転）。 */
function lathe(R: number, y0: number, side: 1 | -1, pts: [number, number][], seg = 128) {
  return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(R + r, y0 + side * y)), seg);
}

/**
 * スチールフープ（トリプルフランジ）の断面。t は板厚。
 * DW の True Hoop は 8"・10" が 1.6mm、16" が 2.3mm（販売店の部品表記）。12" 以上は 2.3mm とみなす。
 */
function steelHoop(t: number) {
  return bevel([
    [0.004, 0.006], [0.0095, 0.008], [0.0095, 0.008 - t], [0.004 + t, 0.0065 - t], [0.004 + t, -0.0185 + t],
    [0.0145, -0.0185 + t], [0.0145, -0.0185], [0.004, -0.0185], [0.004, 0.006],
  ], Math.min(0.0011, t * 0.45));
}
const WOOD_HOOP = bevel([[0.004, 0.012], [0.016, 0.012], [0.016, -0.026], [0.004, -0.026], [0.004, 0.012]], 0.003);
// ヘッドの縁: ベアリングエッジで折れてフープの内側へ落ちるカラー
const HEAD_COLLAR: [number, number][] = [
  [-0.0042, 0.0015], [-0.002, 0.0013], [0.0002, 0.0003], [0.002, -0.002], [0.0031, -0.0055], [0.0033, -0.013],
];

/** 角を丸めた箱（鋳物・プレス部品の縁にハイライトが乗る） */
function rbox(w: number, h: number, d: number, r = Math.min(w, h, d) * 0.3) {
  return new RoundedBoxGeometry(w, h, d, 2, r);
}

function stadium(w: number, h: number) {
  const s = new THREE.Shape();
  const k = h / 2 - w / 2;
  s.absarc(0, k, w / 2, 0, Math.PI, false);
  s.absarc(0, -k, w / 2, Math.PI, Math.PI * 2, false);
  s.closePath();
  return s;
}

// ラグは面取りした鋳物の形。作るのが重いので雛形を使い回す。
let lugTemplate: THREE.BufferGeometry | null = null;
let gasketTemplate: THREE.BufferGeometry | null = null;

/** ラグ本体。原点=シェル表面、+X=外向き、Y=胴の軸方向。 */
function lugBody(radialScale = 1, lengthScale = 1) {
  if (!lugTemplate) {
    lugTemplate = new THREE.ExtrudeGeometry(stadium(0.0155, 0.042), {
      depth: 0.0105, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.0038, bevelSegments: 4, curveSegments: 12,
    });
    lugTemplate.rotateY(Math.PI / 2);
    lugTemplate.translate(0.0036, 0, 0);
  }
  return lugTemplate.clone().scale(radialScale, lengthScale, 1);
}

/** ラグの下に敷く黒いガスケット */
function lugGasket(lengthScale = 1) {
  if (!gasketTemplate) {
    gasketTemplate = new THREE.ExtrudeGeometry(stadium(0.0245, 0.051), { depth: 0.0012, bevelEnabled: false, curveSegments: 12 });
    gasketTemplate.rotateY(Math.PI / 2);
  }
  return gasketTemplate.clone().scale(1, lengthScale, 1);
}

/** 平らな円形の膜。hole を渡すと穴あき（バスドラムのポートホール）。UV は 0〜1 の平面投影。 */
function film(radius: number, hole?: { x: number; y: number; r: number }) {
  if (!hole) return new THREE.CircleGeometry(radius, 96);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, radius, 0, Math.PI * 2, false);
  const port = new THREE.Path();
  port.absarc(hole.x, hole.y, hole.r, 0, Math.PI * 2, true);
  shape.holes.push(port);
  const g = new THREE.ShapeGeometry(shape, 96);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / (radius * 2) + 0.5, uv.getY(i) / (radius * 2) + 0.5);
  return g;
}

/**
 * ドラム本体。原点=打面ヘッド中心、軸=Y（胴は -Y 方向へ伸びる）。
 * バスドラムは呼び出し側で寝かせる（寝かせた後はローカル +Z が上、-Y が客席側）。
 */
export function buildDrumBody(item: DrumItem, kit: Kit) {
  const R = (item.diameter * INCH) / 2;
  const D = item.depth * INCH;
  const Rs = R - 0.003;
  const isKick = item.kind === 'kick';
  const isSnare = item.kind === 'snare';
  const snareShell = isSnare ? item.snareShell ?? 'matched' : null;
  const metalShell = snareShell === 'brass' || snareShell === 'steel';
  const bag = new Bag();
  const metal = hardwareMaterial(kit.hardware);
  const rubber = rubberMaterial();
  const felt = feltMaterial();
  const head = headMaterial(item.head);
  const kitShell = shellMaterial(kit.shell.color, kit.shell.finish);
  const shell = metalShell ? snareMetalMaterial(snareShell) : snareShell === 'wood' ? shellMaterial('#c8975a', 'wood') : kitShell;
  const lining = metalShell ? shell : innerShellMaterial();

  // ── シェル ──
  if (metalShell) {
    // 金属スネア: 両端のフランジと中央のビード（補強の膨らみ）
    const pts: [number, number][] = [[-0.0045, -0.0008], [-0.002, -0.0018], [0, -0.005]];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      pts.push([Math.sin(t * Math.PI) ** 2 * 0.0034, -D / 2 + 0.009 - t * 0.018]);
    }
    pts.push([0, -D + 0.005], [-0.002, -D + 0.0018], [-0.0045, -D + 0.0008]);
    bag.add(shell, lathe(Rs, 0, 1, pts, 128));
  } else {
    const outer = new THREE.CylinderGeometry(Rs, Rs, D, 128, 1, true);
    outer.translate(0, -D / 2, 0);
    bag.add(shell, outer);
  }
  const inner = new THREE.CylinderGeometry(Rs - 0.006, Rs - 0.006, D - 0.002, 64, 1, true);
  inner.translate(0, -D / 2, 0);
  bag.add(lining, inner);
  for (const y of [-0.0005, -D + 0.0005]) {
    const edge = new THREE.RingGeometry(Rs - 0.006, Rs, 96);
    edge.rotateX(-Math.PI / 2);
    edge.translate(0, y, 0);
    bag.add(lining, edge);
  }

  // ── ヘッドとフープ ──
  const port = isKick && R > 0.2 ? { x: R * 0.5, y: -R * 0.45, r: 0.062 } : undefined;
  for (const side of [1, -1] as const) {
    const y0 = side === 1 ? 0 : -D;
    const skin = film(R - 0.0042, side === -1 ? port : undefined);
    skin.rotateX((-side * Math.PI) / 2);
    skin.translate(0, y0 + side * 0.0015, 0);
    bag.add(head, skin);
    bag.add(head, lathe(R, y0, side, HEAD_COLLAR));
    if (item.head === 'dot' && side === 1) {
      const dot = new THREE.CircleGeometry(R * 0.42, 64);
      dot.rotateX(-Math.PI / 2);
      dot.translate(0, 0.0022, 0);
      bag.add(dotMaterial(), dot);
    }
    if (isKick) {
      // DW Collector's は胴と同じ仕上げの木製フープ（"matching wood bass drum hoops"）
      bag.add(kitShell, lathe(R, y0, side, WOOD_HOOP));
    } else {
      bag.add(metal, lathe(R, y0, side, steelHoop(item.diameter <= 10 ? 0.0016 : 0.0023)));
    }
  }
  if (port) {
    // ポートホールの縁取り（寝かせる前: 膜の y が ローカル +Z）
    const ring = new THREE.TorusGeometry(port.r, 0.0028, 10, 48);
    ring.rotateX(Math.PI / 2);
    ring.translate(port.x, -D - 0.0015, port.y);
    bag.add(rubber, ring);
  }

  // ── ラグ・テンションボルト ──
  // DW Collector's のタム・フロアタム・8" 深のスネアは、上下別々のタレットラグ（片側用）。
  // ラグのネジ穴の間隔は 1-3/8"（約 35mm）、タムのテンションボルトは M5 × 1.65"（約 42mm）。
  // ボルトの長さから、ラグの中心はヘッド面から約 6cm になる。浅い胴では上下のラグが重なるので、
  // 中央に 1 個のラグを置き、上下から長いボルトをねじ込む（浅いスネアと同じ形）。
  const n = lugCount(item.kind, item.diameter);
  const rodR = isKick ? R + 0.021 : R + 0.0105;
  const LUG_H = 0.048; // ラグ本体の高さ
  const lugAt = isKick ? 0.088 : 0.06; // 片側用ラグの中心の、ヘッド面からの距離
  const centerLug = !isKick && D < 2 * lugAt + 0.006 + 0.0005;
  // ラグの並びの位相。タムはタムマウント（ローカル +Z = 角度 -π/2）の両脇にラグが来るようにする。
  const phase = item.kind === 'tom' && Number.isInteger(0.75 * n - 0.5) ? 0 : 0.5;
  for (let i = 0; i < n; i++) {
    // バスドラムは真下（床側）と真上にラグが来ないようにずらす
    const a = ((i + phase) / n) * Math.PI * 2 + (isKick ? Math.PI / 2 : 0);
    for (const side of [1, -1] as const) {
      const y = (d: number) => (side === 1 ? -d : -D + d); // ヘッド面からの距離 → y
      if (isKick) {
        // フープに掛かるダイキャストのクロー。DW の部品は長さ 2-1/4"・幅 2"、裏にフェルト
        bag.add(metal, rbox(0.026, 0.006, 0.051, 0.0025), ringM(a, R + 0.0125, y(-0.015)));
        bag.add(metal, rbox(0.006, 0.012, 0.04, 0.002), ringM(a, R + 0.0035, y(-0.007)));
        bag.add(metal, rbox(0.009, 0.05, 0.02), ringM(a, R + 0.021, y(0.0105)));
        bag.fine(() => {
          bag.add(felt, rbox(0.0262, 0.0016, 0.05, 0.0006), ringM(a, R + 0.0125, y(-0.0118))); // フェルトの当て
          // T 字のテンションロッド（手で回す取っ手）
          bag.add(metal, new THREE.CylinderGeometry(0.0036, 0.0036, 0.009, 4), ringM(a, rodR, y(-0.0225)));
          bag.add(metal, new THREE.CylinderGeometry(0.0032, 0.0032, 0.012, 10), ringM(a, rodR, y(-0.033)));
          const handle = new THREE.CylinderGeometry(0.0042, 0.0042, 0.05, 12);
          handle.rotateX(Math.PI / 2);
          bag.add(metal, handle, ringM(a, rodR, y(-0.04)));
          for (const e of [1, -1]) bag.add(metal, new THREE.SphereGeometry(0.0046, 12, 8).translate(0, 0, e * 0.025), ringM(a, rodR, y(-0.04)));
        });
      } else {
        // ワッシャー + 四角頭のテンションボルト
        bag.fine(() => {
          bag.add(metal, new THREE.CylinderGeometry(0.0058, 0.0058, 0.0014, 14), ringM(a, rodR, y(0.0133)));
          bag.add(metal, new THREE.CylinderGeometry(0.0036, 0.0036, 0.008, 4), ringM(a, rodR, y(0.0086)));
        });
      }
      // ボルトの見えている部分: ワッシャーの下からラグの上端まで
      const at = centerLug ? D / 2 : lugAt;
      const rodEnd = at - LUG_H / 2 + 0.002;
      const rodStart = isKick ? 0.014 : 0.014;
      bag.add(metal, new THREE.CylinderGeometry(0.0025, 0.0025, rodEnd - rodStart, 8), ringM(a, rodR, y((rodStart + rodEnd) / 2)));
      if (!centerLug) {
        bag.add(metal, lugBody(isKick ? 1.55 : 1), ringM(a, Rs, y(lugAt)));
        bag.add(rubber, lugGasket(), ringM(a, Rs - 0.0002, y(lugAt)));
      }
    }
    if (centerLug) {
      bag.add(metal, lugBody(1), ringM(a, Rs, -D / 2));
      bag.add(rubber, lugGasket(), ringM(a, Rs - 0.0002, -D / 2));
    }
  }

  // ── バッジ（中央がエアベント） ──
  // ラグとラグの間（タムはマウントの真下を避ける）
  const between = ((1.5 - phase + (phase === 0 ? 1 : 0)) / n) * Math.PI * 2;
  const badgeY = -D / 2;
  const badge = new THREE.CylinderGeometry(0.015, 0.015, 0.0018, 32);
  badge.rotateZ(Math.PI / 2);
  badge.scale(1, 1, 1.3);
  bag.add(badgeMaterial(), badge, ringM(-between, Rs + 0.0006, badgeY));
  bag.fine(() => {
    const grommet = new THREE.TorusGeometry(0.0042, 0.0014, 8, 20);
    grommet.rotateY(Math.PI / 2);
    bag.add(metal, grommet, ringM(-between, Rs + 0.0018, badgeY));
    bag.add(rubber, new THREE.CylinderGeometry(0.0034, 0.0034, 0.0006, 16).rotateZ(Math.PI / 2), ringM(-between, Rs + 0.0017, badgeY));
  });

  if (isSnare) {
    // ストレイナー（レバーとノブ付き）/ バットプレート
    const sh = Math.min(0.06, D * 0.62);
    bag.add(metal, lugBody(1.15, sh / 0.05), ringM(0, Rs, -D / 2));
    bag.add(rubber, lugGasket(sh / 0.05), ringM(0, Rs - 0.0002, -D / 2));
    bag.add(metal, new THREE.CylinderGeometry(0.0055, 0.0055, 0.012, 14), ringM(0, Rs + 0.014, -D / 2 + sh / 2 + 0.006)); // 張り調整ノブ
    const lever = rbox(0.006, 0.034, 0.011);
    lever.rotateZ(-0.5);
    bag.add(metal, lever, ringM(0, Rs + 0.026, -D / 2 + 0.006));
    bag.add(metal, lugBody(0.8, Math.min(0.035, D * 0.36) / 0.05), ringM(Math.PI, Rs, -D * 0.66));
    // スナッピー: 細いコイルばねが 20 本並ぶ。両端はプレートに留まる
    const wireLen = R * 1.72 - 0.012;
    const wireMat = snareWireMaterial(wireLen);
    const strands = 20;
    bag.fine(() => {
      for (let k = 0; k < strands; k++) {
        const z = (k / (strands - 1) - 0.5) * 0.044;
        const wire = new THREE.CylinderGeometry(0.0007, 0.0007, wireLen, 6, 1, true);
        wire.rotateZ(Math.PI / 2);
        wire.translate(0, -D - 0.0023, z); // 裏ヘッドにほぼ接する
        bag.add(wireMat, wire);
      }
    });
    for (const s of [1, -1]) {
      const plate = rbox(0.014, 0.0016, 0.05, 0.0006);
      plate.translate(s * R * 0.86, -D - 0.0038, 0);
      bag.add(metal, plate);
    }
  }
  if (item.kind === 'tom') {
    // DW STM（サスペンション・タムマウント）: 胴に穴を開けず、打面側のテンションボルトの受けに留める帯。
    // その中央にタムアームを差す TB12 ブラケットが付く。帯の正確な形は資料で確かめられていない。
    const c = -Math.PI / 2; // 奏者と反対側 = ローカル +Z
    const span = (Math.PI * 2) / n;
    const bandY = -0.028, bandR = rodR + 0.0065;
    // 両脇のラグのボルトに留める。CylinderGeometry の角度 0 は +Z なので、開始角は c + π/2 - span/2
    const t0 = c + Math.PI / 2 - span / 2;
    const band = new THREE.CylinderGeometry(bandR, bandR, 0.011, 32, 1, true, t0, span);
    band.translate(0, bandY, 0);
    bag.add(metal, band);
    const back = new THREE.CylinderGeometry(bandR - 0.003, bandR - 0.003, 0.011, 32, 1, true, t0, span);
    back.translate(0, bandY, 0);
    bag.add(metal, back);
    for (const e of [-1, 1]) {
      // 帯の端: ボルトを通す耳
      bag.add(metal, rbox(0.014, 0.011, 0.013, 0.002), ringM(c + e * span / 2, rodR + 0.003, bandY));
    }
    // TB12 ブラケット（メモリーロック付き）
    bag.add(metal, rbox(0.026, 0.04, 0.03, 0.004), ringM(c, bandR + 0.013, bandY - 0.008));
    bag.add(metal, new THREE.CylinderGeometry(0.0125, 0.0125, 0.006, 20), ringM(c, bandR + 0.026, bandY - 0.03));
    bag.fine(() => {
      const wing = new THREE.CylinderGeometry(0.0032, 0.0032, 0.03, 8);
      wing.rotateX(Math.PI / 2);
      bag.add(metal, wing, ringM(c, bandR + 0.028, bandY + 0.004));
    });
  }
  if (item.kind === 'floor') {
    for (let k = 0; k < 3; k++) {
      const a = FLOOR_LEG_PHASE + (k * Math.PI * 2) / 3;
      bag.add(metal, lugBody(1.9, 1), ringM(a, Rs, -D * 0.45));
      bag.add(rubber, lugGasket(1), ringM(a, Rs - 0.0002, -D * 0.45));
      const wing = new THREE.CylinderGeometry(0.0032, 0.0032, 0.03, 8);
      wing.rotateX(Math.PI / 2);
      bag.add(metal, wing, ringM(a, Rs + 0.018, -D * 0.45));
    }
  }
  if (isKick) {
    // ビーターの当たる位置のインパクトパッチ
    const patch = new THREE.CircleGeometry(0.042, 40);
    patch.rotateX(-Math.PI / 2);
    patch.translate(0, 0.0024, Math.min(0, 0.42 - (R + 0.016)));
    bag.add(dotMaterial(), patch);
    // スパーのブラケット（左右の側面、中心より少し下）。DW の部品のネジ穴は横 2-1/2"・縦 1-3/4" 間隔
    for (const a of [Math.asin(0.25), Math.PI - Math.asin(0.25)]) {
      bag.add(metal, rbox(0.012, 0.078, 0.058, 0.005), ringM(a, Rs + 0.006, -D + 0.11));
      bag.add(rubber, rbox(0.0012, 0.082, 0.062, 0.0005), ringM(a, Rs + 0.0002, -D + 0.11));
      bag.add(metal, new THREE.CylinderGeometry(0.012, 0.012, 0.03, 20).rotateZ(Math.PI / 2), ringM(a, Rs + 0.022, -D + 0.11)); // スパーの受け
      bag.fine(() => {
        for (const [dy, dz] of [[-0.0318, -0.0222], [-0.0318, 0.0222], [0.0318, -0.0222], [0.0318, 0.0222]]) {
          bag.add(metal, new THREE.CylinderGeometry(0.0035, 0.0035, 0.002, 12).rotateZ(Math.PI / 2), ringM(a, Rs + 0.0125, -D + 0.11 + dy).multiply(new THREE.Matrix4().makeTranslation(0, 0, dz)));
        }
      });
    }
  }

  const body = new THREE.Group();
  bag.flush(body);
  return { body, R, D, Rs };
}

export const FLOOR_LEG_PHASE = Math.PI / 6;
