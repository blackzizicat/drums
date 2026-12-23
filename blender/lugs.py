"""
メーカーごとのラグ（テンションボルトを受ける胴の金具）を Blender で作り、public/models/lug-parts.glb に書き出す。
部品づくりの道具は snare_dw.py のものを使う。形は各社の上位機種の写真（販売店の商品写真・公式サイト）を見て合わせた。

使い方（リポジトリのルートで）:
  python blender/lugs.py -- --export [--render] [--quick]   （Python の bpy パッケージ、または blender -b --python）

座標: 原点 = 胴の表面、+X = 外向き、+Z = ヘッド（フープ）側。glTF では Z → Y になり、drum.ts の ringM でそのまま置ける。
  片側用ラグは Z = 0 がフープ側の端（ここからテンションボルトがねじ込まれる）で、胴の中央へ向かって -Z に伸びる。
  タレット（DW・Canopus）は Z = 0 が中心で、上下どちらからもボルトが入る。
  ロッドの軸は胴の表面から X = 20mm（タム・スネア、drum.ts の rodR = R + ROD_OFF = R + 0.017）、バスドラムは 24mm（rodR = R + 0.021）。

部品（GLB のノード名。_kick はバスドラム用）:
  lug_turret_single DW のタム・バスドラム用: 同じ本体から筒がフープ側へだけ突き出る（原点は筒の端）
  lug_turret       DW Collector's（スネア、中央に 1 個）: 胴から突き出た円い糸巻き形。くびれをボルトが縦に貫く
  lug_compact      TAMA Starclassic（MSL-SCT / MSL-SCB）: フープ側が高く、胴の中央へ 1/4 円で下がる。裾に段
  lug_bridge       Pearl Masters（CL-100 / CL-250）: 2 つの足で胴に乗る橋形。上面は面取りした傾斜、フープ側に真鍮のナット
  lug_bridge_nut   その真鍮のスイベルナット（仕上げの色を変えない）
  lug_onepiece     YAMAHA Recording Custom: 上下の端の涙形の台座（中央の棒は lug_onepiece_bar を長さに合わせて伸ばす）
  lug_onepiece_bar 台座どうしをつなぐ細い棒（長さ 1m、drum.ts で縮める）
  lug_round        Gretsch USA Custom: 小さな卵形。フープ側が高く、なだらかに下がる
  lug_mini         Ludwig Classic Maple（P2246D Mini Classic）: フープ側が広く高い台形で、先へ弧を描いて下がる。上面に溝
  lug_slim         SONOR SQ2: ゴムの円座に立つ太い円柱を軸方向の角棒が貫き、フープ側に短い角の筒
  lug_tube         Canopus Neo-Vintage（タム・バスドラム）: 真鍮の円柱を縦の筒が貫き、筒がフープ側へ伸びる
  lug_tube_post    Canopus のスネア: 中央の円柱だけ。間の筒は lug_tube_bar（長さ 1m、drum.ts で縮める）
  gasket_<形>      ラグの下に敷くゴム・フェルト・樹脂（黒）
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import snare_dw as S  # noqa: E402
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--render' in ARGS
DO_EXPORT = '--export' in ARGS
QUICK = '--quick' in ARGS
S.QUICK = QUICK

GLB = os.path.join(S.ROOT, 'public', 'models', 'lug-parts.glb')
ROD = {'': 0.0200, '_kick': 0.024}   # 胴の表面からロッドの軸まで（drum.ts の ROD_OFF = R + 0.017、バスドラムは R + 0.021）
FACES = 1000   # remesh 後の四角形の数で指定（三角形にすると約 2 倍）


# ───────────────────────── 道具 ─────────────────────────

def prism(name, pts, plane, a0, a1, coll):
    """平面の輪郭を押し出す。plane='xz' は (x, z) を Y 方向 a0〜a1 へ、'yz' は (y, z) を X 方向へ、'xy' は Z 方向へ"""
    bm = bmesh.new()

    def v(p, t):
        if plane == 'xz':
            return bm.verts.new((p[0], t, p[1]))
        if plane == 'yz':
            return bm.verts.new((t, p[0], p[1]))
        return bm.verts.new((p[0], p[1], t))
    bot = [v(p, a0) for p in pts]
    top = [v(p, a1) for p in pts]
    n = len(pts)
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-8)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return S.mesh_obj(name, bm, coll)


def closed(pts):
    return list(pts) + [pts[0]]


def rounded(pts, r, n=5):
    """閉じた折れ線の角を丸める（S.round_corners は末尾 = 先頭の形を受け取る）"""
    return S.round_corners(closed(pts), r, n)


def ellipse_pts(cx, cz, ry, rz, n=48):
    return [(cx + ry * math.cos(t), cz + rz * math.sin(t)) for t in (i / n * math.tau for i in range(n))]


def bevel(o, width, seg, angle=35):
    m = o.modifiers.new('bevel', 'BEVEL')
    m.width = width
    m.segments = seg
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(angle)
    S.apply_mods(o)
    return o


def intersect(a, b):
    return S.boolean(a, b, 'INTERSECT')


def union(objs, name):
    """重なった部品を 1 つの閉じた立体にする（join だと後の穴あけの boolean が壊れる）"""
    o = objs[0]
    for c in objs[1:]:
        S.boolean(o, c, 'UNION')
    o.name = o.data.name = name
    return o


def rod_hole(o, x, z_top, depth, r=0.0027):
    """フープ側の端面に開いたネジ穴（スイベルナットの口）"""
    c = S.cylinder('hole', (x, 0, z_top - depth / 2 + 0.002), r, depth + 0.004, seg=24)
    return S.boolean(o, c)


def insert_ring(o, x, z_top, r_out=0.0037, proud=0.0008, r_in=0.0025, depth=0.004):
    """ネジ穴にはめ込まれたスイベルナット（雌ネジの筒）の口。端面から少し出た輪"""
    c = S.cylinder('ins', (x, 0, z_top - depth / 2 + proud), r_out, depth, seg=32)
    bevel(c, 0.0004, 2, 40)
    S.boolean(o, c, 'UNION')
    S.boolean(o, S.cylinder('ins_h', (x, 0, z_top), r_in, 0.016, seg=24))
    return o


def finish(o, name, voxel=0.00022, smooth_iter=5, faces=FACES):
    S.remesh(o, voxel, smooth_iter)
    lo = S.decimated_copy(o, faces, name)
    bpy.data.objects.remove(o, do_unlink=True)
    S.smooth(lo)
    # 間引いた三角形の大きさがまちまちだとクロームの映り込みが波打つので、面積で重み付けした法線にする
    m = lo.modifiers.new('wn', 'WEIGHTED_NORMAL')
    m.mode = 'FACE_AREA'
    m.weight = 50
    m.keep_sharp = False
    S.apply_mods(lo)
    return lo


def lathe_x(name, prof, coll, seg=64):
    """断面 [(半径, 胴からの高さ)] を X 軸（胴の外向き）まわりに回す"""
    o = S.lathe(name, prof, seg=seg, coll=coll)
    o.data.transform(Matrix.Rotation(math.pi / 2, 4, 'Y'))   # Z → X
    return o


def solid(name, side, plan, coll, height):
    """横から見た輪郭 (x, z) と、上から見た輪郭 (y, z) の両方に収まる立体"""
    a = prism(name, side, 'xz', -0.03, 0.03, coll)
    b = prism(name + '_plan', plan, 'yz', -0.001, height + 0.003, coll)
    return intersect(a, b)


# ───────────────────────── 各社のラグ ─────────────────────────

def turret_body(rx, coll, name):
    """DW の円いラグの本体（中心が原点）。写真と寸法: 胴側の台座は直径 43mm（取り付け穴の間 35mm）、
    その上に一段の段、本体は直径 33mm、前面の蓋は外周の縁と中央の浮いた円盤の 2 段"""
    top = rx + 0.0080
    prof = [(0.0, 0.0), (0.0208, 0.0), (0.0215, 0.0006), (0.0216, 0.0022), (0.0210, 0.0030),
            (0.0192, 0.0034), (0.0190, 0.0046), (0.0182, 0.0052), (0.0168, 0.0056),
            (0.0164, 0.0070), (0.0163, top - 0.0030), (0.0160, top - 0.0012), (0.0150, top),
            (0.0136, top + 0.0002), (0.0132, top - 0.0003), (0.0126, top - 0.0003),     # 外周の縁と溝
            (0.0108, top + 0.0004), (0.0104, top + 0.0012), (0.0094, top + 0.0016), (0.0, top + 0.0017)]
    return lathe_x(name, prof, coll, seg=72)


def turret(k, coll):
    """DW Collector's のスネア用（各列の中央に 1 個、上下からボルトが入る）。
    スネアの写真で台座は直径およそ 43mm（14" スネアの直径との比）。ボルトを受ける筒は本体を横に貫き、両側に少しのぞく"""
    rx = ROD[k]
    body = turret_body(rx, coll, 'turret')
    sleeve = S.cylinder('sleeve', (rx, 0, 0), 0.0037, 0.0400, seg=40, coll=coll)
    lips = [S.cylinder('lip', (rx, 0, zz), 0.0043, 0.0014, seg=40, coll=coll) for zz in (0.0193, -0.0193)]
    o = union([body, sleeve] + lips, 'turret_j')
    for zz in (0.0200, -0.0200):
        S.boolean(o, S.cylinder('hole', (rx, 0, zz), 0.0025, 0.012, seg=24))
    lo = finish(o, 'lug_turret' + k, voxel=0.00022, smooth_iter=3, faces=1500)
    g = lathe_x('gasket_turret' + k, [(0.0, -0.0014), (0.0219, -0.0014), (0.0221, -0.0002), (0.0, -0.0002)], coll, seg=72)
    S.smooth(g)
    return lo, g


def turret_single(k, coll):
    """DW のタム・バスドラム用（部品写真: DW Tom Lug Complete / Bass Lug Complete、取り付け穴の間 1 3/8"）。
    円い本体から、ボルトを受ける筒がフープ側へだけ 12mm ほど突き出る。Z = 0 が筒の端"""
    rx = ROD[k]
    zc = -(0.0120 + 0.0163)
    body = turret_body(rx, coll, 'turret_s')
    body.data.transform(Matrix.Translation((0, 0, zc)))
    sleeve = S.cylinder('sleeve', (rx, 0, zc / 2 + 0.0005), 0.0037, -zc + 0.001, seg=40, coll=coll)
    bevel(sleeve, 0.0005, 2, 40)
    o = union([body, sleeve], 'turret_sj')
    S.boolean(o, S.cylinder('hole', (rx, 0, 0.0), 0.0025, 0.016, seg=24))
    lo = finish(o, 'lug_turret_single' + k, voxel=0.00022, smooth_iter=3, faces=1500)
    g = lathe_x('gasket_turret_single' + k, [(0.0, -0.0014), (0.0219, -0.0014), (0.0221, -0.0002), (0.0, -0.0002)], coll, seg=72)
    g.data.transform(Matrix.Translation((0, 0, zc)))
    S.smooth(g)
    return lo, g


def compact(k, coll):
    """TAMA Starclassic MSL-SCT（タム・スネア）/ MSL-SCB（バスドラム）。部品写真と穴間 25mm から:
    長さ 40mm・幅 21mm。フープ側の端面は高く平ら、そこから 1/4 円で下がる。上面は一段高い平らな面（縁に細い段）、
    裾に一段の縁、端面にスイベルナットの口"""
    rx = ROD[k]
    kick = k == '_kick'
    L = 0.042 if kick else 0.040
    H = rx + 0.0080
    flat = 0.010 if kick else 0.011
    w = 0.0108 if kick else 0.0102
    lowx = 0.0040

    def side_pts(hh, ll, fl, inset=0.0):
        pts = [(0.0, 0.0 - inset), (hh, 0.0 - inset), (hh, -fl)]
        for i in range(1, 15):
            t = i / 14 * math.pi / 2
            pts.append((lowx + (hh - lowx) * math.cos(t), -fl - (ll - fl - inset) * math.sin(t)))
        pts.append((0.0, -ll + inset * 0.0))
        return pts
    side = rounded(side_pts(H, L, flat), 0.0016, 4)
    plan = rounded([(-w, 0.0), (w, 0.0), (w, -L), (-w, -L)], 0.0068, 6)
    o = solid('tama', side, plan, coll, H)
    bevel(o, 0.0012, 3, 40)
    # 上面の一段高い面: 縁から 1.4mm 内側を 0.6mm 盛り上げる（写真の細い段）
    side2 = rounded(side_pts(H + 0.0006, L - 0.0010, flat), 0.0016, 4)
    plan2 = rounded([(-w + 0.0014, -0.0014), (w - 0.0014, -0.0014), (w - 0.0014, -L + 0.0026), (-w + 0.0014, -L + 0.0026)], 0.0055, 6)
    pad = solid('tama_pad', side2, plan2, coll, H + 0.001)
    bevel(pad, 0.0004, 2, 40)
    skirt = prism('tama_skirt', rounded([(-w - 0.0012, 0.0012), (w + 0.0012, 0.0012), (w + 0.0012, -L - 0.0012), (-w - 0.0012, -L - 0.0012)], 0.0075, 6), 'yz', 0.0, 0.0024, coll)
    bevel(skirt, 0.0006, 2, 40)
    o = union([o, pad, skirt], 'tama_j')
    rod_hole(o, rx, 0.0, 0.010, r=0.0034)
    insert_ring(o, rx, 0.0, r_out=0.0034, proud=0.0012)
    lo = finish(o, 'lug_compact' + k, voxel=0.0002, smooth_iter=3, faces=1500)
    g = prism('gasket_compact' + k, rounded([(-w - 0.0022, 0.0022), (w + 0.0022, 0.0022), (w + 0.0022, -L - 0.0022), (-w - 0.0022, -L - 0.0022)], 0.0085, 6), 'yz', -0.0018, -0.0001, coll)
    S.smooth(g, 40)
    return lo, g


def bridge(k, coll):
    """Pearl Masters の CL ブリッジラグ（CL-100 タム・スネア、CL-250 バスドラム）。片側ずつの部品で、
    フープ側の角形の足と反対側の丸い足の 2 点で胴に乗り（穴間 39mm）、間は浮いたアーチ。上面はフープ側から下がる傾斜で、
    縁を平らに面取り。端面に真鍮のスイベルナットの口（つば付き）、足の下に黒い樹脂の座"""
    rx = ROD[k]
    s = 1.22 if k == '_kick' else 1.0
    L = 0.053 * s
    H = rx + 0.0060
    lo_end = 0.0110 * s
    side = [(0.0, 0.0), (H, 0.0), (H - 0.0008, -0.004), (lo_end, -L), (0.0, -L), (0.0, -L + 0.011 * s),
            (0.0055 * s, -L + 0.017 * s), (0.0068 * s, -L / 2), (0.0055 * s, -0.020 * s), (0.0, -0.0145 * s)]
    side = rounded(side, 0.0020, 3)
    w = 0.0092 * s
    w2 = 0.0074 * s
    plan = [(-w, 0.0), (w, 0.0), (w, -0.0145 * s), (w2, -0.020 * s), (w2, -L + 0.013 * s)]
    plan += [(w2 * math.cos(t), -L + w2 - w2 * math.sin(t) * 1.0) for t in (i / 10 * math.pi for i in range(11))]
    plan += [(-w2, -L + 0.013 * s), (-w2, -0.020 * s), (-w, -0.0145 * s)]
    plan = rounded(plan, 0.0014, 2)
    o = solid('pearl', side, plan, coll, H)
    bevel(o, 0.0026, 1, 30)            # 面取り（写真では角が平らに削いである）
    bevel(o, 0.0004, 1, 20)            # 面取りの稜線を少し丸める
    rod_hole(o, rx, 0.0, 0.0055, r=0.0045)
    lo = finish(o, 'lug_bridge' + k, voxel=0.0002, smooth_iter=3, faces=1500)
    # 真鍮のスイベルナット: 端面から少し出たつばと、中の雌ネジの筒
    nut = S.cylinder('lug_bridge_nut' + k, (rx, 0, -0.0045), 0.0043, 0.0090, seg=40, coll=coll, bevel=0.0004)
    fl = S.cylinder('nut_fl', (rx, 0, 0.0004), 0.0052, 0.0012, seg=40, coll=coll, bevel=0.0004)
    nut = union([nut, fl], 'lug_bridge_nut' + k)
    S.boolean(nut, S.cylinder('hole', (rx, 0, 0.0), 0.0026, 0.010, seg=24))
    S.boolean(nut, S.cylinder('cs', (rx, 0, 0.0012), 0.0034, 0.0012, seg=24))   # 口の面取り
    S.smooth(nut, 40)
    pads = [prism('iso_a', rounded([(-w - 0.0007, 0.0007), (w + 0.0007, 0.0007), (w + 0.0007, -0.0150 * s), (-w - 0.0007, -0.0150 * s)], 0.002, 3), 'yz', -0.0022, -0.0001, coll),
            S.cylinder('iso_b', (-0.0011, 0, -L + w2), w2 + 0.0008, 0.0021, axis='X', seg=40, coll=coll)]
    g = union(pads, 'gasket_bridge' + k)
    S.smooth(g, 40)
    return lo, nut, g


def onepiece(k, coll):
    """YAMAHA Recording Custom の一体型ラグの端（写真: 上下の端が涙形にふくらみ、間は胴に近づく細い棒）。
    涙形の幅はおよそ 19mm（10" タムの写真の直径との比）。Z = 0 がフープ側の端。-Z へ涙形がすぼまり、
    Z = -BAR_AT で棒（lug_onepiece_bar）につながる。端面にスイベルナットの口、涙形の頂に稜線"""
    rx = ROD[k]
    H = rx + 0.0062
    r = 0.0096
    bar_at = 0.026
    plan = [(r * math.cos(t), -r + r * math.sin(t)) for t in (i / 18 * math.pi for i in range(19))]
    plan += [(-r, -r - 0.003), (-0.0041, -bar_at - 0.002), (0.0041, -bar_at - 0.002), (r, -r - 0.003)]
    plan = rounded(plan, 0.0025, 4)
    side = [(0.0, 0.0), (H, 0.0), (H, -0.011), (0.0108, -0.019), (0.0078, -0.0235), (0.0076, -bar_at - 0.002), (0.0, -bar_at - 0.002)]
    side = rounded(side, 0.0025, 4)
    o = solid('yamaha', side, plan, coll, H)
    bevel(o, 0.0020, 3, 40)
    # 上面の中央を通る浅い稜線（写真で光の筋が通る）: 幅 2mm を 0.4mm 盛る
    ridge = solid('yamaha_r', [(x + 0.0004 if x > 0.004 else x, z) for x, z in side],
                  rounded([(-0.0011, -0.004), (0.0011, -0.004), (0.0011, -bar_at - 0.002), (-0.0011, -bar_at - 0.002)], 0.0008, 2), coll, H + 0.001)
    o = union([o, ridge], 'yamaha_j')
    rod_hole(o, rx, 0.0, 0.009, r=0.0032)
    insert_ring(o, rx, 0.0, r_out=0.0032, proud=0.0008)
    lo = finish(o, 'lug_onepiece' + k, voxel=0.0002, smooth_iter=3, faces=1300)
    g = prism('gasket_onepiece' + k, [(p[0] * 1.15, p[1] * 1.0 + 0.0008) for p in plan], 'yz', -0.0014, -0.0001, coll)
    S.smooth(g, 40)
    return lo, g


def onepiece_bar(coll):
    """台座どうしをつなぐ棒。断面は上が丸い角棒（幅 8mm・高さ 7.6mm）、長さ 1m（Z = -0.5〜0.5）"""
    sec = [(-0.0040, 0.0), (0.0040, 0.0)]
    sec += [(0.0040 * math.cos(t), 0.0036 + 0.0040 * math.sin(t)) for t in (i / 12 * math.pi for i in range(13))]
    sec = [(y, x) for x, y in sec]   # (x=高さ, y=幅) の順に並べ替え
    bm = bmesh.new()
    bot = [bm.verts.new((x, y, -0.5)) for x, y in sec]
    top = [bm.verts.new((x, y, 0.5)) for x, y in sec]
    n = len(sec)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = S.mesh_obj('lug_onepiece_bar', bm, coll)
    S.smooth(o, 50)
    return o


def round_lug(k, coll):
    """Gretsch USA Custom（部品写真 G5473 タム・スネア用 / G5474 バスドラム用。穴間 1 5/16" / 1 11/16"）。
    写真の比から長さ 45mm（バスドラム用 56mm）・幅 19mm（21mm）。卵形で、フープ側の端は斜めに切った平らな面から
    スイベルナットの筒が突き出る。胴の中央へなだらかに下がる。裾の段はない"""
    rx = ROD[k]
    kick = k == '_kick'
    L = 0.056 if kick else 0.045
    H = rx + 0.0068
    side = [(0.0, 0.0), (H - 0.0045, 0.0), (H, -0.0065)]
    for i in range(1, 17):
        t = i / 16
        side.append((0.0030 + (H - 0.0030) * (1 - t ** 1.8) ** 0.6, -0.0065 - (L - 0.0065) * t))
    side.append((0.0, -L))
    side = rounded(side, 0.0020, 4)
    w = 0.0105 if kick else 0.0095
    plan = []
    for i in range(48):
        t = i / 48 * math.tau
        z = -L / 2 + L / 2 * math.sin(t)
        f = 1.0 + 0.10 * math.sin(t)      # フープ側を少し太く
        plan.append((w * math.cos(t) * f, z))
    o = solid('gretsch', side, plan, coll, H)
    bevel(o, 0.0030, 4, 25)
    # 斜めの切り口に立つスイベルナットの筒（写真で切り口から 2mm ほど出る）
    zc = -0.0030
    tube = S.cylinder('g_ins', (rx, 0, zc + 0.0015), 0.0036, 0.0060, seg=40, coll=coll)
    bevel(tube, 0.0005, 2, 40)
    o = union([o, tube], 'gretsch_j')
    S.boolean(o, S.cylinder('hole', (rx, 0, 0.0), 0.0025, 0.020, seg=24))
    lo = finish(o, 'lug_round' + k, voxel=0.0002, smooth_iter=4, faces=1300)
    return lo, None


def mini(k, coll):
    """Ludwig Mini Classic P2246D（販売店の部品写真と寸法: 長さ 50mm、幅 30mm、穴間 34mm）。
    上から見ると、フープ側が広く先へすぼまる角の丸い台形。横から見るとフープ側の端面が高く平らで、
    そこから先へ大きな弧で下がる。上面に 4 本の溝（3 本の山）。薄い裾の縁と黒いゴムのガスケット"""
    rx = ROD[k]
    kick = k == '_kick'
    s = 1.12 if kick else 1.0
    L = 0.050 * s
    H = rx + (0.0085 if kick else 0.0100)
    bw0, bw1 = 0.0144 * s, 0.0104 * s          # 裾（台座）の半幅: フープ側 / 先
    w0, w1 = bw0 - 0.0016, bw1 - 0.0016        # 胴の半幅
    # 横の輪郭: 端面 → 上面は短く平ら → 1/4 楕円で先端の低い所まで
    flat = 0.004 * s
    lowx = 0.0032
    side = [(0.0, 0.0), (H, 0.0), (H, -flat)]
    for i in range(1, 15):
        t = i / 14 * math.pi / 2
        side.append((lowx + (H - lowx) * math.cos(t), -flat - (L - 0.0016 - flat) * math.sin(t)))
    side.append((0.0, -L + 0.0016))
    side = rounded(side, 0.0018, 4)
    plan = rounded([(-w0, 0.0), (w0, 0.0), (w1, -L + 0.0016), (-w1, -L + 0.0016)], 0.0035, 6)
    o = solid('ludwig', side, plan, coll, H)
    bevel(o, 0.0016, 3, 35)
    # 上面の 4 本の溝: 上の輪郭に沿った薄い帯を少し沈めて削る
    top = [(H, 0.0005)] + [(lowx + (H - lowx) * math.cos(t), -flat - (L - 0.0016 - flat) * math.sin(t))
                          for t in (i / 20 * math.pi / 2 * 0.80 for i in range(0, 21))]
    depth = 0.0007
    band = [(x + 0.002, z) for x, z in top] + [(x - depth, z) for x, z in reversed(top)]
    for y in (-0.0066 * s, -0.0022 * s, 0.0022 * s, 0.0066 * s):
        c = prism('groove', band, 'xz', y - 0.00042, y + 0.00042, coll)
        S.boolean(o, c)
    skirt = prism('ludwig_skirt', rounded([(-bw0, 0.0004), (bw0, 0.0004), (bw1, -L), (-bw1, -L)], 0.0045, 6), 'yz', 0.0, 0.0017, coll)
    bevel(skirt, 0.0007, 2, 40)
    o = union([o, skirt], 'ludwig_j')
    rod_hole(o, rx, 0.0, 0.010, r=0.0033)
    insert_ring(o, rx, 0.0, r_out=0.0033, proud=0.0006)
    lo = finish(o, 'lug_mini' + k, voxel=0.0002, smooth_iter=3, faces=1600)
    g = prism('gasket_mini' + k, rounded([(-bw0 - 0.0006, 0.0010), (bw0 + 0.0006, 0.0010), (bw1 + 0.0006, -L - 0.0006), (-bw1 - 0.0006, -L - 0.0006)], 0.005, 6), 'yz', -0.0015, -0.0001, coll)
    S.smooth(g, 40)
    return lo, g


def slim(k, coll):
    """SONOR SQ2（販売店の部品写真と SQ2 スネアの写真。穴間 31mm）。
    胴から外へ立つ太い円柱（外の面は平ら）を黒いゴムの円座（APS）に載せ、その外寄りを胴の軸方向の角棒が貫く。
    フープ側には短い角の筒が突き出てボルトを受け、反対側の棒は胴の中央へ伸びて先の小さな足で胴に留まる。棒の横に細い線"""
    rx = ROD[k]
    pr = 0.0118                        # 柱の半径（部品写真で直径およそ 24mm、穴間 31mm との比）
    zc = -(0.0120 + pr)                # 柱の中心（フープ側の端から）。角の筒は柱から 12mm 突き出る
    x0, x1 = 0.0030, rx + 0.0046       # 柱は円座の上から、棒より少し外まで
    post = S.cylinder('post', ((x0 + x1) / 2, 0, zc), pr, x1 - x0, axis='X', seg=48, coll=coll)
    bevel(post, 0.0010, 3, 40)
    bl = 0.031 + 0.004                 # 柱の中心から棒の先まで
    bar = S.box('bar', (rx - 0.0002, 0, zc - bl / 2), (0.0078, 0.0080, bl), coll=coll)
    bevel(bar, 0.0014, 3, 40)
    stub = S.box('stub', (rx, 0, (zc + 0.0) / 2 + 0.0005), (0.0060, 0.0060, -zc - 0.001), coll=coll)
    bevel(stub, 0.0008, 2, 40)
    boss = S.cylinder('boss', (rx / 2, 0, zc - 0.031), 0.0030, rx, axis='X', seg=32, coll=coll)
    o = union([post, bar, stub, boss], 'sonor_j')
    # 棒の外側の面に軸方向の細い線（写真では 4 本）
    for y in (-0.0021, -0.0007, 0.0007, 0.0021):
        c = S.box('line', (rx + 0.0036, y, zc - pr - 0.0085), (0.0012, 0.00045, 0.013))
        S.boolean(o, c)
    rod_hole(o, rx, 0.0, 0.008, r=0.0023)
    # 柱の外の面: 縁の細い段と中央のわずかなふくらみ
    S.boolean(o, S.cylinder('rim', (x1 + 0.0001, 0, zc), pr - 0.0016, 0.0005, axis='X', seg=48))
    o2 = S.cylinder('dome', (x1 - 0.0001, 0, zc), pr - 0.0022, 0.0006, axis='X', seg=48, coll=coll)
    bevel(o2, 0.0002, 1, 40)
    S.boolean(o, o2, 'UNION')
    lo = finish(o, 'lug_slim' + k, voxel=0.00017, smooth_iter=3, faces=1600)
    # APS の円座: 厚いゴムの輪（外周に溝）
    g = lathe_x('gasket_slim' + k, [(0.0, -0.0002), (0.0150, -0.0002), (0.0153, 0.0010), (0.0146, 0.0014), (0.0146, 0.0017),
                                     (0.0153, 0.0021), (0.0148, 0.0033), (0.0120, 0.0034), (0.0, 0.0034)], coll, seg=64)
    g.data.transform(Matrix.Translation((0, 0, zc)))
    S.smooth(g, 40)
    return lo, g


def tube(k, coll):
    """Canopus Neo-Vintage（公式の写真: NV60-M1 スネアと NV60-M1 キット）。真鍮の太い円柱が胴から立ち（外の面は平ら）、
    その外寄りを細い筒が縦に貫く。スネアは 1 本の長い筒が両方のボルトを受ける（筒は lug_tube_bar を伸ばして置く）。
    タム・バスドラムは上下に分かれ、短い筒がフープ側へ伸びる"""
    rx = ROD[k]
    pr = 0.0105                        # 公式のスネアの写真で柱は直径およそ 21mm、筒は 10mm
    tr = 0.0052
    x0, x1 = 0.0022, rx + tr + 0.0010
    zc = -(0.0090 + pr)
    post = S.cylinder('post', ((x0 + x1) / 2, 0, zc), pr, x1 - x0, axis='X', seg=48, coll=coll)
    bevel(post, 0.0009, 3, 40)
    collar = S.cylinder('collar', (x0 + 0.0006, 0, zc), pr + 0.0018, 0.0016, axis='X', seg=48, coll=coll)
    bevel(collar, 0.0005, 2, 40)
    t = S.cylinder('tube', (rx, 0, (zc - 0.006) / 2), tr, -(zc - 0.006), seg=40, coll=coll)
    bevel(t, 0.0006, 2, 40)
    o = union([post, collar, t], 'canopus_j')
    rod_hole(o, rx, 0.0, 0.010, r=0.0025)
    S.boolean(o, S.cylinder('cs', (rx, 0, 0.0), 0.0036, 0.0016, seg=32))   # 筒の口の面取り
    lo = finish(o, 'lug_tube' + k, voxel=0.00017, smooth_iter=3, faces=1300)
    g = lathe_x('gasket_tube' + k, [(0.0, -0.0010), (pr + 0.0026, -0.0010), (pr + 0.0026, 0.0006), (0.0, 0.0006)], coll)
    g.data.transform(Matrix.Translation((0, 0, zc)))
    S.smooth(g, 40)
    return lo, g


def tube_center(coll):
    """Canopus のスネア用: 中央の円柱だけ（筒は lug_tube_bar）"""
    rx = ROD['']
    pr = 0.0105
    tr = 0.0052
    x0, x1 = 0.0022, rx + tr + 0.0010
    post = S.cylinder('post', ((x0 + x1) / 2, 0, 0), pr, x1 - x0, axis='X', seg=48, coll=coll)
    bevel(post, 0.0009, 3, 40)
    collar = S.cylinder('collar', (x0 + 0.0006, 0, 0), pr + 0.0018, 0.0016, axis='X', seg=48, coll=coll)
    bevel(collar, 0.0005, 2, 40)
    o = union([post, collar], 'canopus_c')
    lo = finish(o, 'lug_tube_post', voxel=0.00017, smooth_iter=3, faces=700)
    g = lathe_x('gasket_tube_post', [(0.0, -0.0010), (pr + 0.0026, -0.0010), (pr + 0.0026, 0.0006), (0.0, 0.0006)], coll)
    S.smooth(g, 40)
    # 筒: 長さ 1m（Z の -0.5〜0.5）。drum.ts で縮める。端の面取りは伸び縮みで形が変わるので付けない
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=40, radius1=tr, radius2=tr, depth=1.0)
    bar = S.mesh_obj('lug_tube_bar', bm, coll)
    bar.data.transform(Matrix.Translation((rx, 0, 0)))
    S.smooth(bar, 40)
    return lo, g, bar


# ───────────────────────── 本体 ─────────────────────────

def export_glb(objs):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
        o.location = (0, 0, 0)
    bpy.context.view_layer.objects.active = objs[0]
    kw = dict(filepath=GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=False, export_normals=True, export_materials='EXPORT', export_cameras=False, export_lights=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')


def main():
    S.reset_scene()
    work = S.collection('work')
    chrome = S.pbr('lug_chrome', S.CHROME, metal=1, rough=0.08)
    rubber = S.pbr('lug_rubber', (0.014, 0.014, 0.015), rough=0.7)
    brass = S.pbr('lug_brass', (0.80, 0.58, 0.30), metal=1, rough=0.18)
    P = []
    for k in ('', '_kick'):
        for fn in (turret, turret_single, compact, bridge, onepiece, round_lug, mini, slim, tube):
            res = fn(k, work)
            lug, rest = res[0], res[1:]
            S.set_mat(lug, chrome)
            P.append(lug)
            for o in rest:
                if o is None:
                    continue
                S.set_mat(o, brass if o.name.startswith('lug_bridge_nut') else rubber)
                P.append(o)
    bar = onepiece_bar(work)
    S.set_mat(bar, chrome)
    P.append(bar)
    post, pg, tbar = tube_center(work)
    S.set_mat(post, chrome)
    S.set_mat(tbar, chrome)
    S.set_mat(pg, rubber)
    P += [post, pg, tbar]
    for o in P:
        print(f'  {o.name}: {len(o.data.polygons)} faces')
    if DO_EXPORT:
        export_glb(P)
    if DO_RENDER:
        render_row(P)


def render_row(P):
    """確認用: タム用のラグを 1 つずつ、胴に見立てた赤い板に置いて斜め横から描く（blender/renders/lug_<形>.jpg）"""
    coll = S.collection('row')
    by = {o.name: o for o in P}
    clay = S.pbr('clay', (0.5, 0.5, 0.5), rough=0.45) if '--clay' in ARGS else None
    for o in P:
        o.hide_render = True
        if clay and o.data.materials and o.data.materials[0].name.startswith('lug_chrome'):
            S.set_mat(o, clay)
    plate = S.box('plate', (-0.002, 0, 0), (0.004, 1.2, 0.3), coll=coll)
    S.set_mat(plate, S.pbr('lacquer', (0.20, 0.012, 0.014), rough=0.32, coat=1.0, coat_rough=0.015))
    S.studio(coll)
    bpy.data.objects['floor'].hide_render = True
    names = ['turret', 'turret_single', 'compact', 'bridge', 'onepiece', 'round', 'mini', 'slim', 'tube']
    only = ARGS[ARGS.index('--only') + 1].split(',') if '--only' in ARGS else names
    for i, n in enumerate(names):
        if n not in only:
            continue
        y = (i - 4) * 0.15
        z0 = 0.0 if n == 'turret' else 0.03
        for part in ('lug_' + n, 'gasket_' + n, 'lug_' + n + '_nut'):
            if part in by:
                S.place(by[part], part + '_r', Matrix.Translation((0, y, z0)), coll)
        if n == 'onepiece':
            S.place(by['lug_onepiece_bar'], 'bar_r', Matrix.Translation((0, y, z0 - 0.026 - 0.025)) @ Matrix.Diagonal((1, 1, 0.05, 1)), coll)
        t = Vector((0.008, y, z0 - 0.015 if n != 'turret' else 0.0))
        S.render('lug_' + n, tuple(t + Vector((0.075, -0.105, 0.035))), tuple(t), 60, res=(700, 600), samples=64)
        if '--clay' in ARGS:
            S.render('lug_' + n + '_side', tuple(t + Vector((0.03, -0.13, 0.0))), tuple(t), 60, res=(700, 600), samples=64)


if __name__ == '__main__':
    main()
