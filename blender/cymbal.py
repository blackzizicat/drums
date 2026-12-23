"""
シンバルの表面（レイジングの溝・ハンマー痕・色と粗さのむら）を Blender で作り、GLB に書き出す。
シンバルの形は大きさと種類で変わるのでアプリのコード（src/build/cymbal.ts）で回転体として作り、
ここではその表面に貼るテクスチャだけを作る。ロゴや文字は入れない。

テクスチャは極座標で作る: 横 = 周の角度（0〜360°、左右がつながる）、縦 = 中心からの距離（画像の上端 = 中心、下端 = 縁）。
アプリでは UV を u = 角度、v = 半径 / 縁の半径 にして貼る。

法線マップの向き: 画像の右 = +u（角度が増える向き）、緑 = 画像の下向き（+v、半径が増える向き）。
Three.js で flipY を使わずに読み込み、normalScale = (1, 1) で使う。

使い方（リポジトリのルートで）:
  blender -b --factory-startup --python blender/cymbal.py -- [--render] [--export] [--quick]
  （Python の bpy パッケージでも動く: python blender/cymbal.py -- --export）

GLB のノード名: cymbal_standard・cymbal_brilliant・cymbal_dry（小さな板。素材に色・法線・粗さのテクスチャが付く）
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

GLB = os.path.join(S.ROOT, 'public', 'models', 'cymbal-parts.glb')

W, HR = 2048, 1024        # 横（周）、縦（半径）の画素数
R_REF = 0.2286            # 寸法の基準にする 18 インチの半径（ほかの大きさでは比例して伸び縮みする）
BELL = 0.28               # カップの半径 / 縁の半径（cymbal.ts の各種類の平均。MEINL の 18" の公式写真でカップの直径は全体の約 0.26）
PITCH = 0.0009            # レイジングの溝の間隔（m）
NORMAL_GAIN = 4.0         # 法線マップの傾きを何倍にして保存するか（JPEG の 8 ビットで細かい傾きが潰れないように。アプリは normalScale = 1 / NORMAL_GAIN）

rows = (np.arange(HR) + 0.5) / HR                  # 0（中心）〜 1（縁）
cols = np.arange(W) / W
RR = rows[:, None] * R_REF + np.zeros((1, W))      # 各画素の半径（m）
TH = np.zeros((HR, 1)) + cols[None, :] * math.tau  # 各画素の角度


def smooth_1d(n, corr_px, rng):
    """長さ n の 1 次元のなめらかな雑音（平均 0・標準偏差 1）"""
    x = rng.standard_normal(n + 6 * corr_px)
    k = np.exp(-0.5 * (np.arange(-3 * corr_px, 3 * corr_px + 1) / corr_px) ** 2)
    y = np.convolve(x, k / k.sum(), mode='valid')[:n]
    return (y - y.mean()) / (y.std() + 1e-9)


def lathing(rng, depth):
    """らせん状のレイジングの溝。溝の深さは帯ごとに変わり、同心の明暗の帯になる"""
    band = 0.55 + 0.45 * smooth_1d(HR, 9, rng) + 0.25 * smooth_1d(HR, 2, rng)
    band = np.clip(band, 0.1, 1.6)[:, None]
    phase = math.tau * (RR / PITCH + TH / math.tau)  # 1 周で 1 ピッチ進むので左右がつながる
    # 溝の断面: 山は丸く、谷は細い（バイトの跡）
    s = np.sin(phase)
    groove = -np.abs(s) ** 0.6
    # 中心付近は溝が見えないほど細かくなるので弱める
    fade = np.clip((RR - 0.006) / 0.01, 0, 1)
    return groove * depth * band * fade, band


def hammer(rng, h, r0, r1, rho, depth, spacing=1.7, jitter=0.35, rows_jitter=0.3):
    """同心の列に並んだハンマー痕を h に足す（凹み）。rho = 痕の半径の範囲（m）、depth = 深さの範囲（m）"""
    dy = R_REF / HR
    dimples = np.zeros_like(h)
    r = r0
    while r < r1:
        rm = rng.uniform(*rho)
        n = max(6, int(math.tau * r / (rm * spacing)))
        off = rng.uniform(0, math.tau)
        for i in range(n):
            th = off + math.tau * (i + rng.uniform(-jitter, jitter)) / n
            rc = r + rng.uniform(-rows_jitter, rows_jitter) * rm
            rad = rng.uniform(*rho)
            d = rng.uniform(*depth)
            ecc = rng.uniform(0.75, 1.0)
            ang = rng.uniform(0, math.pi)
            # 画素の範囲
            ry0 = max(0, int((rc - rad) / dy) - 1)
            ry1 = min(HR, int((rc + rad) / dy) + 2)
            if ry1 <= ry0:
                continue
            rr = (np.arange(ry0, ry1) + 0.5) * dy
            span = rad / max(rc - rad, 0.004)  # 角度の半幅
            if span > math.pi:
                cx = np.arange(W)
            else:
                c0 = int((th - span) / math.tau * W) - 1
                c1 = int((th + span) / math.tau * W) + 2
                cx = np.arange(c0, c1)
            tt = cx / W * math.tau
            # 痕の中心から見た接線方向・半径方向の距離（m）
            dt = (np.angle(np.exp(1j * (tt[None, :] - th)))) * rr[:, None]
            dr = rr[:, None] - rc + np.zeros_like(dt)
            ca, sa = math.cos(ang), math.sin(ang)
            u = (dt * ca + dr * sa) / rad
            v = (-dt * sa + dr * ca) / (rad * ecc)
            q = u * u + v * v
            bowl = np.where(q < 1, (1 - q) ** 2, 0.0) * d
            dimples[ry0:ry1, cx % W] -= bowl
        r += rm * spacing * rng.uniform(0.85, 1.05)
    return h + dimples, dimples


def normal_map(h):
    """高さ(m) → 法線（右 = +u、緑 = 画像の下 = +v）。画像の上端 = 行 0"""
    dx = np.maximum(RR, 0.004) * math.tau / W
    dy = R_REF / HR
    gx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) / (2 * dx)
    gy = np.gradient(h, axis=0) / dy
    nx, ny, nz = -gx * NORMAL_GAIN, -gy * NORMAL_GAIN, np.ones_like(h)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l, ny / l, nz / l], axis=2) * 0.5 + 0.5


def edge_zone():
    """縁の丸み（最後の 1.5%）: 粗さを上げて光る点を抑える"""
    return np.clip((RR / R_REF - 0.975) / 0.02, 0, 1)


def make_maps():
    """仕上げごとの (色, 法線, 粗さ) の配列。standard と brilliant は同じ法線"""
    rng = np.random.default_rng(1203)
    bell = BELL * R_REF
    # レイジング + ハンマー痕（standard・brilliant）
    h, band = lathing(rng, 6e-6)
    # ハンマー痕は公式写真で光の帯の中にはっきり見える深さ（以前の 2.5 倍）
    h, dim = hammer(rng, h, bell + 0.004, R_REF * 0.975, (0.0030, 0.0048), (90e-6, 180e-6))
    h, dimb = hammer(rng, h, 0.014, bell - 0.002, (0.0016, 0.0024), (30e-6, 60e-6))
    dim = dim + dimb
    nor_lathed = normal_map(h)
    dn = np.clip(-dim / 150e-6, 0, 1)  # 痕の深さ 0〜1
    ez = edge_zone()
    bandv = (band - band.mean()) * np.ones((1, W))
    out = {}
    col = 0.93 + 0.035 * bandv - 0.05 * dn
    # 写真では映り込みがはっきり見えるので、粗さは低め（以前は 0.30 でぼやけていた）
    rough = 0.17 + 0.04 * bandv + 0.04 * dn
    out['standard'] = (col, nor_lathed, rough * (1 - ez) + 0.36 * ez)
    col = 0.975 + 0.015 * bandv - 0.025 * dn
    rough = 0.05 + 0.015 * bandv + 0.015 * dn
    out['brilliant'] = (col, nor_lathed, rough * (1 - ez) + 0.22 * ez)
    # ドライ: 削らない地肌に、深く細かいハンマー痕と焼けのむら
    rng = np.random.default_rng(1207)
    h = np.zeros((HR, W))
    h, dim = hammer(rng, h, bell + 0.003, R_REF * 0.975, (0.0022, 0.0040), (120e-6, 220e-6), spacing=1.45)
    h, dimb = hammer(rng, h, 0.012, bell - 0.002, (0.0014, 0.0022), (50e-6, 90e-6), spacing=1.5)
    dim = dim + dimb
    grain = S.filtered_noise(HR, W, 1.2, rng, aniso=(1.0, 1.0))
    h = h + grain * 1.5e-6
    nor_dry = normal_map(h)
    dn = np.clip(-dim / 200e-6, 0, 1)
    patina = S.filtered_noise(HR, W, 14, rng, aniso=(5.0, 1.0))  # 周方向に長い焼けのむら
    spots = np.clip(S.filtered_noise(HR, W, 5, rng), 0, None)
    col = 0.62 + 0.08 * patina - 0.12 * dn - 0.10 * spots
    rough = 0.56 + 0.07 * patina + 0.08 * spots - 0.05 * dn
    out['dry'] = (col, nor_dry, rough)
    return out


def to_blender(arr):
    """画像の上端を行 0 にした配列 → Blender の画素の並び（下端が行 0）"""
    a = arr if arr.ndim == 3 else np.repeat(arr[:, :, None], 3, axis=2)
    return a[::-1]


def make_material(finish, col, nor, rough, images):
    if 'nor_' + str(id(nor)) not in images:
        images['nor_' + str(id(nor))] = S.save_image(f'cymbal_nor_{finish}', to_blender(nor), non_color=True)
    nimg = images['nor_' + str(id(nor))]
    cimg = S.save_image(f'cymbal_col_{finish}', to_blender(np.clip(col, 0, 1)), non_color=False)
    rimg = S.save_image(f'cymbal_rough_{finish}', to_blender(np.clip(rough, 0, 1)), non_color=True)
    m = bpy.data.materials.new(f'cy_{finish}')
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Metallic'].default_value = 1.0
    for img, sock in ((cimg, 'Base Color'), (rimg, 'Roughness')):
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = img
        if sock == 'Roughness':
            sep = nt.nodes.new('ShaderNodeSeparateColor')
            nt.links.new(t.outputs['Color'], sep.inputs['Color'])
            nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        else:
            nt.links.new(t.outputs['Color'], bsdf.inputs[sock])
    t = nt.nodes.new('ShaderNodeTexImage')
    t.image = nimg
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = 1.0 / NORMAL_GAIN
    nt.links.new(t.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    return m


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
              export_image_format='JPEG', export_jpeg_quality=90, export_cameras=False, export_lights=False)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print('exported', GLB, os.path.getsize(GLB) // 1024, 'KiB')


# ───────────────────────── 確認用の描画 ─────────────────────────

def cymbal_mesh(name, R, coll, bell=0.22, bow=0.085, seg=256):
    """cymbal.ts と同じ断面の回転体。UV は u = 角度、v = 半径 / R（Blender では上下が逆なので 1 - v）"""
    rb = R * bell
    hb = rb * 0.42
    prof = []
    for i in range(13):
        t = i / 12
        prof.append((0.005 + (rb - 0.005) * t, -hb * (1 - math.cos(t * math.pi / 2))))
    for i in range(1, 41):
        s = i / 40
        prof.append((rb + (R - rb) * s, -hb - R * bow * (0.55 * s + 0.45 * s * s)))
    thick = lambda x: 0.0013 * (1.9 - 1.35 * min(1, max(0, (x - 0.005) / (R - 0.005))))  # noqa: E731
    under = [(x, z - thick(x)) for x, z in reversed(prof)]
    pts = prof + [(R + 0.0003, prof[-1][1] - 0.0004)] + under
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    ring = []
    for s in range(seg + 1):
        a = s / seg * math.tau
        ring.append([bm.verts.new((x * math.cos(a), x * math.sin(a), z)) for x, z in pts])
    for s in range(seg):
        for j in range(len(pts) - 1):
            vs = (ring[s][j], ring[s + 1][j], ring[s + 1][j + 1], ring[s][j + 1])
            try:
                f = bm.faces.new(vs)
            except ValueError:
                continue
            for lp, (ss, jj) in zip(f.loops, ((s, j), (s + 1, j), (s + 1, j + 1), (s, j + 1))):
                lp[uvl].uv = (ss / seg, 1 - min(1.0, pts[jj][0] / R))
    bm.normal_update()
    o = S.mesh_obj(name, bm, coll)
    S.smooth(o)
    return o


def preview_material(finish, col, nor, rough):
    """確認用（Blender は法線マップの緑が上向きなので反転し、色は真鍮色を掛ける）"""
    n = nor.copy()
    n[:, :, 1] = 1 - n[:, :, 1]
    m = make_material(finish + '_pv', col, n, rough, {})
    bsdf = m.node_tree.nodes['Principled BSDF']
    mix = m.node_tree.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 1.0
    link = [l for l in m.node_tree.links if l.to_socket == bsdf.inputs['Base Color']][0]
    src = link.from_socket
    m.node_tree.links.remove(link)
    m.node_tree.links.new(src, mix.inputs['A'])
    tint = {'standard': (0.76, 0.50, 0.15, 1), 'brilliant': (0.90, 0.58, 0.13, 1), 'dry': (0.36, 0.25, 0.12, 1)}[finish]
    mix.inputs['B'].default_value = tint
    m.node_tree.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    return m


def main():
    S.reset_scene()
    bpy.context.scene.world = bpy.data.worlds.new('bake')
    work = S.collection('work')
    maps = make_maps()
    images = {}
    objs = []
    for finish, (col, nor, rough) in maps.items():
        objs.append(placeholder(f'cymbal_{finish}', make_material(finish, col, nor, rough, images), work))
    if DO_EXPORT:
        export_glb(objs)
    if DO_RENDER:
        for o in objs:
            o.hide_render = True
        S.studio(work)
        layout = {'standard': (-0.27, 0.0, 0.0, 0.2286), 'brilliant': (0.27, 0.05, 0.02, 0.2286), 'dry': (0.0, 0.42, 0.06, 0.254)}
        for finish, (x, y, z, R) in layout.items():
            o = cymbal_mesh(f'pv_{finish}', R, work)
            o.location = (x, y, z + 0.1)
            o.rotation_euler = (math.radians(8), math.radians(-6 if x < 0 else 6), 0)
            S.set_mat(o, preview_material(finish, *maps[finish]))
        floor = bpy.data.objects['floor']
        floor.location.z = -0.35 + S.D + 0.0105
        S.render('cymbals', (0.05, -0.95, 0.75), (0.0, 0.12, 0.05), 40, res=(1400, 1000), samples=128)
        S.render('cymbal_close', (-0.10, -0.42, 0.36), (-0.24, 0.0, 0.06), 50, res=(1200, 900), samples=128)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(S.BUILD, 'cymbal.blend'))


if __name__ == '__main__':
    main()
