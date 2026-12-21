"""
スネアスタンドのかご（バスケット）、バスドラムのタムホルダー、フロアタムの脚の先を Blender で作り、GLB に書き出す。
手本は DW 9000 シリーズの販売写真（9300 スネアスタンド、9991BD タムホルダー、フロアタムの脚）。
長さがドラムの大きさで変わる所（かごの腕・タムアーム・脚の棒・パイプ）はアプリのコードで作り、ここでは
形の決まった鋳物やゴムの部品だけを作る。ロゴや型番の文字は入れない。部品づくりの道具は snare_dw.py のものを使う。

使い方（リポジトリのルートで）:
  blender -b --factory-startup --python blender/holder_dw.py -- [--render] [--export] [--quick]
  （Python の bpy パッケージでも動く: python blender/holder_dw.py -- --export）

座標: Blender は Z が上。glTF（Three.js）では Y が上、Blender の +Y は Three.js の -Z。

部品（GLB のノード名。1 つの部品を素材ごとのメッシュに分けてある: _chrome・_black・_rubber）:
  sb_hub_*     かごの中心の鋳物。原点 = 中心、Z = 胴の軸。腕の軸受け 3 か所（胴の角度 30°・150°・270°、半径 HUB_PIVOT）、
               大きさを調整するねじとつまみ（下）、角度調整（ティルター）へつなぐ腕（胴の +Z 側へ）と、その先の輪（軸は X）
  sb_tilter_*  ティルターの固定側。原点 = ティルターの軸の上で、パイプの軸と交わる点。軸は X。
               下に上側のパイプを受ける筒（下端 TILTER_COLLAR_Z）、手前に締める黒いレバー
  sb_arm_*     かごの腕（平たい板 2 枚の組）。原点 = かごの中心側の軸、+X へ ARM_L0 の所に先の軸
  sb_tip_*     腕の先のゴム（裏のフープを下と外から受ける）。原点 = フープの外の下の角、+X = 外向き、
               腕の軸は TIP_PIN（外向き, 上向き）
  th_base_*    タムホルダー（DW 9900BD）の台: 胴の上の溝形のレールと、ラッパ形の柱、上の締め具。原点 = 柱の軸と胴の接点、
               レールは胴の軸（+Y = 奏者側）に沿う。パイプの受けの上端は高さ TH_BASE_TOP
  th_head_*    タムホルダーの上の締め具。原点 = 左右の玉の中心を結ぶ線の中点、玉は X = ±TH_HEAD_BALL_X。
               L アームは玉から横（±X）へ出る。下にパイプを受ける筒（下端 TH_HEAD_COLLAR_Z）
  th_flute_*   L アームの長い側の先の溝（2 段）。原点 = 先端、-Z へ 0.1m
  tb12_*       DW Collector's のタムのブラケット（STM の帯から吊る）。原点 = アームの差し口（下端）の中心、+X = 胴から外向き、
               Z = 胴の軸（打面側が上）。差し口の軸は胴の表面から外へ TB12_BORE、上端は Z = TB12_H
  ft_tip_*     フロアタムの脚の先のゴム。原点 = 床。脚の棒は高さ FT_TIP_TOP まで差し込む
  ft_lock_*    フロアタムの脚のメモリーロック。原点 = 中心、Z = 脚の軸、+X に締めるボルト
  ft_bracket_* フロアタムの脚を受けるブラケット。原点 = 胴の表面、+X = 外向き、Z = 胴の軸。脚の穴の軸は +X へ FT_BRACKET_LEG、
               筒の高さは ±FT_BRACKET_HALF、+X に締めるボルト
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

GLB = os.path.join(S.ROOT, 'public', 'models', 'holder-parts.glb')

# 寸法の決まりごと（src/build/parts.ts の HOLDER_GLB と同じ値）
HUB_PIVOT = 0.026            # かごの中心から腕の軸まで
HUB_RING = (0.0, -0.050, -0.030)  # かごの中心からティルターの輪の中心まで（Blender 座標）
TILTER_X = 0.022             # 輪の中心からティルターの原点まで（X）
TILTER_COLLAR_Z = -0.066     # ティルターの原点から、パイプを受ける筒の下端まで
ARM_L0 = 0.100
TIP_PIN = (-0.004, -0.015)
TH_BASE_TOP = 0.128
TH_HEAD_COLLAR_Z = -0.056
TH_HEAD_BALL_X = 0.047
TB12_BORE = 0.024          # 胴の表面から差し口の軸まで（Three.js 側は R + 0.043 - 0.003 ≒ これ + 胴の厚み分）
TB12_H = 0.064
FT_TIP_TOP = 0.030
FT_BRACKET_LEG = 0.033
FT_BRACKET_HALF = 0.020
KICK_R = 0.2794              # 板の反りの基準（22 インチ）

MATS = {}


def mats():
    MATS['chrome'] = S.pbr('hd_chrome', S.CHROME, metal=1, rough=0.10)
    MATS['black'] = S.pbr('hd_black', (0.022, 0.022, 0.024), metal=0.0, rough=0.42, coat=0.15, coat_rough=0.35)
    MATS['rubber'] = S.pbr('hd_rubber', (0.018, 0.018, 0.018), metal=0.0, rough=0.82)


# ───────────────────────── 形の道具 ─────────────────────────

def xf(o, m):
    o.data.transform(m)
    return o


def obox(name, center, size, rot=None, bevel=0.0, seg=3, coll=None):
    o = S.box(name, (0, 0, 0), size, bevel=bevel, seg=seg, coll=coll)
    m = Matrix.Translation(center)
    if rot is not None:
        m = m @ rot.to_4x4()
    return xf(o, m)


def rod(name, a, b, r, coll, seg=20, bevel=0.0):
    a, b = Vector(a), Vector(b)
    d = b - a
    o = S.cylinder(name, (0, 0, 0), r, d.length, seg=seg, coll=coll, bevel=bevel)
    return xf(o, Matrix.Translation((a + b) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())


def slab_xz(name, outline, y0, y1, coll, bevel=0.0, seg=2):
    """XZ 平面の輪郭 [(x, z)] を Y 方向に y0〜y1 で押し出した板"""
    bm = bmesh.new()
    bot = [bm.verts.new((x, y0, z)) for x, z in outline]
    top = [bm.verts.new((x, y1, z)) for x, z in outline]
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


def rounded(pts, r, n=4):
    return S.round_corners(list(pts) + [pts[0]], r, n)


def sphere(name, center, r, coll, seg=32):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=r)
    bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    return S.mesh_obj(name, bm, coll)


def square_bolt(prefix, at, direction, coll, shank=0.010, head=0.0075):
    """角頭ボルト（ドラムキーで締める）。at から direction へ伸びる"""
    d = Vector(direction).normalized()
    a = Vector(at)
    b = a + d * shank
    parts = [rod(prefix + '_shank', a, b, 0.0032, coll, seg=16)]
    q = d.to_track_quat('Z', 'Y').to_matrix()
    parts.append(obox(prefix + '_head', b + d * 0.0035, (head * 0.62, head * 0.62, 0.007), rot=q, bevel=0.0008, coll=coll))
    parts.append(rod(prefix + '_washer', a + d * 0.0005, a + d * 0.0022, 0.0062, coll, seg=24))
    return parts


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


def blender_angle(body_deg):
    """胴の座標（Three.js、角度は (cos, sin) が (x, z)）の角度 → Blender の XY 平面の角度"""
    return -math.radians(body_deg)


# ───────────────────────── スネアスタンドのかご ─────────────────────────

ARM_ANGLES = (30, 150, 270)


def build_hub(coll):
    chrome, black = [], []
    # 中心の鋳物
    chrome.append(S.lathe('hub_body', [(0, -0.021), (0.010, -0.021), (0.015, -0.015), (0.0165, -0.006),
                                       (0.0165, 0.006), (0.013, 0.0115), (0.006, 0.013), (0, 0.013)], seg=48, coll=coll))
    # 腕の軸受け（舌）と軸
    for deg in ARM_ANGLES:
        rz = Matrix.Rotation(blender_angle(deg), 4, 'Z')
        tongue = slab_xz('hub_tongue', rounded([(0.010, -0.007), (HUB_PIVOT + 0.004, -0.0055), (HUB_PIVOT + 0.004, 0.0055), (0.010, 0.007)], 0.003),
                         -0.0028, 0.0028, coll, bevel=0.0006)
        chrome.append(xf(tongue, rz))
        pin = S.cylinder('hub_pin', (HUB_PIVOT, 0, 0), 0.0022, 0.0175, axis='Y', seg=16, coll=coll, bevel=0.0004)
        chrome.append(xf(pin, rz))
        for s in (1, -1):
            cap = S.cylinder('hub_pincap', (HUB_PIVOT, s * 0.0092, 0), 0.0033, 0.0016, axis='Y', seg=16, coll=coll, bevel=0.0004)
            chrome.append(xf(cap, rz))
    # 大きさを調整するねじと、ローレットのつまみ
    chrome.append(rod('hub_screw', (0, 0, -0.020), (0, 0, -0.064), 0.0042, coll, seg=16))
    knob = S.star_prism('hub_knob', (0, 0, -0.056), 0.0128, 0.0119, 28, 0.015, coll=coll)
    chrome.append(knob)
    chrome.append(S.lathe('hub_knob_cap', [(0, -0.0675), (0.0105, -0.0675), (0.0122, -0.0645), (0.0122, -0.0636), (0, -0.0636)], seg=40, coll=coll))
    chrome.append(S.lathe('hub_knob_top', [(0, -0.0476), (0.0122, -0.0476), (0.0122, -0.0486), (0.0105, -0.0490), (0.0042, -0.049), (0, -0.049)], seg=40, coll=coll))
    # ティルターへつなぐ鋳物の腕と、その先の輪（軸は X）
    c = Vector(HUB_RING)
    a = Vector((0, -0.006, -0.006))
    b = c + Vector((0, 0.010, 0.012))
    d = b - a
    q = d.to_track_quat('Y', 'Z').to_matrix()
    chrome.append(obox('hub_offset', (a + b) / 2, (0.016, d.length + 0.01, 0.013), rot=q, bevel=0.0035, coll=coll))
    chrome.append(S.cylinder('hub_ring', c, 0.0215, 0.020, axis='X', seg=48, coll=coll, bevel=0.0015))
    # 輪の歯（ティルターとかみ合う細かい刻み）を外周の溝で表す
    for x in (-0.0085, 0.0085):
        chrome.append(S.cylinder('hub_ring_lip', c + Vector((x, 0, 0)), 0.0222, 0.0016, axis='X', seg=48, coll=coll, bevel=0.0004))
    return finish('sb_hub', {'chrome': chrome, 'black': black})


def build_tilter(coll):
    chrome, black = [], []
    # 固定側の筒（ハブの輪と同じ太さ）と、外側の大きなローレットのつまみ
    chrome.append(S.cylinder('til_house', (0, 0, 0), 0.0215, 0.024, axis='X', seg=48, coll=coll, bevel=0.0015))
    knob = S.star_prism('til_knob', (0, 0, 0), 0.0155, 0.0146, 36, 0.016, coll=coll)
    chrome.append(xf(knob, Matrix.Translation((0.0215, 0, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'Y')))
    chrome.append(S.cylinder('til_knob_cap', (0.0302, 0, 0), 0.0130, 0.0024, axis='X', seg=40, coll=coll, bevel=0.0008))
    chrome.append(S.cylinder('til_knob_neck', (0.0130, 0, 0), 0.0105, 0.004, axis='X', seg=32, coll=coll))
    # 下の筒（上側のパイプを受ける）と、筒と軸の間の首
    chrome.append(S.lathe('til_collar', [(0, TILTER_COLLAR_Z), (0.0168, TILTER_COLLAR_Z), (0.0175, TILTER_COLLAR_Z + 0.002),
                                         (0.0175, -0.024), (0.0150, -0.016), (0.0, -0.012)], seg=48, coll=coll))
    chrome.append(S.cylinder('til_slit', (0, -0.012, -0.045), 0.0035, 0.034, axis='Z', seg=12, coll=coll))
    # 高さを締める黒いレバー（奏者側 = Blender +Y）
    chrome.append(obox('til_boss', (0, 0.0175, -0.048), (0.014, 0.012, 0.016), bevel=0.003, coll=coll))
    lever = slab_xz('til_lever', rounded([(-0.006, -0.004), (0.006, -0.004), (0.0045, 0.050), (-0.0045, 0.050)], 0.004), -0.003, 0.003, coll, bevel=0.0012)
    # 輪郭の z を Y 方向へ倒す（レバーは手前へ伸び、先が少し下がる）
    lever.data.transform(Matrix.Translation((0, 0.022, -0.048)) @ Matrix.Rotation(math.radians(-96), 4, 'X'))
    black.append(lever)
    chrome.append(rod('til_pivot', (-0.008, 0.0225, -0.048), (0.008, 0.0225, -0.048), 0.0022, coll, seg=12))
    return finish('sb_tilter', {'chrome': chrome, 'black': black})


def build_arm(coll):
    chrome = []
    for s in (1, -1):
        bar = slab_xz('arm_bar', rounded([(-0.0055, -0.0042), (ARM_L0 + 0.0055, -0.0042), (ARM_L0 + 0.0055, 0.0042), (-0.0055, 0.0042)], 0.0041, 5),
                      s * 0.0044, s * 0.0068, coll, bevel=0.0005)
        chrome.append(bar)
    # 2 枚の板をつなぐ中ほどの小さな桟
    chrome.append(obox('arm_web', (ARM_L0 * 0.55, 0, -0.0028), (0.010, 0.0094, 0.0024), bevel=0.0005, coll=coll))
    return finish('sb_arm', {'chrome': chrome})


def build_tip(coll):
    chrome, rubber = [], []
    px, pz = TIP_PIN
    # ゴム: フープの下に入る受けと、外側の壁（L 字）
    outline = rounded([(-0.019, -0.0075), (0.0065, -0.0075), (0.0065, 0.0095), (0.0010, 0.0095), (0.0010, 0.0), (-0.019, 0.0)], 0.0022, 4)
    rubber.append(slab_xz('tip_rubber', outline, -0.0085, 0.0085, coll, bevel=0.0018, seg=3))
    # 腕を留める舌と軸
    tongue = slab_xz('tip_tongue', rounded([(px - 0.005, -0.006), (px + 0.005, -0.006), (px + 0.0042, pz - 0.0035), (px - 0.0042, pz - 0.0035)], 0.0028),
                     -0.0028, 0.0028, coll, bevel=0.0005)
    chrome.append(tongue)
    chrome.append(S.cylinder('tip_pin', (px, 0, pz), 0.0022, 0.0175, axis='Y', seg=16, coll=coll, bevel=0.0004))
    for s in (1, -1):
        chrome.append(S.cylinder('tip_pincap', (px, s * 0.0092, pz), 0.0033, 0.0016, axis='Y', seg=16, coll=coll, bevel=0.0004))
    return finish('sb_tip', {'chrome': chrome, 'rubber': rubber})


# ───────────────────────── タムホルダー ─────────────────────────

def build_th_base(coll):
    """DW 9900BD の台（写真で確認: 胴の上に載る溝形のレール、レールの中の丸い足、ラッパ形に細くなる柱、上の締め具）"""
    chrome, rubber, black = [], [], []
    W2, RAIL = 0.0245, 0.012       # レールの半幅、側壁の高さ
    Y0, Y1 = -0.032, 0.118         # レールの範囲（+Y = 奏者側）

    def arc_pts(r, w, n=17):
        return [(-w + 2 * w * i / (n - 1), math.sqrt(r * r - (-w + 2 * w * i / (n - 1)) ** 2) - KICK_R) for i in range(n)]
    # 床板（胴に沿って反る）と下のゴム
    floor_out = arc_pts(KICK_R + 0.0035, W2)
    floor_in = arc_pts(KICK_R + 0.0008, W2)
    chrome.append(slab_xz('thb_floor', floor_out + list(reversed(floor_in)), Y0, Y1, coll, bevel=0.0008))
    g_out = arc_pts(KICK_R + 0.0008, W2 + 0.001)
    g_in = arc_pts(KICK_R - 0.0004, W2 + 0.001)
    rubber.append(slab_xz('thb_gasket', g_out + list(reversed(g_in)), Y0 - 0.001, Y1 + 0.001, coll))
    # 両側の壁（上端は外へ丸く巻く）
    for sx in (1, -1):
        z0 = math.sqrt(KICK_R ** 2 - W2 ** 2) - KICK_R
        wall = rounded([(sx * (W2 - 0.0042), z0), (sx * W2, z0), (sx * (W2 + 0.0012), z0 + RAIL - 0.002), (sx * (W2 - 0.0018), z0 + RAIL),
                        (sx * (W2 - 0.0042), z0 + RAIL - 0.003)], 0.0016)
        if sx < 0:
            wall = list(reversed(wall))
        chrome.append(slab_xz('thb_wall', wall, Y0, Y1, coll, bevel=0.0006))
    # 奏者側の丸い端（平面で半円）と、奥の端の当て
    end = S.cylinder('thb_end', (0, Y1, 0.0045), W2, 0.009, axis='Z', seg=48, coll=coll, bevel=0.0025)
    cut = S.box('thb_endcut', (0, Y1 - W2, 0.0045), (2 * W2 + 0.01, 2 * W2, 0.03), coll=coll)
    S.boolean(end, cut)
    chrome.append(end)
    chrome.append(S.box('thb_back', (0, Y0 + 0.003, 0.006), (2 * W2, 0.006, 0.011), bevel=0.0018, coll=coll))
    # 床の中の溝（足を留めるボルトが通る）
    black.append(S.box('thb_slot', (0, (Y0 + Y1) / 2 + 0.01, 0.0036), (0.010, (Y1 - Y0) * 0.62, 0.0008), coll=coll))
    # 丸い足とラッパ形の柱、上の締め具（+X にボルト、-X に T 字のつまみ）
    chrome.append(S.lathe('thb_post', [(0, 0.004), (0.0235, 0.004), (0.0240, 0.0085), (0.0200, 0.0115), (0.0150, 0.022), (0.0122, 0.040),
                                       (0.0112, 0.060), (0.0118, 0.072), (0.0140, 0.082), (0.0175, 0.088), (0.0175, TH_BASE_TOP - 0.002),
                                       (0.0165, TH_BASE_TOP), (0, TH_BASE_TOP)], seg=56, coll=coll))
    chrome.append(obox('thb_clamp', (0, 0, TH_BASE_TOP - 0.016), (0.042, 0.030, 0.028), bevel=0.006, coll=coll))
    chrome += square_bolt('thb_bolt', (0.021, 0, TH_BASE_TOP - 0.016), (1, 0, 0), coll, shank=0.008)
    chrome.append(rod('thb_tbar', (-0.021, 0, TH_BASE_TOP - 0.012), (-0.040, 0, TH_BASE_TOP - 0.012), 0.0032, coll, seg=16))
    chrome.append(rod('thb_tcross', (-0.041, -0.014, TH_BASE_TOP - 0.012), (-0.041, 0.014, TH_BASE_TOP - 0.012), 0.0034, coll, seg=16))
    # 足をレールに留めるボルト
    chrome += square_bolt('thb_footbolt', (0, 0.024, 0.008), (0, 1, 0.25), coll, shank=0.010, head=0.0068)
    return finish('th_base', {'chrome': chrome, 'rubber': rubber, 'black': black})


def build_th_head(coll):
    """DW 9900BD の上の締め具（写真で確認: 平たい鋳物の中央の丸い胴と、左右の玉の受け。各受けの上に蝶ナット、下に黒い当て）"""
    chrome, black = [], []
    hb = TH_HEAD_BALL_X
    # 中央の丸い胴（上面に同心の段。ロゴは入れない）
    chrome.append(S.lathe('thh_body', [(0, -0.013), (0.030, -0.013), (0.033, -0.009), (0.033, 0.006), (0.030, 0.010), (0.024, 0.011),
                                       (0.023, 0.0125), (0.012, 0.0125), (0.011, 0.0135), (0, 0.0135)], seg=64, coll=coll))
    for sx in (1, -1):
        cx = sx * hb
        # 胴と受けをつなぐ腕
        chrome.append(obox('thh_bridge', (sx * hb * 0.55, 0, -0.002), (hb * 0.6, 0.030, 0.020), bevel=0.005, coll=coll))
        # 玉の受け（縦の丸い筒）と、上から見える玉
        chrome.append(S.lathe('thh_cup', [(0, -0.018), (0.0215, -0.018), (0.0235, -0.014), (0.0235, 0.010), (0.0205, 0.014),
                                          (0.0150, 0.0145), (0.0130, 0.0125), (0, 0.0125)], seg=56, center=(cx, 0), coll=coll))
        chrome.append(sphere('thh_ball', (cx, 0, 0.0035), 0.0125, coll, seg=32))
        ring = S.lathe('thh_ring', [(0.0160, 0.0138), (0.0176, 0.0138), (0.0176, 0.0152), (0.0160, 0.0152)], seg=48, closed=True, center=(cx, 0), coll=coll)
        chrome.append(ring)
        # 下の黒い当て（玉を締める樹脂）
        black.append(S.box('thh_pad', (cx, 0, -0.021), (0.034, 0.030, 0.007), bevel=0.0015, coll=coll))
        # 締める蝶ナット（受けの奥寄りの上）
        chrome.append(rod('thh_stud', (cx - sx * 0.012, -0.016, 0.010), (cx - sx * 0.012, -0.016, 0.026), 0.0028, coll, seg=12))
        wing = slab_xz('thh_wing', rounded([(-0.004, 0.0), (0.004, 0.0), (0.016, 0.010), (0.012, 0.013), (-0.012, 0.013), (-0.016, 0.010)], 0.0025),
                       -0.0022, 0.0022, coll, bevel=0.0007)
        wing.data.transform(Matrix.Translation((cx - sx * 0.012, -0.016, 0.019)) @ Matrix())
        chrome.append(wing)
        # 横から L アームが出る口
        mouth = S.cylinder('thh_mouth', (cx + sx * 0.0225, 0, 0), 0.0105, 0.006, axis='X', seg=32, coll=coll, bevel=0.0012)
        chrome.append(mouth)
    # 下のパイプを受ける筒（ドラムキーのボルトと、奏者側へ出る T 字のつまみ）
    chrome.append(S.lathe('thh_collar', [(0, TH_HEAD_COLLAR_Z), (0.0168, TH_HEAD_COLLAR_Z), (0.0176, TH_HEAD_COLLAR_Z + 0.002),
                                         (0.0176, -0.020), (0.0210, -0.014), (0, -0.012)], seg=48, coll=coll))
    chrome.append(obox('thh_ears', (0.0185, 0, -0.040), (0.012, 0.016, 0.020), bevel=0.0025, coll=coll))
    chrome += square_bolt('thh_bolt', (0.023, 0, -0.040), (1, 0, 0), coll, shank=0.008)
    chrome.append(rod('thh_tbar', (0, 0.017, -0.032), (0, 0.042, -0.032), 0.003, coll, seg=16))
    chrome.append(rod('thh_tcross', (-0.012, 0.043, -0.032), (0.012, 0.043, -0.032), 0.0032, coll, seg=16))
    return finish('th_head', {'chrome': chrome, 'black': black})


def build_th_flute(coll):
    """L アームの長い側の先（写真で確認: 縦の細かい溝が 2 段、間と先に細い帯、先は丸い）。原点 = 長い側の先端、-Z へ伸びる"""
    chrome = []
    r = 0.00635
    for z0, z1 in ((-0.012, -0.050), (-0.055, -0.095)):
        fl = S.star_prism('thf_flute', (0, 0, (z0 + z1) / 2), r, r - 0.00045, 30, abs(z1 - z0), coll=coll)
        chrome.append(fl)
    for z0, z1 in ((0.0, -0.012), (-0.050, -0.055), (-0.095, -0.100)):
        chrome.append(S.cylinder('thf_band', (0, 0, (z0 + z1) / 2), r, abs(z1 - z0), seg=32, coll=coll))
    chrome.append(sphere('thf_tip', (0, 0, 0.0), r, coll, seg=24))
    return finish('th_flute', {'chrome': chrome})


def build_tb12(coll):
    """DW Collector's のタムのブラケット（2012 年以降。DW 公式の部品写真を手本）: 縦長の楕円の鋳物、
    アームを下から受ける太い筒、横に大きな蝶ボルト、後ろに黒いゴム"""
    chrome, black, rubber = [], [], []
    H = TB12_H
    back = -TB12_BORE + 0.004    # 鋳物の背の面（胴側）
    # 楕円の台（胴側に面する）
    n = 40
    outline = [(0.020 * math.cos(math.tau * i / n), H / 2 + (H / 2) * math.sin(math.tau * i / n)) for i in range(n)]
    plate = slab_xz('tb_plate', outline, back, back + 0.007, coll, bevel=0.0025, seg=3)
    plate.data.transform(Matrix.Rotation(math.pi / 2, 4, 'Z') @ Matrix.Translation((0, 0, 0)))
    # slab_xz の輪郭は XZ、押し出しは Y。Z 回転で輪郭が YZ、押し出しが -X になるので、X を戻す
    plate.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    for poly in plate.data.polygons:
        poly.flip()
    chrome.append(plate)
    # 胴とのあいだの黒いゴム
    gl = [(0.0215 * math.cos(math.tau * i / n), H / 2 + (H / 2 + 0.0015) * math.sin(math.tau * i / n)) for i in range(n)]
    gk = slab_xz('tb_gasket', gl, back - 0.0012, back, coll)
    gk.data.transform(Matrix.Rotation(math.pi / 2, 4, 'Z'))
    gk.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    for poly in gk.data.polygons:
        poly.flip()
    rubber.append(gk)
    # 台から差し口の筒へつながる首と、筒（上は丸い）
    chrome.append(obox('tb_neck', ((back + 0.004) / 2, 0, H * 0.48), (abs(back) + 0.002, 0.020, H * 0.80), bevel=0.005, coll=coll))
    chrome.append(S.lathe('tb_boss', [(0, 0.0), (0.0105, 0.0), (0.0125, 0.0025), (0.0125, H * 0.80), (0.0105, H * 0.86), (0.006, H * 0.88), (0, H * 0.88)], seg=48, coll=coll))
    black.append(S.cylinder('tb_bore', (0, 0, -0.0004), 0.0068, 0.0012, axis='Z', seg=32, coll=coll))
    # 横の蝶ボルト（+Y）
    chrome.append(S.cylinder('tb_wboss', (0, 0.0135, H * 0.55), 0.0065, 0.006, axis='Y', seg=24, coll=coll, bevel=0.001))
    chrome.append(rod('tb_wshank', (0, 0.016, H * 0.55), (0, 0.024, H * 0.55), 0.003, coll, seg=12))
    wing = slab_xz('tb_wing', rounded([(-0.004, -0.006), (0.004, -0.006), (0.018, 0.006), (0.016, 0.011), (-0.016, 0.011), (-0.018, 0.006)], 0.003),
                   -0.0025, 0.0025, coll, bevel=0.0008)
    # 輪郭は XZ（羽根は X 方向に広がり、上へ立つ）。Y の位置へ移す
    wing.data.transform(Matrix.Translation((0, 0.028, H * 0.55 - 0.002)))
    chrome.append(wing)
    return finish('tb12', {'chrome': chrome, 'black': black, 'rubber': rubber})


# ───────────────────────── フロアタムの脚 ─────────────────────────

def build_ft_tip(coll):
    rubber = [S.lathe('ft_tip', [(0, 0.0), (0.0162, 0.0), (0.0184, 0.0028), (0.0182, 0.0075), (0.0138, 0.0135),
                                 (0.0114, FT_TIP_TOP + 0.004), (0.0106, FT_TIP_TOP + 0.010), (0.0072, FT_TIP_TOP + 0.011),
                                 (0.0068, FT_TIP_TOP + 0.002), (0, FT_TIP_TOP)], seg=40, coll=coll)]
    # 床に当たる面の滑り止めの溝
    for r in (0.0172,):
        rubber.append(S.lathe('ft_tip_ring', [(r, 0.0040), (r + 0.0014, 0.0045), (r + 0.0014, 0.0060), (r, 0.0065)], seg=40, closed=True, coll=coll))
    return finish('ft_tip', {'rubber': rubber})


def build_ft_lock(coll):
    chrome = [S.lathe('ftl_ring', [(0.0068, -0.006), (0.0118, -0.006), (0.0124, -0.0048), (0.0124, 0.0048), (0.0118, 0.006), (0.0068, 0.006)],
                      seg=40, closed=True, coll=coll)]
    chrome.append(obox('ftl_boss', (0.0135, 0, 0), (0.008, 0.010, 0.010), bevel=0.002, coll=coll))
    chrome += square_bolt('ftl_bolt', (0.016, 0, 0), (1, 0, 0), coll, shank=0.006, head=0.0068)
    return finish('ft_lock', {'chrome': chrome})


def build_ft_bracket(coll):
    chrome, rubber = [], []
    L, Hh = FT_BRACKET_LEG, FT_BRACKET_HALF
    # 胴に当たる台座（胴との間に薄いゴム）
    chrome.append(S.box('ftb_pad', (0.0035, 0, 0), (0.007, 0.030, 0.056), bevel=0.0028, coll=coll))
    rubber.append(S.box('ftb_gasket', (0.0002, 0, 0), (0.0012, 0.032, 0.058), bevel=0.0005, coll=coll))
    # 台座から脚の筒へ細くなる首（上から見て台形）
    neck = slab_xz('ftb_neck', rounded([(0.004, -0.024), (L - 0.008, -0.017), (L - 0.008, 0.017), (0.004, 0.024)], 0.004), -0.0085, 0.0085, coll, bevel=0.0025)
    chrome.append(neck)
    # 脚が通る筒
    chrome.append(S.lathe('ftb_collar', [(0.0067, -Hh), (0.0115, -Hh), (0.0128, -Hh + 0.0015), (0.0128, Hh - 0.0015), (0.0115, Hh), (0.0067, Hh)],
                          seg=48, closed=True, center=(L, 0), coll=coll))
    # 締めるボルト（外向き）
    chrome.append(obox('ftb_boss', (L + 0.013, 0, 0.004), (0.008, 0.012, 0.014), bevel=0.0025, coll=coll))
    chrome += square_bolt('ftb_bolt', (L + 0.016, 0, 0.004), (1, 0, 0), coll, shank=0.008, head=0.0078)
    return finish('ft_bracket', {'chrome': chrome, 'rubber': rubber})


# ───────────────────────── 書き出し ─────────────────────────

def export_glb(objs):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    kw = dict(filepath=GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=False, export_normals=True, export_tangents=False, export_materials='EXPORT',
              export_cameras=False, export_lights=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')


def arm_matrix(p, q):
    """かごの腕を p（中心側の軸）から q（先の軸）へ置く行列（Blender 座標）"""
    d = q - p
    x = d.normalized()
    radial = Vector((d.x, d.y, 0)).normalized()
    y = Vector((-radial.y, radial.x, 0))
    z = x.cross(y)
    m = Matrix((x * (d.length / ARM_L0), y, z)).transposed().to_4x4()
    m.translation = p
    return m


def preview(objs, coll):
    """確認用に 14x5.5 のスネアのかごと、タムホルダー、フロアタムの脚の先を組んで並べる"""
    by = {o.name: o for o in objs}
    R, D = 0.1778, 0.14
    hub_z = 0.0                      # かごの中心
    bottom = hub_z + 0.075           # 裏の打面
    corner_r, corner_z = R + 0.0095, bottom - 0.008
    dup = []

    def copy(name, m):
        src = by[name]
        o = src.copy()
        o.data = src.data.copy()
        S.link(o, coll)
        o.data.transform(m)
        dup.append(o)
        return o

    for k in ('chrome', 'black'):
        if f'sb_hub_{k}' in by:
            copy(f'sb_hub_{k}', Matrix())
    t = Vector(HUB_RING) + Vector((TILTER_X, 0, 0))
    for k in ('chrome', 'black'):
        copy(f'sb_tilter_{k}', Matrix.Translation(t))
    for deg in ARM_ANGLES:
        a = blender_angle(deg)
        rz = Matrix.Rotation(a, 4, 'Z')
        p = rz @ Vector((HUB_PIVOT, 0, 0))
        q = rz @ Vector((corner_r + TIP_PIN[0], 0, corner_z + TIP_PIN[1]))
        copy('sb_arm_chrome', arm_matrix(p, q))
        for k in ('chrome', 'rubber'):
            copy(f'sb_tip_{k}', rz @ Matrix.Translation((corner_r, 0, corner_z)))
    # 裏のフープと胴の見本（透けない黒っぽい筒）
    hoop = S.lathe('pv_hoop', [(R - 0.001, corner_z), (corner_r, corner_z), (corner_r, corner_z + 0.006), (R + 0.0145, corner_z + 0.026),
                               (R + 0.012, corner_z + 0.027), (R - 0.001, corner_z + 0.008)], seg=96, closed=True, coll=coll)
    S.set_mat(hoop, MATS['chrome'])
    shell = S.lathe('pv_shell', [(R - 0.006, bottom + 0.004), (R, bottom + 0.004), (R, bottom + D), (R - 0.006, bottom + D)], seg=96, closed=True, coll=coll)
    S.set_mat(shell, S.pbr('pv_lacquer', (0.30, 0.05, 0.04), metal=0.0, rough=0.2, coat=1.0))
    tube = rod('pv_tube', t + Vector((0, 0, TILTER_COLLAR_Z + 0.004)), t + Vector((0, 0, -0.40)), 0.011, coll, seg=32)
    S.set_mat(tube, MATS['chrome'])
    S.smooth(tube)
    # タムホルダー（右）
    base = Vector((0.45, 0.0, -0.32))
    for k in ('chrome', 'rubber', 'black'):
        if f'th_base_{k}' in by:
            copy(f'th_base_{k}', Matrix.Translation(base))
    head = base + Vector((0, 0, TH_BASE_TOP + 0.04 - TH_HEAD_COLLAR_Z))
    for k in ('chrome', 'black'):
        copy(f'th_head_{k}', Matrix.Translation(head))
    t2 = rod('pv_tube2', base + Vector((0, 0, TH_BASE_TOP - 0.004)), head + Vector((0, 0, TH_HEAD_COLLAR_Z + 0.004)), 0.0111, coll, seg=32)
    S.set_mat(t2, MATS['chrome'])
    S.smooth(t2)
    for sx in (1, -1):
        c = head + Vector((sx * TH_HEAD_BALL_X, 0, 0))
        bend = c + Vector((sx * 0.085, 0, 0))
        top = bend + Vector((0, 0, 0.21))
        arm = rod('pv_arm', c, bend, 0.00635, coll, seg=24)
        leg = rod('pv_leg2', bend, top - Vector((0, 0, 0.1)), 0.00635, coll, seg=24)
        for o in (arm, leg):
            S.set_mat(o, MATS['chrome'])
            S.smooth(o)
        copy('th_flute_chrome', Matrix.Translation(top))
        for k in ('chrome', 'black', 'rubber'):
            copy(f'tb12_{k}', Matrix.Translation(top - Vector((0, 0, 0.03))) @ Matrix.Rotation(math.pi if sx < 0 else 0, 4, 'Z'))
    kick = S.cylinder('pv_kick', base + Vector((0, 0, -KICK_R)), KICK_R, 0.40, axis='Y', seg=128, coll=coll)
    S.set_mat(kick, S.pbr('pv_lacquer2', (0.30, 0.05, 0.04), metal=0.0, rough=0.2, coat=1.0))
    S.smooth(kick, 30)
    # フロアタムの脚の先（左）
    foot = Vector((-0.40, 0.0, -0.40))
    copy('ft_tip_rubber', Matrix.Translation(foot))
    copy('ft_lock_chrome', Matrix.Translation(foot + Vector((0, 0, 0.20 - FT_BRACKET_HALF - 0.007))))
    for k in ('chrome', 'rubber'):
        copy(f'ft_bracket_{k}', Matrix.Translation(foot + Vector((-FT_BRACKET_LEG, 0, 0.20))))
    leg = rod('pv_leg', foot + Vector((0, 0, FT_TIP_TOP - 0.004)), foot + Vector((0, 0, 0.26)), 0.0064, coll, seg=24)
    S.set_mat(leg, MATS['chrome'])
    S.smooth(leg)
    for o in objs:
        o.hide_render = True
    return -0.40


def main():
    S.reset_scene()
    bpy.context.scene.world = bpy.data.worlds.new('bake')
    mats()
    work = S.collection('work')
    objs = build_hub(work) + build_tilter(work) + build_arm(work) + build_tip(work) + build_th_base(work) + build_th_head(work) + build_th_flute(work) + build_tb12(work) + build_ft_tip(work) + build_ft_lock(work) + build_ft_bracket(work)
    for o in objs:
        print(f'  {o.name}: {len(o.data.polygons)} faces')
    if DO_EXPORT:
        export_glb(objs)
    if DO_RENDER:
        floor_z = preview(objs, work)
        S.studio(work)
        bpy.data.objects['floor'].location.z = floor_z + S.D + 0.0105
        if '--tom' in ARGS:
            S.render('holder_tom', (0.78, -0.55, 0.06), (0.45, 0.0, -0.13), 45, res=(1200, 900), samples=128)
            S.render('holder_tom_top', (0.52, -0.22, 0.05), (0.45, 0.0, -0.09), 50, res=(1200, 900), samples=128)
            return
        S.render('holder_basket', (0.30, -0.42, -0.02), (0.0, 0.0, 0.05), 40, res=(1200, 900), samples=128)
        S.render('holder_basket_low', (0.10, -0.38, -0.20), (0.0, 0.0, 0.0), 45, res=(1200, 900), samples=128)
        S.render('holder_tom', (0.78, -0.55, 0.06), (0.45, 0.0, -0.13), 45, res=(1200, 900), samples=128)
        S.render('holder_floor_tip', (-0.25, -0.30, -0.28), (-0.40, 0.0, -0.34), 55, res=(1200, 900), samples=128)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'holder_dw.blend'))


if __name__ == '__main__':
    main()
