"""A szerverprofil bannere (2026-12-21): valódi 3D-s jelenet, a Blender Cycles motorjával kiszámolva.

Sötét, nedves padlón áll a CS2HUN.HU felirat (Saira Condensed Black, 12 fokos dőléssel, kiemelt, letört élű betűk),
mögötte füstben piros, fehér és zöld reflektorok legyezője (a zászló), körülötte kiömlött és röpülő 7,62-es hüvelyek
és szikrák. Minden saját modell, hivatalos CS2-grafika nincs benne.

Csak a fejlesztői gépen (vagy a felhőben) fut, a szervernek nem kell. Előtte egyszer, a repón kívüli mappába:

    python3 -m venv ~/blender-venv && ~/blender-venv/bin/pip install bpy numpy pillow

Futtatás (a végleges kép 2560x1440, négy magon kb. 10-15 perc; a próba 960x540, kb. fél perc):

    ~/blender-venv/bin/python scripts/render-banner-3d.py [kimenet.png]
    ~/blender-venv/bin/python scripts/render-banner-3d.py --proba proba.png

A méretek a 960x540-es rácson értendők, mint a scripts/render-crosshair.js bannereinél. A Discord ezt a képet sok helyen,
más-más vágással mutatja, ezért a felirat a 193-307. sorban áll, vízszintesen középen (lásd docs/arculat.md).
"""
import math
import os
import random
import sys
import tempfile

import bpy
import numpy as np
from mathutils import Vector
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = os.path.join(ROOT, 'assets', 'fonts', 'SairaCondensed-Black.ttf')
args = sys.argv[1:]
DRAFT = '--proba' in args
paths = [a for a in args if not a.startswith('--')]
OUT = os.path.abspath(paths[0] if paths else os.path.join(ROOT, 'assets', 'branding', 'celkereszt', 'profil-banner.png'))
WIDTH, HEIGHT, SAMPLES = (960, 540, 28) if DRAFT else (2560, 1440, 72)

CAP = 115       # a nagybetűk magassága a 960x540-es rácson
CENTER_Y = 250  # a felirat függőleges közepe ugyanott
SLANT = 12      # a logó betűinek dőlése (fok)

# A fények színe; a zászló sorrendjében, balról jobbra.
RED_LIGHT, WHITE_LIGHT, GREEN_LIGHT = (1, .03, .05), (.90, .95, 1), (.02, 1, .22)

random.seed(4)


def linear(hex_color):
    """#rrggbb -> lineáris RGB (a Blender ezt várja)."""
    v = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in v]


# --- Alapbeállítások ---------------------------------------------------------------------------------------------------

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
cycles = scene.cycles
cycles.device = 'CPU'
cycles.samples = SAMPLES
cycles.use_denoising = True
cycles.denoiser = 'OPENIMAGEDENOISE'
cycles.max_bounces = 6
cycles.volume_bounces = 0
cycles.sample_clamp_indirect = 6
cycles.caustics_reflective = cycles.caustics_refractive = False
scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
scene.view_settings.view_transform = 'Khronos PBR Neutral'  # megtartja a telített pirosat és zöldet (az AgX kifakítja)
world = bpy.data.worlds.new('vilag')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (.004, .005, .008, 1)


def add(name, data):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def aim(obj, loc, to):
    obj.location = loc
    obj.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


# --- Anyagok -------------------------------------------------------------------------------------------------------------

def shader(mat):
    return next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def material(name, color, metallic=0, rough=.4, coat=0, bump=0, bump_scale=40):
    """Alapanyag; a bump finom egyenetlenséget és foltos fényességet ad, hogy ne legyen műanyagszerű."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links, b = m.node_tree.nodes, m.node_tree.links, shader(m)
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metallic
    b.inputs['Roughness'].default_value = rough
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = .08
    if bump:
        coord = nodes.new('ShaderNodeTexCoord')
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = bump_scale
        noise.inputs['Detail'].default_value = 6
        links.new(coord.outputs['Object'], noise.inputs['Vector'])
        bumper = nodes.new('ShaderNodeBump')
        bumper.inputs['Strength'].default_value = bump
        bumper.inputs['Distance'].default_value = .02
        links.new(noise.outputs[0], bumper.inputs['Height'])
        links.new(bumper.outputs[0], b.inputs['Normal'])
        spread = nodes.new('ShaderNodeMapRange')
        spread.inputs['To Min'].default_value = max(.05, rough - .18)
        spread.inputs['To Max'].default_value = min(1, rough + .18)
        links.new(noise.outputs[0], spread.inputs['Value'])
        links.new(spread.outputs[0], b.inputs['Roughness'])
    return m


def letter_paint(name, bottom, top, rough, glow, coat):
    """A betűk festéke: felülről lefelé finoman sötétedik (ettől nem lapos), és egy kicsit magától is világít."""
    m = material(name, linear(top), 0, rough, coat, .08)
    nodes, links, b = m.node_tree.nodes, m.node_tree.links, shader(m)
    coord = nodes.new('ShaderNodeTexCoord')
    split = nodes.new('ShaderNodeSeparateXYZ')
    links.new(coord.outputs['Object'], split.inputs[0])
    ramp = nodes.new('ShaderNodeMapRange')
    ramp.interpolation_type = 'SMOOTHSTEP'
    ramp.inputs['From Max'].default_value = .62
    links.new(split.outputs[1], ramp.inputs['Value'])
    mix = nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    links.new(ramp.outputs[0], mix.inputs[0])
    mix.inputs[6].default_value = (*linear(bottom), 1)
    mix.inputs[7].default_value = (*linear(top), 1)
    links.new(mix.outputs[2], b.inputs['Base Color'])
    links.new(mix.outputs[2], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = glow
    return m


# --- A felirat -----------------------------------------------------------------------------------------------------------

side_paint = material('oldal', (.012, .012, .016), 1, .25, bump=.2, bump_scale=14)
font = bpy.data.fonts.load(FONT)


def word(text, front):
    """Egy szó 3D-ben: a homlokfelülete festett, az oldala sötét fém. Visszaadja a testet és a csúcsait."""
    curve = bpy.data.curves.new(text, 'FONT')
    curve.body, curve.font, curve.size = text, font, 1
    curve.shear = math.tan(math.radians(SLANT))
    curve.space_character = 1.02
    curve.extrude, curve.bevel_depth, curve.bevel_resolution, curve.resolution_u = .15, .02, 3, 16
    curve.offset = -.016  # az élletörés kifelé hízlalná a betűt; ez visszaveszi
    tmp = add(text, curve)
    bpy.context.view_layer.update()
    mesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(tmp)
    mesh.materials.clear()
    mesh.materials.append(front)
    mesh.materials.append(side_paint)
    for p in mesh.polygons:
        p.material_index = 0 if p.normal.z > .6 else 1
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get('co', co)
    return add(text, mesh), co.reshape(-1, 3)


def cap_height():
    curve = bpy.data.curves.new('H', 'FONT')
    curve.body, curve.font = 'H', font
    obj = add('H', curve)
    bpy.context.view_layer.update()
    h = obj.dimensions.y
    bpy.data.objects.remove(obj)
    return h


cap = cap_height()
name_obj, name_co = word('CS2HUN', letter_paint('feher', '#bfc9d8', '#ffffff', .32, .24, .6))
tld_obj, tld_co = word('.HU', letter_paint('piros', '#cf1830', '#ff3448', .28, .56, .8))
# A pont az N lábához igazodik (a dőlés miatt nem a szavak befoglalójához).
tld_x = name_co[name_co[:, 1] < cap * .2][:, 0].max() - tld_co[tld_co[:, 1] < cap * .2][:, 0].min() + .055
middle = (name_co[:, 0].min() + tld_co[:, 0].max() + tld_x) / 2
for obj, x in ((name_obj, 0), (tld_obj, tld_x)):
    obj.scale = (1 / cap,) * 3  # innentől 1 egység = egy nagybetű magassága
    obj.rotation_euler = (math.pi / 2, 0, 0)
    obj.location = ((x - middle) / cap, 0, 0)

# --- Kamera: szemből, alacsonyról; a felirat pontosan a rács megadott soraiba kerül -------------------------------------

FRAME = 960 / CAP  # a képmező szélessége a felirat síkjában
FOV, CAM_Z = math.radians(50), 1.1
distance = FRAME / 2 / math.tan(FOV / 2)
camera = add('kamera', bpy.data.cameras.new('kamera'))
scene.camera = camera
camera.location = (0, -distance, CAM_Z)
camera.rotation_euler = (math.pi / 2, 0, 0)
camera.data.sensor_fit = 'HORIZONTAL'
camera.data.angle = FOV
camera.data.shift_y = (.5 - (270 - CENTER_Y) / CAP - CAM_Z) / FRAME
camera.data.dof.use_dof = True
camera.data.dof.focus_distance = distance - .2
camera.data.dof.aperture_fstop = 1.2

# --- Fények --------------------------------------------------------------------------------------------------------------

lit_text = bpy.data.collections.new('felirat')
lit_cases = bpy.data.collections.new('huvelyek')
lit_text.objects.link(name_obj)
lit_text.objects.link(tld_obj)


def area(loc, to, size, color, energy, size_y=None, only=None):
    light = bpy.data.lights.new('lap', 'AREA')
    light.energy, light.color, light.shape, light.size, light.size_y = energy, color, 'RECTANGLE', size, size_y or size
    obj = add('lap', light)
    aim(obj, loc, to)
    if only:
        obj.light_linking.receiver_collection = only


def spot(loc, to, color, energy, angle, blend=.6, radius=.15):
    light = bpy.data.lights.new('reflektor', 'SPOT')
    light.energy, light.color, light.spot_size, light.spot_blend = energy, color, math.radians(angle), blend
    light.shadow_soft_size = radius
    aim(add('reflektor', light), loc, to)


# Szemből csak a felirat kap fehér fényt, a hüvelyek melegebbet: a padló így sötét marad, a réz pedig aranyszínű.
area((-2.2, -6, 4.6), (0, 0, .45), 3, (1, .98, .96), 680, only=lit_text)
area((3.5, -7.5, 4.5), (0, -1.5, .8), 2.5, (1, .86, .66), 900, only=lit_cases)
area((-5, -6.5, 3), (0, -1.5, .8), 1.2, (1, .93, .82), 450, only=lit_cases)
area((.5, -8.6, .35), (0, -3, .05), 3, (1, .88, .7), 160, .5, only=lit_cases)
area((0, -6, 5), (0, -2, 0), 5, (.8, .88, 1), 60)
# A nyolc nyaláb legyezője a felirat mögül: három piros, két fehér, három zöld.
for x, angle, color, power in (
    (-3.6, -66, RED_LIGHT, 1.2), (-2.7, -50, RED_LIGHT, 1), (-1.7, -33, RED_LIGHT, 1), (-.55, -13, WHITE_LIGHT, 1),
    (.55, 13, WHITE_LIGHT, 1), (1.7, 33, GREEN_LIGHT, 1), (2.7, 50, GREEN_LIGHT, 1), (3.6, 66, GREEN_LIGHT, 1.2),
):
    a = math.radians(angle)
    spot((x, 2.4, .05), (x + 6 * math.sin(a), 3.2, .05 + 6 * math.cos(a)), color, 15000 * power, 14, .25, .02)
# Derengés: hátulról a padlóra és a füstre, oldalról a betűk élére.
spot((-7, 8, 3.4), (-5, -2, 0), RED_LIGHT, 1100, 44)
spot((7, 8, 3.4), (5, -2, 0), GREEN_LIGHT, 1100, 44)
spot((0, 9, 4.2), (0, -2, 0), WHITE_LIGHT, 650, 30)
spot((0, 7.5, .4), (0, 6.5, 4.5), WHITE_LIGHT, 5000, 75, .8, .4)
area((-6.5, .4, 1.3), (-1, 0, .5), 2, RED_LIGHT, 420)
area((6.5, .4, 1.3), (1, 0, .5), 2, GREEN_LIGHT, 420)


# --- Nedves padló: foltokban tükröz, köztük érdesebb ---------------------------------------------------------------------

def build_floor():
    mesh = bpy.data.meshes.new('padlo')
    mesh.from_pydata([(-40, -20, 0), (40, -20, 0), (40, 40, 0), (-40, 40, 0)], [], [(0, 1, 2, 3)])
    m = material('padlo', (.012, .013, .016), 0, .35)
    nodes, links, b = m.node_tree.nodes, m.node_tree.links, shader(m)
    coord = nodes.new('ShaderNodeTexCoord')

    def noise(scale, detail):
        n = nodes.new('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value, n.inputs['Detail'].default_value = scale, detail
        links.new(coord.outputs['Object'], n.inputs['Vector'])
        return n.outputs[0]

    wet = nodes.new('ShaderNodeMapRange')
    for key, v in (('From Min', .40), ('From Max', .60), ('To Min', .06), ('To Max', .34)):
        wet.inputs[key].default_value = v
    links.new(noise(1.3, 5), wet.inputs['Value'])
    links.new(wet.outputs[0], b.inputs['Roughness'])
    grain = nodes.new('ShaderNodeMath')
    grain.operation = 'MULTIPLY'
    links.new(noise(28, 8), grain.inputs[0])
    links.new(wet.outputs[0], grain.inputs[1])
    bumper = nodes.new('ShaderNodeBump')
    bumper.inputs['Strength'].default_value, bumper.inputs['Distance'].default_value = .28, .04
    links.new(grain.outputs[0], bumper.inputs['Height'])
    links.new(bumper.outputs[0], b.inputs['Normal'])
    mesh.materials.append(m)
    add('padlo', mesh)


build_floor()


# --- 7,62x39-es töltény és üres hüvely (forgástestek, a valódi méretekből, 1 egység = 39 mm) ----------------------------

MM = 1 / 39


def lathe(name, profile, z0, mats, segments=40):
    """profile: (sugár mm, magasság mm, anyag sorszáma) alulról fölfelé."""
    turns = [(math.cos(2 * math.pi * i / segments), math.sin(2 * math.pi * i / segments)) for i in range(segments)]
    verts = [(r * MM * c, r * MM * s, (z - z0) * MM) for r, z, _ in profile for c, s in turns]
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


brass = material('rez', (.80, .47, .13), 1, .2, bump=.06, bump_scale=9)
copper = material('vorosrez', (.72, .27, .13), 1, .22, bump=.05, bump_scale=9)
soot = material('korom', (.05, .04, .03), 1, .4)
CASE = [(0, 0, 0), (1.5, 0, 0), (1.6, .15, 0), (4.6, .15, 0), (5.65, .35, 0), (5.65, 1.5, 0), (4.8, 2.3, 0),
        (4.8, 3.1, 0), (5.6, 4, 0), (5, 30, 0), (4.3, 33, 0), (4.25, 38.7, 0)]
BULLET = [(3.95, 38.7, 1), (3.95, 43, 1), (3.7, 46.5, 1), (3.1, 50, 1), (2.2, 53.2, 1), (1.2, 55.4, 1), (.5, 56, 1), (0, 56.1, 1)]
BORE = [(3.9, 38.7, 1), (3.9, 33, 1), (4.4, 29, 1), (4.4, 5, 1), (0, 5, 1)]
cartridge = lathe('tolteny', CASE + BULLET, 28, [brass, copper])
empty_case = lathe('huvely', CASE + BORE, 19, [brass, soot])


def put(mesh, loc, rot, size):
    obj = add('huvely', mesh)
    obj.location, obj.rotation_euler, obj.scale = loc, rot, (size,) * 3
    lit_cases.objects.link(obj)


def lie(x, y, angle, size, mesh=empty_case):
    put(mesh, (x, y, 5.65 * MM * size), (math.pi / 2, random.uniform(0, 6), math.radians(angle)), size)


# A padlón: (x, y, irány, méret); a kisebb y közelebb van a kamerához.
for case in ((-4.3, -1.2, 25, .5), (-3.65, -1.75, -60, .5), (-2.2, -2.3, 15, .5), (-1.2, -3.1, -35, .5), (.15, -2.1, 70, .5),
             (1, -2.9, 20, .5), (2.35, -1.75, -20, .5), (3.2, -2.35, 55, .5), (3.55, -1.3, -70, .5), (1.75, -1.35, 95, .5),
             (-4.4, -.3, -15, .5), (-.35, -5.05, -52, .6), (-1.3, -4.55, 74, .5), (1.72, -3.55, -62, .5)):
    lie(*case)
lie(1.12, -4.85, 24, .58, cartridge)
# A levegőben: (x, y, z), forgatás, méret.
for loc, rot, size in (
    ((-3.2, -.6, 1.62), (1.9, .5, .4), .6), ((-2.35, .2, 1.98), (1.1, .2, 2.3), .55), ((-.9, .3, 1.75), (2.2, .4, 1.2), .5),
    ((.55, -.2, 1.92), (1.2, .3, -.7), .5), ((1.75, -.7, 1.62), (2, -.5, .4), .55), ((-3.75, .8, 2.4), (1.8, 0, 1), .5),
):
    put(empty_case, loc, rot, size)
put(cartridge, (3.2, -.2, 1.85), (1, .6, -.9), .64)


# --- Szikrák: vékony, izzó csíkok a felirat mögül kifelé, három fényességben ---------------------------------------------

def build_sparks():
    bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=.15, radius2=1, depth=1)
    cone = bpy.context.object.data
    bpy.data.objects.remove(bpy.context.object)
    meshes = []
    for power, color in ((9, (1, .36, .07)), (20, (1, .5, .16)), (40, (1, .72, .38))):
        m = material('szikra', (0, 0, 0))
        shader(m).inputs['Emission Color'].default_value = (*color, 1)
        shader(m).inputs['Emission Strength'].default_value = power
        mesh = cone.copy()
        mesh.materials.append(m)
        meshes.append(mesh)
    for _ in range(170):
        a, r = random.gauss(0, .75), random.uniform(.9, 5.2)
        x, y, z = math.sin(a) * r * 1.3 + random.uniform(-1.6, 1.6), random.uniform(-2, 1.6), .4 + math.cos(a) * r * .6
        if z < .03 or abs(a) > 1.5 or (z < 1.12 and abs(x) < 3.3):  # a felirat elé ne kerüljön
            continue
        flight = Vector((x * .9, random.uniform(-.4, .3), z - .3 - .05 * r * r)).normalized()
        length = random.choice([.03, .05, .08, .14, .24, .36]) * random.uniform(.8, 1.3)
        obj = add('szikra', meshes[random.choice([0, 0, 1, 1, 2])])
        obj.location = (x, y, z)
        obj.rotation_mode = 'QUATERNION'
        obj.rotation_quaternion = flight.to_track_quat('Z', 'Y')
        thick = random.uniform(.003, .0065)
        obj.scale = (thick, thick, length)


build_sparks()


# --- Füst: csak a felirat mögött (előtte elmosná a betűket); ebben látszanak a fénynyalábok ------------------------------

def build_smoke():
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 7.6, 4))
    box = bpy.context.object
    box.scale = (34, 14, 9)
    m = bpy.data.materials.new('fust')
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    nodes.remove(shader(m))
    coord, place = nodes.new('ShaderNodeTexCoord'), nodes.new('ShaderNodeMapping')
    place.inputs['Location'].default_value = (5, 1, 2)
    place.inputs['Scale'].default_value = (34 * .35, 14 * .35, 9 * .5)
    noise = nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value, noise.inputs['Detail'].default_value = 1, 5
    noise.inputs['Distortion'].default_value = 1.1
    density = nodes.new('ShaderNodeMapRange')
    for key, v in (('From Min', .44), ('From Max', .66), ('To Min', .012), ('To Max', .32)):
        density.inputs[key].default_value = v
    smoke = nodes.new('ShaderNodeVolumeScatter')
    smoke.inputs['Anisotropy'].default_value = .35
    links.new(coord.outputs['Object'], place.inputs['Vector'])
    links.new(place.outputs[0], noise.inputs['Vector'])
    links.new(noise.outputs[0], density.inputs['Value'])
    links.new(density.outputs[0], smoke.inputs['Density'])
    links.new(smoke.outputs[0], next(n for n in nodes if n.type == 'OUTPUT_MATERIAL').inputs['Volume'])
    box.data.materials.clear()
    box.data.materials.append(m)


build_smoke()

# --- Számolás, utómunka: a fényes részek ragyogása és enyhe élesítés ------------------------------------------------------


def finish(src, dst):
    img = Image.open(src).convert('RGB')
    k = img.width / 960
    base = np.asarray(img, dtype=np.float32) / 255
    light = (base * (.3, .59, .11)).sum(axis=2, keepdims=True)
    bright = (np.clip((light - .6) / .4, 0, 1) * base).astype(np.float32)
    glow = np.zeros_like(base)
    for radius, amount in ((3, .12), (14, .10)):
        blur = Image.fromarray((bright * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius * k))
        glow += np.asarray(blur, dtype=np.float32) / 255 * amount
    out = 1 - (1 - base) * (1 - glow)
    img = Image.fromarray((np.clip(out, 0, 1) * 255 + .5).astype(np.uint8))
    img.filter(ImageFilter.UnsharpMask(radius=.6 * k, percent=45, threshold=2)).save(dst, optimize=True)


with tempfile.TemporaryDirectory() as tmp:
    raw = os.path.join(tmp, 'nyers.png')
    scene.render.image_settings.file_format = 'PNG'
    scene.render.filepath = raw
    bpy.ops.render.render(write_still=True)
    finish(raw, OUT)
print(f'{OUT} ({WIDTH}x{HEIGHT}, {os.path.getsize(OUT) / 1e6:.1f} MB)')
