"""
スネア以外の金具（DW Collector's を手本）を Blender で作り、GLB に書き出す。
部品づくりの道具（箱・回転体・溶かし合わせ・焼き込み・素材）は snare_dw.py のものを使う。

使い方（リポジトリのルートで）:
  blender -b --factory-startup --python blender/kit_dw.py -- [--render] [--export] [--quick]
  （Blender を入れずに Python の bpy パッケージでも動く: python blender/kit_dw.py -- --export）

座標: Blender は Z が上。glTF（Three.js）では Y が上になる。
  バスドラムの部品は「原点 = テンションロッドの軸とヘッド面の交点、+X = 外向き（胴の中心から離れる向き）、
  +Z = ヘッドから外へ（胴と反対側）」で作る。Three.js 側では ringM(角度, ロッドの半径, ヘッド面) に置く。
  木製フープはロッドの軸から見て X = -0.017〜-0.005、Z = -0.026〜+0.012（drum.ts の WOOD_HOOP と同じ）。

部品（GLB のノード名）:
  kick_claw   バスドラムのクロー（鋳物。高ポリから法線・AO を焼き込み）。当て（フェルト・ゴム）はコード側
  kick_trod   T 字のテンションロッドの取っ手とワッシャー（ロッドの軸はコード側でネジ山付きの円柱）
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import snare_dw as S  # noqa: E402  （main() は直接実行したときだけ動く）
import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--render' in ARGS
DO_EXPORT = '--export' in ARGS
QUICK = '--quick' in ARGS
S.QUICK = QUICK

GLB = os.path.join(S.ROOT, 'public', 'models', 'kit-parts.glb')

# ── バスドラムの寸法（drum.ts と同じ値） ──
ROD = 0.021                   # ヘッドの半径からテンションロッドの軸まで（rodR = R + 0.021）
HOOP_IN, HOOP_OUT = 0.004 - ROD, 0.016 - ROD   # 木製フープの内側・外側の面（ロッドの軸から）
HOOP_TOP = 0.012              # フープの上面（ヘッド面から外へ）
PAD_T = 0.0016                # 当ての厚み（コード側で描く）
CLAW_Z0 = HOOP_TOP + PAD_T    # クローの裏面
BOSS_TOP = 0.0215             # ロッドが通る筒の上端（T ロッドのワッシャーが乗る）
KICK = {'clawZ0': CLAW_Z0, 'bossTop': BOSS_TOP, 'bossBottom': 0.004}


def ellipsoid(name, center, radii, coll):
    bm = S.bmesh.new()
    S.bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=20, radius=1.0)
    S.bmesh.ops.scale(bm, vec=radii, verts=bm.verts)
    S.bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    return S.mesh_obj(name, bm, coll)


def build_claw(coll):
    """DW のバスドラム用クロー。フープに掛かる舌と、内側へ落ちる爪、ロッドが通る筒を一体の鋳物に"""
    z0 = CLAW_Z0
    t = 0.0052
    parts = [
        # フープに掛かる幅広の舌（ヘッド側へ 3.5mm 回り込む）
        S.box('claw_tongue', ((HOOP_IN - 0.0035 + (-0.007)) / 2, 0, z0 + t / 2), (-0.007 - (HOOP_IN - 0.0035), 0.036, t), bevel=0.0021, seg=5, coll=coll),
        # 筒へ向かって細くなる首
        S.box('claw_neck', (-0.0065, 0, z0 + t * 0.45), (0.013, 0.021, t * 0.9), bevel=0.0019, seg=4, coll=coll),
        # フープの内側の縁に掛かる爪
        S.box('claw_lip', (HOOP_IN - 0.002, 0, z0 - 0.0022 + t / 2), (0.003, 0.030, t + 0.0044), bevel=0.0011, seg=3, coll=coll),
        # 首の下の補強のリブ
        S.box('claw_rib', (-0.0045, 0, (0.009 + z0 + t) / 2), (0.009, 0.0075, z0 + t - 0.009), bevel=0.0018, seg=3, coll=coll),
    ]
    # 舌の上面のふくらみと、筒へ続く中央の峰（平らな鏡にしない。照明がなだらかに流れて映る）
    parts.append(ellipsoid('claw_dome', ((HOOP_IN - 0.0035 - 0.007) / 2 + 0.001, 0, z0 + t - 0.0012), (0.0085, 0.0165, 0.0032), coll))
    parts.append(ellipsoid('claw_ridge', (-0.007, 0, z0 + t * 0.9 - 0.0012), (0.0105, 0.0055, 0.0026), coll))
    # ロッドが通る筒（上下の縁を丸める）
    b, top = KICK['bossBottom'], BOSS_TOP
    prof = [(0.0, b), (0.005, b), (0.0062, b + 0.0005), (0.0066, b + 0.0016), (0.0066, top - 0.0016),
            (0.0062, top - 0.0005), (0.005, top), (0.0, top)]
    parts.append(S.lathe('claw_boss', prof, seg=64, coll=coll))
    hi = S.join(parts, 'kick_claw_high')
    S.remesh(hi, 0.00014, smooth_iter=6)
    lo = S.decimated_copy(hi, 1600, 'kick_claw')
    return lo, hi


def build_trod(coll):
    """T 字の取っ手。ワッシャー → 首 → 横棒（中央がふくらみ、両端は球）"""
    zw = BOSS_TOP
    parts = []
    washer = S.lathe('trod_washer', S.round_corners([(0.0028, zw), (0.0064, zw), (0.0064, zw + 0.0012), (0.0028, zw + 0.0012), (0.0028, zw)], 0.0003, 3),
                     seg=48, closed=True, coll=coll)
    stem_prof = [(0.0, zw + 0.0012), (0.0047, zw + 0.0012), (0.0047, zw + 0.0035), (0.0042, zw + 0.0045),
                 (0.0040, zw + 0.0105), (0.0, zw + 0.0105)]
    parts.append(S.lathe('trod_stem', stem_prof, seg=48, coll=coll))
    bar_z = zw + 0.0135
    # 横棒: Z 軸まわりの回転体で作ってから Y 方向へ寝かせる
    half = 0.0235
    bar_prof = [(0.0, -half - 0.0049)]
    for k in range(9):
        a = math.pi * (1 - k / 16)
        bar_prof.append((0.0049 * math.sin(a), -half + 0.0049 * math.cos(a)))
    bar_prof += [(0.0036, -half + 0.006), (0.0040, -0.008), (0.0047, 0.0), (0.0040, 0.008), (0.0036, half - 0.006)]
    for k in range(8, -1, -1):
        a = math.pi * (k / 16)
        bar_prof.append((0.0049 * math.sin(a), half + 0.0049 * math.cos(a)))
    bar_prof.append((0.0, half + 0.0049))
    bar = S.lathe('trod_bar', bar_prof, seg=40, coll=coll)
    bar.data.transform(Matrix.Translation((0, 0, bar_z)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))
    parts.append(bar)
    hi = S.join(parts, 'kick_trod_high')
    S.remesh(hi, 0.00012, smooth_iter=5)
    lo = S.decimated_copy(hi, 1400, 'kick_trod')
    return lo, hi, washer


def export_glb(objs):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
        o.location = (0, 0, 0)
    bpy.context.view_layer.objects.active = objs[0]
    kw = dict(filepath=GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=True, export_normals=True, export_tangents=True, export_materials='EXPORT',
              export_image_format='JPEG', export_jpeg_quality=90, export_cameras=False, export_lights=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')


def assemble_kick_corner(P, coll):
    """描画の確認用: 22" バスドラムの縁の一部（木製フープ・当て・クロー・T ロッド・ロッド）"""
    R = 22 * S.INCH / 2
    lac = S.pbr('lacquer', (0.20, 0.012, 0.014), rough=0.32, coat=1.0, coat_rough=0.015)
    felt = S.pbr('felt', (0.025, 0.025, 0.027), rough=0.95)
    chrome = S.pbr('chrome', S.CHROME, metal=1, rough=0.08)
    head = S.pbr('head', (0.85, 0.84, 0.8), rough=0.7)
    # 木製フープ（断面を回す）
    hp = S.round_corners([(R + 0.004, -0.026), (R + 0.016, -0.026), (R + 0.016, HOOP_TOP), (R + 0.004, HOOP_TOP), (R + 0.004, -0.026)], 0.003, 4)
    hoop = S.lathe('hoop', hp, seg=256, closed=True, coll=coll)
    S.smooth(hoop, 50); S.set_mat(hoop, lac)
    shell = S.lathe('shell', S.round_corners([(R - 0.009, -0.4), (R - 0.003, -0.4), (R - 0.003, -0.001), (R - 0.009, -0.001), (R - 0.009, -0.4)], 0.001, 2), seg=256, closed=True, coll=coll)
    S.smooth(shell, 50); S.set_mat(shell, lac)
    hd = S.lathe('head', [(0.0, 0.0015), (R - 0.004, 0.0015), (R - 0.001, -0.002), (R + 0.0003, -0.012)], seg=256, coll=coll)
    S.smooth(hd); S.set_mat(hd, head)
    n = 10
    for i in range(n):
        a = (i + 0.5) / n * math.tau + math.pi / 2
        m = S.ring_m(a, R + ROD, 0)
        S.place(P['kick_claw'], f'claw{i}', m, coll)
        S.place(P['kick_trod'], f'trod{i}', m, coll)
        pad = S.box(f'pad{i}', (HOOP_IN + 0.006, 0, HOOP_TOP + PAD_T / 2), (0.013, 0.032, PAD_T), bevel=0.0005, seg=2, coll=coll)
        pad.matrix_world = m; S.set_mat(pad, felt)
        rod = S.cylinder(f'rod{i}', (0, 0, (KICK['bossBottom'] - 0.08) / 2), 0.0025, KICK['bossBottom'] + 0.08, seg=16, coll=coll)
        rod.matrix_world = m; S.smooth(rod); S.set_mat(rod, chrome)
    return R


def main():
    S.reset_scene()
    scn = bpy.context.scene
    scn.world = bpy.data.worlds.new('bake')
    work = S.collection('work')
    P = {}
    lo, hi = build_claw(work)
    print(f'kick_claw: high {len(hi.data.polygons)} -> low {len(lo.data.polygons)}')
    tex = S.bake_part(lo, hi, 'kick_claw', 1024)
    S.set_mat(lo, S.pbr('kick_claw', S.CHROME, metal=1, rough=0.09, nrm_img=tex['nrm'], ao_img=tex['ao']))
    bpy.data.objects.remove(hi, do_unlink=True)
    P['kick_claw'] = lo

    lo, hi, washer = build_trod(work)
    print(f'kick_trod: high {len(hi.data.polygons)} -> low {len(lo.data.polygons)}')
    tex = S.bake_part(lo, hi, 'kick_trod', 512, ao=False)
    bpy.data.objects.remove(hi, do_unlink=True)
    # ワッシャーは焼き込みなしで足す（取っ手と同じ素材にするため、焼き込み後に UV を合わせて結合）
    S.smart_uv(washer)
    S.triangulate(washer)
    S.smooth(washer, 50)
    trod = S.join([lo, washer], 'kick_trod')
    S.set_mat(trod, S.pbr('kick_trod', S.CHROME, metal=1, rough=0.08, nrm_img=tex['nrm']))
    P['kick_trod'] = trod

    for o in P.values():
        print(f'  {o.name}: {len(o.data.polygons)} faces')
    if DO_EXPORT:
        export_glb(list(P.values()))
    if DO_RENDER:
        for o in P.values():
            o.hide_render = True
        coll = S.collection('assembly')
        R = assemble_kick_corner(P, coll)
        S.studio(coll)
        bpy.data.objects['floor'].hide_render = True
        bpy.context.scene.render.bake.use_selected_to_active = False
        # 正面やや上から、クロー 2〜3 個を寄りで
        tgt = Vector((-(R + 0.01), 0.0, 0.005))
        S.render('kick_claw_front', tuple(tgt + Vector((0.18, -0.30, 0.42))), tuple(tgt), 85, res=(1200, 900), samples=128)
        a = 0.5 / 10 * math.tau + math.pi / 2
        out = Vector((math.cos(a), math.sin(a), 0))
        side = Vector((-math.sin(a), math.cos(a), 0))
        tgt2 = out * (R + 0.012) + Vector((0, 0, 0.008))
        S.render('kick_claw_side', tuple(tgt2 + out * 0.16 + side * 0.10 + Vector((0, 0, 0.12))), tuple(tgt2), 100, res=(1200, 900), samples=128)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'kit_dw.blend'))


if __name__ == '__main__':
    main()
