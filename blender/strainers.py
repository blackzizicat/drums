"""
DW 以外 7 社のスネアのストレイナー（スロウオフ）とバットプレートを Blender で作り、
public/models/strainer-parts.glb に書き出す。DW の MAG・5 段バットプレートは snare_dw.py にある。

使い方（リポジトリのルートで）:
  python blender/strainers.py -- [--export] [--render]

手本にした写真と型番（寸法はすべて写真の比率からの目分量）:
  tama    Starclassic Maple スネア: MLS50A / MLS50B（Linear Drive）。販売店（Chuck Levin's）の写真。ひもは黒
  yamaha  Recording Custom: Q タイプ（レバー側）/ DC3 タイプ（バット側）。YAMAHA 公式の写真。スナッピーはコード
  pearl   Masters Maple Pure: SR017（SR17A / SR18E）。Pearl 公式の部品表と販売店（Drumland）の写真
  gretsch USA Custom: Lightning スロウオフ（穴の間隔 横 1 1/16"・縦 1 1/4"、Drum Center of Portsmouth）
  ludwig  Classic Maple: P85AC と P32 バットプレート（P85 の穴の間隔 縦 2 1/2"、Drum Center of Portsmouth）
  sonor   SQ2: Dual Glide System（SONOR 公式）。販売店（Drumland）の写真
  canopus NV60-M2: CSA-20S（Canopus 公式の写真）

座標: 原点 = 胴の表面で、ひもが留め具から下へ出る高さ。+X = 外、+Y = 周方向、+Z = 打面側。
  glTF（Three.js）では Y が上。アプリの ringM(角度, 胴の半径, 高さ) でそのまま置ける。
  ひもが出る位置（胴の表面からの距離）は src/build/strainers.ts の STRAINERS と合わせる。
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(__file__))
import snare_dw as S  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
GLB = os.path.join(ROOT, 'public', 'models', 'strainer-parts.glb')


# ───────────────────────── 形の道具 ─────────────────────────

def bx(c, x0, x1, y0, y1, z0, z1, bevel=0.0012, seg=3):
    return S.box('b', ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), (x1 - x0, y1 - y0, z1 - z0), bevel=bevel, seg=seg, coll=c)


def cy(c, center, r, depth, axis='Z', seg=32, bevel=0.0006):
    return S.cylinder('c', center, r, depth, axis=axis, seg=seg, coll=c, bevel=bevel)


def knurl(c, center, r, h, axis='Z', teeth=26):
    k = S.star_prism('k', (0, 0, 0), r, r * 0.93, teeth, h, coll=c)
    m = k.modifiers.new('bevel', 'BEVEL')
    m.width = r * 0.12
    m.segments = 2
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(60)
    S.apply_mods(k)
    rot = {'Z': Matrix(), 'X': Matrix.Rotation(math.pi / 2, 4, 'Y'), 'Y': Matrix.Rotation(math.pi / 2, 4, 'X')}[axis]
    k.data.transform(Matrix.Translation(center) @ rot)
    S.smooth(k, 35)
    return k


def sphere(c, center, r, sx=1.0, sy=1.0, sz=1.0):
    o = bpy.data.objects.new('s', bpy.data.meshes.new('s'))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=14, radius=r)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    bm.to_mesh(o.data)
    bm.free()
    c.objects.link(o)
    S.smooth(o)
    return o


def prism_x(c, pts_yz, x0, x1, bevel=0.0008):
    """Y-Z 平面の多角形を X 方向へ押し出した板"""
    bm = bmesh.new()
    a = [bm.verts.new((x0, y, z)) for y, z in pts_yz]
    b = [bm.verts.new((x1, y, z)) for y, z in pts_yz]
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    n = len(pts_yz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = S.mesh_obj('p', bm, c)
    if bevel:
        m = o.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = 2
        m.limit_method = 'NONE'
        S.apply_mods(o)
    return o


def prism_y(c, pts_xz, y0, y1, bevel=0.0006):
    """X-Z 平面の多角形を Y 方向へ押し出した板（横から見た形のレバーなど）"""
    bm = bmesh.new()
    a = [bm.verts.new((x, y0, z)) for x, z in pts_xz]
    b = [bm.verts.new((x, y1, z)) for x, z in pts_xz]
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    n = len(pts_xz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = S.mesh_obj('p', bm, c)
    if bevel:
        m = o.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = 2
        m.limit_method = 'NONE'
        S.apply_mods(o)
    return o


def taper(c, x0, x1, z0, z1, w_top, w_bot, bevel=0.0015):
    """前から見て下すぼまりの台形の箱"""
    return prism_x(c, [(-w_bot / 2, z0), (w_bot / 2, z0), (w_top / 2, z1), (-w_top / 2, z1)], x0, x1, bevel)


def arc_pts(cx, cz, r, a0, a1, n=10):
    return [(cx + r * math.cos(a0 + (a1 - a0) * k / n), cz + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)]


def screw_x(c, x, y, z, r=0.0024):
    """丸頭のネジ（頭が +X を向く）"""
    return cy(c, (x + 0.0008, y, z), r, 0.0016, axis='X', seg=20, bevel=0.0005)


def finish(c, name, solid, extras, faces=2600, voxel=0.00022):
    """solid（大きな塊）は 1 つにつないでリメッシュ → 減らす。extras（ローレットなど細かい形）はそのまま"""
    body = S.join(solid, name + '_body')
    S.remesh(body, voxel, smooth_iter=3)
    lo = S.decimated_copy(body, faces, name + '_lo')
    bpy.data.objects.remove(body, do_unlink=True)
    S.smooth(lo, 40)
    o = S.join([lo] + extras, name)
    S.triangulate(o)
    return o


# ───────────────────────── 各社の部品 ─────────────────────────
# どれも原点 = 胴の表面・ひもの出口。ひもの X は strainers.ts の strapX と同じ値にする

def tama_strainer(c):
    """MLS50A: 縦長の角の丸い本体、上に縦向きのローレットのつまみ、横に平たいレバー（先に丸いつまみ）、
    下にひもを挟むブロックと、下向きの蝶ネジ。ひもの X = 0.018"""
    s = [bx(c, 0.002, 0.021, -0.012, 0.012, 0.012, 0.050, bevel=0.004, seg=4),
         bx(c, 0.010, 0.026, -0.010, 0.010, 0.000, 0.013, bevel=0.0025),
         cy(c, (0.012, 0, 0.053), 0.0040, 0.008)]
    lever = prism_y(c, [(0.014, 0.034), (0.022, 0.034), (0.024, 0.074), (0.019, 0.076)], 0.0122, 0.0150)
    s += [lever, cy(c, (0.0205, 0.0136, 0.034), 0.0042, 0.006, axis='Y')]
    e = [knurl(c, (0.012, 0, 0.061), 0.0078, 0.009),
         sphere(c, (0.0215, 0.0136, 0.080), 0.0042, sz=1.6),
         knurl(c, (0.0125, 0, -0.003), 0.0045, 0.006)]
    return finish(c, 'strainer_tama', s, e)


def tama_butt(c):
    """MLS50B: 本体・上のつまみ・下のブロックと蝶ネジ（レバーなし）。ひもの X = 0.017"""
    s = [bx(c, 0.002, 0.020, -0.011, 0.011, 0.012, 0.044, bevel=0.004, seg=4),
         bx(c, 0.009, 0.025, -0.010, 0.010, 0.000, 0.013, bevel=0.0025),
         cy(c, (0.011, 0, 0.047), 0.0040, 0.007)]
    e = [knurl(c, (0.011, 0, 0.054), 0.0078, 0.009), knurl(c, (0.0115, 0, -0.003), 0.0045, 0.006)]
    return finish(c, 'butt_tama', s, e)


def yamaha_strainer(c):
    """Q タイプ: 上が丸い本体、上につまみ（下に黒い襟。襟はアプリ側では本体と同じ色）、横に大きな弧のレバー、
    下にネジ 2 本の留め板。ひもの X = 0.016"""
    body = prism_x(c, [(-0.012, 0.010)] + arc_pts(0, 0.036, 0.012, math.pi, 0, 12) + [(0.012, 0.010)], 0.002, 0.019, 0.0018)
    s = [body,
         bx(c, 0.008, 0.021, -0.012, 0.012, 0.000, 0.009, bevel=0.002),
         cy(c, (0.012, 0, 0.051), 0.0050, 0.006)]
    lever = prism_y(c, arc_pts(0.004, 0.038, 0.024, -0.75, 0.95, 12) + arc_pts(0.004, 0.038, 0.0195, 0.95, -0.75, 12), 0.0125, 0.0155)
    s += [lever]
    e = [knurl(c, (0.012, 0, 0.058), 0.0066, 0.008), screw_x(c, 0.021, -0.0065, 0.0045), screw_x(c, 0.021, 0.0065, 0.0045)]
    return finish(c, 'strainer_yamaha', s, e)


def yamaha_butt(c):
    """DC3 タイプ: 丸い本体と上のつまみ、下にネジ 2 本の留め板。ひもの X = 0.016"""
    body = prism_x(c, [(-0.011, 0.010)] + arc_pts(0, 0.030, 0.011, math.pi, 0, 12) + [(0.011, 0.010)], 0.002, 0.018, 0.0018)
    s = [body, bx(c, 0.008, 0.021, -0.012, 0.012, 0.000, 0.009, bevel=0.002), cy(c, (0.011, 0, 0.044), 0.0045, 0.006)]
    e = [knurl(c, (0.011, 0, 0.050), 0.0062, 0.007), screw_x(c, 0.021, -0.0065, 0.0045), screw_x(c, 0.021, 0.0065, 0.0045)]
    return finish(c, 'butt_yamaha', s, e)


def pearl_strainer(c):
    """SR17A: 下すぼまりの本体（前に浮き出た板）、上にローレットのつまみ、上から前へ回り込む J 形のレバー（先にピン）、
    下に蝶ネジ 2 本の留め具。ひもの X = 0.017"""
    s = [taper(c, 0.002, 0.016, 0.012, 0.060, 0.026, 0.017),
         taper(c, 0.015, 0.018, 0.016, 0.054, 0.018, 0.012, 0.0008),
         bx(c, 0.010, 0.022, -0.013, 0.013, 0.000, 0.010, bevel=0.0025),
         cy(c, (0.010, 0, 0.063), 0.0035, 0.006)]
    lever = prism_y(c, [(0.008, 0.050), (0.012, 0.050), (0.012, 0.074)] + arc_pts(0.020, 0.074, 0.008, math.pi, 0, 8)[1:] +
                    [(0.028, 0.068), (0.031, 0.068), (0.031, 0.074)] + arc_pts(0.020, 0.074, 0.011, 0, math.pi, 8)[1:], -0.015, -0.012)
    s += [lever]
    e = [knurl(c, (0.010, 0, 0.069), 0.0075, 0.008),
         cy(c, (0.0335, -0.0135, 0.070), 0.0030, 0.009, axis='X'),
         knurl(c, (0.024, -0.0095, 0.005), 0.0034, 0.005, axis='X', teeth=18),
         knurl(c, (0.024, 0.0095, 0.005), 0.0034, 0.005, axis='X', teeth=18)]
    return finish(c, 'strainer_pearl', s, e)


def pearl_butt(c):
    """SR18E: 前に浮き出た板の付いた小さな箱と、蝶ネジ 2 本。ひもの X = 0.016"""
    s = [bx(c, 0.002, 0.018, -0.014, 0.014, 0.000, 0.022, bevel=0.004, seg=4),
         bx(c, 0.016, 0.019, -0.010, 0.010, 0.006, 0.019, bevel=0.0012)]
    e = [knurl(c, (0.021, -0.0095, 0.004), 0.0032, 0.005, axis='X', teeth=18),
         knurl(c, (0.021, 0.0095, 0.004), 0.0032, 0.005, axis='X', teeth=18)]
    return finish(c, 'butt_pearl', s, e)


def gretsch_strainer(c):
    """Lightning: 胴に沿った平たい台（上すぼまり、角が丸い）、中央の軸から上へ伸びるレバー（先がさじ形）、
    下の角に丸頭のネジ 2 本、いちばん下にひもを挟むブロックと張り調整のつまみ。ひもの X = 0.016"""
    plate = prism_x(c, [(-0.016, 0.004), (0.016, 0.004), (0.012, 0.046), (-0.012, 0.046)], 0.002, 0.009, 0.0025)
    s = [plate,
         cy(c, (0.011, 0, 0.026), 0.0055, 0.006, axis='X'),
         bx(c, 0.008, 0.021, -0.008, 0.008, 0.000, 0.008, bevel=0.002)]
    arm = prism_x(c, [(-0.0028, 0.024), (0.0028, 0.024), (0.0020, 0.058), (-0.0020, 0.058)], 0.012, 0.016, 0.0008)
    s += [arm]
    e = [sphere(c, (0.0145, 0, 0.064), 0.0072, sx=0.45, sz=1.25),
         sphere(c, (0.0095, -0.011, 0.010), 0.0022, sx=0.6), sphere(c, (0.0095, 0.011, 0.010), 0.0022, sx=0.6),
         knurl(c, (0.0100, 0, -0.0035), 0.0055, 0.007)]
    return finish(c, 'strainer_gretsch', s, e)


def gretsch_butt(c):
    """バットプレート: 小さな台とひもを挟むブロック、ネジ 2 本。ひもの X = 0.016"""
    s = [prism_x(c, [(-0.013, 0.000), (0.013, 0.000), (0.010, 0.022), (-0.010, 0.022)], 0.002, 0.010, 0.002),
         bx(c, 0.008, 0.020, -0.009, 0.009, 0.000, 0.010, bevel=0.002)]
    e = [screw_x(c, 0.020, -0.0055, 0.005, 0.0021), screw_x(c, 0.020, 0.0055, 0.005, 0.0021)]
    return finish(c, 'butt_gretsch', s, e)


def ludwig_strainer(c):
    """P85: 下すぼまりの縦長の本体（前に浮き出たカバー）、上に大きなローレットのつまみ（下にばね）、
    横の支点から上へ伸びて外へ反るレバー、下にネジ 2 本の横長の留め板。ひもの X = 0.015"""
    s = [taper(c, 0.002, 0.014, 0.012, 0.070, 0.024, 0.018),
         taper(c, 0.013, 0.017, 0.014, 0.058, 0.016, 0.012, 0.0008),
         bx(c, 0.004, 0.020, -0.019, 0.019, 0.000, 0.010, bevel=0.0022),
         cy(c, (0.008, 0, 0.077), 0.0026, 0.010, bevel=0.0)]
    lever = prism_y(c, [(0.006, 0.040), (0.012, 0.040), (0.016, 0.070), (0.023, 0.089), (0.018, 0.091), (0.010, 0.073), (0.006, 0.058)], 0.0118, 0.0146)
    s += [lever, cy(c, (0.009, 0.0132, 0.044), 0.0038, 0.0062, axis='Y')]
    e = [knurl(c, (0.008, 0, 0.087), 0.0085, 0.009),
         S.code_cylinder('spring', 0.0040, 0.008, None, Matrix.Translation((0.008, 0, 0.074)), c, 0.0012, seg=12),
         screw_x(c, 0.020, -0.0145, 0.005), screw_x(c, 0.020, 0.0145, 0.005)]
    return finish(c, 'strainer_ludwig', s, e)


def ludwig_butt(c):
    """P32: 小さな台形の箱と、ネジ 2 本の留め板。ひもの X = 0.015"""
    s = [taper(c, 0.002, 0.014, 0.008, 0.030, 0.026, 0.022), bx(c, 0.004, 0.020, -0.016, 0.016, 0.000, 0.010, bevel=0.0022)]
    e = [screw_x(c, 0.020, -0.012, 0.005), screw_x(c, 0.020, 0.012, 0.005)]
    return finish(c, 'butt_ludwig', s, e)


def sonor_strainer(c):
    """Dual Glide: 縦の 2 本の筒（中にばね）と上のつまみ、前を囲む幅の広い U 字のレバー、
    下へ伸びる 2 本のガイド棒と、溝の付いたひもを挟むブロック（横に蝶ネジ）。ひもの X = 0.016"""
    s = [bx(c, 0.002, 0.008, -0.016, 0.016, 0.026, 0.064, bevel=0.002),
         cy(c, (0.013, -0.0075, 0.046), 0.0062, 0.034),
         cy(c, (0.013, 0.0075, 0.046), 0.0062, 0.034),
         bx(c, 0.006, 0.020, -0.014, 0.014, 0.060, 0.066, bevel=0.002),
         cy(c, (0.013, -0.0075, 0.018), 0.0018, 0.022, bevel=0.0),
         cy(c, (0.013, 0.0075, 0.018), 0.0018, 0.022, bevel=0.0),
         bx(c, 0.006, 0.024, -0.014, 0.014, 0.000, 0.010, bevel=0.0015)]
    lever = prism_x(c, [(-0.019, 0.026), (0.019, 0.026), (0.019, 0.040), (0.015, 0.046), (-0.015, 0.046), (-0.019, 0.040)], 0.019, 0.023, 0.0012)
    s += [lever, bx(c, 0.006, 0.022, -0.020, -0.017, 0.026, 0.040, bevel=0.001), bx(c, 0.006, 0.022, 0.017, 0.020, 0.026, 0.040, bevel=0.001)]
    groove = []
    for k in range(3):
        groove.append(bx(c, 0.0235, 0.0250, -0.010 + k * 0.004, -0.0088 + k * 0.004, 0.002, 0.008, bevel=0.0))
    e = [knurl(c, (0.013, -0.0075, 0.071), 0.0050, 0.008),
         knurl(c, (0.015, -0.0175, 0.005), 0.0028, 0.006, axis='Y', teeth=16),
         knurl(c, (0.015, 0.0175, 0.005), 0.0028, 0.006, axis='Y', teeth=16)] + groove
    return finish(c, 'strainer_sonor', s, e)


def sonor_butt(c):
    """Dual Glide のバット側: 胴に付く台、2 本のガイド棒、溝の付いたひもを挟むブロック。ひもの X = 0.016"""
    s = [bx(c, 0.002, 0.016, -0.015, 0.015, 0.020, 0.036, bevel=0.003),
         cy(c, (0.013, -0.0075, 0.015), 0.0018, 0.012, bevel=0.0),
         cy(c, (0.013, 0.0075, 0.015), 0.0018, 0.012, bevel=0.0),
         bx(c, 0.006, 0.024, -0.014, 0.014, 0.000, 0.010, bevel=0.0015)]
    e = [knurl(c, (0.015, -0.0175, 0.005), 0.0028, 0.006, axis='Y', teeth=16),
         knurl(c, (0.015, 0.0175, 0.005), 0.0028, 0.006, axis='Y', teeth=16)]
    return finish(c, 'butt_sonor', s, e)


def canopus_strainer(c):
    """CSA-20S: コの字の溝形の本体、前にばねの見えるレバー（先にローレットのつまみ）、下にひもを挟む留め具。ひもの X = 0.016"""
    s = [bx(c, 0.002, 0.004, -0.011, 0.011, 0.010, 0.058, bevel=0.001),
         bx(c, 0.002, 0.016, -0.011, -0.009, 0.010, 0.058, bevel=0.0008),
         bx(c, 0.002, 0.016, 0.009, 0.011, 0.010, 0.058, bevel=0.0008),
         bx(c, 0.002, 0.016, -0.011, 0.011, 0.010, 0.013, bevel=0.0008),
         bx(c, 0.008, 0.022, -0.012, 0.012, 0.000, 0.010, bevel=0.002)]
    lever = prism_y(c, [(0.012, 0.014), (0.017, 0.014), (0.019, 0.062), (0.014, 0.064)], -0.003, 0.003, 0.0008)
    s += [lever, cy(c, (0.014, 0, 0.069), 0.0030, 0.010)]
    e = [knurl(c, (0.014, 0, 0.077), 0.0060, 0.008),
         S.code_cylinder('spring', 0.0035, 0.016, None, Matrix.Translation((0.010, 0, 0.040)), c, 0.0013, seg=12),
         screw_x(c, 0.022, -0.0075, 0.005), screw_x(c, 0.022, 0.0075, 0.005)]
    return finish(c, 'strainer_canopus', s, e)


def canopus_butt(c):
    """溝形の小さなバット。ひもの X = 0.016"""
    s = [bx(c, 0.002, 0.004, -0.011, 0.011, 0.008, 0.030, bevel=0.001),
         bx(c, 0.002, 0.016, -0.011, -0.009, 0.008, 0.030, bevel=0.0008),
         bx(c, 0.002, 0.016, 0.009, 0.011, 0.008, 0.030, bevel=0.0008),
         bx(c, 0.002, 0.016, -0.011, 0.011, 0.027, 0.030, bevel=0.0008),
         bx(c, 0.008, 0.022, -0.012, 0.012, 0.000, 0.010, bevel=0.002)]
    e = [screw_x(c, 0.022, -0.0075, 0.005), screw_x(c, 0.022, 0.0075, 0.005)]
    return finish(c, 'butt_canopus', s, e)


BUILDERS = [tama_strainer, tama_butt, yamaha_strainer, yamaha_butt, pearl_strainer, pearl_butt,
            gretsch_strainer, gretsch_butt, ludwig_strainer, ludwig_butt, sonor_strainer, sonor_butt,
            canopus_strainer, canopus_butt]


def main():
    S.reset_scene()
    work = S.collection('work')
    chrome = S.pbr('strainer_chrome', S.CHROME, metal=1, rough=0.08)
    parts = []
    for fn in BUILDERS:
        o = fn(work)
        S.set_mat(o, chrome)
        print(f'{o.name}: {len(o.data.polygons)} faces')
        parts.append(o)
    if '--export' in ARGS:
        S.GLB = GLB
        S.export_glb(parts)
    if '--render' in ARGS:
        # 7 社を横に並べて確認用に描画
        for i, o in enumerate(parts):
            o.location = ((i // 2) * 0.07 - 0.21, 0, (i % 2) * -0.11)
            o.matrix_world = Matrix.Translation(o.location) @ Matrix.Rotation(math.radians(-90), 4, 'Z')
        S.studio(work)
        S.render('strainers', (0.0, -0.75, 0.05), (0.0, 0.0, -0.02), 50, res=(1600, 900), samples=64)


if __name__ == '__main__':
    main()
