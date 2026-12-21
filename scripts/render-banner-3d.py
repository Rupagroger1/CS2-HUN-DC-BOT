"""A szerverprofil bannere (2026-12-21): valódi 3D-s jelenet, a Blender Cycles motorjával kiszámolva.

Sötét, nedves padlón áll a CS2HUN.HU felirat (Saira Condensed Black, 12 fokos dőléssel, kiemelt, letört élű betűk),
mögötte füstben piros, fehér és zöld reflektorok legyezője (a zászló), körülötte kiömlött és röpülő 7,62-es hüvelyek
és szikrák. Minden saját modell, hivatalos CS2-grafika nincs benne.

Csak a fejlesztői gépen (vagy a felhőben) fut, a szervernek nem kell. Előtte egyszer, a repón kívüli mappába:

    python3 -m venv ~/blender-venv && ~/blender-venv/bin/pip install bpy numpy pillow

Futtatás (a végleges kép 2560x1440, négy magon kb. 10-15 perc; a próba 960x540, kb. fél perc):

    ~/blender-venv/bin/python scripts/render-banner-3d.py [kimenet.png]
    ~/blender-venv/bin/python scripts/render-banner-3d.py --proba proba.png
    ~/blender-venv/bin/python scripts/render-banner-3d.py --reszlet=0.1,0.3,0.5,0.6 reszlet.png   (csak egy részlet, élesben)

A méretek a 960x540-es rácson értendők, mint a scripts/render-crosshair.js bannereinél. A Discord ezt a képet sok helyen,
más-más vágással mutatja, ezért a felirat a 193-307. sorban áll, vízszintesen középen (lásd docs/arculat.md).
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'brand'))
from blender3d import (  # noqa: E402
    BRANDING, GREEN_LIGHT, RED_LIGHT, WHITE_LIGHT, add, area, brass, cap_height, finish, lathe, letter_paint, material, new_scene,
    render, shader, smoke, spot, word, Nodes,
)
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

args = sys.argv[1:]
DRAFT = '--proba' in args
CROP = next(([float(v) for v in a.split('=')[1].split(',')] for a in args if a.startswith('--reszlet=')), None)
paths = [a for a in args if not a.startswith('--')]
OUT = os.path.abspath(paths[0] if paths else os.path.join(BRANDING, 'celkereszt', 'profil-banner.png'))
WIDTH, HEIGHT, SAMPLES = (960, 540, 28) if DRAFT else (2560, 1440, 72)

CAP = 115       # a nagybetűk magassága a 960x540-es rácson
CENTER_Y = 250  # a felirat függőleges közepe ugyanott

random.seed(4)


scene = new_scene(WIDTH, HEIGHT, SAMPLES)

# --- A felirat -----------------------------------------------------------------------------------------------------------

side_paint = material('oldal', (.012, .012, .016), 1, .25, bump=.2, bump_scale=14)
cap = cap_height()
name_obj, name_co = word('CS2HUN', letter_paint('feher', '#bfc9d8', '#ffffff', .32, .24, .6), side_paint)
tld_obj, tld_co = word('.HU', letter_paint('piros', '#cf1830', '#ff3448', .28, .56, .8), side_paint)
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
    n, b = Nodes(m), shader(m)
    coords = n.coords()
    wet = n.remap(n.noise(coords, 1.3, 5), .40, .60, .06, .34)
    n.put(b.inputs['Roughness'], wet)
    grain = n.new('Math', {'operation': 'MULTIPLY'})
    n.put(grain.inputs[0], n.noise(coords, 28, 8))
    n.put(grain.inputs[1], wet)
    n.put(b.inputs['Normal'], n.bump(grain.outputs[0], .28, .04))
    mesh.materials.append(m)
    add('padlo', mesh)


build_floor()


# --- 7,62x39-es töltény és üres hüvely (forgástestek, a valódi méretekből, 1 egység = 39 mm) ----------------------------

MM = 1 / 39


case_brass = brass()
copper = material('vorosrez', (.72, .27, .13), 1, .22, bump=.05, bump_scale=9)
soot = material('korom', (.05, .04, .03), 1, .4)
CASE = [(0, 0, 0), (1.5, 0, 0), (1.6, .15, 0), (4.6, .15, 0), (5.65, .35, 0), (5.65, 1.5, 0), (4.8, 2.3, 0),
        (4.8, 3.1, 0), (5.6, 4, 0), (5, 30, 0), (4.3, 33, 0), (4.25, 38.7, 0)]
BULLET = [(3.95, 38.7, 1), (3.95, 43, 1), (3.7, 46.5, 1), (3.1, 50, 1), (2.2, 53.2, 1), (1.2, 55.4, 1), (.5, 56, 1), (0, 56.1, 1)]
BORE = [(3.9, 38.7, 1), (3.9, 33, 1), (4.4, 29, 1), (4.4, 5, 1), (0, 5, 1)]
cartridge = lathe('tolteny', CASE + BULLET, 28, [case_brass, copper], MM)
empty_case = lathe('huvely', CASE + BORE, 19, [case_brass, soot], MM)


def put(mesh, loc, rot, size):
    obj = add('huvely', mesh)
    obj.location, obj.rotation_euler, obj.scale = loc, rot, (size,) * 3
    lit_cases.objects.link(obj)


def lie(x, y, angle, size, mesh=empty_case):
    put(mesh, (x, y, 5.65 * MM * size), (math.pi / 2, random.uniform(0, 6), math.radians(angle)), size)


# A padlón: (x, y, irány, méret); a kisebb y közelebb van a kamerához.
for case in ((-4.3, -1.2, 25, .5), (-3.65, -1.75, -60, .5), (-2.2, -2.3, 15, .5), (-1.2, -3.1, -35, .5), (.15, -2.1, 70, .5),
             (1, -2.9, 20, .5), (2.35, -1.75, -20, .5), (2.6, -2.35, 55, .5), (3.05, -1.2, -70, .5), (1.75, -1.35, 95, .5),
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

smoke((0, 7.6, 4), (34, 14, 9), (.012, .32), (34 * .35, 14 * .35, 9 * .5), (5, 1, 2))

finish(render(CROP), WIDTH / 960).save(OUT, optimize=True)
print(f'{OUT} ({os.path.getsize(OUT) / 1e6:.1f} MB)')
