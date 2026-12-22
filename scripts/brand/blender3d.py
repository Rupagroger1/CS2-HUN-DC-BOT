"""A 3D-s képek közös része: jelenet, anyagok, fények, füst, letört élű betűk, forgástestek, utómunka.

Ezt használja a scripts/render-banner-3d.py (a szerverprofil bannere); az újabb 3D-s képek is erre épüljenek, hogy
ugyanabból a világból valók legyenek: azonos betű, réz, füst és fények. A bpy a Blender Python-csomagja (telepítés: a
render-banner-3d.py elején); csak a fejlesztői gépen kell.
"""
import math
import os
import tempfile

import bpy  # ez teszi elérhetővé a bmesh és a mathutils modult, ezért kell előttük állnia
import bmesh
import numpy as np
from mathutils import Vector
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BRANDING = os.path.join(ROOT, 'assets', 'branding')
FONT = os.path.join(ROOT, 'assets', 'fonts', 'SairaCondensed-Black.ttf')
SLANT = 12  # a betűk dőlése (fok), mint a scripts/brand/brand.js-ben

# A reflektorok színe, a zászló sorrendjében.
RED_LIGHT, WHITE_LIGHT, GREEN_LIGHT = (1, .03, .05), (.90, .95, 1), (.02, 1, .22)


def linear(hex_color):
    """#rrggbb -> lineáris RGB (a Blender ezt várja)."""
    v = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in v]


# --- Jelenet ---------------------------------------------------------------------------------------------------------------

def new_scene(width, height, samples, ambient=(.004, .005, .008)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    cycles = scene.cycles
    cycles.device = 'CPU'
    cycles.samples = samples
    cycles.use_denoising = True
    cycles.denoiser = 'OPENIMAGEDENOISE'
    cycles.max_bounces = 6
    cycles.volume_bounces = 0
    cycles.sample_clamp_indirect = 6
    cycles.caustics_reflective = cycles.caustics_refractive = False
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'Khronos PBR Neutral'  # megtartja a telített színeket (az AgX kifakítja)
    world = bpy.data.worlds.new('vilag')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (*ambient, 1)
    return scene


def add(name, data):
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def aim(obj, loc, to):
    obj.location = loc
    obj.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


def area(loc, to, size, color, energy, size_y=None, only=None):
    """Lapfény; only: csak ezt a gyűjteményt világítja meg."""
    light = bpy.data.lights.new('lap', 'AREA')
    light.energy, light.color, light.shape, light.size, light.size_y = energy, color, 'RECTANGLE', size, size_y or size
    obj = add('lap', light)
    aim(obj, loc, to)
    if only:
        obj.light_linking.receiver_collection = only
    return obj


def spot(loc, to, color, energy, angle, blend=.6, radius=.15):
    light = bpy.data.lights.new('reflektor', 'SPOT')
    light.energy, light.color, light.spot_size, light.spot_blend = energy, color, math.radians(angle), blend
    light.shadow_soft_size = radius
    obj = add('reflektor', light)
    aim(obj, loc, to)
    return obj


# --- Anyagok ---------------------------------------------------------------------------------------------------------------

class Nodes:
    """Rövidebb írásmód az anyagok csomóponthálójához."""

    def __init__(self, mat):
        self.nodes, self.links = mat.node_tree.nodes, mat.node_tree.links

    def new(self, kind, props=None, **inputs):
        node = self.nodes.new(f'ShaderNode{kind}')
        for key, v in (props or {}).items():
            setattr(node, key, v)
        for key, v in inputs.items():
            self.put(node.inputs[key.replace('_', ' ')], v)
        return node

    def put(self, socket, v):
        """Érték vagy egy másik csomópont kimenete."""
        if hasattr(v, 'is_output'):
            self.links.new(v, socket)
        else:
            socket.default_value = v

    def coords(self):
        return self.new('TexCoord').outputs['Object']

    def noise(self, vector, scale, detail, distortion=0):
        return self.new('TexNoise', Vector=vector, Scale=scale, Detail=detail, Distortion=distortion).outputs[0]

    def remap(self, value, from_min, from_max, to_min, to_max, smooth=False):
        node = self.new('MapRange', {'interpolation_type': 'SMOOTHSTEP'} if smooth else None, Value=value,
                        From_Min=from_min, From_Max=from_max, To_Min=to_min, To_Max=to_max)
        return node.outputs[0]

    def math(self, operation, a, b=None):
        node = self.new('Math', {'operation': operation})
        self.put(node.inputs[0], a)
        if b is not None:
            self.put(node.inputs[1], b)
        return node.outputs[0]

    def bump(self, height, strength, dist=.02):
        return self.new('Bump', Height=height, Strength=strength, Distance=dist).outputs[0]

    def mix(self, factor, a, b):
        node = self.new('Mix', {'data_type': 'RGBA'})
        for i, v in ((0, factor), (6, a), (7, b)):
            self.put(node.inputs[i], v)
        return node.outputs[2]


def shader(mat):
    return next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def material(name, color, metallic=0, rough=.4, coat=0, bump=0, bump_scale=40):
    """Alapanyag; a bump finom egyenetlenséget és foltos fényességet ad, hogy ne legyen műanyagszerű."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = shader(m)
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metallic
    b.inputs['Roughness'].default_value = rough
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = .08
    if bump:
        n = Nodes(m)
        grain = n.noise(n.coords(), bump_scale, 6)
        n.put(b.inputs['Normal'], n.bump(grain, bump))
        n.put(b.inputs['Roughness'], n.remap(grain, 0, 1, max(.05, rough - .18), min(1, rough + .18)))
    return m


def brass(rough=.2):
    """A töltényhüvelyek reze."""
    return material('rez', (.80, .47, .13), 1, rough, bump=.06, bump_scale=9)


def letter_paint(name, bottom, top, rough, glow, coat, y0=0, y1=.62):
    """A betűk festéke: felülről lefelé finoman sötétedik (ettől nem lapos), és egy kicsit magától is világít."""
    m = material(name, linear(top), 0, rough, coat, .08)
    n, b = Nodes(m), shader(m)
    y = n.new('SeparateXYZ', Vector=n.coords()).outputs[1]
    color = n.mix(n.remap(y, y0, y1, 0, 1, smooth=True), (*linear(bottom), 1), (*linear(top), 1))
    n.put(b.inputs['Base Color'], color)
    n.put(b.inputs['Emission Color'], color)
    b.inputs['Emission Strength'].default_value = glow
    return m


def smoke(loc, size, density, scale, offset):
    """Gomolygó füsttömb; ebben látszanak a fénynyalábok. density: a legritkább és a legsűrűbb rész."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    box = bpy.context.object
    box.scale = size
    m = bpy.data.materials.new('fust')
    m.use_nodes = True
    n = Nodes(m)
    n.nodes.remove(shader(m))
    place = n.new('Mapping', Vector=n.coords(), Location=offset, Scale=scale).outputs[0]
    fog = n.new('VolumeScatter', Density=n.remap(n.noise(place, 1, 5, 1.1), .44, .66, *density), Anisotropy=.35)
    n.put(next(x for x in n.nodes if x.type == 'OUTPUT_MATERIAL').inputs['Volume'], fog.outputs[0])
    box.data.materials.clear()
    box.data.materials.append(m)
    return box


# --- Letört élű betűk --------------------------------------------------------------------------------------------------------

def text_mesh(text, extrude=0, spacing=1.02):
    curve = bpy.data.curves.new(text, 'FONT')
    curve.body, curve.font, curve.size = text, bpy.data.fonts.load(FONT, check_existing=True), 1
    curve.shear = math.tan(math.radians(SLANT))
    curve.space_character, curve.extrude, curve.resolution_u = spacing, extrude, 16
    obj = add(text, curve)
    bpy.context.view_layer.update()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(obj)
    return mesh


def cap_height():
    """A nagybetű magassága 1-es betűméretnél."""
    ys = [v.co.y for v in text_mesh('H').vertices]
    return max(ys) - min(ys)


def simplify(points, tolerance):
    """Douglas–Peucker, zárt körvonalra."""
    def walk(i, j):
        a, b = points[i], points[j % len(points)]
        d, best, at = b - a, 0, None
        for k in range(i + 1, j):
            p = points[k] - a
            dist = abs(d[0] * p[1] - d[1] * p[0]) / np.hypot(*d) if np.hypot(*d) > 1e-9 else np.hypot(*p)
            if dist > best:
                best, at = dist, k
        return [i] if best <= tolerance else walk(i, at) + walk(at, j)

    start = int(np.argmin(points.sum(axis=1)))  # egy biztosan szélső pont
    points = np.roll(points, -start, axis=0)
    far = int(np.argmax(np.hypot(*(points - points[0]).T)))
    return points[walk(0, far) + walk(far, len(points))]


def inset(points, amount):
    """A körvonal beljebb tolva (élenként egyenletesen; a sarkok sarkok maradnak)."""
    prev, nxt = np.roll(points, 1, axis=0), np.roll(points, -1, axis=0)
    unit = lambda v: v / np.hypot(*v.T)[:, None]
    n1, n2 = (np.stack([-v[:, 1], v[:, 0]], axis=1) for v in (unit(points - prev), unit(nxt - points)))
    miter = unit(n1 + n2)
    return points + miter * (amount / np.maximum(.35, (miter * n1).sum(axis=1)))[:, None]


def word(text, front, side, depth=.17, bevel=.02, spacing=1.02, tolerance=.0009):
    """Egy szó 3D-ben, az XY síkban, +Z felé nézve: a homloka festett, az oldala sötét. Visszaadja a testet és a csúcsait.

    Az élletörést nem a Blenderre bízzuk: a betűkészlet körvonalában a sarkok mellett nagyon rövid szakaszok vannak, és
    azokon mind a betűobjektum, mind a bevel módosító apró fekete hibákat hagy. tolerance: az ívek egyszerűsítése.
    """
    bm = bmesh.new()
    bm.from_mesh(text_mesh(text, 0, spacing))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(1), verts=bm.verts, edges=bm.edges)
    outlines = [np.array([tuple(v.co)[:2] for v in f.verts]) for f in bm.faces if abs(f.normal.z) > .9]
    bm.free()
    verts, faces, slots = [], [], []
    for outline in outlines:
        x, y = outline.T
        if (x * np.roll(y, -1) - np.roll(x, -1) * y).sum() < 0:
            outline = outline[::-1]
        outline = simplify(outline, tolerance)
        steps = [0, 22.5, 45, 67.5, 90]
        rings = [(outline, -depth)] + [
            (inset(outline, bevel * (1 - math.cos(math.radians(a)))), depth - bevel + bevel * math.sin(math.radians(a)))
            for a in steps]
        first, k = len(verts), len(outline)
        for ring, z in rings:
            verts += [(px, py, z) for px, py in ring]
        for r in range(len(rings) - 1):
            for i in range(k):
                j = (i + 1) % k
                faces.append((first + r * k + i, first + r * k + j, first + (r + 1) * k + j, first + (r + 1) * k + i))
                slots.append(1 if r == 0 else 0)
        faces.append(tuple(first + (len(rings) - 1) * k + i for i in range(k)))
        slots.append(0)
    mesh = bpy.data.meshes.new(text)
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(front)
    mesh.materials.append(side)
    for p, slot in zip(mesh.polygons, slots):
        p.material_index, p.use_smooth = slot, True
    mesh.set_sharp_from_angle(angle=math.radians(30))
    return add(text, mesh), np.array(verts)


# --- Forgástest ----------------------------------------------------------------------------------------------------------------

def lathe(name, profile, z0, mats, unit=1, segments=40):
    """profile: (sugár, magasság, anyag sorszáma) alulról fölfelé; z0: ez a magasság kerül az origóba."""
    turns = [(math.cos(2 * math.pi * i / segments), math.sin(2 * math.pi * i / segments)) for i in range(segments)]
    verts = [(r * unit * c, r * unit * s, (z - z0) * unit) for r, z, _ in profile for c, s in turns]
    faces, slots = [], []
    for j in range(len(profile) - 1):
        for i in range(segments):
            k = (i + 1) % segments
            faces.append((j * segments + i, j * segments + k, (j + 1) * segments + k, (j + 1) * segments + i))
            slots.append(profile[j][2])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    for m in mats:
        mesh.materials.append(m)
    for p, slot in zip(mesh.polygons, slots):
        p.material_index, p.use_smooth = slot, True
    mesh.set_sharp_from_angle(angle=math.radians(30))
    return mesh


# --- Számolás és utómunka --------------------------------------------------------------------------------------------------------

def render(crop=None):
    """A jelenet képe (PIL). crop: x0, y0, x1, y1 (0-1), csak ez a részlet, a teljes kép felbontásában."""
    scene = bpy.context.scene
    if crop:
        scene.render.use_border = scene.render.use_crop_to_border = True
        scene.render.border_min_x, scene.render.border_max_x = crop[0], crop[2]
        scene.render.border_min_y, scene.render.border_max_y = 1 - crop[3], 1 - crop[1]
    with tempfile.TemporaryDirectory() as tmp:
        scene.render.filepath = os.path.join(tmp, 'kep.png')
        bpy.ops.render.render(write_still=True)
        with Image.open(scene.render.filepath) as img:
            return img.copy()


def finish(img, unit, glow=((3, .12), (14, .10)), sharpen=45):
    """A fényes részek ragyogása és enyhe élesítés. unit: hány képpont az 1-es sugár; glow: (sugár, erősség) párok."""
    base = np.asarray(img.convert('RGB'), dtype=np.float32) / 255
    light = (base * (.3, .59, .11)).sum(axis=2, keepdims=True)
    bright = Image.fromarray((np.clip((light - .6) / .4, 0, 1) * base * 255).astype(np.uint8))
    halo = sum(np.asarray(bright.filter(ImageFilter.GaussianBlur(r * unit)), dtype=np.float32) / 255 * a for r, a in glow)
    out = Image.fromarray(((1 - (1 - base) * (1 - halo)) * 255 + .5).clip(0, 255).astype(np.uint8))
    return out.filter(ImageFilter.UnsharpMask(radius=.6 * unit, percent=sharpen, threshold=2))
