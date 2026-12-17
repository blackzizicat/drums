"""
バスドラムのペダルとハイハットのペダル（DW 9000 シリーズの販売写真を手本）を Blender で作り、GLB に書き出す。
長さの決まった部品なので、止まっているときの姿（踏み板の角度・チェーン）まで組み立てた形で書き出す。
ビーターだけは高さがドラムの口径で変わるので別の部品にし、軸の棒はアプリのコードで作る。
ロゴや型番の文字は入れない（踏み板の縁取りだけ）。部品づくりの道具は snare_dw.py のものを使う。

使い方（リポジトリのルートで）:
  blender -b --factory-startup --python blender/pedal_dw.py -- [--render] [--export] [--quick]
  （Python の bpy パッケージでも動く: python blender/pedal_dw.py -- --export）

座標: Blender は Z が上、+Y が奏者側（かかと側）。glTF（Three.js）では Y が上、Blender の +Y は Three.js の -Z。

部品（GLB のノード名。1 つの部品を素材ごとのメッシュに分けてある: _chrome・_alu・_black・_rubber・_felt）:
  kick_pedal_*   バスドラムのペダル。原点 = 打面から奏者側へ 30mm の床（アプリの pedal() の原点）。
                 支柱の間の軸は高さ AXLE_Z、Y = POST_Y。ビーターの軸の付け根は軸の中央
  kick_beater_*  ビーター（黒い樹脂の頭とフェルト）。原点 = 頭の中心、フェルトは -Y（ドラム側）、軸は -Z から差し込む
  hihat_pedal_*  ハイハットのペダル。原点 = 支柱の軸と床の交点。支柱の下端は高さ HIHAT_TUBE_Z の受けに差し込む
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
S.QUICK = '--quick' in ARGS

GLB = os.path.join(S.ROOT, 'public', 'models', 'pedal-parts.glb')

# 踏み板: かかとの蝶番の軸から先へ BOARD_L。チェーンは蝶番から CHAIN_AT の所に付く。止まっているときの角度 BOARD_A
BOARD_L = 0.270
CHAIN_AT = 0.255
HINGE_Z = 0.024
BOARD_A = math.radians(13.5)
# バスドラム: 支柱の軸（Y = POST_Y、高さ AXLE_Z）、カムの半径。蝶番の Y
POST_Y, AXLE_Z, POST_X = 0.030, 0.180, 0.068
KICK_CAM_R = 0.022
KICK_HINGE_Y = POST_Y + KICK_CAM_R + CHAIN_AT * math.cos(BOARD_A)
# ハイハット: 台座の中のカム（中心の Y・高さ・半径）、支柱を受ける筒の上端
HH_CAM_Y, HH_CAM_Z, HH_CAM_R = -0.004, 0.140, 0.016
HH_HINGE_Y = HH_CAM_Y + HH_CAM_R + CHAIN_AT * math.cos(BOARD_A)
HIHAT_TUBE_Z = 0.190

MATS = {}


def mats():
    MATS['chrome'] = S.pbr('pd_chrome', S.CHROME, metal=1, rough=0.10)
    MATS['alu'] = S.pbr('pd_alu', (0.80, 0.81, 0.82), metal=1, rough=0.30)
    MATS['black'] = S.pbr('pd_black', (0.022, 0.022, 0.024), metal=0.0, rough=0.42, coat=0.15, coat_rough=0.35)
    MATS['rubber'] = S.pbr('pd_rubber', (0.018, 0.018, 0.018), metal=0.0, rough=0.82)
    MATS['felt'] = S.pbr('pd_felt', (0.86, 0.80, 0.68), metal=0.0, rough=0.95)


# ───────────────────────── 形の道具 ─────────────────────────

def obox(name, center, size, rot=None, bevel=0.0, seg=3, coll=None):
    """向きを持った箱（rot は 3x3 か 4x4 の回転）"""
    o = S.box(name, (0, 0, 0), size, bevel=bevel, seg=seg, coll=coll)
    m = Matrix.Translation(center)
    if rot is not None:
        m = m @ rot.to_4x4()
    o.data.transform(m)
    return o


def rod(name, a, b, r, coll, seg=20, bevel=0.0):
    a, b = Vector(a), Vector(b)
    d = b - a
    o = S.cylinder(name, (0, 0, 0), r, d.length, seg=seg, coll=coll, bevel=bevel)
    o.data.transform(Matrix.Translation((a + b) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())
    return o


def slab(name, outline, z0, z1, coll, bevel=0.0, seg=2):
    """平面の輪郭 [(x, y)]（反時計回り）を z0〜z1 に押し出した板"""
    bm = bmesh.new()
    bot = [bm.verts.new((x, y, z0)) for x, y in outline]
    top = [bm.verts.new((x, y, z1)) for x, y in outline]
    n = len(outline)
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = S.mesh_obj(name, bm, coll)
    if bevel > 0:
        m = o.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = seg
        m.limit_method = 'ANGLE'
        m.angle_limit = math.radians(35)
        S.apply_mods(o)
    return o


def band(name, outer, inner, z0, z1, coll):
    """2 本の輪郭（同じ点の数）の間の帯を押し出す（踏み板の縁取り）"""
    bm = bmesh.new()
    n = len(outer)
    ob = [bm.verts.new((x, y, z0)) for x, y in outer]
    ot = [bm.verts.new((x, y, z1)) for x, y in outer]
    ib = [bm.verts.new((x, y, z0)) for x, y in inner]
    it = [bm.verts.new((x, y, z1)) for x, y in inner]
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((ot[i], ot[j], it[j], it[i]))
        bm.faces.new((ob[j], ob[i], ib[i], ib[j]))
        bm.faces.new((ob[i], ob[j], ot[j], ot[i]))
        bm.faces.new((ib[j], ib[i], it[i], it[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return S.mesh_obj(name, bm, coll)


def outline_from_widths(widths, seg_end=10):
    """[(y, 片側の幅)]（y の小さい順）を左右対称の輪郭（反時計回り）にする。先端（y の小さい側）は丸め、かかと側は角を小さく丸める"""
    y0, w0 = widths[0]
    y1, w1 = widths[-1]
    pts = []
    for k in range(seg_end + 1):
        a = math.pi + k / seg_end * math.pi
        pts.append((w0 * math.cos(a), y0 + w0 * 0.55 * math.sin(a)))
    pts += [(w, y) for y, w in widths[1:-1]]
    pts += [(w1, y1 - 0.004), (w1 - 0.004, y1), (-w1 + 0.004, y1), (-w1, y1 - 0.004)]
    pts += [(-w, y) for y, w in reversed(widths[1:-1])]
    return pts


def inset(widths, d):
    return [(y, w - d) for y, w in widths]


def helix(name, a, b, r, wire, turns, coll):
    """ばね（a から b へ、半径 r・線の太さ wire）"""
    a, b = Vector(a), Vector(b)
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = wire
    cu.bevel_resolution = 2
    sp = cu.splines.new('POLY')
    n = int(turns * 16)
    sp.points.add(n)
    for i in range(n + 1):
        t = i / n
        ang = t * turns * math.tau
        sp.points[i].co = (r * math.cos(ang), r * math.sin(ang), t * (b - a).length, 1)
    o = bpy.data.objects.new(name, cu)
    S.link(o, coll)
    S.select_only(o)
    bpy.ops.object.convert(target='MESH')
    o = bpy.context.view_layer.objects.active
    o.data.transform(Matrix.Translation(a) @ (b - a).to_track_quat('Z', 'Y').to_matrix().to_4x4())
    return o


def chain(prefix, p0, p1, coll, strands=(-0.0042, 0.0042), pitch=0.0095):
    """p0 から p1 へまっすぐ張ったローラーチェーン（2 本並び）。外板・内板・ローラーを並べる"""
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    n = max(1, int(d.length / pitch))
    step = d / n
    rot = d.to_track_quat('Y', 'Z').to_matrix()
    parts = []
    for sx in strands:
        for i in range(n):
            c = p0 + step * (i + 0.5) + Vector((sx, 0, 0))
            w = 0.0056 if i % 2 else 0.0038
            for s in (1, -1):
                parts.append(obox(f'{prefix}_pl', c + Vector((s * w / 2, 0, 0)), (0.0009, pitch * 1.28, 0.0050), rot, bevel=0.0008, seg=2, coll=coll))
        for i in range(n + 1):
            c = p0 + step * i + Vector((sx, 0, 0))
            parts.append(S.cylinder(f'{prefix}_rl', tuple(c), 0.0017, 0.0064, axis='X', seg=10, coll=coll))
    return parts


def chain_arc(prefix, center, r, a0, a1, coll, strands=(-0.0042, 0.0042), pitch=0.0095):
    """カムに巻きついた部分（YZ 面の円弧、角度は +Y から +Z へ）"""
    center = Vector(center)
    n = max(1, int(abs(a1 - a0) * r / pitch))
    pts = [center + Vector((0, r * math.cos(a0 + (a1 - a0) * i / n), r * math.sin(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]
    parts = []
    for i in range(n):
        parts += chain(prefix, pts[i], pts[i + 1], coll, strands, pitch=(pts[i + 1] - pts[i]).length + 1e-4)
    return parts


# ───────────────────────── 共通の部品 ─────────────────────────

BOARD_W = [(-BOARD_L, 0.044), (-0.235, 0.046), (-0.195, 0.044), (-0.145, 0.037), (-0.085, 0.035), (-0.030, 0.036), (0.0, 0.037)]


def footboard(coll):
    """踏み板（蝶番の軸が原点、先端は -Y）。アルミの板・黒い縁取り・先端のチェーン留め。
    返り値: {素材: [オブジェクト]}"""
    out = {'alu': [], 'black': [], 'chrome': []}
    out['alu'].append(slab('fb_plate', outline_from_widths(BOARD_W), -0.003, 0.004, coll, bevel=0.0016))
    # 縁取り（外側から 4mm 内へ、幅 3.5mm の黒い帯）と、中ほどの細長い窓の縁
    outer = outline_from_widths(inset(BOARD_W, 0.004))
    inner = outline_from_widths(inset(BOARD_W, 0.0075))
    out['black'].append(band('fb_inlay', outer, inner, 0.0036, 0.0046, coll))
    win = [(-0.215, 0.020), (-0.180, 0.021), (-0.140, 0.016), (-0.090, 0.015), (-0.045, 0.016)]
    out['black'].append(band('fb_win', outline_from_widths(win, 8), outline_from_widths(inset(win, 0.003), 8), 0.0036, 0.0046, coll))
    # 先端のチェーン留め（板の上に乗る小さな金具とピン）
    y = -CHAIN_AT
    out['chrome'].append(S.box('fb_toe', (0, y, 0.0075), (0.022, 0.014, 0.008), bevel=0.0025, seg=3, coll=coll))
    out['chrome'].append(S.cylinder('fb_toepin', (0, y, 0.0105), 0.0022, 0.026, axis='X', seg=14, coll=coll))
    # 蝶番のこぶ（板の裏）
    for s in (1, -1):
        out['alu'].append(S.cylinder('fb_knuckle', (s * 0.024, 0, -0.002), 0.0055, 0.016, axis='X', seg=20, coll=coll, bevel=0.0008))
    return out


def board_matrix(hinge_y):
    return Matrix.Translation((0, hinge_y, HINGE_Z)) @ Matrix.Rotation(-BOARD_A, 4, 'X')


def chain_attach(hinge_y):
    """チェーンの下端（踏み板の先端のピン）のワールド位置"""
    return board_matrix(hinge_y) @ Vector((0, -CHAIN_AT, 0.0105))


def heel(hinge_y, coll):
    """かかと: 蝶番の受け・アルミの台・黒いゴムの滑り止め（粒々）"""
    out = {'alu': [], 'rubber': [], 'chrome': []}
    out['alu'].append(S.box('hl_block', (0, hinge_y + 0.034, 0.012), (0.080, 0.068, 0.010), bevel=0.003, seg=3, coll=coll))
    for s in (1, -1):
        out['alu'].append(S.box('hl_ear', (s * 0.034, hinge_y + 0.002, 0.018), (0.012, 0.022, 0.020), bevel=0.004, seg=3, coll=coll))
        out['chrome'].append(S.cylinder('hl_cap', (s * 0.0405, hinge_y, HINGE_Z), 0.0052, 0.0016, axis='X', seg=20, coll=coll))
    out['chrome'].append(S.cylinder('hl_axle', (0, hinge_y, HINGE_Z), 0.0030, 0.082, axis='X', seg=12, coll=coll))
    out['rubber'].append(S.box('hl_pad', (0, hinge_y + 0.038, 0.0185), (0.074, 0.056, 0.003), bevel=0.0012, seg=2, coll=coll))
    for i in range(7):
        for j in range(5):
            x = -0.030 + i * 0.010
            y = hinge_y + 0.016 + j * 0.011
            out['rubber'].append(S.cylinder('hl_nub', (x, y, 0.0212), 0.0021, 0.0026, seg=8, coll=coll, bevel=0.0006))
    return out


def base_plate(y0, y1, w0, w1, coll):
    """床の底板（アルミ）と下のゴム。y0 = ドラム側の端、片側の幅 w0 → w1"""
    out = {'alu': [], 'rubber': []}
    ol = [(-w0, y0), (w0, y0), (w1, y1), (-w1, y1)]
    ol = [(x, y) for x, y in S.round_corners(ol, 0.008, 4)]
    out['alu'].append(slab('bp_plate', ol, 0.003, 0.0075, coll, bevel=0.0012))
    ol2 = [(x * 0.985, y) for x, y in ol]
    out['rubber'].append(slab('bp_rubber', ol2, 0.0, 0.0032, coll, bevel=0.0008))
    return out


def merge(dst, src):
    for k, v in src.items():
        dst.setdefault(k, []).extend(v)


def finish(prefix, groups):
    """素材ごとに 1 つのメッシュにまとめ、名前を <prefix>_<素材> にする"""
    objs = []
    for k, lst in groups.items():
        if not lst:
            continue
        o = S.join(lst, f'{prefix}_{k}')
        S.smooth(o, 32)
        S.set_mat(o, MATS[k])
        objs.append(o)
    return objs


# ───────────────────────── バスドラムのペダル ─────────────────────────

def build_kick(coll):
    g = {'chrome': [], 'alu': [], 'black': [], 'rubber': []}
    merge(g, base_plate(-0.012, KICK_HINGE_Y + 0.075, 0.078, 0.050, coll))
    # 前の黒い鋳物（支柱をつなぐ台）。中央はくぼませる
    g['black'].append(S.box('kf_bar', (0, POST_Y, 0.017), (2 * POST_X + 0.030, 0.050, 0.020), bevel=0.005, seg=3, coll=coll))
    for s in (1, -1):
        g['black'].append(S.box('kf_foot', (s * POST_X, POST_Y + 0.020, 0.013), (0.040, 0.070, 0.012), bevel=0.005, seg=3, coll=coll))
        # 支柱（角を丸めた四角い断面、黒）と上のふた
        g['black'].append(S.box('kf_post', (s * POST_X, POST_Y, 0.110), (0.026, 0.032, 0.190), bevel=0.0075, seg=4, coll=coll))
        g['black'].append(S.box('kf_cap', (s * POST_X, POST_Y, 0.2055), (0.028, 0.034, 0.010), bevel=0.0045, seg=4, coll=coll))
        # 軸受け（支柱の内側の丸いふた）と、外側の留めネジ
        g['chrome'].append(S.cylinder('kf_brg', (s * (POST_X - 0.016), POST_Y, AXLE_Z), 0.0105, 0.006, axis='X', seg=32, coll=coll, bevel=0.0012))
        g['chrome'].append(S.cylinder('kf_bolt', (s * (POST_X + 0.0135), POST_Y, AXLE_Z), 0.0058, 0.0025, axis='X', seg=24, coll=coll, bevel=0.0006))
        g['black'].append(S.cylinder('kf_hole', (s * (POST_X + 0.0132), POST_Y, 0.135), 0.0030, 0.0012, axis='X', seg=16, coll=coll))
        # 足元のスパー（つま先の左右のネジ）
        g['chrome'].append(rod('kf_spur', (s * (POST_X + 0.006), POST_Y + 0.045, 0.004), (s * (POST_X + 0.006), POST_Y + 0.045, 0.040), 0.0040, coll, seg=16))
        g['chrome'].append(S.cylinder('kf_spurnut', (s * (POST_X + 0.006), POST_Y + 0.045, 0.030), 0.0065, 0.009, seg=24, coll=coll, bevel=0.0008))
        g['chrome'].append(helix('kf_spurspring', (s * (POST_X + 0.006), POST_Y + 0.045, 0.012), (s * (POST_X + 0.006), POST_Y + 0.045, 0.024), 0.0055, 0.0007, 6, coll))
    # 軸と、中央のカム（歯のついた円盤 2 枚）・ビーターの受け
    g['chrome'].append(S.cylinder('kf_axle', (0, POST_Y, AXLE_Z), 0.0062, 2 * POST_X - 0.026, axis='X', seg=24, coll=coll))
    for x in (-0.0042, 0.0042):
        t = S.star_prism('kf_sprocket', (0, 0, 0), KICK_CAM_R + 0.0015, KICK_CAM_R - 0.0010, 22, 0.0022, coll=coll)
        t.data.transform(Matrix.Translation((x, POST_Y, AXLE_Z)) @ Matrix.Rotation(math.pi / 2, 4, 'Y'))
        g['chrome'].append(t)
    for x in (-0.0095, 0.0095):
        g['chrome'].append(S.cylinder('kf_camplate', (x, POST_Y, AXLE_Z), KICK_CAM_R + 0.004, 0.0030, axis='X', seg=40, coll=coll, bevel=0.0006))
    g['chrome'].append(S.box('kf_hub', (0, POST_Y, AXLE_Z + 0.022), (0.026, 0.024, 0.026), bevel=0.005, seg=3, coll=coll))
    g['chrome'].append(S.cylinder('kf_hubbolt', (0, POST_Y - 0.016, AXLE_Z + 0.022), 0.0042, 0.012, axis='Y', seg=16, coll=coll))
    g['chrome'].append(S.box('kf_wing', (0, POST_Y - 0.024, AXLE_Z + 0.022), (0.022, 0.003, 0.010), bevel=0.0013, seg=2, coll=coll))
    # チェーン: 踏み板の先端からまっすぐ上がり、カムの手前側に巻きつく
    top = Vector((0, POST_Y + KICK_CAM_R, AXLE_Z))
    g['chrome'] += chain('kf_ch', chain_attach(KICK_HINGE_Y), top, coll)
    g['chrome'] += chain_arc('kf_cha', (0, POST_Y, AXLE_Z), KICK_CAM_R, 0.0, math.radians(100), coll)
    # ばね（右の支柱の内側）: 軸の端の腕から下へ、ばね・調整ネジ・ローレットのナット・底板の受け
    sx = POST_X - 0.026
    g['chrome'].append(S.box('kf_crank', (sx, POST_Y + 0.010, AXLE_Z - 0.006), (0.008, 0.030, 0.012), bevel=0.003, seg=2, coll=coll))
    g['chrome'].append(rod('kf_hook', (sx, POST_Y + 0.022, AXLE_Z - 0.010), (sx, POST_Y + 0.022, 0.150), 0.0016, coll, seg=10))
    g['chrome'].append(helix('kf_spring', (sx, POST_Y + 0.022, 0.095), (sx, POST_Y + 0.022, 0.150), 0.0062, 0.0011, 22, coll))
    g['chrome'].append(rod('kf_screw', (sx, POST_Y + 0.022, 0.028), (sx, POST_Y + 0.022, 0.097), 0.0026, coll, seg=12))
    g['chrome'].append(S.cylinder('kf_knurl', (sx, POST_Y + 0.022, 0.060), 0.0075, 0.010, seg=24, coll=coll, bevel=0.0008))
    g['black'].append(S.box('kf_sbase', (sx, POST_Y + 0.022, 0.026), (0.016, 0.018, 0.012), bevel=0.003, seg=2, coll=coll))
    # つま先の留め金（フープをはさむ）とゴムの当て、締めるつまみ
    g['black'].append(S.box('kf_clamp', (0, POST_Y - 0.032, 0.030), (0.060, 0.014, 0.018), bevel=0.004, seg=3, coll=coll))
    for x in (-0.018, 0.0, 0.018):
        g['rubber'].append(S.cylinder('kf_pad', (x, POST_Y - 0.040, 0.034), 0.0050, 0.004, axis='Y', seg=16, coll=coll, bevel=0.0008))
    g['chrome'].append(rod('kf_tscrew', (-0.040, POST_Y - 0.030, 0.034), (-0.022, POST_Y - 0.030, 0.034), 0.0028, coll, seg=12))
    g['chrome'].append(S.cylinder('kf_tknob', (-0.044, POST_Y - 0.030, 0.034), 0.0070, 0.006, axis='X', seg=24, coll=coll, bevel=0.0008))
    # 踏み板とかかと
    fb = footboard(coll)
    M = board_matrix(KICK_HINGE_Y)
    for lst in fb.values():
        for o in lst:
            o.data.transform(M)
    merge(g, fb)
    merge(g, heel(KICK_HINGE_Y, coll))
    return finish('kick_pedal', g)


def build_beater(coll):
    g = {'black': [], 'felt': [], 'chrome': []}
    g['black'].append(S.box('bt_body', (0, 0.004, 0), (0.050, 0.026, 0.044), bevel=0.009, seg=4, coll=coll))
    g['felt'].append(S.box('bt_felt', (0, -0.014, 0), (0.048, 0.018, 0.046), bevel=0.007, seg=4, coll=coll))
    g['chrome'].append(S.cylinder('bt_ferrule', (0, 0.004, -0.026), 0.0055, 0.010, seg=20, coll=coll, bevel=0.0008))
    return finish('kick_beater', g)


# ───────────────────────── ハイハットのペダル ─────────────────────────

def build_hihat(coll):
    g = {'chrome': [], 'alu': [], 'black': [], 'rubber': []}
    merge(g, base_plate(-0.048, HH_HINGE_Y + 0.075, 0.050, 0.050, coll))
    # 黒い鋳物の台座: 左右の板（窓あき）と奥の壁、上の受け
    for s in (1, -1):
        p = S.box('hf_side', (s * 0.031, -0.006, 0.083), (0.008, 0.066, 0.146), bevel=0.003, seg=3, coll=coll)
        w = S.box('hf_win', (s * 0.031, 0.000, 0.072), (0.02, 0.040, 0.090), bevel=0.008, seg=3, coll=coll)
        S.boolean(p, w)
        g['black'].append(p)
        # 底板とつなぐ三角の金具（ボルト 2 本）
        tri = [(-0.044, 0.008), (0.024, 0.008), (-0.044, 0.060)]
        bm = bmesh.new()
        vs = [bm.verts.new((s * 0.0365, y, z)) for y, z in tri] + [bm.verts.new((s * 0.0395, y, z)) for y, z in tri]
        bm.faces.new(vs[:3]); bm.faces.new(vs[3:])
        for i in range(3):
            j = (i + 1) % 3
            bm.faces.new((vs[i], vs[j], vs[j + 3], vs[i + 3]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        g['alu'].append(S.mesh_obj('hf_gusset', bm, coll))
        for y, z in ((-0.034, 0.018), (-0.034, 0.042)):
            g['chrome'].append(S.cylinder('hf_bolt', (s * 0.041, y, z), 0.0035, 0.003, axis='X', seg=6, coll=coll, bevel=0.0005))
    g['black'].append(S.box('hf_back', (0, -0.036, 0.075), (0.054, 0.008, 0.130), bevel=0.003, seg=3, coll=coll))
    g['black'].append(S.box('hf_top', (0, -0.006, 0.161), (0.072, 0.068, 0.020), bevel=0.005, seg=3, coll=coll))
    g['black'].append(S.cylinder('hf_collar', (0, 0, 0.179), 0.0200, 0.022, seg=40, coll=coll, bevel=0.002))
    g['chrome'].append(S.cylinder('hf_lip', (0, 0, HIHAT_TUBE_Z - 0.002), 0.0175, 0.004, seg=40, coll=coll, bevel=0.0008))
    g['chrome'].append(S.cylinder('hf_cbolt', (0.020, 0, 0.179), 0.0038, 0.010, axis='X', seg=16, coll=coll))
    # 台座の中のカム（2 枚の歯付き円盤）と軸
    g['chrome'].append(S.cylinder('hf_axle', (0, HH_CAM_Y, HH_CAM_Z), 0.0045, 0.062, axis='X', seg=20, coll=coll))
    for x in (-0.0042, 0.0042):
        t = S.star_prism('hf_sprocket', (0, 0, 0), HH_CAM_R + 0.0015, HH_CAM_R - 0.0010, 16, 0.0022, coll=coll)
        t.data.transform(Matrix.Translation((x, HH_CAM_Y, HH_CAM_Z)) @ Matrix.Rotation(math.pi / 2, 4, 'Y'))
        g['chrome'].append(t)
    for x in (-0.0095, 0.0095):
        g['chrome'].append(S.cylinder('hf_camplate', (x, HH_CAM_Y, HH_CAM_Z), HH_CAM_R + 0.004, 0.003, axis='X', seg=36, coll=coll, bevel=0.0006))
    top = Vector((0, HH_CAM_Y + HH_CAM_R, HH_CAM_Z))
    g['chrome'] += chain('hf_ch', chain_attach(HH_HINGE_Y), top, coll)
    g['chrome'] += chain_arc('hf_cha', (0, HH_CAM_Y, HH_CAM_Z), HH_CAM_R, 0.0, math.radians(95), coll)
    fb = footboard(coll)
    M = board_matrix(HH_HINGE_Y)
    for lst in fb.values():
        for o in lst:
            o.data.transform(M)
    merge(g, fb)
    merge(g, heel(HH_HINGE_Y, coll))
    return finish('hihat_pedal', g)


# ───────────────────────── 書き出し・描画 ─────────────────────────

def export_glb(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    kw = dict(filepath=GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=False, export_normals=True, export_tangents=False, export_materials='EXPORT',
              export_cameras=False, export_lights=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')


def main():
    S.reset_scene()
    bpy.context.scene.world = bpy.data.worlds.new('bake')
    mats()
    work = S.collection('work')
    objs = build_kick(work) + build_beater(work) + build_hihat(work)
    for o in objs:
        print(f'  {o.name}: {len(o.data.polygons)} faces')
    if DO_EXPORT:
        export_glb(objs)
    if DO_RENDER:
        # 確認用: バスドラムのペダルを左、ハイハットのペダルを右に並べる
        for o in objs:
            if o.name.startswith('hihat'):
                o.location = (0.30, 0, 0)
            if o.name.startswith('kick_beater'):
                o.location = (0, POST_Y, 0.34)
        shaft = rod('shaft', (0, POST_Y, AXLE_Z + 0.03), (0, POST_Y, 0.34 - 0.02), 0.0035, work, seg=16)
        S.set_mat(shaft, MATS['chrome'])
        tube = rod('tube', (0.30, 0, HIHAT_TUBE_Z - 0.01), (0.30, 0, 0.45), 0.0135, work, seg=32)
        S.set_mat(tube, MATS['chrome'])
        S.smooth(tube)
        S.studio(work)
        floor = bpy.data.objects['floor']
        floor.location.z = S.D + 0.0105
        S.render('pedal_kick', (0.42, 0.62, 0.38), (0.0, 0.17, 0.10), 45, res=(1200, 900), samples=128)
        S.render('pedal_hihat', (0.62, 0.55, 0.32), (0.30, 0.12, 0.09), 50, res=(1200, 900), samples=128)
        S.render('pedal_kick_cam', (0.16, 0.20, 0.24), (0.0, POST_Y, 0.16), 55, res=(1200, 900), samples=128)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'pedal_dw.blend'))


if __name__ == '__main__':
    main()
