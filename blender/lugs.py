"""
メーカーごとのラグ（テンションボルトを受ける胴の金具）を Blender で作り、public/models/lug-parts.glb に書き出す。
部品づくりの道具は snare_dw.py のものを使う。形は各社の上位機種の写真（販売店の商品写真・公式サイト）を見て合わせた。

使い方（リポジトリのルートで）:
  python blender/lugs.py -- --export [--render] [--quick]   （Python の bpy パッケージ、または blender -b --python）

座標: 原点 = 胴の表面、+X = 外向き、+Z = ヘッド（フープ）側。glTF では Z → Y になり、drum.ts の ringM でそのまま置ける。
  片側用ラグは Z = 0 がフープ側の端（ここからテンションボルトがねじ込まれる）で、胴の中央へ向かって -Z に伸びる。
  タレット（DW・Canopus）は Z = 0 が中心で、上下どちらからもボルトが入る。
  ロッドの軸は胴の表面から X = 13.5mm（タム・スネア、drum.ts の rodR = R + 0.0105）、バスドラムは 24mm（rodR = R + 0.021）。

部品（GLB のノード名。_kick はバスドラム用）:
  lug_turret       DW Collector's / Canopus Neo-Vintage: 胴から突き出た円い糸巻き形。くびれをボルトが縦に貫く
  lug_compact      TAMA Starclassic（MSL-SCT / MSL-SCB）: フープ側が高く、胴の中央へ 1/4 円で下がる。裾に段
  lug_bridge       Pearl Masters（CL-100 / CL-250）: 2 つの足で胴に乗る橋形。上面は面取りした傾斜、フープ側に真鍮のナット
  lug_bridge_nut   その真鍮のスイベルナット（仕上げの色を変えない）
  lug_onepiece     YAMAHA Recording Custom: 上下の端の涙形の台座（中央の棒は lug_onepiece_bar を長さに合わせて伸ばす）
  lug_onepiece_bar 台座どうしをつなぐ細い棒（長さ 1m、drum.ts で縮める）
  lug_round        Gretsch USA Custom: 小さな卵形。フープ側が高く、なだらかに下がる
  lug_mini         Ludwig Classic Maple（P2246D Mini Classic）: 先細りの弾丸形の胴に 3 本の溝、広がった裾
  lug_slim         SONOR SQ2: ゴムの円座に立つ細い柱と、ボルトを受ける小さな筒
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
ROD = {'': 0.0135, '_kick': 0.024}   # 胴の表面からロッドの軸まで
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

def turret(k, coll):
    """DW Collector's（タム・バスドラム・スネアの写真）と Canopus Neo-Vintage（写真）。
    胴側の広い台座 → くびれ（ボルトが縦に貫く） → 前面の円い蓋（同心円の段）。ボルトを受ける筒が上下にのぞく"""
    rx = ROD[k]
    prof = [(0.0, 0.0), (0.0136, 0.0), (0.0143, 0.0007), (0.0144, 0.0021), (0.0136, 0.0030), (0.0098, 0.0036),
            (0.0086, 0.0050), (0.0084, rx - 0.0035), (0.0090, rx + 0.0030), (0.0112, rx + 0.0040),
            (0.0120, rx + 0.0050), (0.0121, rx + 0.0068), (0.0114, rx + 0.0083), (0.0090, rx + 0.0090),
            (0.0080, rx + 0.0091), (0.0074, rx + 0.0097), (0.0060, rx + 0.0101), (0.0, rx + 0.0103)]
    body = lathe_x('turret', prof, coll)
    sleeve = S.cylinder('sleeve', (rx, 0, 0), 0.0036, 0.029, seg=32, coll=coll)
    lip_t = S.cylinder('lip_t', (rx, 0, 0.0140), 0.0040, 0.0012, seg=32, coll=coll)
    lip_b = S.cylinder('lip_b', (rx, 0, -0.0140), 0.0040, 0.0012, seg=32, coll=coll)
    o = union([body, sleeve, lip_t, lip_b], 'turret_j')
    for zz in (0.0145, -0.0145):
        c = S.cylinder('hole', (rx, 0, zz), 0.0026, 0.012, seg=24)
        S.boolean(o, c)
    lo = finish(o, 'lug_turret' + k, voxel=0.0002, smooth_iter=4)
    g = lathe_x('gasket_turret' + k, [(0.0, -0.0012), (0.0157, -0.0012), (0.0158, -0.0001), (0.0, -0.0001)], coll)
    S.smooth(g)
    return lo, g


def compact(k, coll):
    """TAMA Starclassic MSL-SCT（タム・スネア）/ MSL-SCB（バスドラム）。
    フープ側の端面は高く平ら、そこから胴の中央へ大きな 1/4 円で下がる。平面は角の丸い長方形、裾に一段の縁"""
    rx = ROD[k]
    kick = k == '_kick'
    L = 0.036 if kick else 0.033
    H = rx + 0.0042
    flat = 0.008 if kick else 0.0085
    w = 0.0095 if kick else 0.0080
    side = [(0.0, 0.0), (H, 0.0), (H, -flat)]
    for i in range(1, 13):
        t = i / 12 * math.pi / 2
        side.append((0.0035 + (H - 0.0035) * math.cos(t), -flat - (L - flat) * math.sin(t)))
    side.append((0.0, -L))
    side = rounded(side, 0.0016, 4)
    plan = rounded([(-w, 0.0), (w, 0.0), (w, -L), (-w, -L)], 0.0055, 6)
    o = solid('tama', side, plan, coll, H)
    bevel(o, 0.0012, 3, 40)
    skirt = prism('tama_skirt', rounded([(-w - 0.0011, 0.0011), (w + 0.0011, 0.0011), (w + 0.0011, -L - 0.0011), (-w - 0.0011, -L - 0.0011)], 0.0065, 6), 'yz', 0.0, 0.0026, coll)
    o = union([o, skirt], 'tama_j')
    rod_hole(o, rx, 0.0, 0.009)
    lo = finish(o, 'lug_compact' + k)
    g = prism('gasket_compact' + k, rounded([(-w - 0.0019, 0.0019), (w + 0.0019, 0.0019), (w + 0.0019, -L - 0.0019), (-w - 0.0019, -L - 0.0019)], 0.007, 6), 'yz', -0.0012, -0.0001, coll)
    S.smooth(g, 40)
    return lo, g


def bridge(k, coll):
    """Pearl Masters の CL ブリッジラグ（CL-100 タム・スネア、CL-250 バスドラム）。片側ずつの部品で、
    フープ側の角形の足と反対側の丸い足の 2 点で胴に乗り、間は浮いたアーチ。上面はフープ側から下がる傾斜で、縁を面取り"""
    rx = ROD[k]
    s = 1.22 if k == '_kick' else 1.0
    L = 0.052 * s
    H = rx + 0.0045
    lo_end = 0.0105 * s
    side = [(0.0, 0.0), (H, 0.0), (lo_end, -L), (0.0, -L), (0.0, -L + 0.010 * s),
            (0.0052 * s, -L + 0.016 * s), (0.0064 * s, -L / 2), (0.0052 * s, -0.019 * s), (0.0, -0.013 * s)]
    side = rounded(side, 0.0022, 3)
    w = 0.0074 * s
    plan = [(-w, 0.0), (w, 0.0), (w, -0.014 * s), (0.0062 * s, -0.019 * s), (0.0062 * s, -L + 0.012 * s)]
    plan += [(0.0062 * s * math.cos(t), -L + 0.0065 * s - 0.0065 * s * math.sin(t)) for t in (i / 8 * math.pi for i in range(9))]
    plan += [(-0.0062 * s, -L + 0.012 * s), (-0.0062 * s, -0.019 * s), (-w, -0.014 * s)]
    plan = rounded(plan, 0.0014, 2)
    o = solid('pearl', side, plan, coll, H)
    bevel(o, 0.0024, 1, 30)            # 面取り（写真では角が平らに削いである）
    rod_hole(o, rx, 0.0, 0.010, r=0.0040)
    lo = finish(o, 'lug_bridge' + k, voxel=0.0002, smooth_iter=4)
    nut = S.cylinder('lug_bridge_nut' + k, (rx, 0, -0.0028), 0.0036, 0.0112, seg=32, coll=coll, bevel=0.0005)
    S.boolean(nut, S.cylinder('hole', (rx, 0, 0.0), 0.0024, 0.012, seg=24))
    S.smooth(nut, 40)
    pads = [prism('iso_a', rounded([(-w - 0.0006, 0.0006), (w + 0.0006, 0.0006), (w + 0.0006, -0.0136 * s), (-w - 0.0006, -0.0136 * s)], 0.002, 3), 'yz', -0.0013, -0.0001, coll),
            S.cylinder('iso_b', (-0.0007, 0, -L + 0.0066 * s), 0.0068 * s, 0.0012, axis='X', seg=32, coll=coll)]
    g = union(pads, 'gasket_bridge' + k)
    S.smooth(g, 40)
    return lo, nut, g


def onepiece(k, coll):
    """YAMAHA Recording Custom の一体型ラグの端（写真: 上下の端が涙形にふくらみ、間は胴に近づく細い棒）。
    Z = 0 がフープ側の端。-Z へ涙形がすぼまり、Z = -BAR_AT で棒（lug_onepiece_bar）につながる"""
    rx = ROD[k]
    H = rx + 0.0042
    r = 0.0088
    bar_at = 0.026
    plan = [(r * math.cos(t), -r + r * math.sin(t)) for t in (i / 16 * math.pi for i in range(17))]
    plan += [(-r, -r - 0.003), (-0.0041, -bar_at - 0.002), (0.0041, -bar_at - 0.002), (r, -r - 0.003)]
    plan = rounded(plan, 0.0025, 4)
    side = [(0.0, 0.0), (H, 0.0), (H, -0.010), (0.0105, -0.018), (0.0078, -0.023), (0.0076, -bar_at - 0.002), (0.0, -bar_at - 0.002)]
    side = rounded(side, 0.0025, 4)
    o = solid('yamaha', side, plan, coll, H)
    bevel(o, 0.0018, 3, 40)
    rod_hole(o, rx, 0.0, 0.009)
    lo = finish(o, 'lug_onepiece' + k)
    g = prism('gasket_onepiece' + k, [(p[0] * 1.15, p[1] * 1.0 + 0.0008) for p in plan], 'yz', -0.0012, -0.0001, coll)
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
    """Gretsch USA Custom（写真: 小さな卵形。フープ側の端が高く、胴の中央へなだらかに下がる。裾の段はない）"""
    rx = ROD[k]
    kick = k == '_kick'
    L = 0.038 if kick else 0.030
    H = rx + 0.0036
    side = [(0.0, 0.0), (H - 0.002, 0.0)]
    for i in range(0, 15):
        t = i / 14
        side.append((0.0025 + (H - 0.0025) * (1 - t ** 1.7) ** 0.7, -0.004 - (L - 0.004) * t))
    side.append((0.0, -L))
    side = rounded(side, 0.0025, 4)
    w = 0.0072 if kick else 0.0064
    plan = []
    for i in range(40):
        t = i / 40 * math.tau
        z = -L / 2 + L / 2 * math.sin(t)
        f = 1.0 + 0.12 * math.sin(t)      # フープ側を少し太く
        plan.append((w * math.cos(t) * f, z))
    o = solid('gretsch', side, plan, coll, H)
    bevel(o, 0.003, 4, 30)
    rod_hole(o, rx, 0.0, 0.008)
    lo = finish(o, 'lug_round' + k, smooth_iter=8)
    return lo, None


def mini(k, coll):
    """Ludwig Mini Classic P2246D（写真: 先細りの弾丸形の胴の上面に 3 本の溝、ネジ穴側に広がる裾。フェルトのガスケット）"""
    rx = ROD[k]
    kick = k == '_kick'
    s = 1.2 if kick else 1.0
    L = 0.040 * s
    H = rx + 0.0040
    tip = 0.0108 * s
    side = [(0.0, 0.0), (H, 0.0), (tip, -L + 0.006 * s), (tip - 0.003, -L + 0.0012), (0.004, -L), (0.0, -L)]
    side = rounded(side, 0.0022, 4)
    w0, w1 = 0.0062 * s, 0.0045 * s
    plan = [(-w0, 0.0), (w0, 0.0), (w1, -L + w1)]
    plan += [(w1 * math.cos(t), -L + w1 - w1 * math.sin(t)) for t in (i / 10 * math.pi for i in range(1, 10))]
    plan += [(-w1, -L + w1)]
    plan = rounded(plan, 0.0012, 3)
    # 胴: 断面が半楕円で、フープ側から先へ細く低くなる弾丸形（幅 w0→w1、高さ H→tip）。横の輪郭で先端を丸める
    bm = bmesh.new()
    rings = []
    nz, na = 24, 32
    for iz in range(nz + 1):
        t = iz / nz
        z = -L * t
        wy = w0 + (w1 - w0) * t
        hx = H + (tip - H) * t
        rings.append([bm.verts.new((hx * math.sin(a), wy * math.cos(a), z)) for a in (j / na * math.pi for j in range(na + 1))])
    for iz in range(nz):
        for j in range(na):
            bm.faces.new((rings[iz][j], rings[iz][j + 1], rings[iz + 1][j + 1], rings[iz + 1][j]))
        bm.faces.new((rings[iz][na], rings[iz][0], rings[iz + 1][0], rings[iz + 1][na]))   # 胴に接する底面
    bm.faces.new(rings[0])
    bm.faces.new(list(reversed(rings[-1])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = S.mesh_obj('ludwig', bm, coll)
    clip = prism('ludwig_side', side, 'xz', -0.03, 0.03, coll)
    S.boolean(body, clip, 'INTERSECT')
    # 上面の 3 本の溝（傾斜に沿い、断面の楕円の上をなぞる）
    for y in (-0.0024 * s, 0.0, 0.0024 * s):
        def surf(t):
            wy = w0 + (w1 - w0) * t
            hx = H + (tip - H) * t
            return Vector((hx * math.sqrt(max(0.0, 1 - (y / wy) ** 2)) + 0.0002, y, -L * t))
        p, q = surf(-0.05), surf(0.80)
        d = q - p
        c = S.cylinder('groove', (0, 0, 0), 0.00055, d.length, seg=12)
        c.data.transform(Matrix.Translation((p + q) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())
        S.boolean(body, c)
    sw0, sw1 = 0.0098 * s, w1 + 0.0007   # 裾はネジ穴側だけ広く、先へ胴の幅まですぼまる
    skirt = prism('ludwig_skirt', rounded([(-sw0, 0.0006), (sw0, 0.0006), (sw0 - 0.0008, -0.010 * s), (sw1, -L * 0.6), (sw1, -L - 0.0006), (-sw1, -L - 0.0006), (-sw1, -L * 0.6), (-sw0 + 0.0008, -0.010 * s)], 0.004, 6), 'yz', 0.0, 0.0024, coll)
    bevel(skirt, 0.0010, 2, 40)
    o = union([body, skirt], 'ludwig_j')
    # 裾のネジ穴側の 3 本の溝
    for y in (-0.0082 * s, 0.0082 * s):
        c = S.cylinder('sgroove', (0.0027, y, -0.004), 0.0006, 0.008, seg=10)
        S.boolean(o, c)
    rod_hole(o, rx, 0.0, 0.009)
    lo = finish(o, 'lug_mini' + k, voxel=0.0002, smooth_iter=4)
    g = prism('gasket_mini' + k, rounded([(-sw0 - 0.0010, 0.0016), (sw0 + 0.0010, 0.0016), (sw0 + 0.0002, -0.010 * s), (sw1 + 0.0010, -L * 0.6), (sw1 + 0.0010, -L - 0.0016), (-sw1 - 0.0010, -L - 0.0016), (-sw1 - 0.0010, -L * 0.6), (-sw0 - 0.0002, -0.010 * s)], 0.0045, 6), 'yz', -0.0016, -0.0001, coll)
    S.smooth(g, 40)
    return lo, g


def slim(k, coll):
    """SONOR SQ2（写真: 黒いゴムの円座に小さな柱が立ち、先に横向きの円い頭。ボルトはその頭を縦に貫く細い筒に入る）"""
    rx = ROD[k]
    zc = -0.0068
    post = S.cylinder('post', (rx / 2 + 0.0012, 0, zc), 0.0030, rx - 0.0004, axis='X', seg=32, coll=coll)
    head = S.cylinder('head', (rx - 0.0004, 0, zc), 0.0046, 0.0085, axis='Y', seg=40, coll=coll)
    bevel(head, 0.0012, 3, 40)
    sleeve = S.cylinder('sleeve', (rx, 0, zc), 0.0030, 0.0150, seg=32, coll=coll)
    bevel(sleeve, 0.0007, 2, 40)
    foot = S.cylinder('foot', (0.0024, 0, zc), 0.0050, 0.0012, axis='X', seg=40, coll=coll)
    o = union([post, head, sleeve, foot], 'sonor_j')
    for zz in (zc + 0.0075, zc - 0.0075):
        S.boolean(o, S.cylinder('hole', (rx, 0, zz), 0.0021, 0.008, seg=24))
    lo = finish(o, 'lug_slim' + k, voxel=0.00016, smooth_iter=3, faces=650)
    g = S.cylinder('gasket_slim' + k, (0.0009, 0, zc), 0.0072, 0.0030, axis='X', seg=48, coll=coll, bevel=0.0006)
    S.smooth(g, 40)
    return lo, g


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
        for fn in (turret, compact, bridge, onepiece, round_lug, mini, slim):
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
    names = ['turret', 'compact', 'bridge', 'onepiece', 'round', 'mini', 'slim']
    only = ARGS[ARGS.index('--only') + 1].split(',') if '--only' in ARGS else names
    for i, n in enumerate(names):
        if n not in only:
            continue
        y = (i - 3) * 0.15
        z0 = 0.0 if n == 'turret' else 0.025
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
