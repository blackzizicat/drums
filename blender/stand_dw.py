"""
スタンドの金具（DW 9000 シリーズを手本）を Blender で作り、GLB に書き出す。
パイプ・脚・ブームの棒は長さが毎回変わるのでアプリのコードで作り、ここでは長さの決まった鋳物と蝶ボルトだけを作る。
部品づくりの道具は snare_dw.py のものを使う。

使い方（リポジトリのルートで）:
  blender -b --factory-startup --python blender/stand_dw.py -- [--render] [--export] [--quick]
  （Python の bpy パッケージでも動く: python blender/stand_dw.py -- --export）

座標: Blender は Z が上。glTF（Three.js）では Y が上、Blender の +X は Three.js の +X、Blender の +Y は Three.js の -Z。
寸法の基準はパイプの半径 T = 12mm（アプリ側でパイプの太さに合わせて全体を拡大・縮小する）。

部品（GLB のノード名）:
  stand_clamp    高さを締める鋳物のカラーと蝶ボルト。原点 = パイプの軸、蝶ボルトは +X へ出る
  stand_memlock  メモリーロック（割りのある輪と、割りを締める六角ボルト）。原点 = パイプの軸、耳は +X
  tripod_hub     三脚の脚の付け根（3 か所の耳と軸ピン、脚の開きを締める蝶ボルト）。耳は +X から 120° おき、
                 蝶ボルトは Three.js の角度 +60°（Blender では -60°）。脚の上端は耳の軸ピン（半径 HUB_PIN）に付く
  tripod_brace   三脚の下の支えの輪（3 か所の小さな耳）。支えの棒の下端は半径 BRACE_PIN
  legs_<種類>    三脚の脚（平たい帯板 2 枚を合わせた脚と支え。クローム）。原点 = 床とパイプの軸の交点。種類ごとに脚の長さが決まっている
  feet_<種類>    同 ゴム足
                 種類（TRIPODS）: cymbal・hihat・snare・throne。脚の付け根の高さと床での開き（半径）はアプリの値と同じ
  stand_tilter   ブームの角度を変えるギア（2 枚の歯付き円盤と蝶ボルト）。回転の軸は +X、蝶ボルトは +X の先。
                 原点 = 円盤の中心（スタンドのパイプの上端）。下にパイプを受ける筒が付く
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import snare_dw as S  # noqa: E402
import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--render' in ARGS
DO_EXPORT = '--export' in ARGS
S.QUICK = '--quick' in ARGS

GLB = os.path.join(S.ROOT, 'public', 'models', 'stand-parts.glb')

T = 0.012          # 基準のパイプの半径
HUB_PIN = 0.025    # 三脚の脚の上端（軸ピン）の、パイプの軸からの距離
BRACE_PIN = 0.022  # 支えの棒の下端の、パイプの軸からの距離
HUB_H = 0.040      # 脚の付け根の鋳物の高さ（原点の上下に半分ずつ）
# 脚は平たい帯板 2 枚（幅 LEG_W・厚さ LEG_T）。中心線から片側への開き: 付け根 LEG_SIDE、中ほど LEG_SPREAD、足先 LEG_FOOT
LEG_W, LEG_T = 0.016, 0.0030
LEG_SIDE, LEG_SPREAD, LEG_FOOT = 0.0075, 0.0160, 0.0022
BRACE_W, BRACE_T = 0.011, 0.0025  # 支えの帯板
BRACE_SIDE = 0.0063  # 支えの下端の開き（下の輪の耳をはさむ）
BRACE_AT = 0.50      # 支えが脚に付く位置（脚の上端 0 → 足先 1）
# 三脚の種類: (脚の付け根の高さ, 床での脚先の半径)。kitView.ts / hardware.ts の値と同じ
TRIPODS = {'cymbal': (0.34, 0.30), 'hihat': (0.40, 0.26), 'snare': (0.26, 0.27), 'throne': (0.27, 0.28)}
# 下の支えの輪の高さ（既定は max(0.05, 付け根 × 0.3)）。ハイハットは支柱の下にペダルの台座があるので、その上に置く
BRACE_LOW = {'hihat': 0.19}


def brace_low(hub_z, spread):
    for k, (h, sp) in TRIPODS.items():
        if k in BRACE_LOW and abs(h - hub_z) < 1e-6 and abs(sp - spread) < 1e-6:
            return BRACE_LOW[k]
    return max(0.05, hub_z * 0.3)


def ellipsoid(name, center, radii, coll, seg=32):
    bm = S.bmesh.new()
    S.bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=1.0)
    S.bmesh.ops.scale(bm, vec=radii, verts=bm.verts)
    S.bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    return S.mesh_obj(name, bm, coll)


def collar(name, r, h, z=0.0, chamfer=0.0015, coll=None):
    """中まで詰まった輪（パイプが中を通るので内側は見えない）。上下の角を丸める"""
    prof = [(0.0, z - h / 2), (r - chamfer, z - h / 2), (r, z - h / 2 + chamfer), (r, z + h / 2 - chamfer),
            (r - chamfer, z + h / 2), (0.0, z + h / 2)]
    return S.lathe(name, prof, seg=64, coll=coll)


def wing_bolt(prefix, x0, x1, coll, span=0.0135, shank_r=0.0032):
    """蝶ボルト: x0 から x1 までの軸（+X 向き）と、その先の 2 枚羽（Z 方向へ広がる）"""
    parts = [S.cylinder(prefix + '_shank', ((x0 + x1) / 2, 0, 0), shank_r, x1 - x0, axis='X', seg=24, coll=coll)]
    hub_x = x1 + 0.0025
    parts.append(S.cylinder(prefix + '_hub', (hub_x, 0, 0), 0.0050, 0.0060, axis='X', seg=32, coll=coll))
    for s in (1, -1):
        # 羽は 1 枚の平たい楕円体（薄くしすぎると溶かし合わせたときに穴があく）
        parts.append(ellipsoid(prefix + '_wing', (hub_x + 0.0010, 0, s * span * 0.60), (0.0056, 0.0027, span * 0.58), coll))
    return parts


def rod(name, a, b, r, coll, seg=20):
    a, b = Vector(a), Vector(b)
    d = b - a
    o = S.cylinder(name, (0, 0, 0), r, d.length, seg=seg, coll=coll)
    o.data.transform(Matrix.Translation((a + b) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())
    return o


def tripod_points(hub_z, spread, k):
    a = -k * math.tau / 3
    out = Vector((math.cos(a), math.sin(a), 0))
    side = Vector((-math.sin(a), math.cos(a), 0))
    top = Vector((0, 0, hub_z - 0.002)) + out * HUB_PIN
    foot = out * spread + Vector((0, 0, 0.016))
    lower = Vector((0, 0, brace_low(hub_z, spread)))
    return a, out, side, top, foot, lower


def strip(name, path, side, width, thick, coll, chamfer=0.0006):
    """平たい帯板: path（点の列）に沿って、幅 width（脚の面内）・厚さ thick（side 方向）の断面を伸ばす。角は小さく面取り"""
    bm = S.bmesh.new()
    hw, ht, c = width / 2, thick / 2, min(chamfer, thick / 2 - 1e-5)
    sec = [(ht, hw - c), (ht - c, hw), (-ht + c, hw), (-ht, hw - c),
           (-ht, -hw + c), (-ht + c, -hw), (ht - c, -hw), (ht, -hw + c)]
    rings = []
    for i, p in enumerate(path):
        d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        v = d.cross(side).normalized()
        u = v.cross(d).normalized()
        rings.append([bm.verts.new(p + u * a + v * b) for a, b in sec])
    n = len(sec)
    for r0, r1 in zip(rings, rings[1:]):
        for j in range(n):
            bm.faces.new((r0[j], r0[(j + 1) % n], r1[(j + 1) % n], r1[j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    S.bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return S.mesh_obj(name, bm, coll)


def leg_spread(u):
    """2 枚の帯板の、中心線から片側への開き（u = 0 上端 → 1 足先）。中ほどでふくらみ細長い六角形になる"""
    pts = [(0.0, LEG_SIDE), (0.10, LEG_SIDE), (0.30, LEG_SPREAD), (0.68, LEG_SPREAD), (0.86, LEG_FOOT), (1.0, LEG_FOOT)]
    for (u0, s0), (u1, s1) in zip(pts, pts[1:]):
        if u <= u1:
            return s0 + (s1 - s0) * (u - u0) / (u1 - u0)
    return pts[-1][1]


def build_legs(kind, coll):
    """三脚の脚: 平たい帯板 2 枚を合わせた脚（中ほどで開く）・同じく 2 枚の支え・ゴム足。
    DW 9000 の二重支えの写真（販売店の商品写真）を手本にした"""
    hub_z, spread = TRIPODS[kind]
    chrome, rubber = [], []
    for k in range(3):
        a, out, side, top, foot, lower = tripod_points(hub_z, spread, k)
        dleg = (foot - top).normalized()
        U = [0.0, 0.10, 0.30, BRACE_AT, 0.68, 0.86, 1.0]
        mid = top.lerp(foot, BRACE_AT)
        for s in (1, -1):
            path = [top.lerp(foot, u) + side * (s * leg_spread(u)) for u in U]
            chrome.append(strip('leg', path, side, LEG_W, LEG_T, coll))
            # 上端は丸く（軸ピンのまわり）
            chrome.append(S.cylinder('leg_eye', (0, 0, 0), LEG_W / 2, LEG_T, axis='Y', seg=28, coll=coll))
            eye = chrome[-1]
            eye.data.transform(Matrix.Translation(top + side * (s * LEG_SIDE)) @ Matrix.Rotation(a, 4, 'Z'))
            # 支え（下の輪の耳 → 脚の中ほど。脚の 2 枚の内側に入る）
            b0 = lower + out * BRACE_PIN + side * (s * BRACE_SIDE)
            b1 = mid + side * (s * (LEG_SPREAD - LEG_T / 2 - BRACE_T / 2))
            bpath = [b0, b0.lerp(b1, 0.5), b1]
            chrome.append(strip('brace', bpath, side, BRACE_W, BRACE_T, coll))
            be = S.cylinder('brace_eye', (0, 0, 0), BRACE_W / 2, BRACE_T, axis='Y', seg=24, coll=coll)
            be.data.transform(Matrix.Translation(b0) @ Matrix.Rotation(a, 4, 'Z'))
            chrome.append(be)
        # 脚と支えを留める鋲（4 枚を貫く）
        rv = S.cylinder('rivet', (0, 0, 0), 0.0026, 2 * (LEG_SPREAD + LEG_T / 2 + 0.0008), axis='Y', seg=16, coll=coll,
                        bevel=0.0006)
        rv.data.transform(Matrix.Translation(mid) @ Matrix.Rotation(a, 4, 'Z'))
        chrome.append(rv)
        # ゴム足: 脚の向きに沿った、少しすぼまった筒。下の縁が床に付く
        r_lo, r_hi, ln = 0.0135, 0.0118, 0.042
        dz = -dleg.z
        end = foot + dleg * ((foot.z - r_lo * math.sqrt(max(0.0, 1 - dz * dz))) / dz)
        bm = S.bmesh.new()
        S.bmesh.ops.create_cone(bm, cap_ends=True, segments=28, radius1=r_lo, radius2=r_hi, depth=ln)
        S.bmesh.ops.translate(bm, vec=(0, 0, ln / 2), verts=bm.verts)
        boot = S.mesh_obj('boot', bm, coll)
        q = (-dleg).to_track_quat('Z', 'Y').to_matrix().to_4x4()
        boot.data.transform(Matrix.Translation(end) @ q)
        bv = boot.modifiers.new('bv', 'BEVEL')
        bv.width, bv.segments = 0.0025, 3
        S.apply_mods(boot)
        rubber.append(boot)
    legs = S.join(chrome, 'legs_' + kind)
    S.smooth(legs, 30)   # 帯板の平らな面と面取りの角を立てる
    S.smart_uv(legs)
    S.triangulate(legs)
    S.set_mat(legs, S.pbr('legs_' + kind, S.CHROME, metal=1, rough=0.12))
    feet = S.join(rubber, 'feet_' + kind)
    S.smooth(feet, 50)
    S.smart_uv(feet)
    S.triangulate(feet)
    S.set_mat(feet, S.pbr('feet_' + kind, (0.018, 0.018, 0.019), rough=0.75))
    return legs, feet


def cast(parts, name, voxel, faces, size, ao=True):
    hi = S.join(parts, name + '_high')
    S.remesh(hi, voxel, smooth_iter=5)
    lo = S.decimated_copy(hi, faces, name)
    print(f'{name}: high {len(hi.data.polygons)} -> low {len(lo.data.polygons)}')
    tex = S.bake_part(lo, hi, name, size, ao=ao)
    S.set_mat(lo, S.pbr(name, S.CHROME, metal=1, rough=0.10, nrm_img=tex['nrm'], ao_img=tex.get('ao')))
    bpy.data.objects.remove(hi, do_unlink=True)
    return lo


def build_clamp(coll):
    parts = [collar('cl_ring', T + 0.0055, 0.030, chamfer=0.002, coll=coll)]
    # 上の段は少し細く（上のパイプへ向かって絞る）
    parts.append(collar('cl_lip', T + 0.0040, 0.006, z=0.017, chamfer=0.0015, coll=coll))
    # ボルトを受けるふくらみ
    parts.append(S.box('cl_boss', (T + 0.007, 0, 0), (0.014, 0.017, 0.022), bevel=0.005, seg=5, coll=coll))
    parts += wing_bolt('cl_wb', T + 0.013, T + 0.025, coll)
    return cast(parts, 'stand_clamp', 0.00016, 2600, 1024)


def build_memlock(coll):
    h = 0.012
    parts = [collar('ml_ring', T + 0.0045, h, chamfer=0.0012, coll=coll)]
    for s in (1, -1):
        parts.append(S.box('ml_ear', (T + 0.0075, s * 0.0035, 0), (0.009, 0.0032, h - 0.001), bevel=0.0012, seg=3, coll=coll))
    # 割りを締める六角ボルト（Y 方向）
    bx = T + 0.0085
    parts.append(S.cylinder('ml_shank', (bx, 0.001, 0), 0.0018, 0.014, axis='Y', seg=16, coll=coll))
    parts.append(S.cylinder('ml_head', (bx, 0.0068, 0), 0.0033, 0.0030, axis='Y', seg=6, coll=coll, bevel=0.0004))
    lo = cast(parts, 'stand_memlock', 0.00012, 1400, 512)
    return lo


def build_hub(coll):
    parts = [collar('hub_ring', T + 0.0065, HUB_H, chamfer=0.0025, coll=coll)]
    for k in range(3):
        a = -k * math.tau / 3   # Three.js の角度 θ は Blender では -θ
        rot = Matrix.Rotation(a, 4, 'Z')
        ear = S.box('hub_ear', (0.0215, 0, -0.002), (0.016, 0.012, 0.020), bevel=0.0040, seg=4, coll=coll)
        ear.data.transform(rot)
        parts.append(ear)
        # 脚を留める軸ピン（接線方向）。両端は丸いキャップ
        pin = S.cylinder('hub_pin', (HUB_PIN, 0, -0.002), 0.0042, 0.0225, axis='Y', seg=24, coll=coll, bevel=0.001)
        pin.data.transform(rot)
        parts.append(pin)
    # 脚の開きを締める蝶ボルト（Three.js の +60°）
    rot = Matrix.Rotation(-math.pi / 3, 4, 'Z')
    boss = S.box('hub_boss', (T + 0.007, 0, 0.008), (0.014, 0.016, 0.018), bevel=0.0045, seg=4, coll=coll)
    wb = wing_bolt('hub_wb', T + 0.013, T + 0.024, coll)
    for o in [boss] + wb:
        o.data.transform(rot @ Matrix.Translation((0, 0, 0.008 if o is not boss else 0)))
    parts += [boss] + wb
    return cast(parts, 'tripod_hub', 0.00018, 4400, 1024)


def build_brace(coll):
    parts = [collar('br_ring', 0.0170, 0.028, chamfer=0.002, coll=coll)]
    for k in range(3):
        rot = Matrix.Rotation(-k * math.tau / 3, 4, 'Z')
        ear = S.box('br_ear', (0.019, 0, 0), (0.012, 0.010, 0.016), bevel=0.0034, seg=4, coll=coll)
        pin = S.cylinder('br_pin', (BRACE_PIN, 0, 0), 0.0034, 0.0185, axis='Y', seg=20, coll=coll, bevel=0.0008)
        for o in (ear, pin):
            o.data.transform(rot)
        parts += [ear, pin]
    return cast(parts, 'tripod_brace', 0.00016, 2000, 512)


def build_tilter(coll):
    parts = []
    # 2 枚の円盤（軸 = X）。間に歯（ギア）が見える
    for x0, x1 in ((-0.0135, -0.0012), (0.0012, 0.0135)):
        prof = [(0.0, x0), (0.0195, x0), (0.021, x0 + 0.0015), (0.021, x1 - 0.0015), (0.0195, x1), (0.0, x1)]
        d = S.lathe('tl_disc', prof, seg=64, coll=coll)
        d.data.transform(Matrix.Rotation(math.pi / 2, 4, 'Y'))   # Z 軸の回転体を X 軸へ
        parts.append(d)
    teeth = S.star_prism('tl_teeth', (0, 0, 0), 0.0185, 0.0165, 24, 0.0030, coll=coll)
    teeth.data.transform(Matrix.Rotation(math.pi / 2, 4, 'Y'))
    parts.append(teeth)
    # 下の円盤はスタンドのパイプ（半径 9mm）を受ける筒につながる
    parts.append(S.cylinder('tl_socket', (-0.0068, 0, -0.022), 0.0118, 0.026, seg=40, coll=coll, bevel=0.0012))
    parts.append(S.box('tl_neck', (-0.0068, 0, -0.012), (0.012, 0.022, 0.014), bevel=0.004, seg=4, coll=coll))
    parts += wing_bolt('tl_wb', 0.0135, 0.026, coll, span=0.0150, shank_r=0.0036)
    return cast(parts, 'stand_tilter', 0.00018, 4000, 1024)


def export_glb(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    kw = dict(filepath=GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=True, export_normals=True, export_tangents=True, export_materials='EXPORT',
              export_image_format='JPEG', export_jpeg_quality=90, export_cameras=False, export_lights=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')


def assemble(P, coll):
    """描画の確認用: シンバルスタンドの下半分（三脚・高さの締め具・メモリーロック）とブームの支点"""
    chrome = S.pbr('chrome', S.CHROME, metal=1, rough=0.12)

    hub_z, spread = TRIPODS['cymbal']
    lower_z = brace_low(hub_z, spread)
    S.place(P['tripod_hub'], 'hub', Matrix.Translation((0, 0, hub_z)), coll)
    S.place(P['tripod_brace'], 'brace', Matrix.Translation((0, 0, lower_z)), coll)
    S.place(P['legs_cymbal'], 'legs', Matrix(), coll)
    S.place(P['feet_cymbal'], 'feet', Matrix(), coll)
    for name, a_, b_, r in (('tube', (0, 0, 0.05), (0, 0, 0.62), T), ('tube2', (0, 0, 0.60), (0, 0, 0.80), 0.009)):
        o = rod(name, a_, b_, r, coll, seg=40)
        S.smooth(o); S.set_mat(o, chrome)
    S.place(P['stand_clamp'], 'clamp', Matrix.Translation((0, 0, 0.62)) @ Matrix.Rotation(math.pi, 4, 'Z'), coll)
    S.place(P['stand_memlock'], 'ml', Matrix.Translation((0, 0, 0.652)) @ Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Scale(0.75, 4), coll)
    # ブームの支点（パイプの上端）。ブームは -X へ 30° 上がる
    top = Vector((0, 0, 0.80))
    S.place(P['stand_tilter'], 'tilter', Matrix.Translation(top + Vector((0, -0.0068, 0))) @ Matrix.Rotation(-math.pi / 2, 4, 'Z'), coll)
    boom_dir = Vector((-math.cos(math.radians(30)), 0, math.sin(math.radians(30))))
    o = rod('boom', top - boom_dir * 0.1, top + boom_dir * 0.35, 0.006, coll, seg=24)
    S.smooth(o); S.set_mat(o, chrome)
    return top


def main():
    S.reset_scene()
    bpy.context.scene.world = bpy.data.worlds.new('bake')
    work = S.collection('work')
    P = {}
    P['stand_clamp'] = build_clamp(work)
    P['stand_memlock'] = build_memlock(work)
    P['tripod_hub'] = build_hub(work)
    P['tripod_brace'] = build_brace(work)
    P['stand_tilter'] = build_tilter(work)
    for kind in TRIPODS:
        P['legs_' + kind], P['feet_' + kind] = build_legs(kind, work)
    for o in P.values():
        print(f'  {o.name}: {len(o.data.polygons)} faces')
    if DO_EXPORT:
        export_glb(list(P.values()))
    if DO_RENDER:
        for o in P.values():
            o.hide_render = True
        coll = S.collection('assembly')
        top = assemble(P, coll)
        S.studio(coll)
        bpy.context.scene.render.bake.use_selected_to_active = False
        hub = Vector((0, 0, 0.20))
        S.render('stand_base', tuple(hub + Vector((0.55, -0.85, 0.35))), tuple(hub), 45, res=(1200, 900), samples=128)
        S.render('stand_hub', tuple(Vector((0, 0, 0.34)) + Vector((0.16, -0.22, 0.10))), (0, 0, 0.33), 60, res=(1200, 900), samples=128)
        S.render('stand_top', tuple(top + Vector((0.16, -0.24, 0.05))), tuple(top + Vector((0, 0, -0.04))), 60, res=(1200, 900), samples=128)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'stand_dw.blend'))


if __name__ == '__main__':
    main()
