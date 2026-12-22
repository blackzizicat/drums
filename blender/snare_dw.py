"""
スネア 14x5.5（DW Collector's を手本）の部品を Blender で作り、
細かい凹凸を軽い形へ焼き込んで PBR テクスチャを作り、GLB に書き出す。

使い方（リポジトリのルートで）:
  blender -b --factory-startup --python blender/snare_dw.py -- [--render] [--export] [--quick]

  --render  組み立てたスネアを Cycles で描画し blender/renders/ に保存（見た目の確認用）
  --export  部品を public/models/snare-parts.glb に書き出す
  --quick   描画のサンプル数を減らす

座標: Blender は Z が上。glTF（Three.js）では Y が上になる。
  - 胴に付く部品は「原点 = 胴の表面、+X = 外向き、Z = 胴の軸」で作る。
    Three.js 側の ringM(angle, radius, y) でそのまま置ける。
  - Three.js の ringM の角度 a は、Blender では +X から Z 軸まわりに反時計回りの角度 a。

部品（GLB のノード名）:
  lug           タレットラグ（鋳物。高ポリから法線・AO を焼き込み）
  lug_gasket    ラグの下の黒いガスケット
  bolt          M5 テンションボルトの四角頭（原点 = ワッシャーの座面、-Z へ伸びる）
  washer        ワッシャー（原点 = 座面）
  strainer      MAG スロウオフ（原点 = スナッピーのひもを留める点）
  buttplate     5 段階のバットプレート（原点 = ひもを留める点）
  snare_plate   スナッピーの端板（原点 = 中心、線材は -X 側から来る）
  hoop14_batter 14" トリプルフランジ・フープ 打面側（原点 = ヘッド面、+Z が胴側…ではなく外側。下記）
  hoop14_snare  同 スナッピー側（スネアゲート付き）
  thread_sample / coil_sample / head_sample  素材だけを運ぶ小さな見本
"""
import bpy
import bmesh
import math
import os
import sys
import numpy as np
from mathutils import Matrix, Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--render' in ARGS
DO_EXPORT = '--export' in ARGS
QUICK = '--quick' in ARGS

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
BUILD = os.path.join(ROOT, 'blender', 'build')
RENDERS = os.path.join(ROOT, 'blender', 'renders')
GLB = os.path.join(ROOT, 'public', 'models', 'snare-parts.glb')
for d in (BUILD, RENDERS, os.path.dirname(GLB)):
    os.makedirs(d, exist_ok=True)

INCH = 0.0254
DIAM, DEPTH = 14, 5.5
R = DIAM * INCH / 2          # ヘッド（フープ）の半径
D = DEPTH * INCH             # 胴の深さ
RS = R - 0.003               # 胴の外半径
N_LUGS = 10
ROD_X = 0.0135               # 胴の表面からテンションボルトの軸まで（= R + 0.0105）
HOOP_T = 0.0023              # フープの板厚
FLANGE_TOP = -0.0185 + HOOP_T  # ヘッド面から見た、下フランジの上面（ワッシャーの座面）
LUG_H = 0.048
THREAD_PITCH = 0.0008        # M5 並目
COIL_PITCH = 0.0003          # スナッピーの線径（密着巻き）
COIL_R = 0.0007
STRAP_Z = -0.003             # ヘッド面から見た、スナッピーのひもの高さ（外側が負）
CLAMP_Z = 0.030              # 胴の下端から、ストレイナー・バットプレートのひもの出口までの高さ
ST_STRAP_X, BP_STRAP_X = 0.031, 0.0215  # 胴の表面から、留め具を出たひもまで


# ───────────────────────── 基本 ─────────────────────────

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    scn.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == kind
                scn.cycles.device = 'GPU'
                print('Cycles device:', kind)
                break
        except TypeError:
            continue


def link(obj, coll=None):
    (coll or bpy.context.scene.collection).objects.link(obj)
    return obj


def collection(name):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(c)
    return c


def mesh_obj(name, bm, coll=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me), coll)


def select_only(*objs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


def apply_mods(obj):
    select_only(obj)
    for m in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def join(objs, name):
    objs = [o for o in objs if o]
    select_only(*objs, active=objs[0])
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = o.data.name = name
    return o


def smooth(obj, sharp_deg=None):
    for p in obj.data.polygons:
        p.use_smooth = True
    if sharp_deg is not None:
        obj.data.set_sharp_from_angle(angle=math.radians(sharp_deg))


def round_corners(pts, r, n=4):
    """閉じた折れ線の各角を 2 次ベジェで丸める（末尾は先頭と同じ点）"""
    m = len(pts) - 1
    out = []
    for i in range(m):
        p = Vector(pts[i]); a = Vector(pts[(i - 1) % m]); b = Vector(pts[(i + 1) % m])
        ra = min(r, (a - p).length / 2.2); rb = min(r, (b - p).length / 2.2)
        A = p + (a - p).normalized() * ra
        B = p + (b - p).normalized() * rb
        for k in range(n + 1):
            t = k / n
            q = A * (1 - t) ** 2 + p * 2 * (1 - t) * t + B * t * t
            out.append((q.x, q.y))
    return out


def lathe(name, profile, seg=96, closed=False, center=(0.0, 0.0), coll=None, uv_u=1.0):
    """断面 [(半径, 高さ)] を Z 軸（center を通る）まわりに回す。UV: u = 周方向、v = 断面に沿った実長(m)"""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    np_ = len(profile)
    acc = [0.0]
    for i in range(1, np_):
        acc.append(acc[-1] + math.dist(profile[i], profile[i - 1]))
    if closed:
        acc.append(acc[-1] + math.dist(profile[0], profile[-1]))
    rows = []
    for s in range(seg):
        a = s / seg * math.tau
        rows.append([bm.verts.new((center[0] + r * math.cos(a), center[1] + r * math.sin(a), z)) for r, z in profile])
    count = np_ if closed else np_ - 1
    for s in range(seg):
        r0, r1 = rows[s], rows[(s + 1) % seg]
        for j in range(count):
            j1 = (j + 1) % np_
            try:
                f = bm.faces.new((r0[j], r1[j], r1[j1], r0[j1]))
            except ValueError:
                continue
            u0, u1 = s / seg * uv_u, (s + 1) / seg * uv_u
            v0, v1 = acc[j], acc[j + 1]
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uvl].uv = uv
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
    bm.normal_update()
    o = mesh_obj(name, bm, coll)
    # 外向きに揃える
    select_only(o)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    return o


def box(name, center, size, bevel=0.0, seg=3, coll=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    o = mesh_obj(name, bm, coll)
    if bevel > 0:
        m = o.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = seg
        m.limit_method = 'NONE'
        apply_mods(o)
    return o


def cylinder(name, center, radius, depth, axis='Z', seg=32, coll=None, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=radius, radius2=radius, depth=depth)
    rot = {'Z': Matrix(), 'X': Matrix.Rotation(math.pi / 2, 4, 'Y'), 'Y': Matrix.Rotation(math.pi / 2, 4, 'X')}[axis]
    bmesh.ops.transform(bm, matrix=Matrix.Translation(center) @ rot, verts=bm.verts)
    o = mesh_obj(name, bm, coll)
    if bevel > 0:
        m = o.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = 3
        m.limit_method = 'ANGLE'
        apply_mods(o)
    return o


def star_prism(name, center, r_out, r_in, teeth, depth, coll=None):
    """ローレット（滑り止めの刻み）付きの円柱。軸は Z"""
    bm = bmesh.new()
    n = teeth * 2
    ring = []
    for i in range(n):
        a = i / n * math.tau
        r = r_out if i % 2 == 0 else r_in
        ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), -depth / 2)))
    f = bm.faces.new(ring)
    ext = bmesh.ops.extrude_face_region(bm, geom=[f])
    top = [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(0, 0, depth), verts=top)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    return mesh_obj(name, bm, coll)


def boolean(target, cutter, op='DIFFERENCE'):
    m = target.modifiers.new('bool', 'BOOLEAN')
    m.operation = op
    m.object = cutter
    m.solver = 'EXACT'
    apply_mods(target)
    bpy.data.objects.remove(cutter, do_unlink=True)
    return target


def remesh(obj, voxel, smooth_iter=4):
    """部品を 1 つの鋳物に溶かし合わせ、角に小さな丸みをつける（高ポリ）"""
    m = obj.modifiers.new('remesh', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = voxel
    m.adaptivity = 0
    s = obj.modifiers.new('smooth', 'SMOOTH')
    s.factor = 0.6
    s.iterations = smooth_iter
    apply_mods(obj)
    smooth(obj)
    return obj


def decimated_copy(obj, faces, name):
    c = obj.copy()
    c.data = obj.data.copy()
    c.name = c.data.name = name
    for col in obj.users_collection:
        col.objects.link(c)
    m = c.modifiers.new('dec', 'DECIMATE')
    m.ratio = min(1.0, faces / max(1, len(c.data.polygons)))
    apply_mods(c)
    smooth(c)
    return c


def triangulate(obj):
    m = obj.modifiers.new('tri', 'TRIANGULATE')
    m.quad_method = 'BEAUTY'
    m.keep_custom_normals = True
    apply_mods(obj)


def smart_uv(obj, margin=0.006):
    select_only(obj)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(55), island_margin=margin)
    bpy.ops.object.mode_set(mode='OBJECT')


# ───────────────────────── テクスチャ（解析的に作るもの） ─────────────────────────

def save_image(name, arr, non_color=True):
    """arr: (h, w, 3|4) float 0..1。PNG に保存して読み込み直した Image を返す"""
    h, w = arr.shape[:2]
    if arr.shape[2] == 3:
        arr = np.concatenate([arr, np.ones((h, w, 1))], axis=2)
    img = bpy.data.images.new(name, w, h, alpha=False, float_buffer=False)
    img.pixels.foreach_set(np.clip(arr, 0, 1).astype(np.float32).ravel())
    path = os.path.join(BUILD, name + '.png')
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    return img


def height_to_normal(h, dx, dy, strength=1.0):
    """高さ(m) → OpenGL 形式の接空間法線。dx, dy は 1 テクセルの実寸(m)。h[行, 列]、行 0 が画像の下端"""
    gy, gx = np.gradient(h)
    nx = -gx / dx * strength
    ny = -gy / dy * strength
    nz = np.ones_like(h)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, nz / l * 0.5 + 0.5], axis=2)


def filtered_noise(h, w, scale_px, rng, aniso=(1.0, 1.0)):
    """つなぎ目なく繰り返すノイズ（白色雑音を周波数空間でぼかす）。平均 0・標準偏差 1"""
    n = rng.standard_normal((h, w))
    fy = np.fft.fftfreq(h)[:, None] * aniso[1]
    fx = np.fft.fftfreq(w)[None, :] * aniso[0]
    g = np.exp(-(fx * fx + fy * fy) * (math.pi * scale_px) ** 2)
    out = np.real(np.fft.ifft2(np.fft.fft2(n) * g))
    return (out - out.mean()) / (out.std() + 1e-9)


def make_thread_textures():
    """M5 のネジ山。1 枚 = 周 1 回 × 1 ピッチ（らせんなので周を回ると 1 ピッチ進む）"""
    w, h = 256, 32
    u = (np.arange(w) + 0.5) / w
    v = (np.arange(h) + 0.5) / h
    U, V = np.meshgrid(u, v)
    f = np.mod(V + U, 1.0)
    tri = 1 - np.abs(2 * f - 1)               # 60° ネジ山を三角波で
    depth = 0.00028
    hgt = tri * depth
    nrm = height_to_normal(hgt, 2 * math.pi * 0.0025 / w, THREAD_PITCH / h)
    ao = 0.55 + 0.45 * np.clip(tri * 1.6, 0, 1) # 谷は暗い
    return save_image('thread_nrm', nrm), save_image('thread_ao', np.stack([ao] * 3, axis=2))


def make_coil_textures():
    """スナッピーの細いコイル。1 枚 = 周 1 回 × 線径 1 本分"""
    w, h = 128, 32
    U, V = np.meshgrid((np.arange(w) + 0.5) / w, (np.arange(h) + 0.5) / h)
    f = np.mod(V + U, 1.0)
    prof = np.sqrt(np.clip(1 - (2 * f - 1) ** 2, 0, 1))  # 丸線の断面
    hgt = prof * COIL_PITCH * 0.5
    nrm = height_to_normal(hgt, 2 * math.pi * COIL_R / w, COIL_PITCH / h)
    ao = 0.35 + 0.65 * prof ** 0.6
    return save_image('coil_nrm', nrm), save_image('coil_ao', np.stack([ao] * 3, axis=2))


def make_polish_roughness():
    """クロームの磨き目: 周方向（u）に流れる細い筋と、拭きむら"""
    w = h = 512
    rng = np.random.default_rng(7)
    streak = filtered_noise(h, w, 0.7, rng, aniso=(40.0, 1.0))  # u（周方向）に長い筋
    blotch = filtered_noise(h, w, 40, rng)
    r = 0.5 + 0.07 * streak + 0.06 * blotch
    return save_image('chrome_polish_rough', np.stack([np.clip(r, 0, 1)] * 3, axis=2))


def make_head_textures():
    """コーテッドヘッド（白いザラ塗り）。1 枚 = ヘッド全面（直径 2R の正方形）"""
    n = 2048
    rng = np.random.default_rng(3)
    texel = 2 * R / n
    stipple = filtered_noise(n, n, 0.9, rng)            # 塗りの粒（0.3mm 前後）
    stipple2 = filtered_noise(n, n, 2.5, rng)
    mottle = filtered_noise(n, n, 60, rng)               # 塗りむら
    y, x = (np.mgrid[0:n, 0:n] + 0.5) * texel - R
    rr = np.sqrt(x * x + y * y)
    # 叩かれて塗りが薄くなった中央付近（スティックの跡）。少し手前（奏者側 = -Y）に寄せる
    wear = np.exp(-(((x - 0.008) ** 2 + (y + 0.02) ** 2) / 0.045 ** 2))
    marks = np.clip(filtered_noise(n, n, 6, rng) * 0.8 + 0.4, 0, 1) * wear
    hgt = (0.000035 * stipple + 0.00002 * stipple2) * (1 - 0.6 * marks)
    nrm = height_to_normal(hgt, texel, texel)
    base = np.array([0.80, 0.79, 0.75])
    col = base[None, None, :] * (1 + 0.025 * mottle[..., None] + 0.03 * stipple[..., None] * 0.3)
    col = col * (1 - 0.13 * marks[..., None]) + np.array([0.42, 0.42, 0.44]) * 0.13 * marks[..., None] * 0.6
    # ヘッドの外周（フィルムが折れる所）はわずかに黄ばむ
    edge = np.clip((rr - (R - 0.012)) / 0.01, 0, 1)
    col = col * (1 - 0.05 * edge[..., None])
    rough = np.clip(0.8 + 0.05 * mottle + 0.04 * stipple - 0.22 * marks, 0, 1)
    # glTF のメタリック・ラフネス画像: G = roughness, B = metalness
    mr = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], axis=2)
    srgb = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.power(np.clip(col, 0, None), 1 / 2.4) - 0.055)
    return save_image('head_coated_col', srgb, non_color=False), save_image('head_coated_mr', mr), save_image('head_coated_nrm', nrm)


# ───────────────────────── マテリアル ─────────────────────────

def gltf_output_group():
    """glTF 書き出し器が AO（occlusion）を拾うための決まったノードグループ"""
    g = bpy.data.node_groups.get('glTF Material Output')
    if g:
        return g
    g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    g.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    g.nodes.new('NodeGroupInput')
    return g


def pbr(name, color=(0.8, 0.8, 0.8), metal=0.0, rough=0.5, coat=0.0, coat_rough=0.03,
        base_img=None, rough_img=None, mr_img=None, nrm_img=None, nrm_strength=1.0, ao_img=None,
        uv_scale=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    p.inputs['Coat Weight'].default_value = coat
    p.inputs['Coat Roughness'].default_value = coat_rough
    uvsrc = None
    if uv_scale:
        tc = nt.nodes.new('ShaderNodeTexCoord')
        mp = nt.nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (*uv_scale, 1)
        nt.links.new(tc.outputs['UV'], mp.inputs['Vector'])
        uvsrc = mp.outputs['Vector']

    def tex(img):
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = img
        if uvsrc:
            nt.links.new(uvsrc, t.inputs['Vector'])
        return t

    if base_img:
        nt.links.new(tex(base_img).outputs['Color'], p.inputs['Base Color'])
    if mr_img:
        t = tex(mr_img)
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(t.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], p.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], p.inputs['Metallic'])
    elif rough_img:
        # 粗さ画像（0..1）を、目標の粗さを中心に振る: rough * 2 * value
        t = tex(rough_img)
        mul = nt.nodes.new('ShaderNodeMath')
        mul.operation = 'MULTIPLY'
        mul.inputs[1].default_value = rough * 2
        nt.links.new(t.outputs['Color'], mul.inputs[0])
        nt.links.new(mul.outputs[0], p.inputs['Roughness'])
    if nrm_img:
        t = tex(nrm_img)
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nm.inputs['Strength'].default_value = nrm_strength
        nt.links.new(t.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], p.inputs['Normal'])
    if ao_img:
        t = tex(ao_img)
        grp = nt.nodes.new('ShaderNodeGroup')
        grp.node_tree = gltf_output_group()
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(t.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Red'], grp.inputs['Occlusion'])
    return m


CHROME = (0.62, 0.63, 0.645)   # 鉄・クロームの反射色（真っ白にしない）


def set_mat(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)


# ───────────────────────── 焼き込み ─────────────────────────

def bake_part(low, high, name, size=1024, ao=True):
    """高ポリ → 低ポリへ法線（と AO）を焼き込み、クロームのマテリアルを付ける"""
    scn = bpy.context.scene
    others = [o for o in scn.objects if o not in (low, high)]
    saved = {o: o.hide_render for o in others}
    for o in others:
        o.hide_render = True
    triangulate(low)
    smart_uv(low)
    nrm = bpy.data.images.new(name + '_nrm', size, size, alpha=False, float_buffer=True)
    nrm.colorspace_settings.name = 'Non-Color'
    aoi = bpy.data.images.new(name + '_ao', size, size, alpha=False)
    aoi.colorspace_settings.name = 'Non-Color'

    tmp = bpy.data.materials.new(name + '_bake')
    tmp.use_nodes = True
    node = tmp.node_tree.nodes.new('ShaderNodeTexImage')
    tmp.node_tree.nodes.active = node
    set_mat(low, tmp)
    if high.data.materials:
        high.data.materials.clear()
    bake = scn.render.bake
    bake.margin = 8
    bake.use_selected_to_active = True
    bake.cage_extrusion = 0.0006
    bake.max_ray_distance = 0.0015
    scn.cycles.samples = 8
    node.image = nrm
    select_only(high, low, active=low)
    bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT')
    images = {'nrm': nrm}
    if ao:
        # AO は低ポリ単体で（高ポリの微細な面で黒くならないよう）
        high.hide_render = True
        bake.use_selected_to_active = False
        scn.cycles.samples = 64
        scn.world.light_settings.distance = 0.012
        node.image = aoi
        select_only(low)
        bpy.ops.object.bake(type='AO')
        high.hide_render = False
        images['ao'] = aoi
    for o, h in saved.items():
        o.hide_render = h
    # PNG に保存（法線は 8bit へ）
    out = {}
    for k, img in images.items():
        px = np.array(img.pixels[:]).reshape(size, size, 4)[..., :3]
        out[k] = save_image(f'{name}_{k}', px)
        bpy.data.images.remove(img)
    bpy.data.materials.remove(tmp)
    return out


# ───────────────────────── 部品 ─────────────────────────

def build_lug(coll):
    """タレットラグ。ネジ穴（取り付け）の間隔 1-3/8"、上下から M5 をねじ込む"""
    parts = []
    parts.append(box('lug_pad', (0.0009, 0, 0), (0.0018, 0.012, 0.042), bevel=0.0055, seg=6, coll=coll))
    parts.append(box('lug_neck', (0.0065, 0, 0), (0.011, 0.0068, 0.036), bevel=0.0028, seg=4, coll=coll))
    half = [(0.0028, 0.0165), (0.0028, 0.0232), (0.0035, 0.0240), (0.0047, 0.0240), (0.0057, 0.0233),
            (0.0063, 0.0217), (0.0065, 0.0190), (0.0062, 0.0150), (0.0058, 0.0080), (0.0056, 0.0)]
    prof = [(0.0, -0.0165)] + [(r, -z) for r, z in half] + [(r, z) for r, z in reversed(half[:-1])] + [(0.0, 0.0165)]
    parts.append(lathe('lug_col', prof, seg=64, center=(ROD_X, 0), coll=coll))
    # 胴側に回り込む、柱と首のつなぎの膨らみ
    parts.append(box('lug_web', (0.0105, 0, 0), (0.006, 0.0085, 0.030), bevel=0.0025, seg=4, coll=coll))
    hi = join(parts, 'lug_high')
    remesh(hi, 0.00014, smooth_iter=6)
    lo = decimated_copy(hi, 1800, 'lug')
    return lo, hi


def build_gasket(coll):
    o = box('lug_gasket', (-0.0004, 0, 0), (0.0012, 0.0155, 0.0455), bevel=0.0006, seg=2, coll=coll)
    # 角を大きく丸めた座布団形
    m = o.modifiers.new('bevel', 'BEVEL')
    m.affect = 'EDGES'
    m.width = 0.0055
    m.segments = 6
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(80)
    apply_mods(o)
    smooth(o, 50)
    return o


def build_bolt(coll):
    """M5 テンションボルトの頭: 四角 5.5mm（ドラムキー）＋ つば。原点 = ワッシャー上面、ボルトは -Z へ"""
    washer_t = 0.0011
    collar = cylinder('bolt_collar', (0, 0, washer_t + 0.0007), 0.0042, 0.0014, seg=32, coll=coll, bevel=0.0003)
    head = box('bolt_sq', (0, 0, washer_t + 0.0014 + 0.0024), (0.0055, 0.0055, 0.0048), bevel=0.0005, seg=3, coll=coll)
    # 頭の上面の面取りを大きめに（ドラムキーが入りやすい形）
    top = cylinder('bolt_top', (0, 0, washer_t + 0.0014 + 0.0050), 0.0036, 0.0006, seg=32, coll=coll)
    o = join([collar, head, top], 'bolt')
    smooth(o, 40)
    return o


def build_washer(coll):
    t = 0.0011
    prof = round_corners([(0.0027, 0), (0.0054, 0), (0.0054, t), (0.0027, t), (0.0027, 0)], 0.0003, 3)
    o = lathe('washer', prof, seg=48, closed=True, coll=coll)
    smooth(o, 50)
    return o


def clamp_block(prefix, coll):
    """スナッピーのひもを挟む小さなブロックと蝶ネジ（原点 = ひもの位置）"""
    blk = box(prefix + '_clamp', (0.0255, 0, 0.0), (0.012, 0.017, 0.012), bevel=0.0018, seg=3, coll=coll)
    slot = box(prefix + '_slot', (0.0195, 0, 0), (0.005, 0.014, 0.0018), coll=coll)
    boolean(blk, slot)
    neck = cylinder(prefix + '_neck', (0.0335, 0, 0), 0.0022, 0.005, axis='X', seg=24, coll=coll)
    return blk, neck


def thumb_knob(name, center, axis, coll):
    k = star_prism(name, (0, 0, 0), 0.0055, 0.0050, 30, 0.0055, coll=coll)
    m = k.modifiers.new('bevel', 'BEVEL')
    m.width = 0.0006
    m.segments = 2
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(60)
    apply_mods(k)
    rot = {'X': Matrix.Rotation(math.pi / 2, 4, 'Y'), 'Z': Matrix()}[axis]
    k.data.transform(Matrix.Translation(center) @ rot)
    return k


def knurl_x(name, center, radius, length, coll, teeth=36):
    """軸が X のローレット付きつまみ（両端を少し面取り）"""
    k = star_prism(name, (0, 0, 0), radius, radius * 0.93, teeth, length, coll=coll)
    m = k.modifiers.new('bevel', 'BEVEL')
    m.width = radius * 0.12
    m.segments = 2
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(60)
    apply_mods(k)
    k.data.transform(Matrix.Translation(center) @ Matrix.Rotation(math.pi / 2, 4, 'Y'))
    return k


def square_bolt(name, center, size, height, coll):
    """X 向きの角頭ボルト（ひもを挟むバーの留めネジ）"""
    return box(name, (center[0] + height / 2, center[1], center[2]), (height, size, size), bevel=size * 0.22, seg=3, coll=coll)


def build_strainer(coll):
    """MAG スロウオフ（DW の販売写真を手本）。原点 = 胴の表面で、ひもが留め具の下から出る高さ。+X = 外、+Z = 打面側。
    ・胴に留まる台（裏に黒いガスケット。ガスケットはアプリ側で付ける）と、その両脇の三角の側板
    ・前に倒れる取っ手: 上が半円の板で、窓の中に横向き（軸が外向き）のローレットの張り調整つまみ
    ・窓の下に、角頭ボルト 2 本でひもを挟むバー、いちばん下に蝶番の 2 つの筒
    寸法: 取り付け穴の間隔 1 1/4"（販売店の記載）。全体の幅・高さは販売写真の比率からの目分量（幅 34mm、高さ約 70mm）"""
    parts = []
    # 台（胴に留まる箱）と三角の側板
    parts.append(box('st_base', (0.011, 0, 0.030), (0.020, 0.028, 0.050), bevel=0.003, seg=3, coll=coll))
    for y in (-0.0158, 0.0158):
        bm = bmesh.new()
        pts = [(0.0015, 0.058), (0.015, 0.058), (0.030, 0.000), (0.028, -0.009), (0.020, -0.012), (0.0015, 0.012)]
        lo_v = [bm.verts.new((x, y - 0.0013, z)) for x, z in pts]
        hi_v = [bm.verts.new((x, y + 0.0013, z)) for x, z in pts]
        bm.faces.new(lo_v[::-1]); bm.faces.new(hi_v)
        for i in range(len(pts)):
            j = (i + 1) % len(pts)
            bm.faces.new((lo_v[i], lo_v[j], hi_v[j], hi_v[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        side = mesh_obj('st_cheek', bm, coll)
        m = side.modifiers.new('bevel', 'BEVEL'); m.width = 0.0009; m.segments = 2; m.limit_method = 'NONE'
        apply_mods(side)
        parts.append(side)
        parts.append(cylinder('st_pin', (0.0235, y, -0.0055), 0.0016, 0.0034, axis='Y', seg=20, coll=coll))
    # 取っ手の板（上が半円）と窓
    plate = box('st_plate', (0.026, 0, 0.0205), (0.006, 0.034, 0.045), bevel=0.0012, seg=2, coll=coll)
    arch = cylinder('st_arch', (0.026, 0, 0.043), 0.017, 0.006, axis='X', seg=64, coll=coll, bevel=0.0012)
    boolean(plate, arch, 'UNION')
    win = box('st_win', (0.026, 0, 0.036), (0.02, 0.019, 0.023), bevel=0.0045, seg=4, coll=coll)
    boolean(plate, win)
    parts.append(plate)
    # 窓の奥の、つまみの軸を受ける台
    parts.append(box('st_boss', (0.020, 0, 0.036), (0.006, 0.012, 0.012), bevel=0.002, seg=2, coll=coll))
    # ひもを挟むバー（両端が丸い）と、バーの中の溝
    bar = box('st_bar', (0.0325, 0, 0.0065), (0.007, 0.040, 0.013), bevel=0.0028, seg=4, coll=coll)
    groove = box('st_groove', (0.0365, 0, 0.0095), (0.002, 0.026, 0.0012), coll=coll)
    boolean(bar, groove)
    parts.append(bar)
    # 蝶番の 2 つの筒（ひもは間から下へ出る）
    for y in (-0.0105, 0.0105):
        parts.append(cylinder('st_knuckle', (0.0255, y, -0.0055), 0.0045, 0.0075, axis='Y', seg=32, coll=coll, bevel=0.0008))
    hi_body = join(parts, 'st_body_hi')
    remesh(hi_body, 0.00016, smooth_iter=3)

    # 張り調整つまみ（軸が外向き）と、先の六角ナット・ネジ
    knob = knurl_x('st_knob', (0.0305, 0, 0.036), 0.0066, 0.011, coll)
    nut = cylinder('st_nut', (0.0377, 0, 0.036), 0.0034, 0.0034, axis='X', seg=6, coll=coll, bevel=0.0004)
    rod = cylinder('st_rod', (0.041, 0, 0.036), 0.0016, 0.004, axis='X', seg=16, coll=coll)
    smooth(knob, 35); smooth(nut, 35); smooth(rod, 35)
    bolts = [square_bolt(f'st_bolt{k}', (0.036, y, 0.0065), 0.0042, 0.0035, coll) for k, y in enumerate((-0.0148, 0.0148))]
    for o in bolts:
        smooth(o, 35)

    low_body = decimated_copy(hi_body, 3600, 'st_body_lo')
    extras = [knob, nut, rod] + bolts
    copies = []
    for o in extras:
        c = o.copy(); c.data = o.data.copy(); coll.objects.link(c); copies.append(c)
    lo = join([low_body] + copies, 'strainer')
    hi = join([hi_body] + extras, 'strainer_high')
    return lo, hi


def build_buttplate(coll):
    """5 段階のバットプレート（DW の販売写真を手本）。横長の台の両端に丸い端、前にひもを挟むバー（ネジ 2 本）、
    上に段数を選ぶ玉付きのレバー。原点 = 胴の表面で、ひもがバーの下から出る高さ。寸法は写真からの目分量（幅 56mm）"""
    parts = [
        box('bp_body', (0.010, 0, 0.012), (0.018, 0.046, 0.024), bevel=0.004, seg=4, coll=coll),
    ]
    for y in (-0.025, 0.025):
        parts.append(cylinder('bp_cap', (0.011, y, 0.012), 0.0115, 0.006, axis='Y', seg=48, coll=coll, bevel=0.0015))
    # レバーの通る溝のある上面の台
    parts.append(box('bp_top', (0.012, -0.004, 0.0245), (0.012, 0.016, 0.004), bevel=0.0015, seg=2, coll=coll))
    bar = box('bp_bar', (0.0215, 0, 0.0075), (0.006, 0.036, 0.012), bevel=0.0024, seg=4, coll=coll)
    parts.append(bar)
    hi_body = join(parts, 'bp_hi')
    slot = box('bp_slot', (0.012, -0.004, 0.026), (0.003, 0.014, 0.004), bevel=0.0008, seg=2, coll=coll)
    boolean(hi_body, slot)
    remesh(hi_body, 0.00015, smooth_iter=3)
    # 丸頭のネジ 2 本と、玉付きのレバー
    screws = []
    for y in (-0.0115, 0.0115):
        sc = cylinder('bp_screw', (0.0252, y, 0.0075), 0.0026, 0.0016, axis='X', seg=24, coll=coll, bevel=0.0006)
        smooth(sc, 35); screws.append(sc)
    rod = cylinder('bp_lever', (0.012, -0.004, 0.038), 0.0017, 0.026, seg=16, coll=coll)
    ball = bpy.data.objects.new('bp_ball', bpy.data.meshes.new('bp_ball'))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.0038)
    bmesh.ops.translate(bm, vec=(0.012, -0.004, 0.052), verts=bm.verts)
    bm.to_mesh(ball.data); bm.free(); coll.objects.link(ball)
    smooth(rod, 35); smooth(ball)
    extras = screws + [rod, ball]
    low = decimated_copy(hi_body, 2600, 'bp_lo')
    copies = []
    for o in extras:
        c = o.copy(); c.data = o.data.copy(); coll.objects.link(c); copies.append(c)
    lo = join([low] + copies, 'buttplate')
    hi = join([hi_body] + extras, 'buttplate_high')
    return lo, hi


def build_snare_plate(coll):
    """スナッピーの端板（線材は -X 側から来る）。20 本の線を半田で留め、ひもを 2 本のネジで挟む"""
    hi_parts = [box('sp_plate', (0.0, 0, 0), (0.013, 0.052, 0.0014), bevel=0.0005, seg=2, coll=coll)]
    for k in range(20):
        y = (k / 19 - 0.5) * 0.044
        b = cylinder(f'sp_solder{k}', (-0.0035, y, 0.0009), 0.0011, 0.0016, seg=16, coll=coll)
        b.scale = (1.6, 1.0, 1.0)
        apply_scale(b)
        hi_parts.append(b)
    for y in (-0.012, 0.012):
        hi_parts.append(cylinder('sp_screw', (0.0035, y, -0.0011), 0.0019, 0.0010, seg=20, coll=coll, bevel=0.0003))
    hi = join(hi_parts, 'snare_plate_high')
    # ひもを通す細長い穴（販売写真の真鍮の端板にある）
    slot = box('sp_slot', (0.0036, 0, 0), (0.0026, 0.016, 0.004), bevel=0.0006, seg=2, coll=coll)
    boolean(hi, slot)
    remesh(hi, 0.0001, smooth_iter=3)
    lo = decimated_copy(hi, 900, 'snare_plate')
    return lo, hi


def apply_scale(o):
    select_only(o)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)


def hoop_profile():
    """トリプルフランジの断面 [(半径方向のオフセット, ヘッド面からの高さ)]（打面側の向き）"""
    t = HOOP_T
    pts = [(0.004, 0.006), (0.0095, 0.008), (0.0095, 0.008 - t), (0.004 + t, 0.0065 - t), (0.004 + t, -0.0185 + t),
           (0.0145, -0.0185 + t), (0.0145, -0.0185), (0.004, -0.0185), (0.004, 0.006)]
    return round_corners(pts, t * 0.48, 4)


def build_hoop(name, snare_side, coll, mat):
    prof = [(R + r, z) for r, z in hoop_profile()]
    o = lathe(name, prof, seg=360, closed=True, coll=coll, uv_u=6.0)
    # ボルトの穴（ラグと同じ角度）
    cut = []
    for i in range(N_LUGS):
        a = (i + 0.5) / N_LUGS * math.tau
        cut.append(cylinder('hole', ((R + 0.0105) * math.cos(a), (R + 0.0105) * math.sin(a), -0.0174), 0.003, 0.01, seg=24, coll=coll))
    boolean(o, join(cut, 'holes'))
    if snare_side:
        # スネアゲート: ひもが通るよう、外周の縁を幅 40mm ほど切り欠く（ストレイナー側 0° とバット側 180°）
        for a in (0.0, math.pi):
            c = box('gate', (0, 0, 0.0035), (0.03, 0.040, 0.009), bevel=0.003, seg=4, coll=coll)
            c.data.transform(Matrix.Rotation(a, 4, 'Z') @ Matrix.Translation((R + 0.0085, 0, 0.0)))
            boolean(o, c)
        # 打面側の向きで作ったので上下を返す（+Z = 胴側）
        o.data.transform(Matrix.Scale(-1, 4, (0, 0, 1)))
        o.data.flip_normals()
    smooth(o, 38)
    set_mat(o, mat)
    return o


def build_head(name, coll, mat):
    """フィルム（平面 UV）＋ ベアリングエッジで折れてフープの内側へ落ちるカラー"""
    Rf = R - 0.0042
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    seg = 192
    collar = [(-0.0042, 0.0015), (-0.002, 0.0013), (0.0002, 0.0003), (0.002, -0.002), (0.0031, -0.0055), (0.0033, -0.013)]
    rings = [(0.0, 0.0015), (Rf * 0.5, 0.0015)] + [(R + dr, z) for dr, z in collar]
    center = bm.verts.new((0, 0, 0.0015))
    grid = [[bm.verts.new((r * math.cos(s / seg * math.tau), r * math.sin(s / seg * math.tau), z)) for s in range(seg)] for r, z in rings[1:]]
    uv = lambda vv: ((vv.co.x / (2 * R)) + 0.5, (vv.co.y / (2 * R)) + 0.5)
    for s in range(seg):
        f = bm.faces.new((center, grid[0][s], grid[0][(s + 1) % seg]))
        for l in f.loops:
            l[uvl].uv = uv(l.vert)
    for j in range(len(grid) - 1):
        for s in range(seg):
            f = bm.faces.new((grid[j][s], grid[j + 1][s], grid[j + 1][(s + 1) % seg], grid[j][(s + 1) % seg]))
            for l in f.loops:
                l[uvl].uv = uv(l.vert)
    bm.normal_update()
    o = mesh_obj(name, bm, coll)
    select_only(o)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    smooth(o, 30)
    set_mat(o, mat)
    return o


def hazy(mat):
    """スナッピー側の薄い半透明ヘッド（描画確認用）"""
    p = mat.node_tree.nodes['Principled BSDF']
    p.inputs['Transmission Weight'].default_value = 0.8
    p.inputs['Base Color'].default_value = (0.85, 0.85, 0.82, 1)
    return mat


# ───────────────────────── 組み立て（描画の確認用。アプリの drum.ts と同じ配置） ─────────────────────────

def place(src, name, matrix, coll):
    o = src.copy()
    o.name = name
    o.matrix_world = matrix
    o.hide_render = False
    coll.objects.link(o)
    return o


def ring_m(a, radius, z):
    return Matrix.Rotation(a, 4, 'Z') @ Matrix.Translation((radius, 0, z))


def code_cylinder(name, radius, length, mat, matrix, coll, pitch, seg=12):
    """アプリ側でコードが作る細い円柱（ネジ軸・スナッピーの線）。UV v = 長さ / ピッチ"""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    bot = [bm.verts.new((radius * math.cos(s / seg * math.tau), radius * math.sin(s / seg * math.tau), -length / 2)) for s in range(seg)]
    top = [bm.verts.new((v.co.x, v.co.y, length / 2)) for v in bot]
    for s in range(seg):
        s1 = (s + 1) % seg
        f = bm.faces.new((bot[s], bot[s1], top[s1], top[s]))
        for l, (u, vv) in zip(f.loops, ((s / seg, 0), ((s + 1) / seg, 0), ((s + 1) / seg, length / pitch), (s / seg, length / pitch))):
            l[uvl].uv = (u, vv)
    o = mesh_obj(name, bm, coll)
    smooth(o)
    set_mat(o, mat)
    o.matrix_world = matrix
    return o


def strap(name, a, b, width, mat, coll):
    """2 点を結ぶ平たいひも"""
    a, b = Vector(a), Vector(b)
    d = b - a
    o = box(name, (0, 0, 0), (d.length, width, 0.0006), coll=coll)
    rot = d.to_track_quat('X', 'Z').to_matrix().to_4x4()
    o.matrix_world = Matrix.Translation((a + b) / 2) @ rot
    set_mat(o, mat)
    return o


def assemble(P, M, coll):
    """部品 P と素材 M から、14x5.5 のスネアを組み立てる"""
    # 胴（6mm 厚、光沢塗装）。内側は木地
    prof = round_corners([(RS - 0.006, -D + 0.0008), (RS, -D + 0.0008), (RS, -0.0008), (RS - 0.006, -0.0008), (RS - 0.006, -D + 0.0008)], 0.0012, 3)
    shell = lathe('shell', prof, seg=256, closed=True, coll=coll)
    smooth(shell, 50)
    set_mat(shell, M['lacquer'])
    build_head('head_batter', coll, M['head'])
    rh = build_head('head_snare', coll, hazy(M['head_clear']))
    rh.matrix_world = Matrix.Translation((0, 0, -D)) @ Matrix.Rotation(math.pi, 4, 'X')
    place(P['hoop14_batter'], 'hoop_top', Matrix(), coll)
    place(P['hoop14_snare'], 'hoop_bot', Matrix.Translation((0, 0, -D)), coll)

    flip = Matrix.Rotation(math.pi, 4, 'X')
    lug_top = -D / 2 + LUG_H / 2
    for i in range(N_LUGS):
        a = (i + 0.5) / N_LUGS * math.tau
        place(P['lug'], f'lug{i}', ring_m(a, RS, -D / 2), coll)
        place(P['lug_gasket'], f'gasket{i}', ring_m(a, RS, -D / 2), coll)
        for side in (1, -1):
            seat = FLANGE_TOP if side == 1 else -D - FLANGE_TOP
            m = ring_m(a, RS + ROD_X, seat) @ (Matrix() if side == 1 else flip)
            place(P['bolt'], f'bolt{i}{side}', m, coll)
            place(P['washer'], f'washer{i}{side}', m, coll)
            # 見えているネジ軸: 座面からラグの口まで（少し中へ入れる）
            z0, z1 = (seat, lug_top - 0.002) if side == 1 else (-D / 2 - LUG_H / 2 + 0.002, seat)
            code_cylinder(f'shank{i}{side}', 0.0025, z1 - z0, M['thread'], ring_m(a, RS + ROD_X, (z0 + z1) / 2), coll, THREAD_PITCH)

    # ストレイナー（0°）・バットプレート（180°）
    place(P['strainer'], 'strainer', ring_m(0, RS, -D + CLAMP_Z), coll)
    place(P['buttplate'], 'buttplate', ring_m(math.pi, RS, -D + CLAMP_Z), coll)
    # スナッピー（20 本）と端板
    px = R * 0.86
    wire_len = 2 * px - 0.012
    for k in range(20):
        y = (k / 19 - 0.5) * 0.044
        m = Matrix.Translation((0, y, -D - 0.0023)) @ Matrix.Rotation(math.pi / 2, 4, 'Y')
        code_cylinder(f'wire{k}', COIL_R, wire_len, M['coil'], m, coll, COIL_PITCH, seg=8)
    place(P['snare_plate'], 'plate_a', Matrix.Translation((px, 0, -D - 0.0038)), coll)
    place(P['snare_plate'], 'plate_b', Matrix.Translation((-px, 0, -D - 0.0038)) @ Matrix.Rotation(math.pi, 4, 'Z'), coll)
    # ひも（端板の外端 → ゲートを通って → 留め具）
    for s in (1, -1):
        sx = RS + (ST_STRAP_X if s > 0 else BP_STRAP_X)
        strap(f'strap{s}', (s * sx, 0, -D + CLAMP_Z), (s * sx, 0, -D + 0.004), 0.012, M['strap'], coll)
        strap(f'strapb{s}', (s * sx, 0, -D + 0.004), (s * (R + 0.002), 0, -D + 0.004), 0.012, M['strap'], coll)
        strap(f'strapc{s}', (s * (R + 0.002), 0, -D + 0.004), (s * (px + 0.004), 0, -D - 0.0047), 0.012, M['strap'], coll)


# ───────────────────────── 描画 ─────────────────────────

def studio(coll):
    scn = bpy.context.scene
    world = bpy.data.worlds.new('studio')
    scn.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes['Background']
    bg.inputs['Strength'].default_value = 1.0
    # 地平線のあたりが明るく、上と下は暗いグラデーション（クロームに水平線の映り込みが出る）
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Generated'], sep.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    el = ramp.color_ramp.elements
    el[0].position, el[0].color = 0.40, (0.004, 0.004, 0.005, 1)
    el[1].position, el[1].color = 0.62, (0.03, 0.03, 0.034, 1)
    for pos, c in ((0.49, 0.02), (0.515, 0.32), (0.54, 0.06)):
        e = el.new(pos)
        e.color = (c, c, c * 1.04, 1)
    nt.links.new(sep.outputs['Z'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bg.inputs['Color'])

    def softbox(name, loc, size, power, color=(1, 1, 1)):
        l = bpy.data.lights.new(name, 'AREA')
        l.shape = 'RECTANGLE'
        l.size, l.size_y = size
        l.energy = power
        l.color = color
        o = link(bpy.data.objects.new(name, l), coll)
        o.location = loc
        o.rotation_euler = (Vector((0, 0, -0.07)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        return o

    softbox('key', (1.2, -1.3, 1.5), (1.4, 0.9), 150)
    softbox('fill', (-1.6, -0.9, 0.7), (1.6, 1.6), 50, (0.92, 0.96, 1.0))
    softbox('rim', (-0.5, 1.6, 1.2), (0.25, 1.8), 220)
    softbox('top', (0.0, 0.0, 1.8), (0.9, 0.9), 15)
    # クロームに映り込む細長い面光源（スタジオのストリップライト）
    for i, (x, y) in enumerate([(1.0, 0.6), (-0.9, -1.2), (0.3, -1.4)]):
        p = box(f'strip{i}', (x, y, 0.35), (0.06, 0.06, 1.4), coll=coll)
        em = bpy.data.materials.new(f'strip{i}')
        em.use_nodes = True
        nt = em.node_tree
        nt.nodes.remove(nt.nodes['Principled BSDF'])
        e = nt.nodes.new('ShaderNodeEmission')
        e.inputs['Strength'].default_value = 3
        nt.links.new(e.outputs[0], nt.nodes['Material Output'].inputs[0])
        set_mat(p, em)
        p.visible_camera = False
    floor = box('floor', (0, 0, -D - 0.0105 - 0.01), (6, 6, 0.02), coll=coll)
    set_mat(floor, pbr('floor', (0.02, 0.02, 0.022), rough=0.3))
    # カメラの後ろの大きな白いレフ板（クロームと塗装に映り込む）
    card = box('card', (2.2, -2.4, 0.4), (2.0, 0.02, 1.4), coll=coll)
    card.rotation_euler = (0, 0, math.radians(42))
    set_mat(card, pbr('card', (0.8, 0.8, 0.8), rough=0.9))
    card.visible_camera = False
    softbox('under', (0.2, -0.6, -1.0), (1.2, 1.2), 0)


def render(name, cam_loc, target, lens, res=(1600, 1000), samples=256):
    scn = bpy.context.scene
    cam = bpy.data.objects.get('cam') or link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    scn.camera = cam
    cam.location = cam_loc
    cam.rotation_euler = (Vector(target) - Vector(cam_loc)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = lens
    cam.data.clip_start = 0.01
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = (Vector(target) - Vector(cam_loc)).length
    cam.data.dof.aperture_fstop = 11
    scn.render.resolution_x, scn.render.resolution_y = res
    scn.render.resolution_percentage = 100
    scn.cycles.samples = 48 if QUICK else samples
    scn.cycles.use_denoising = True
    scn.view_settings.view_transform = 'AgX'
    scn.view_settings.look = 'AgX - Medium High Contrast'
    scn.view_settings.exposure = -0.3
    scn.render.image_settings.file_format = 'JPEG'
    scn.render.image_settings.quality = 92
    scn.render.filepath = os.path.join(RENDERS, name + '.jpg')
    bpy.ops.render.render(write_still=True)
    print('rendered', scn.render.filepath)


# ───────────────────────── 書き出し ─────────────────────────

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


# ───────────────────────── 本体 ─────────────────────────

def main():
    reset_scene()
    scn = bpy.context.scene
    scn.world = bpy.data.worlds.new('bake')
    work = collection('work')
    parts = collection('parts')

    thread_n, thread_ao = make_thread_textures()
    coil_n, coil_ao = make_coil_textures()
    polish = make_polish_roughness()
    head_col, head_mr, head_n = make_head_textures()

    M = {
        'chrome_hoop': pbr('chrome_hoop', CHROME, metal=1, rough=0.07, rough_img=polish),
        'chrome': pbr('chrome', CHROME, metal=1, rough=0.07),
        'rubber': pbr('rubber', (0.012, 0.012, 0.012), rough=0.75),
        'thread': pbr('thread', CHROME, metal=1, rough=0.14, nrm_img=thread_n, ao_img=thread_ao, uv_scale=None),
        'coil': pbr('snare_coil', (0.6, 0.6, 0.61), metal=1, rough=0.2, nrm_img=coil_n, ao_img=coil_ao),
        'head': pbr('head_coated', base_img=head_col, mr_img=head_mr, nrm_img=head_n),
        'head_clear': pbr('head_snare_side', (0.9, 0.9, 0.88), rough=0.3),
        'lacquer': pbr('lacquer', (0.20, 0.012, 0.014), rough=0.32, coat=1.0, coat_rough=0.015),
        'strap': pbr('strap', (0.02, 0.02, 0.02), rough=0.6),
    }
    # Cycles で AO（occlusion）も効かせる: glTF の出力グループは描画に影響しないので、色に掛けておく
    P = {}
    baked = []
    for name, fn, size in (('lug', build_lug, 1024), ('strainer', build_strainer, 1024),
                           ('buttplate', build_buttplate, 1024), ('snare_plate', build_snare_plate, 512)):
        lo, hi = fn(work)
        print(f'{name}: high {len(hi.data.polygons)} faces -> low {len(lo.data.polygons)} faces')
        tex = bake_part(lo, hi, name, size)
        mat = pbr(name, CHROME, metal=1, rough=0.09, nrm_img=tex['nrm'], ao_img=tex['ao'])
        set_mat(lo, mat)
        bpy.data.objects.remove(hi, do_unlink=True)
        P[name] = lo
        baked.append(lo)

    P['lug_gasket'] = build_gasket(work); set_mat(P['lug_gasket'], M['rubber'])
    P['bolt'] = build_bolt(work); set_mat(P['bolt'], M['chrome'])
    P['washer'] = build_washer(work); set_mat(P['washer'], M['chrome'])
    P['hoop14_batter'] = build_hoop('hoop14_batter', False, work, M['chrome_hoop'])
    P['hoop14_snare'] = build_hoop('hoop14_snare', True, work, M['chrome_hoop'])
    samples = {
        'thread_sample': code_cylinder('thread_sample', 0.0025, 0.008, M['thread'], Matrix(), work, THREAD_PITCH),
        'coil_sample': code_cylinder('coil_sample', COIL_R, 0.006, M['coil'], Matrix(), work, COIL_PITCH, seg=8),
    }
    hs = build_head('head_sample', work, M['head'])
    samples['head_sample'] = hs
    for o in list(P.values()) + list(samples.values()):
        work.objects.unlink(o)
        parts.objects.link(o)
    for o in P.values():
        print(f'  {o.name}: {len(o.data.polygons)} faces')

    for o in list(P.values()) + list(samples.values()):
        if o not in baked:
            triangulate(o)
    if DO_EXPORT:
        export_glb(list(P.values()) + list(samples.values()))

    if DO_RENDER:
        for o in samples.values():
            o.hide_render = True
        for o in P.values():
            o.hide_render = True
        scene_coll = collection('assembly')
        assemble(P, M, scene_coll)
        studio(scene_coll)
        bpy.context.scene.render.bake.use_selected_to_active = False
        render('snare_quarter', (0.62, -0.56, 0.36), (0.0, 0.0, -0.075), 62)
        render('snare_closeup', (0.33, -0.12, -0.02), (RS + 0.01, 0.0, -0.085), 85)
        render('snare_lug', (0.30, 0.15, -0.045), (RS * math.cos(0.314), RS * math.sin(0.314), -D / 2), 135, res=(1200, 1200))
        bpy.data.objects['floor'].hide_render = True
        bpy.data.objects['under'].data.energy = 160
        render('snare_bottom', (0.30, -0.42, -0.48), (0.0, 0.0, -D), 55)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BUILD, 'snare_dw.blend'))


# 他のスクリプト（kit_dw.py など）から部品づくりの道具だけを使えるように、直接実行したときだけ動かす
if __name__ == '__main__':
    main()
