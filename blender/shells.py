"""
シェル（胴）の塗装の表面（木目・バースト・スパークル・パール・つや消し・つや有り）の画像を Blender で作り、GLB に書き出す。
シェルの形は大きさで変わるのでアプリのコード（src/build/drum.ts）で作り、ここでは表面に貼る画像だけを作る。
ロゴや文字は入れない。

画像は実寸で作る（1 枚が表す幅 × 高さは TILES と src/build/materials.ts の SHELL_TILE が同じ値）。
横 = 胴を一周する向き、縦 = 胴の高さの向き。アプリは胴の大きさに合わせて UV を繰り返す（周は整数回でつなぎ目を消す）。
バーストだけは縦が胴の高さ全体（上下の縁へ向かって濃くなる）。
色は塗装色を掛けるので、木目・バースト・パール・スパークルの色の画像は明るさの変化だけ（ほぼ灰色）にする。

  wood:    メイプルの木目（周に沿って流れる細い筋、導管の点、ゆるい杢）。寸法は目分量
  burst:   wood と同じ木目に、上下の縁へ向かって濃くなるぼかし
  sparkle: 透明な塗膜の下の金属片（0.4〜1mm、向きがばらばらで光り方が 1 枚ずつ違う）
  pearl:   パール調のラップ（明暗の層が流れる模様）
  satin:   つや消しのむら（粗さと細かい凹凸）
  gloss:   つや有りの塗膜のゆず肌（クリアの法線）

使い方（リポジトリのルートで）:
  python blender/shells.py -- --export [--render]

GLB のノード名: shell_wood・shell_burst・shell_sparkle・shell_pearl・shell_satin・shell_gloss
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

GLB = os.path.join(S.ROOT, 'public', 'models', 'shell-parts.glb')

# 1 枚が表す実寸（m）: (周の向きの幅, 高さ)。burst の高さは胴の高さ全体（0 で表す）
TILES = {
    'wood': (0.6, 0.3), 'burst': (0.6, 0), 'sparkle': (0.12, 0.06), 'pearl': (0.4, 0.2),
    'satin': (0.2, 0.1), 'gloss': (0.2, 0.1),
}
SIZES = {
    'wood': (2048, 1024), 'burst': (2048, 1024), 'sparkle': (2048, 1024), 'pearl': (2048, 1024),
    'satin': (1024, 512), 'gloss': (512, 256),
}


def grid(k):
    w, h = SIZES[k]
    tw, th = TILES[k]
    return w, h, tw / w, (th or 0.2) / h


def wood_base(rng, w, h, dx):
    """メイプルの木目（明るさ 0..1 前後と高さ）。横 = 周の向き。細かい年輪の線が周に沿って流れ、ゆるくうねる"""
    s = 0.0004 / dx                      # 0.4mm を画素に
    ym = (np.arange(h)[:, None] + 0.5) * dx                      # 縦の実寸（m）
    warp = S.filtered_noise(h, w, 80 * s, rng, aniso=(4.0, 1.0)) # 年輪のうねり（横に長い）
    warp2 = S.filtered_noise(h, w, 12 * s, rng, aniso=(6.0, 1.0))
    # 年輪の間隔は 1.5〜4mm で少しずつ変わる（縦の位置ごとの間隔を積み上げて位相にする）
    gap = 0.0025 * np.exp(0.35 * S.filtered_noise(h, 1, 30, rng)[:, 0])
    phase0 = np.cumsum(dx / gap)[:, None]
    phase = phase0 + (0.004 * warp + 0.0006 * warp2) / 0.0025
    f = phase - np.floor(phase)
    late = np.exp(-((f - 0.5) / 0.09) ** 2)                      # 晩材の細い濃い線
    fine = S.filtered_noise(h, w, 0.8 * s, rng, aniso=(20.0, 1.0))   # 細い筋
    figure = S.filtered_noise(h, w, 50 * s, rng, aniso=(0.4, 1.0))   # 杢（ゆるい明暗）
    pores = np.clip(S.filtered_noise(h, w, 0.6 * s, rng, aniso=(6.0, 1.0)) - 2.4, 0, None)
    lum = 0.80 - 0.10 * late + 0.025 * fine + 0.035 * figure - 0.2 * pores
    hgt = -2e-6 * late + 1.5e-6 * fine - 5e-6 * pores
    return np.clip(lum, 0, 1.2), hgt, figure


def wood(rng):
    w, h, dx, dy = grid('wood')
    lum, hgt, figure = wood_base(rng, w, h, dx)
    col = np.stack([lum, lum * 0.985, lum * 0.96], axis=2)
    rough = 0.42 + 0.06 * figure * 0.3
    nrm = S.height_to_normal(hgt, dx, dy)
    return col, rough, nrm


def burst(rng):
    w, h, dx, dy = grid('burst')
    lum, hgt, figure = wood_base(rng, w, h, 0.6 / w)
    v = (np.arange(h) + 0.5) / h
    edge = np.minimum(v, 1 - v)[:, None]                   # 縁からの距離（0 = 縁、0.5 = 中央）
    dark = np.clip(1 - edge / 0.42, 0, 1) ** 1.15           # 縁へ向かって濃く（縁から胴の高さの 4 割ほどで木目に戻る）
    lum = lum * (1 - 0.95 * dark) + 0.02 * dark
    col = np.stack([lum, lum * 0.97, lum * 0.93], axis=2)
    rough = 0.42 + 0 * lum
    nrm = S.height_to_normal(hgt, 0.6 / w, 0.6 / w)
    return col, rough, nrm


def sparkle(rng):
    w, h, dx, dy = grid('sparkle')
    nx = np.zeros((h, w))
    ny = np.zeros((h, w))
    bright = np.zeros((h, w)) + 0.35
    occ = np.zeros((h, w), bool)
    count = int((TILES['sparkle'][0] * TILES['sparkle'][1]) / (0.0007 ** 2) * 0.9)
    for _ in range(count):
        r = rng.uniform(0.0002, 0.0005) / dx               # 半径（画素）
        cx, cy = rng.uniform(0, w), rng.uniform(0, h)
        tilt = rng.normal(0, 0.35, 2)                       # 片の傾き
        b = rng.uniform(0.3, 1.0)
        a = rng.uniform(0, math.pi)
        ext = int(r) + 2
        xs = (np.arange(int(cx) - ext, int(cx) + ext + 1)) % w
        ys = (np.arange(int(cy) - ext, int(cy) + ext + 1)) % h
        X, Y = np.meshgrid(np.arange(-ext, ext + 1) + (int(cx) - cx), np.arange(-ext, ext + 1) + (int(cy) - cy))
        # 六角形に近い片（回した四角と菱形の重なり）
        u = X * math.cos(a) + Y * math.sin(a)
        v = -X * math.sin(a) + Y * math.cos(a)
        m = (np.abs(u) + np.abs(v) * 0.6 < r) & (np.abs(v) < r * 0.85)
        sub = np.ix_(ys, xs)
        nx[sub] = np.where(m, tilt[0], nx[sub])
        ny[sub] = np.where(m, tilt[1], ny[sub])
        bright[sub] = np.where(m, b, bright[sub])
        occ[sub] |= m
    nz = np.ones_like(nx)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    nrm = np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, nz / l * 0.5 + 0.5], axis=2)
    col = np.repeat(bright[..., None], 3, axis=2)
    rough = np.where(occ, 0.18, 0.45)
    return col, rough, nrm


def pearl(rng):
    w, h, dx, dy = grid('pearl')
    s = 0.001 / dx
    flow = S.filtered_noise(h, w, 25 * s, rng, aniso=(1.0, 1.0))
    yy = (np.arange(h)[:, None] + 6 * s * flow).astype(int) % h
    xx = (np.arange(w)[None, :] + 8 * s * S.filtered_noise(h, w, 40 * s, rng)).astype(int) % w
    layers = S.filtered_noise(h, w, 2.5 * s, rng, aniso=(10.0, 1.0))[yy, xx]   # 横へ流れる細い層
    clouds = S.filtered_noise(h, w, 25 * s, rng, aniso=(3.0, 1.0))
    fleck = np.clip(S.filtered_noise(h, w, 0.8 * s, rng) - 2.0, 0, None)
    lum = 0.78 + 0.06 * layers + 0.05 * clouds + 0.15 * fleck
    col = np.stack([lum, lum, lum * 1.01], axis=2)
    rough = 0.3 - 0.06 * layers * 0.5
    hgt = 2e-6 * layers
    nrm = S.height_to_normal(hgt, dx, dy)
    return col, rough, nrm


def satin(rng):
    w, h, dx, dy = grid('satin')
    m1 = S.filtered_noise(h, w, 40, rng)
    m2 = S.filtered_noise(h, w, 2.0, rng)
    col = np.ones((h, w, 3))
    rough = 0.6 + 0.05 * m1 + 0.03 * m2
    nrm = S.height_to_normal(1.5e-6 * m2 + 3e-6 * m1, dx, dy)
    return col, rough, nrm


def gloss(rng):
    w, h, dx, dy = grid('gloss')
    a = S.filtered_noise(h, w, 9, rng)       # ゆず肌（2〜3mm の波）
    b = S.filtered_noise(h, w, 3, rng)
    col = np.ones((h, w, 3))
    rough = 0.38 + 0 * a
    # 8bit の法線で段々にならないよう 30 倍の高さで保存し、アプリ側の clearcoatNormalScale（0.02）で戻す
    nrm = S.height_to_normal(36e-6 * a + 9e-6 * b, dx, dy)
    return col, rough, nrm


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def make_material(name, col, rough, nrm):
    mr = np.stack([np.ones_like(rough), np.clip(rough, 0, 1), np.zeros_like(rough)], axis=2)
    cimg = S.save_image(f'{name}_col', to_srgb(col), non_color=False)
    mimg = S.save_image(f'{name}_mr', mr)
    nimg = S.save_image(f'{name}_nrm', nrm)
    return S.pbr(name, base_img=cimg, mr_img=mimg, nrm_img=nimg)


def placeholder(name, mat, coll):
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.01)
    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = (lp.vert.co.x / 0.02 + 0.5, lp.vert.co.y / 0.02 + 0.5)
    o = S.mesh_obj(name, bm, coll)
    S.set_mat(o, mat)
    return o


def export_glb(objs):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    kw = dict(filepath=GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=True, export_normals=True, export_tangents=False, export_materials='EXPORT',
              export_image_format='JPEG', export_jpeg_quality=88, export_cameras=False, export_lights=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')


def preview(k, mat, coll, x, color):
    """確認用: 14x6.5 の胴（UV はアプリと同じ繰り返し）に塗装色を掛けて置く"""
    R, D = 0.1778, 0.165
    tw, th = TILES[k]
    rep_u = max(1, round(2 * math.pi * R / tw))
    rep_v = 1 if th == 0 else D / th
    bpy.ops.mesh.primitive_cylinder_add(vertices=192, radius=R, depth=D, location=(x, 0, D / 2), end_fill_type='NOTHING')
    o = bpy.context.active_object
    o.data.uv_layers.new(name='UVMap')
    uvl = o.data.uv_layers.active
    for poly in o.data.polygons:
        for li in poly.loop_indices:
            co = o.data.vertices[o.data.loops[li].vertex_index].co
            a = (math.atan2(co.y, co.x) / (2 * math.pi)) % 1
            uvl.data[li].uv = (a * rep_u, (co.z / D + 0.5) * rep_v)
    m = mat.copy()
    p = m.node_tree.nodes['Principled BSDF']
    link = [l for l in m.node_tree.links if l.to_socket == p.inputs['Base Color']][0]
    mix = m.node_tree.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 1.0
    m.node_tree.links.new(link.from_socket, mix.inputs['A'])
    mix.inputs['B'].default_value = (*color, 1)
    m.node_tree.links.remove(link)
    m.node_tree.links.new(mix.outputs['Result'], p.inputs['Base Color'])
    p.inputs['Coat Weight'].default_value = 0.0 if k == 'satin' else 1.0
    p.inputs['Coat Roughness'].default_value = 0.04
    if k == 'sparkle':
        p.inputs['Metallic'].default_value = 0.8
    for poly in o.data.polygons:
        poly.use_smooth = True
    S.set_mat(o, m)


def main():
    S.reset_scene()
    bpy.context.scene.world = bpy.data.worlds.new('bake')
    work = S.collection('work')
    makers = {'wood': wood, 'burst': burst, 'sparkle': sparkle, 'pearl': pearl, 'satin': satin, 'gloss': gloss}
    mats, objs = {}, []
    for i, (k, fn) in enumerate(makers.items()):
        col, rough, nrm = fn(np.random.default_rng(21 + i))
        mats[k] = make_material(f'shell_{k}', col, rough, nrm)
        objs.append(placeholder(f'shell_{k}', mats[k], work))
        print('made', k)
    if DO_EXPORT:
        export_glb(objs)
    if DO_RENDER:
        for o in objs:
            o.hide_render = True
        S.studio(work)
        colors = {'wood': (0.64, 0.37, 0.14), 'burst': (0.63, 0.25, 0.03), 'sparkle': (0.58, 0.60, 0.64),
                  'pearl': (0.86, 0.83, 0.76), 'satin': (0.07, 0.075, 0.085), 'gloss': (0.21, 0.004, 0.007)}
        for i, k in enumerate(makers):
            preview(k, mats[k], work, (i - 2.5) * 0.4, colors[k])
        S.render('shells', (0.0, -1.9, 0.55), (0.0, 0.0, 0.08), 40, res=(1600, 700), samples=96)
        S.render('shell_close', (-0.62, -0.42, 0.16), (-0.6, 0.0, 0.08), 50, res=(1200, 900), samples=96)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'shells.blend'))


if __name__ == '__main__':
    main()
