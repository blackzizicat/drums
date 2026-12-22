"""
映り込み用の環境マップ（HDRI）を Blender で作る。リハーサルスタジオの部屋を組み、
キットの中心の高さに全天球カメラを置いて Cycles で描画し、public/media/hdri/studio_room.hdr に書き出す。

なぜ: アプリは public/media/manifest.json の HDRI を映り込みに使うが、Poly Haven の HDRI は
この作業環境からは取得できず、無いときは単色の箱とソフトボックスだけの映り込みになる。
レースゲームの車の塗装がリアルに見えるのは、映り込みに部屋や空の細かい形が入るため。
ここで作る部屋は、天井の照明パネル・窓・壁の吸音パネル・機材・床の板目などを持つ。

使い方（リポジトリのルートで）:
  python blender/studio_hdri.py -- [--preview]
  --preview  キットの OBJ（/tmp/drumtest/out/kit.obj があれば）をこの HDRI で描画して確認用に保存

座標: Blender の X = Three.js の X、Blender の -Y = Three.js の +Z（客席側）、Z = 上。
寸法・明るさは目分量（実在のスタジオの計測値ではない）。
"""
import math
import os
import sys

import bpy
from mathutils import Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'public', 'media', 'hdri', 'studio_room.hdr')
os.makedirs(os.path.dirname(OUT), exist_ok=True)

W, Dp, H = 9.0, 11.0, 3.6     # 部屋の幅（X）・奥行き（Y）・高さ
EYE = (0.0, 0.0, 0.9)          # 全天球カメラ（キットの中心あたり）


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, color=(0.5, 0.5, 0.5), rough=0.6, emit=0.0, emit_color=None, metal=0.0, noise=0.0, scale=4.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit > 0:
        b.inputs['Emission Color'].default_value = (*(emit_color or color), 1)
        b.inputs['Emission Strength'].default_value = emit
    if noise > 0:
        # 壁のむら・汚れ（色を少し揺らす）
        tex = nt.nodes.new('ShaderNodeTexNoise')
        tex.inputs['Scale'].default_value = scale
        tex.inputs['Detail'].default_value = 6
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = noise
        mix.inputs['A'].default_value = (*color, 1)
        nt.links.new(tex.outputs['Color'], mix.inputs['B'])
        nt.links.new(mix.outputs['Result'], b.inputs['Base Color'])
    return m


def wood_floor():
    """板目の床（板の幅 14cm、長さ方向のむらと継ぎ目）"""
    m = bpy.data.materials.new('floor')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.32
    coord = nt.nodes.new('ShaderNodeNewGeometry')  # 実寸の位置（板の大きさが床の大きさに引っぱられないよう）
    brick = nt.nodes.new('ShaderNodeTexBrick')
    brick.inputs['Scale'].default_value = 1.0
    brick.inputs['Brick Width'].default_value = 1.2
    brick.inputs['Row Height'].default_value = 0.14
    brick.inputs['Mortar Size'].default_value = 0.002
    brick.inputs['Color1'].default_value = (0.32, 0.18, 0.09, 1)
    brick.inputs['Color2'].default_value = (0.22, 0.12, 0.06, 1)
    brick.inputs['Mortar'].default_value = (0.05, 0.03, 0.02, 1)
    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.inputs['Scale'].default_value = 6
    wave.inputs['Distortion'].default_value = 6
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 0.35
    nt.links.new(coord.outputs['Position'], brick.inputs['Vector'])
    nt.links.new(coord.outputs['Position'], wave.inputs['Vector'])
    nt.links.new(brick.outputs['Color'], mix.inputs['A'])
    nt.links.new(wave.outputs['Color'], mix.inputs['B'])
    nt.links.new(mix.outputs['Result'], b.inputs['Base Color'])
    return m


def box(name, center, size, m):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    o.data.materials.append(m)
    return o


def plane(name, center, size, rot, m):
    bpy.ops.mesh.primitive_plane_add(size=1, location=center, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = (size[0], size[1], 1)
    o.data.materials.append(m)
    return o


def build():
    wall = mat('wall', (0.62, 0.6, 0.56), 0.85, noise=0.12, scale=3)
    ceil = mat('ceiling', (0.06, 0.06, 0.065), 0.8)
    panel_m = mat('acoustic', (0.11, 0.11, 0.12), 0.95, noise=0.2, scale=40)
    dark = mat('equipment', (0.025, 0.025, 0.028), 0.45)
    metal = mat('truss', (0.6, 0.6, 0.62), 0.3, metal=1.0)
    led = mat('led', (1, 1, 1), 0.5, emit=9.0, emit_color=(1.0, 0.96, 0.9))
    soft_w = mat('softbox_warm', (1, 1, 1), 0.5, emit=16.0, emit_color=(1.0, 0.92, 0.82))
    soft_c = mat('softbox_cool', (1, 1, 1), 0.5, emit=12.0, emit_color=(0.86, 0.92, 1.0))
    sky = mat('window', (1, 1, 1), 0.5, emit=6.0, emit_color=(0.8, 0.88, 1.0))
    rug = mat('rug', (0.12, 0.05, 0.045), 1.0, noise=0.3, scale=60)

    # 床・天井・壁
    f = plane('floor', (0, 0, 0), (W, Dp), (0, 0, 0), wood_floor())
    plane('ceiling', (0, 0, H), (W, Dp), (math.pi, 0, 0), ceil)
    plane('wall_back', (0, Dp / 2, H / 2), (W, H), (math.pi / 2, 0, 0), wall)       # キットの後ろ（Three.js の -Z）
    plane('wall_front', (0, -Dp / 2, H / 2), (W, H), (-math.pi / 2, 0, 0), wall)    # 客席側
    plane('wall_left', (-W / 2, 0, H / 2), (Dp, H), (math.pi / 2, 0, math.pi / 2), wall)
    plane('wall_right', (W / 2, 0, H / 2), (Dp, H), (math.pi / 2, 0, -math.pi / 2), wall)
    # 床のラグ（キットの下）
    box('rug', (0, 0.2, 0.004), (2.2, 1.8, 0.008), rug)
    # 後ろの壁の吸音パネル（2 段 × 5 枚）
    for i in range(5):
        for j in range(2):
            box(f'acoustic{i}{j}', (-3.2 + i * 1.6, Dp / 2 - 0.05, 1.1 + j * 1.3), (1.2, 0.08, 1.1), panel_m)
    # 天井の照明パネルと、黒い梁
    for i in range(3):
        for j in range(4):
            box(f'led{i}{j}', (-2.4 + i * 2.4, -3.3 + j * 2.2, H - 0.03), (1.2, 0.6, 0.04), led)
    for j in range(5):
        box(f'beam{j}', (0, -4.4 + j * 2.2, H - 0.15), (W, 0.12, 0.25), dark)
    # 照明のトラス（客席側の上）
    box('truss', (0, -2.6, H - 0.6), (6.0, 0.08, 0.08), metal)
    # 大きなソフトボックス（客席の右前・左前）と、奥のストリップ
    for ang, m, x in ((42, soft_w, 1), (-38, soft_c, -1)):
        a = math.radians(ang)
        p = Vector((math.sin(a) * 3.6, -math.cos(a) * 3.6, 1.8))
        o = plane('softbox', p, (1.4, 2.2), (math.pi / 2, 0, 0), m)
        o.rotation_euler = (math.pi / 2, 0, math.atan2(p.x, -p.y))
        box('stand_pole', (p.x * 1.04, p.y * 1.04, 0.8), (0.04, 0.04, 1.6), dark)
    # 右の壁の窓（外の明るさ）と窓枠
    plane('window', (W / 2 - 0.02, -1.0, 1.9), (4.0, 1.4), (math.pi / 2, 0, -math.pi / 2), sky)
    for k in range(5):
        box(f'mullion{k}', (W / 2 - 0.05, -3.0 + k * 1.0, 1.9), (0.06, 0.06, 1.5), dark)
    box('sill', (W / 2 - 0.08, -1.0, 1.18), (0.16, 4.1, 0.06), wall)
    # 機材（アンプ・スピーカー・ラック・ソファ）。映り込みに細かい形が入る
    box('amp_l', (-2.6, 2.4, 0.45), (0.7, 0.35, 0.9), dark)
    box('amp_r', (2.8, 2.0, 0.6), (0.75, 0.4, 1.2), dark)
    box('monitor', (-1.6, -2.4, 0.35), (0.6, 0.4, 0.3), dark)
    box('rack', (-W / 2 + 0.4, 2.8, 0.7), (0.6, 0.6, 1.4), dark)
    box('sofa', (-W / 2 + 0.6, -2.5, 0.35), (0.9, 2.2, 0.7), mat('sofa', (0.2, 0.17, 0.14), 0.9))
    box('door', (0, -Dp / 2 + 0.03, 1.05), (1.0, 0.04, 2.1), mat('door', (0.35, 0.33, 0.3), 0.5))
    return f


def render_hdri():
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.samples = 40
    scn.cycles.use_denoising = True
    scn.render.resolution_x, scn.render.resolution_y = 2048, 1024
    scn.render.resolution_percentage = 100
    scn.world = bpy.data.worlds.new('w')
    scn.world.color = (0, 0, 0)
    cam = bpy.data.cameras.new('pano')
    cam.type = 'PANO'
    try:
        cam.panorama_type = 'EQUIRECTANGULAR'
    except AttributeError:
        cam.cycles.panorama_type = 'EQUIRECTANGULAR'
    o = bpy.data.objects.new('pano', cam)
    bpy.context.collection.objects.link(o)
    o.location = EYE
    # 画像の中央 = Blender の +X（= Three.js の +X。Three.js の正距円筒の u = 0.5 も +X）
    o.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
    scn.camera = o
    scn.render.image_settings.file_format = 'HDR'
    scn.view_settings.view_transform = 'Standard'
    scn.render.filepath = OUT
    bpy.ops.render.render(write_still=True)
    print('wrote', OUT, os.path.getsize(OUT) // 1024, 'KiB')


def main():
    reset()
    build()
    render_hdri()


if __name__ == '__main__':
    main()
