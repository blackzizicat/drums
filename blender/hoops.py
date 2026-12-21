"""
※ 2026-12-21 からアプリはこの耳を使っていない。トリプルフランジの下の縁（棚・スカート・ボルトの所のくぼみ）は
  drum.ts の tripleFlange / tripleFlangeHoop で周に沿って作る。

DW True Hoop の耳（テンションボルトが通る所だけ外へ張り出す下の縁）を Blender で作り、GLB に書き出す。
手本は DW 公式サイトの True Hoop 14" 10-Lug Snare Set の販売写真: 上の縁は丸く、下の縁は耳のある所だけが
ボルトの穴を囲んで外へ張り出し、耳の左右は壁へなめらかに上がる。耳と耳の間の下の縁はほとんど出ていない。
フープの輪そのものは大きさで変わるのでアプリのコード（drum.ts の steelHoop）で回し、ここでは耳だけを作る。

使い方（リポジトリのルートで）:
  python blender/hoops.py -- --export [--render] [--quick]

座標（打面側の向き）: 原点 = フープの基準の半径（胴の半径 R）とヘッド面の交点、+X = 外向き（R からのずれ）、
+Z = ヘッドから外向き（胴と反対）、Y = 周方向。アプリはこれを周に沿って曲げて置く（drum.ts の earMatrix）。

GLB のノード名: hoop_ear（クロームの 1 メッシュ）
"""
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import snare_dw as S  # noqa: E402
import bpy  # noqa: E402
import bmesh  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--render' in ARGS
DO_EXPORT = '--export' in ARGS
S.QUICK = '--quick' in ARGS

GLB = os.path.join(S.ROOT, 'public', 'models', 'hoop-parts.glb')

# drum.ts の steelHoop と同じ寸法
T = 0.0023                # 板厚
WALL_IN = 0.004           # 壁の内側
WALL_OUT = WALL_IN + T    # 壁の外側
BOT = -0.015              # 下の縁の下面（drum.ts の TRUE_HOOP_BOTTOM）
ROD = 0.0105              # ボルトの軸（R からのずれ）
EAR_OUT = 0.0175          # 耳の先（R からのずれ）
EAR_HALF = 0.0118         # 耳の張り出しの周方向の半幅
FILLET_HALF = 0.027       # 耳の左右で壁へ上がる部分の半幅
FILLET_H = 0.0085         # 耳の中央で壁を上がる高さ


def true_hoop_profile(n=16):
    """トリプルフランジの断面（drum.ts の trueHoop と同じ）: 下で外へ折れ、壁を上がり、上で外へ丸く折り返して垂れる"""
    TOP, ri, drop, flare = 0.0052, 0.0008, 0.004, 0.0003
    wi, wo = WALL_IN, WALL_OUT
    cz, cx = TOP - ri - T, wo + ri
    fl, fr = wo + 0.0022, 0.0012
    pts = [(wi + 0.0005, BOT), (wi, BOT + 0.0005), (wi, cz)]
    for k in range(1, n + 1):
        th = math.pi - math.pi * k / n
        pts.append((cx + (ri + T) * math.cos(th), cz + (ri + T) * math.sin(th)))
    pts += [(cx + ri + T + flare, cz - drop + T * 0.3), (cx + ri + T + flare - T * 0.3, cz - drop), (cx + ri + flare, cz - drop + T * 0.2)]
    for k in range(n + 1):
        th = math.pi * k / n
        pts.append((cx + ri * math.cos(th), cz + ri * math.sin(th)))
    for k in range(7):
        th = math.pi - (math.pi / 2) * (k / 6)
        pts.append((wo + fr + fr * math.cos(th), BOT + T + fr - fr * math.sin(th)))
    pts += [(fl - 0.0005, BOT + T), (fl, BOT + T - 0.0006), (fl - 0.0004, BOT)]
    return pts


def ear_mesh(coll):
    ny, nc = 49, 10
    ys = np.linspace(-FILLET_HALF, FILLET_HALF, ny)
    bm = bmesh.new()
    rows = []
    for y in ys:
        c = max(0.0, 1 - (y / EAR_HALF) ** 2) ** 0.5
        e = WALL_OUT + 0.0004 + (EAR_OUT - WALL_OUT - 0.0004) * c       # 張り出しの先
        f = FILLET_H * max(0.0, 1 - abs(y) / FILLET_HALF) ** 1.6         # 壁を上がる高さ（三角に近い）
        top = BOT + T
        pts = []
        # 壁の内側（輪の中に隠れる）から、壁の外側を上がって、なだらかに下りて張り出しの上面へ
        pts.append((WALL_IN + 0.0006, top + f + 0.0006))
        p0 = np.array([WALL_OUT - 0.0002, top + f])
        p1 = np.array([WALL_OUT - 0.0002, top])
        p2 = np.array([min(e, WALL_OUT + 0.0002 + f * 1.2), top])
        for k in range(nc + 1):
            t = k / nc
            q = (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2
            pts.append((q[0], q[1]))
        if e > p2[0] + 1e-4:
            pts.append((e - 0.0008, top))
        # 先の丸み（板の端）
        pts.append((e, top - T * 0.35))
        pts.append((e - 0.0006, BOT + 0.0001))
        pts.append((WALL_IN + 0.0006, BOT + 0.0001))
        rows.append([bm.verts.new((x, y, z)) for x, z in pts])
    # 列の点の数をそろえる（張り出しの有無で 1 点ちがう）→ 少ない列は最後の点を重ねて足す
    m = max(len(r) for r in rows)
    for r in rows:
        while len(r) < m:
            r.insert(-3, bm.verts.new(r[-4].co.copy()))
    for j in range(ny - 1):
        a, b = rows[j], rows[j + 1]
        for i in range(m):
            i1 = (i + 1) % m
            try:
                bm.faces.new((a[i], a[i1], b[i1], b[i]))
            except ValueError:
                pass
    bm.faces.new(list(reversed(rows[0])))
    bm.faces.new(rows[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = S.mesh_obj('hoop_ear', bm, coll)
    # ボルトの穴
    hole = S.cylinder('hole', (ROD, 0, BOT + T / 2), 0.0031, 0.01, seg=32, coll=coll)
    S.boolean(o, hole)
    S.smooth(o, 40)
    return o


def main():
    S.reset_scene()
    bpy.context.scene.world = bpy.data.worlds.new('bake')
    work = S.collection('work')
    chrome = S.pbr('hp_chrome', S.CHROME, metal=1, rough=0.08)
    ear = ear_mesh(work)
    S.set_mat(ear, chrome)
    print('  hoop_ear:', len(ear.data.polygons), 'faces')
    if DO_EXPORT:
        for o in bpy.context.scene.objects:
            o.select_set(False)
        ear.select_set(True)
        kw = dict(filepath=GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                  export_texcoords=False, export_normals=True, export_tangents=False, export_materials='EXPORT',
                  export_cameras=False, export_lights=False)
        try:
            bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
        except TypeError:
            bpy.ops.export_scene.gltf(**kw)
        print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')
    if DO_RENDER:
        # 確認用: 14" のフープ（耳と耳の間は下の縁がほとんど出ない断面）に耳を 10 個置く
        R = 0.1778
        prof = true_hoop_profile()
        ring = S.lathe('pv_hoop', [(R + r, z) for r, z in prof], seg=360, closed=True, coll=work)
        S.set_mat(ring, chrome)
        S.smooth(ring, 38)
        for i in range(10):
            a = (i + 0.5) / 10 * math.tau
            c = ear.copy()
            c.data = ear.data.copy()
            S.link(c, work)
            for v in c.data.vertices:
                x, y, z = v.co
                r = R + x
                phi = y / r
                v.co = (r * math.cos(a + phi), r * math.sin(a + phi), z)
        ear.hide_render = True
        S.studio(work)
        bpy.data.objects['floor'].location.z = -0.03 + S.D + 0.0105
        S.render('hoop_ears', (0.30, -0.36, 0.10), (0.10, -0.08, -0.01), 50, res=(1200, 900), samples=128)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'hoops.blend'))


if __name__ == '__main__':
    main()
