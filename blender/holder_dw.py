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
  th_base_*    タムホルダーの台（バスドラムの胴の上に載る板と、パイプを受ける鋳物）。原点 = 胴との接点、
               板は胴の軸（Y）に沿う。パイプの受けの上端は高さ TH_BASE_TOP
  th_head_*    タムホルダーの上の玉の締め具。原点 = 玉の中心、+X に L アームの出る穴、下にパイプを受ける筒（下端 TH_HEAD_COLLAR_Z）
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
TH_BASE_TOP = 0.088
TH_HEAD_COLLAR_Z = -0.066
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
    chrome, rubber, black = [], [], []
    # バスドラムの胴に沿って反った細長い板（胴の軸 = Y に沿う）と、下のゴム
    def arc(r, n=17, w=0.026):
        pts = []
        for i in range(n):
            x = -w + 2 * w * i / (n - 1)
            pts.append((x, math.sqrt(r * r - x * x) - KICK_R))
        return pts
    outer = arc(KICK_R + 0.0055)
    inner = arc(KICK_R + 0.0015)
    plate = slab_xz('thb_plate', outer + list(reversed(inner)), -0.078, 0.078, coll, bevel=0.0016, seg=2)
    chrome.append(plate)
    g_out = arc(KICK_R + 0.0015, w=0.0275)
    g_in = arc(KICK_R, w=0.0275)
    rubber.append(slab_xz('thb_gasket', g_out + list(reversed(g_in)), -0.080, 0.080, coll))
    # 板を胴へ留めるねじ（4 本）
    for x in (-0.017, 0.017):
        for y in (-0.064, 0.064):
            z = math.sqrt((KICK_R + 0.0055) ** 2 - x * x) - KICK_R
            chrome.append(S.lathe('thb_screw', [(0, z), (0.0042, z), (0.0040, z + 0.0012), (0.0026, z + 0.0021), (0, z + 0.0022)], seg=20, center=(x, y), coll=coll))
    # パイプを受ける鋳物: 板の上で前後に長い台から、丸い受け口へ細くなる
    foot = slab_xz('thb_foot', rounded([(-0.021, 0.004), (0.021, 0.004), (0.017, 0.016), (-0.017, 0.016)], 0.004), -0.045, 0.045, coll, bevel=0.002)
    chrome.append(foot)
    chrome.append(S.lathe('thb_post', [(0, 0.010), (0.024, 0.010), (0.0235, 0.016), (0.019, 0.030), (0.0168, 0.046),
                                       (0.0175, 0.050), (0.0190, 0.052), (0.0190, TH_BASE_TOP - 0.002), (0.0178, TH_BASE_TOP), (0, TH_BASE_TOP)], seg=48, coll=coll))
    for s in (1, -1):
        rib = slab_xz('thb_rib', [(-0.0025, 0.012), (0.0025, 0.012), (0.0025, 0.016), (0.0018, 0.042), (-0.0018, 0.042), (-0.0025, 0.016)],
                      0.0, s * 0.040, coll, bevel=0.0006)
        chrome.append(rib)
    # 受け口の割り溝と締めるボルト（奏者と反対側 = Blender -Y）
    chrome.append(obox('thb_ears', (0, -0.021, 0.071), (0.014, 0.012, 0.024), bevel=0.0025, coll=coll))
    chrome += square_bolt('thb_bolt', (0.007, -0.022, 0.071), (1, 0, 0), coll, shank=0.009)
    return finish('th_base', {'chrome': chrome, 'rubber': rubber, 'black': black})


def build_th_head(coll):
    chrome, black = [], []
    # 玉の受け（球）。+X に L アームの出る穴
    sock = sphere('thh_socket', (0, 0, 0), 0.0235, coll, seg=40)
    cut = S.cylinder('thh_cut', (0.03, 0, 0), 0.0125, 0.04, axis='X', seg=40, coll=coll)
    S.boolean(sock, cut)
    chrome.append(sock)
    # 受けの合わせ目（上下 2 つ割り）
    chrome.append(S.cylinder('thh_seam', (0, 0, 0), 0.0240, 0.0035, axis='Z', seg=48, coll=coll, bevel=0.0008))
    chrome.append(sphere('thh_ball', (0, 0, 0), 0.0172, coll, seg=32))
    # 穴の縁
    ring = S.lathe('thh_rim', [(0.0125, -0.001), (0.0150, -0.001), (0.0150, 0.001), (0.0125, 0.001)], seg=40, closed=True, coll=coll)
    chrome.append(xf(ring, Matrix.Translation((0.0205, 0, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'Y')))
    # 首と、パイプを受ける筒
    chrome.append(S.lathe('thh_collar', [(0, TH_HEAD_COLLAR_Z), (0.0168, TH_HEAD_COLLAR_Z), (0.0175, TH_HEAD_COLLAR_Z + 0.002),
                                         (0.0175, -0.032), (0.0135, -0.024), (0.0115, -0.018), (0, -0.012)], seg=48, coll=coll))
    chrome.append(S.cylinder('thh_slit', (-0.012, 0, -0.050), 0.0035, 0.030, axis='Z', seg=12, coll=coll))
    chrome.append(obox('thh_ears', (-0.0185, 0, -0.050), (0.012, 0.014, 0.020), bevel=0.0025, coll=coll))
    chrome += square_bolt('thh_bolt', (-0.022, -0.007, -0.050), (0, -1, 0), coll, shank=0.008)
    # 玉を締めるボルト（後ろ）
    chrome.append(obox('thh_boss', (-0.022, 0, 0), (0.010, 0.016, 0.016), bevel=0.003, coll=coll))
    chrome += square_bolt('thh_ballbolt', (-0.027, 0, 0), (-1, 0, 0), coll, shank=0.010, head=0.0085)
    return finish('th_head', {'chrome': chrome, 'black': black})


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
    for k in ('chrome', 'rubber'):
        copy(f'th_base_{k}', Matrix.Translation(base))
    head = base + Vector((0, 0, 0.20))
    for k in ('chrome',):
        copy(f'th_head_{k}', Matrix.Translation(head) @ Matrix.Rotation(math.radians(-20), 4, 'Z'))
    t2 = rod('pv_tube2', base + Vector((0, 0, TH_BASE_TOP - 0.004)), head + Vector((0, 0, TH_HEAD_COLLAR_Z + 0.004)), 0.0111, coll, seg=32)
    S.set_mat(t2, MATS['chrome'])
    S.smooth(t2)
    kick = S.cylinder('pv_kick', base + Vector((0, 0, -KICK_R)), KICK_R, 0.30, axis='Y', seg=128, coll=coll)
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
    objs = build_hub(work) + build_tilter(work) + build_arm(work) + build_tip(work) + build_th_base(work) + build_th_head(work) + build_ft_tip(work) + build_ft_lock(work) + build_ft_bracket(work)
    for o in objs:
        print(f'  {o.name}: {len(o.data.polygons)} faces')
    if DO_EXPORT:
        export_glb(objs)
    if DO_RENDER:
        floor_z = preview(objs, work)
        S.studio(work)
        bpy.data.objects['floor'].location.z = floor_z + S.D + 0.0105
        S.render('holder_basket', (0.30, -0.42, -0.02), (0.0, 0.0, 0.05), 40, res=(1200, 900), samples=128)
        S.render('holder_basket_low', (0.10, -0.38, -0.20), (0.0, 0.0, 0.0), 45, res=(1200, 900), samples=128)
        S.render('holder_tom', (0.70, -0.40, -0.05), (0.45, 0.0, -0.20), 45, res=(1200, 900), samples=128)
        S.render('holder_floor_tip', (-0.25, -0.30, -0.28), (-0.40, 0.0, -0.34), 55, res=(1200, 900), samples=128)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'holder_dw.blend'))


if __name__ == '__main__':
    main()
