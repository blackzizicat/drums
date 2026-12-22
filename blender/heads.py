"""
ドラムヘッドの表面（コーテッド・クリア・ブラック・カーフ風）の画像を Blender で作り、GLB に書き出す。
ヘッドの形は大きさで変わるのでアプリのコード（src/build/drum.ts の film と HEAD_COLLAR）で作り、
ここでは表面に貼る画像（色・粗さ・法線）だけを作る。ロゴや文字は入れない。

画像 1 枚 = ヘッドの全面（直径 2R の正方形）。アプリの UV は u = x / 2R + 0.5、v = y / 2R + 0.5（CircleGeometry と同じ）。
寸法は 14" を基準に作り、ほかの大きさでは比例して伸び縮みする。円の外（フープの内側へ落ちるカラー）は縁と同じ色で埋める。

  コーテッド: 白いザラ塗り（細かい粒と吹き付けのむら）、中央付近にスティックの跡（塗りが薄く灰色っぽく、少しつるっとする）
  クリア:     透明なフィルム（ゆるいうねり）、中央付近に細かい擦り傷（そこだけ曇る）
  ブラック:   つや消し寄りの黒、擦った所が少し明るくつやが出る
  カーフ風:   黄土色のまだら、繊維の向きがばらばらな細かい凹凸

使い方（リポジトリのルートで）:
  python blender/heads.py -- --export [--render]

GLB のノード名: head_coated・head_clear・head_black・head_calf（小さな板。素材に色・メタリック/ラフネス・法線の画像が付く）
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

GLB = os.path.join(S.ROOT, 'public', 'models', 'head-parts.glb')

N = 2048
R = 0.1778                     # 14" の半径
TEX = 2 * R / N                # 1 画素の実寸（m）
Y, X = (np.mgrid[0:N, 0:N] + 0.5) * TEX - R
RR = np.sqrt(X * X + Y * Y)
INSIDE = RR <= R - 0.0042      # フィルムの平らな所（その外はエッジで折れる）
EDGE = np.clip((RR - (R - 0.016)) / 0.012, 0, 1)


WORN = True   # False のときは叩かれた跡のない新品（裏ヘッド・バスドラムの表）


def wear_zone(cx=0.0, cy=-0.012, s=0.055):
    """よく叩かれる所（中央より少し奏者側）"""
    if not WORN:
        return np.zeros((N, N))
    return np.exp(-(((X - cx) ** 2 + (Y - cy) ** 2) / s ** 2))


def stamp_marks(rng, count, sigma, size, elong, center=(0.0, -0.012)):
    """スティックの跡を 1 つずつ押す。返り値: 跡の強さ（0..1 の重ね合わせ）"""
    out = np.zeros((N, N))
    if not WORN:
        return out
    for _ in range(count):
        cx = center[0] + rng.normal(0, sigma)
        cy = center[1] + rng.normal(0, sigma * 0.85)
        if math.hypot(cx, cy) > R - 0.02:
            continue
        a = rng.uniform(0, math.pi)
        r0 = rng.uniform(*size)
        r1 = r0 * rng.uniform(*elong)
        ext = int(r1 / TEX) + 3
        ix, iy = int((cx + R) / TEX), int((cy + R) / TEX)
        x0, x1, y0, y1 = max(ix - ext, 0), min(ix + ext, N), max(iy - ext, 0), min(iy + ext, N)
        px, py = X[y0:y1, x0:x1] - cx, Y[y0:y1, x0:x1] - cy
        u = (px * math.cos(a) + py * math.sin(a)) / r1
        v = (-px * math.sin(a) + py * math.cos(a)) / r0
        d = u * u + v * v
        out[y0:y1, x0:x1] += np.clip(1 - d, 0, 1) ** 1.5 * rng.uniform(0.4, 1.0)
    return np.clip(out, 0, 1.5)


def fill_outside(arr, value):
    a = arr.copy()
    a[~INSIDE] = value
    return a


def coated(rng):
    st1 = S.filtered_noise(N, N, 0.9, rng)      # 塗りの粒（0.2〜0.3mm）
    st2 = S.filtered_noise(N, N, 2.4, rng)
    peel = S.filtered_noise(N, N, 7, rng)       # 吹き付けのゆず肌
    mottle = S.filtered_noise(N, N, 70, rng)    # 塗りむら
    wz = wear_zone()
    marks = stamp_marks(rng, 2200, 0.034, (0.0007, 0.0017), (1.0, 2.4))
    thin = np.clip(0.55 * wz + 0.5 * marks, 0, 1)   # 塗りが薄くなった度合い
    hgt = (32e-6 * st1 + 18e-6 * st2 + 6e-6 * peel) * (1 - 0.55 * thin) - 10e-6 * np.clip(marks, 0, 1)
    nrm = S.height_to_normal(hgt, TEX, TEX)
    base = np.array([0.80, 0.79, 0.75])
    col = base * (1 + 0.025 * mottle[..., None] + 0.015 * st2[..., None])
    grey = np.array([0.47, 0.47, 0.49])   # スティックの跡（塗りが削れて下のフィルムと汚れが見える）
    k = np.clip(0.16 * wz + 0.55 * np.clip(marks, 0, 1), 0, 0.62)[..., None]
    col = col * (1 - k) + grey * k
    col = col * (1 - 0.06 * EDGE[..., None] * np.array([0.6, 0.8, 1.6]))   # 縁はわずかに黄ばむ
    col = np.where(INSIDE[..., None], col, base * np.array([0.97, 0.96, 0.92]))
    rough = 0.82 + 0.04 * mottle + 0.03 * st1 - 0.12 * wz - 0.22 * np.clip(marks, 0, 1)
    rough = fill_outside(rough, 0.8)
    return col, rough, nrm


def clear(rng):
    wave = S.filtered_noise(N, N, 90, rng)      # フィルムのゆるいうねり
    wave2 = S.filtered_noise(N, N, 26, rng)
    wz = wear_zone(s=0.06)
    scuff = stamp_marks(rng, 2200, 0.035, (0.00025, 0.0005), (3.0, 9.0))   # 細長い擦り傷
    dents = stamp_marks(rng, 500, 0.03, (0.0008, 0.0015), (1.0, 1.6))      # 打痕（少しくぼむ）
    hgt = 14e-6 * wave + 3e-6 * wave2 - 6e-6 * np.clip(dents, 0, 1) - 1.5e-6 * np.clip(scuff, 0, 1)
    nrm = S.height_to_normal(hgt, TEX, TEX)
    m = np.clip(0.7 * scuff + 0.5 * dents, 0, 1)
    col = np.ones((N, N, 3)) * (1 - 0.10 * m[..., None])
    rough = 0.05 + 0.05 * wz + 0.32 * m
    rough = fill_outside(np.clip(rough, 0, 1), 0.12)
    return col, rough, nrm


def black(rng):
    grain = S.filtered_noise(N, N, 1.1, rng)
    peel = S.filtered_noise(N, N, 9, rng)
    mottle = S.filtered_noise(N, N, 60, rng)
    wz = wear_zone()
    marks = stamp_marks(rng, 1200, 0.032, (0.0007, 0.0015), (1.0, 2.5))
    m = np.clip(marks, 0, 1)
    hgt = 7e-6 * grain + 4e-6 * peel - 4e-6 * m
    nrm = S.height_to_normal(hgt, TEX, TEX)
    v = 0.035 + 0.004 * mottle + 0.03 * m + 0.008 * wz     # 擦った所は少し明るい
    col = np.repeat(v[..., None], 3, axis=2)
    rough = 0.46 + 0.04 * mottle - 0.16 * m - 0.06 * wz
    rough = fill_outside(np.clip(rough, 0, 1), 0.42)
    col = np.where(INSIDE[..., None], col, 0.035)
    return col, rough, nrm


def calf(rng):
    f1 = S.filtered_noise(N, N, 1.6, rng, aniso=(3.5, 1.0))   # 繊維（向きのちがう 3 層）
    f2 = S.filtered_noise(N, N, 1.6, rng, aniso=(1.0, 3.5))
    f3 = S.filtered_noise(N, N, 1.1, rng)
    blot = S.filtered_noise(N, N, 45, rng)                    # まだら
    blot2 = S.filtered_noise(N, N, 14, rng)
    spots = np.clip(S.filtered_noise(N, N, 5, rng) - 1.4, 0, None)
    wz = wear_zone()
    hgt = 22e-6 * (0.6 * f1 + 0.6 * f2 + 0.5 * f3) + 5e-6 * blot2
    nrm = S.height_to_normal(hgt, TEX, TEX)
    base = np.array([0.80, 0.66, 0.45])
    col = base * (1 + 0.09 * blot[..., None] + 0.04 * blot2[..., None] + 0.03 * f3[..., None])
    col = col * (1 - 0.25 * spots[..., None]) * (1 - 0.08 * wz[..., None])
    col = np.where(INSIDE[..., None], col, base * 0.92)
    rough = fill_outside(np.clip(0.74 + 0.05 * blot2 - 0.1 * wz, 0, 1), 0.75)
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


def head_disc(name, coll, mat):
    """確認用: 平らなフィルム（UV は画像全面）＋ 外周の簡単なフープ"""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    seg, rings = 192, 24
    center = bm.verts.new((0, 0, 0))
    grid = [[bm.verts.new((R * j / rings * math.cos(s / seg * math.tau), R * j / rings * math.sin(s / seg * math.tau), 0))
             for s in range(seg)] for j in range(1, rings + 1)]
    uv = lambda v: (v.co.x / (2 * R) + 0.5, v.co.y / (2 * R) + 0.5)  # noqa: E731
    faces = [(center, grid[0][s], grid[0][(s + 1) % seg]) for s in range(seg)]
    for j in range(rings - 1):
        faces += [(grid[j][s], grid[j + 1][s], grid[j + 1][(s + 1) % seg], grid[j][(s + 1) % seg]) for s in range(seg)]
    for vs in faces:
        f = bm.faces.new(vs)
        for lp in f.loops:
            lp[uvl].uv = uv(lp.vert)
    o = S.mesh_obj(name, bm, coll)
    S.set_mat(o, mat)
    bpy.ops.mesh.primitive_torus_add(major_radius=R + 0.004, minor_radius=0.004, location=(0, 0, 0.002))
    t = bpy.context.active_object
    t.parent = o
    S.set_mat(t, S.pbr('hoopX', S.CHROME, metal=1, rough=0.1))
    return o


def main():
    S.reset_scene()
    bpy.context.scene.world = bpy.data.worlds.new('bake')
    work = S.collection('work')
    global WORN
    makers = {'coated': coated, 'clear': clear, 'black': black, 'calf': calf,
              # 叩かれない側（裏ヘッド・バスドラムの表）: 跡のない新品。アプリの画面でバスドラムの表に
              # スティックの跡のまだらが見えて不自然だった
              'coated_reso': coated, 'clear_reso': clear, 'black_reso': black}
    mats, objs = {}, []
    for i, (k, fn) in enumerate(makers.items()):
        WORN = not k.endswith('_reso')
        col, rough, nrm = fn(np.random.default_rng(11 + i))
        mats[k] = make_material(f'head_{k}', col, rough, nrm)
        objs.append(placeholder(f'head_{k}', mats[k], work))
    if DO_EXPORT:
        export_glb(objs)
    if DO_RENDER:
        for o in objs:
            o.hide_render = True
        S.studio(work)
        pos = {'coated': (-0.2, 0.2), 'clear': (0.2, 0.2), 'black': (-0.2, -0.2), 'calf': (0.2, -0.2)}
        for k, (x, y) in pos.items():
            d = head_disc(f'pv_{k}', work, mats[k])
            d.location = (x, y, 0.12)
        S.render('heads', (0.0, -0.95, 0.85), (0.0, 0.0, 0.1), 40, res=(1400, 1000), samples=96)
        S.render('head_close', (-0.12, -0.12, 0.30), (-0.2, 0.18, 0.12), 50, res=(1200, 900), samples=96)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'heads.blend'))


if __name__ == '__main__':
    main()
