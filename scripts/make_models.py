# 3단원 대상 12개를 단순한 형태로 모델링해 GLB(책상 크기, 가장 긴 변 약 30cm)와 미리보기 PNG로 내보낸다.
# 사용: blender -b --factory-startup --python-exit-code 1 -P scripts/make_models.py -- <텍스처 폴더> <GLB 폴더> <PNG 폴더> [id,...]
# 좌표: 미터, +Z 위, 보는 사람은 -Y 쪽(앞면이 -Y). glTF로 내보낼 때 Y-up으로 바뀐다.
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
TEX, GLB_DIR, PNG_DIR = (os.path.abspath(p) for p in argv[:3])
ONLY = set(argv[3].split(',')) if len(argv) > 3 else None
os.makedirs(GLB_DIR, exist_ok=True)
os.makedirs(PNG_DIR, exist_ok=True)

_mats = {}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()


def hexcol(h):
    h = h.lstrip('#')
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (*lin, 1.0)


def mat(name, color, rough=0.8, metal=0.0):
    key = (name, color)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = hexcol(color)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    _mats[key] = m
    return m


def tex(name, file, rough=0.9):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = rough
    img = nt.nodes.new('ShaderNodeTexImage')
    img.image = bpy.data.images.load(os.path.join(TEX, file))
    nt.links.new(img.outputs['Color'], b.inputs['Base Color'])
    return m


def finish(obj, material):
    obj.data.materials.clear()
    obj.data.materials.append(material)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return obj


def box(size, loc, material, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = size
    return finish(o, material)


def cyl(r, depth, loc, material, rot=(0, 0, 0), verts=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=rot)
    o = bpy.context.object
    bpy.ops.object.shade_smooth()
    return finish(o, material)


def cone(r1, r2, depth, loc, material, verts=24, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    return finish(bpy.context.object, material)


def sphere(r, loc, material, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=r, location=loc)
    o = bpy.context.object
    o.scale = scale
    bpy.ops.object.shade_smooth()
    return finish(o, material)


def plane(w, h, loc, material, rot=(math.pi / 2, 0, 0)):
    """기본: 세워서 -Y(앞)를 보는 판. UV는 0..1 그대로."""
    bpy.ops.mesh.primitive_plane_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = (w, h, 1)
    return finish(o, material)


def dome(r, loc, material):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=r, location=loc)
    o = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='DESELECT')
    bpy.ops.object.mode_set(mode='OBJECT')
    for v in o.data.vertices:
        v.select = v.co.z < -1e-4
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.delete(type='VERT')
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()
    return finish(o, material)


def windows(x0, x1, z, y, count, w, h, material):
    step = (x1 - x0) / count
    for i in range(count):
        box((w, 0.002, h), (x0 + step * (i + 0.5), y, z), material)


# ---------------- 모델 ----------------

def chongdokbu():
    """조선 총독부 건물: 가운데 돔, 좌우로 긴 날개, 기단."""
    stone = mat('stone', '#cfc8b8')
    dark = mat('window', '#3b3f46', 0.4)
    copper = mat('copper', '#6e8f7c', 0.5, 0.3)
    box((0.30, 0.10, 0.012), (0, 0, 0.006), mat('base', '#a9a395'))
    box((0.12, 0.085, 0.07), (0, 0, 0.047), stone)  # 가운데
    for s in (-1, 1):
        box((0.10, 0.07, 0.055), (s * 0.105, 0.005, 0.0395), stone)  # 날개
        box((0.03, 0.08, 0.062), (s * 0.135, 0.0, 0.043), stone)  # 끝 돌출부
        for z in (0.03, 0.05):
            windows(s * 0.06, s * 0.12, z, -0.0305, 4, 0.007, 0.01, dark)
    box((0.07, 0.012, 0.075), (0, -0.046, 0.0495), stone)  # 정면 현관
    for i in range(4):
        cyl(0.0035, 0.06, (-0.024 + i * 0.016, -0.054, 0.042), mat('col', '#e3ddd0'))
    box((0.074, 0.016, 0.008), (0, -0.048, 0.087), stone)
    for z in (0.03, 0.06):
        windows(-0.05, 0.05, z, -0.0430, 6, 0.007, 0.012, dark)
    cyl(0.028, 0.025, (0, 0, 0.094), stone)  # 돔 받침
    dome(0.03, (0, 0, 0.106), copper)
    cyl(0.006, 0.014, (0, 0, 0.142), copper)


def stand_with_paper(file, ratio, name):
    """비스듬히 세운 받침대 위의 문서(가로 비율 ratio = 너비/높이)."""
    wood = mat('wood', '#7b5233', 0.6)
    w = 0.28
    h = w / ratio
    tilt = math.radians(70)
    box((0.30, 0.12, 0.008), (0, 0.02, 0.004), wood)
    # 종이 앞면의 법선은 (0, -sin, cos): 앞을 보며 뒤로 기운다. 아래 모서리를 받침 턱에 맞춘다.
    yb, zb = -0.025, 0.014
    cy = yb + math.cos(tilt) * h / 2
    cz = zb + math.sin(tilt) * h / 2
    ny, nz = -math.sin(tilt), math.cos(tilt)
    # 뒤판: 종이 바로 뒤에서 같은 기울기로
    box((w + 0.02, 0.006, h + 0.02), (0, cy - ny * 0.0045, cz - nz * 0.0045), wood, rot=(-(math.pi / 2 - tilt), 0, 0))
    box((w + 0.02, 0.012, 0.014), (0, yb - 0.006, 0.015), wood)  # 아래 받침 턱
    plane(w, h, (0, cy + ny * 0.0005, cz + nz * 0.0005), tex(name, file), rot=(tilt, 0, 0))


def declaration():
    stand_with_paper('declaration.png', 1024 / 768, 'declaration')


def bond():
    stand_with_paper('bond.png', 1024 / 640, 'bond')


def imjeong():
    """상하이 임시 정부 청사: 회색 벽돌 3층 연립 주택, 돌 문틀, 검은 문, 기와지붕."""
    brick = mat('brick', '#8d8a86')
    band = mat('band', '#9b4b35')
    stonef = mat('stoneframe', '#cfc6b3')
    door = mat('door', '#1f1f22', 0.5)
    roof = mat('roof', '#3a3a3e')
    glass = mat('glass', '#2d3a44', 0.3)
    box((0.30, 0.12, 0.006), (0, 0.01, 0.003), mat('street', '#7d7b76'))
    for i, x in enumerate((-0.095, 0.0, 0.095)):
        box((0.092, 0.09, 0.14), (x, 0.02, 0.076), brick)
        for z in (0.052, 0.098):
            box((0.093, 0.091, 0.004), (x, 0.02, z), band)
        box((0.034, 0.004, 0.05), (x, -0.0265, 0.031), stonef)  # 석고문 문틀
        box((0.024, 0.004, 0.042), (x, -0.0285, 0.027), door)
        for z in (0.075, 0.12):
            for dx in (-0.024, 0.024):
                box((0.016, 0.002, 0.02), (x + dx, -0.0255, z), glass)
        cone(0.068, 0.0, 0.035, (x, 0.02, 0.163), roof, verts=4, rot=(0, 0, math.pi / 4))


def dictionary():
    """원고 뭉치와 펜."""
    paperm = mat('paper', '#ece0c2')
    for i in range(6):
        box((0.21, 0.28, 0.0016), (0.003 * (i % 3) - 0.003, 0.002 * (i % 2), 0.0008 + i * 0.0017), paperm, rot=(0, 0, math.radians((i - 2.5) * 0.8)))
    plane(0.21, 0.28, (0, 0, 0.0112), tex('manuscript', 'dictionary.png'), rot=(0, 0, 0))
    # 펜: 원고 오른쪽 위에 비스듬히 눕힌다(축은 -Y 쪽이 펜촉).
    a = math.radians(25)
    d = Vector((math.sin(a), -math.cos(a), 0))
    c = Vector((0.06, 0.02, 0.017))
    cyl(0.005, 0.12, c, mat('pen', '#1b1b1b', 0.3), rot=(math.pi / 2, 0, a))
    cone(0.005, 0.0, 0.02, c + d * 0.07, mat('nib', '#c9a44a', 0.3, 0.8), rot=(math.pi / 2, 0, a))


def train():
    """증기 기관차와 짧은 철길."""
    black = mat('loco', '#22252a', 0.5, 0.3)
    red = mat('wheel', '#8e2b23', 0.5)
    steel = mat('steel', '#8e9196', 0.35, 0.8)
    sleeper = mat('sleeper', '#5a4632')
    for i in range(11):
        box((0.012, 0.07, 0.004), (-0.15 + i * 0.03, 0, 0.002), sleeper)
    for y in (-0.022, 0.022):
        box((0.32, 0.004, 0.005), (0, y, 0.0065), steel)
    cyl(0.026, 0.15, (-0.02, 0, 0.05), black, rot=(0, math.pi / 2, 0))  # 보일러
    cyl(0.027, 0.012, (-0.096, 0, 0.05), steel, rot=(0, math.pi / 2, 0))  # 앞 연기실 문
    cone(0.009, 0.013, 0.03, (-0.08, 0, 0.088), black)  # 굴뚝
    sphere(0.013, (-0.01, 0, 0.076), black, scale=(1, 1, 0.8))  # 증기 돔
    box((0.06, 0.066, 0.07), (0.085, 0, 0.06), black)  # 운전실
    box((0.07, 0.074, 0.006), (0.085, 0, 0.098), steel)
    for z in (0.072,):
        for y in (-0.0335, 0.0335):
            box((0.03, 0.002, 0.02), (0.085, y, z), mat('cabwin', '#c9d3d8', 0.2))
    box((0.17, 0.05, 0.012), (0.0, 0, 0.022), black)  # 차대
    for x in (-0.045, 0.0, 0.045):
        for y in (-0.024, 0.024):
            cyl(0.019, 0.006, (x, y, 0.028), red, rot=(math.pi / 2, 0, 0))
    for y in (-0.024, 0.024):
        cyl(0.011, 0.005, (-0.09, y, 0.02), red, rot=(math.pi / 2, 0, 0))
        box((0.1, 0.002, 0.004), (0, y * 1.2, 0.028), steel)  # 연결봉
    cone(0.03, 0.0, 0.025, (-0.112, 0, 0.022), red, verts=4, rot=(0, -math.pi / 2, math.pi / 4))  # 배장기


def tomak():
    """토막집: 땅을 파고 짚을 얹고 흙을 덮은 낮은 집."""
    earth = mat('earth', '#7a5a3c', 1.0)
    straw = mat('straw', '#c8a660', 1.0)
    box((0.30, 0.26, 0.01), (0, 0, 0.005), mat('ground', '#6d5a43', 1.0))
    cone(0.11, 0.0, 0.09, (0, 0.01, 0.055), straw, verts=8)
    cone(0.12, 0.10, 0.02, (0, 0.01, 0.02), earth, verts=8)
    box((0.034, 0.03, 0.04), (0, -0.09, 0.03), earth)
    box((0.026, 0.004, 0.032), (0, -0.1055, 0.027), mat('hole', '#1c140e'))
    plane(0.03, 0.03, (0, -0.108, 0.026), mat('mat', '#a88a4c', 1.0))
    for a in range(6):
        ang = a * math.pi / 3 + 0.3
        cyl(0.002, 0.08, (math.cos(ang) * 0.06, 0.01 + math.sin(ang) * 0.06, 0.06), mat('stick', '#5b4127'), rot=(math.sin(ang) * 0.6, -math.cos(ang) * 0.6, 0))
    for x, y in ((0.1, -0.08), (-0.11, -0.06), (0.09, 0.09)):
        sphere(0.012, (x, y, 0.012), mat('rock', '#857a6c'), scale=(1.2, 1, 0.6))


def taegukgi():
    """깃대에 단 태극기(약간 펄럭임)."""
    pole = mat('pole', '#d9d4c7', 0.4)
    # 건괘가 있는 국기 왼쪽이 깃대 쪽이므로, 앞에서 볼 때 깃대가 왼쪽에 온다.
    box((0.08, 0.08, 0.012), (-0.12, 0, 0.006), mat('flagbase', '#555a60'))
    cyl(0.004, 0.32, (-0.12, 0, 0.17), pole)
    sphere(0.008, (-0.12, 0, 0.334), mat('gold', '#c9a44a', 0.3, 0.8))
    fw, fh = 0.24, 0.16
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=24, y_subdivisions=8, size=1, location=(0, 0, 0))
    o = bpy.context.object
    o.scale = (fw, fh, 1)
    bpy.ops.object.transform_apply(scale=True)
    for v in o.data.vertices:
        u = v.co.x / fw + 0.5  # 0=깃대 쪽, 1=날리는 끝
        v.co.z = 0.012 * math.sin(u * 2.4 * math.pi) * u
    o.rotation_euler = (math.pi / 2, 0, 0)
    o.location = (-0.12 + 0.004 + fw / 2, 0, 0.24)
    o.data.materials.append(tex('flag', 'taegukgi.png', 0.7))
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    # 뒷면도 보이도록 재질을 양면으로
    o.data.materials[0].use_backface_culling = False


def sign38():
    """38도선 표지판."""
    wood = mat('post', '#6b4a2e')
    box((0.30, 0.10, 0.01), (0, 0, 0.005), mat('dirt', '#7c6a50', 1.0))
    for x in (-0.11, 0.11):
        box((0.012, 0.012, 0.19), (x, 0, 0.1), wood)
    box((0.27, 0.008, 0.135), (0, 0.0, 0.12), mat('board', '#eeeadc'))
    plane(0.27, 0.135, (0, -0.0045, 0.12), tex('sign', 'sign38.png'))
    for x in (-0.13, -0.06, 0.05, 0.12):
        sphere(0.01, (x, -0.03, 0.012), mat('grass', '#5e7a3a', 1.0), scale=(1.4, 1, 0.8))


def ballot():
    """5·10 총선거 투표함과 후보자 기호판."""
    wood = mat('box', '#8a5a33', 0.6)
    box((0.12, 0.10, 0.10), (-0.07, 0, 0.05), wood)
    box((0.05, 0.006, 0.002), (-0.07, 0, 0.1005), mat('slot', '#140c06'))
    plane(0.1, 0.1, (-0.07, -0.0505, 0.05), tex('ballotbox', 'ballotBox.png'))
    for i in range(3):
        box((0.04, 0.03, 0.0008), (-0.03 + i * 0.012, -0.075 + i * 0.01, 0.0004 + i * 0.0008), mat('ballotpaper', '#f1ead6'), rot=(0, 0, 0.3 * i))
    # 기호판(이젤)
    bw, bh = 0.16, 0.1
    tilt = math.radians(78)
    for x in (0.03, 0.17):
        box((0.006, 0.006, 0.16), (x, 0.02, 0.08), mat('easel', '#5b3f26'), rot=(-0.2, 0, 0))
    box((bw + 0.01, 0.006, bh + 0.01), (0.1, 0.006, 0.1), mat('frame', '#5b3f26'), rot=(math.pi / 2 - tilt, 0, 0))
    plane(bw, bh, (0.1, 0.0015, 0.1), tex('board', 'ballotBoard.png'), rot=(tilt, 0, 0))


def tent_school():
    """부산 천막 학교: 국방색 천막, 칠판, 낮은 책상."""
    canvas = mat('canvas', '#6b6a45', 1.0)
    box((0.30, 0.26, 0.006), (0, 0.02, 0.003), mat('dirt', '#8b7a5c', 1.0))
    # 지붕(박공 천막): 두 장의 경사면
    L, W, H = 0.2, 0.18, 0.12
    for s in (-1, 1):
        ang = math.atan2(H, W / 2)
        slope = math.hypot(H, W / 2)
        box((slope, L, 0.003), (s * W / 4, 0.06, H / 2 + 0.006), canvas, rot=(0, s * ang, 0))
    # 뒷벽 삼각형
    bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=0.001, depth=0.001)
    bpy.ops.object.delete()
    verts = [(-W / 2, 0.16, 0.006), (W / 2, 0.16, 0.006), (0, 0.16, H + 0.006)]
    me = bpy.data.meshes.new('back')
    me.from_pydata(verts, [], [(0, 1, 2)])
    ob = bpy.data.objects.new('back', me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(canvas)
    # 칠판
    box((0.1, 0.006, 0.055), (0, 0.15, 0.055), mat('bframe', '#5b4128'))
    plane(0.094, 0.047, (0, 0.1465, 0.055), tex('blackboard', 'blackboard.png'))
    # 책상과 앉은 자리
    desk = mat('desk', '#9a7148')
    for x in (-0.045, 0.045):
        for y in (0.06, 0.0):
            box((0.05, 0.022, 0.004), (x, y, 0.026), desk)
            for dx in (-0.022, 0.022):
                box((0.003, 0.018, 0.024), (x + dx, y, 0.014), desk)
            box((0.04, 0.012, 0.012), (x, y - 0.025, 0.012), mat('mat2', '#7d6a4a', 1.0))
    # 줄과 말뚝
    for x in (-0.13, 0.13):
        cyl(0.002, 0.03, (x, -0.06, 0.015), mat('peg', '#5a4632'))


def panmunjom():
    """판문점: 하늘색 회담장 건물 3동과 그 사이를 지나는 낮은 콘크리트 턱(군사 분계선)."""
    blue = mat('blue', '#5b8fd1', 0.6)
    roof = mat('roofb', '#d8dde3', 0.6)
    gravel = mat('gravel', '#a39f95', 1.0)
    box((0.32, 0.22, 0.008), (0, 0, 0.004), gravel)
    box((0.32, 0.01, 0.003), (0, 0, 0.0095), mat('line', '#e7e4dc'))  # 군사 분계선의 콘크리트 턱
    for x in (-0.09, 0.0, 0.09):
        box((0.06, 0.12, 0.05), (x, 0, 0.033), blue)
        box((0.066, 0.126, 0.006), (x, 0, 0.061), roof)
        for y in (-0.03, 0.03):
            box((0.002, 0.02, 0.016), (x - 0.0305, y, 0.035), mat('pwin', '#2d3a44', 0.3))
        box((0.018, 0.002, 0.032), (x, -0.0605, 0.025), mat('pdoor', '#3d5f8f'))
    box((0.26, 0.04, 0.05), (0, 0.095, 0.033), mat('gray', '#b8b6b0'))  # 뒤쪽 건물


MODELS = {
    '3-01': chongdokbu,
    '3-02': declaration,
    '3-03': imjeong,
    '3-04': bond,
    '3-05': dictionary,
    '3-06': train,
    '3-07': tomak,
    '3-08': taegukgi,
    '3-09': sign38,
    '3-10': ballot,
    '3-11': tent_school,
    '3-12': panmunjom,
}


def bounds():
    lo = Vector((1e9, 1e9, 1e9))
    hi = -lo
    for o in bpy.context.scene.objects:
        if o.type != 'MESH':
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


def normalize(target=0.3):
    """바닥을 z=0에, 가운데를 원점에, 가장 긴 가로 변을 target으로."""
    lo, hi = bounds()
    size = max(hi.x - lo.x, hi.y - lo.y)
    s = target / size
    root = bpy.data.objects.new('root', None)
    bpy.context.collection.objects.link(root)
    for o in list(bpy.context.scene.objects):
        if o is not root and o.parent is None:
            o.parent = root
    root.location = (-(lo.x + hi.x) / 2 * s, -(lo.y + hi.y) / 2 * s, -lo.z * s)
    root.scale = (s, s, s)
    bpy.context.view_layer.update()
    # 부모를 풀면서 변형을 굽는다(내보낸 파일에 빈 노드가 남지 않게).
    for o in list(root.children):
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    bpy.data.objects.remove(root)
    for o in bpy.context.scene.objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = next(iter(bpy.context.scene.objects))
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def render(path):
    scene = bpy.context.scene
    lo, hi = bounds()
    center = (lo + hi) / 2
    radius = (hi - lo).length / 2
    cam_data = bpy.data.cameras.new('cam')
    cam_data.lens = 50
    cam = bpy.data.objects.new('cam', cam_data)
    scene.collection.objects.link(cam)
    direction = Vector((0.55, -1.0, 0.62)).normalized()
    fov = 2 * math.atan(cam_data.sensor_width / 2 / cam_data.lens)
    dist = radius / math.sin(fov / 2) * 1.05
    cam.location = center + direction * dist
    cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    for rot, energy in (((math.radians(50), 0, math.radians(30)), 3.0), ((math.radians(70), 0, math.radians(-120)), 1.2)):
        ld = bpy.data.lights.new('sun', 'SUN')
        ld.energy = energy
        lo_ = bpy.data.objects.new('sun', ld)
        lo_.rotation_euler = rot
        scene.collection.objects.link(lo_)
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.6, 0.6, 0.62, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.world = world
    for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT', 'BLENDER_WORKBENCH'):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = 640
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.view_settings.view_transform = 'Standard'
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    for o in list(scene.objects):
        if o.type in ('CAMERA', 'LIGHT'):
            bpy.data.objects.remove(o)


for mid, build in MODELS.items():
    if ONLY and mid not in ONLY:
        continue
    reset()
    build()
    normalize()
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(GLB_DIR, f'{mid}.glb'),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
    )
    render(os.path.join(PNG_DIR, f'{mid}.png'))
    print('OK', mid)
