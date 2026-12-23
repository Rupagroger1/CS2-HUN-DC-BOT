"""Az 1V1 logó animációja: egy lövedék hátulról átrobban a V-n, lassított felvételen szétrepülnek a szilánkok, a kamera
körbefordul, aztán az idő visszapörög, és a felirat egy villanással újra összecsapódik.

Minden mozgás egyetlen értékből jön (spread): 0 = ép felirat, 1 = szétrepült. A visszapörgetés ettől pontos, és az ismétlésnek
nincs varrata. A betűket a scripts/render-1v1-logo.py adja, itt a V darabjai, a lövedék, a szikrák és a fények készülnek.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Quaternion, Vector
from shapely.geometry import MultiPoint, Point, Polygon
from shapely.ops import voronoi_diagram

from blender3d import add, material, shader, simplify, text_mesh
from dombormu import metal, smoothstep

FPS, FRAMES = 25, 140
HIT, REWIND, SLAM = 18, 80, 100     # átüt; elindul vissza; összecsapódik
WAY = Vector((-.42, .20, 1)).normalized()       # a lövedék iránya: felénk, kissé balra fel, hogy az oldala is látsszon


def spread(frame):
    if not HIT < frame < SLAM:
        return 0
    out = .86 * (1 - math.exp(-(frame - HIT) / 4)) + .30 * (frame - HIT) / (REWIND - HIT)
    return out * (1 - min(1, max(0, (frame - REWIND) / (SLAM - REWIND))) ** 2.2)


def glowing(name, color, strength=1, base=(0, 0, 0)):
    m = material(name, base, 0, .5)
    shader(m).inputs['Emission Color'].default_value = (*color, 1)
    shader(m).inputs['Emission Strength'].default_value = strength
    return m


def outline_of(char):
    bm = bmesh.new()
    bm.from_mesh(text_mesh(char, 0, 1))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(1), verts=bm.verts, edges=bm.edges)
    face = max(bm.faces, key=lambda f: f.calc_area())
    points = simplify(np.array([tuple(v.co)[:2] for v in face.verts]), .004)
    bm.free()
    low, high = points.min(0), points.max(0)
    return points - ((low[0] + high[0]) / 2, low[1])


def prism(name, ring, low, high, mats, outer):
    """Hasáb a körvonalból, elöl keskeny élletöréssel; outer(él közepe): az él az eredeti betű széle-e."""
    center = ring.mean(0)
    k, inner = len(ring), center + (ring - center) * .93
    verts = [(*p, low) for p in ring] + [(*p, high - .012) for p in ring] + [(*p, high) for p in inner]
    faces, slots = [tuple(range(k))[::-1], tuple(range(2 * k, 3 * k))], [2, 0]
    for i in range(k):
        j = (i + 1) % k
        edge = 1 if outer((ring[i] + ring[j]) / 2) else 2
        faces += [(i, j, k + j, k + i), (k + i, k + j, 2 * k + j, 2 * k + i)]
        slots += [edge, 0]
    middle = np.array((*center, (low + high) / 2))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata((np.array(verts) - middle).tolist(), [], faces)
    for m in mats:
        mesh.materials.append(m)
    mesh.polygons.foreach_set('material_index', slots)
    return add(name, mesh), middle


def bullet(length, radius):
    """Rézköpenyes lövedék +Z felé, két hornyolt gyűrűvel és a huzagolás ferde nyomaival."""
    rows = [(0, .0), (0, .80), (.03, .90), (.12, .98)]
    for at in (.20, .30):
        rows += [(at, 1), (at + .008, .93), (at + .035, .93), (at + .043, 1)]
    rows += [(t, 1) for t in np.linspace(.36, .44, 4)]
    rows += [(.44 + .56 * t, max(.03, (1 - t ** 2.15) ** .92)) for t in np.linspace(.03, 1, 44)]
    a = np.linspace(0, 2 * math.pi, 144, endpoint=False)
    rings = []
    for z, r in rows:
        cut = np.where(np.cos(6 * (a + 1.1 * z)) > .72, .955 if z < .52 else 1, 1) if .04 < z else 1
        rings.append(np.stack([radius * r * cut * np.cos(a), radius * r * cut * np.sin(a), np.full(144, (z - .5) * length)], -1))
    rings = np.array(rings)
    n = np.arange(rings.shape[0] * 144).reshape(-1, 144)
    m = np.roll(n, -1, 1)
    mesh = bpy.data.meshes.new('lovedek')
    mesh.from_pydata(rings.reshape(-1, 3).tolist(), [], np.stack([n[:-1], m[:-1], m[1:], n[1:]], -1).reshape(-1, 4).tolist()
                     + [n[-1].tolist()])
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    mesh.set_sharp_from_angle(angle=math.radians(38))
    mesh.materials.append(metal('rez', (.86, .36, .12), .20, 1, .5, spread=.03))
    return add('lovedek', mesh)


def torus(name, radius, thick, mat):
    bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=thick, major_segments=160, minor_segments=10)
    obj = bpy.context.object
    obj.name = name
    obj.data.polygons.foreach_set('use_smooth', np.ones(len(obj.data.polygons), bool))
    obj.data.materials.append(mat)
    return obj


def build(stage, white):
    """A V darabjai a V helyén és méretében, a lövedék, a szikrák, a lökéshullám és a felvillanó fény."""
    rng = np.random.default_rng(11)
    scale, home = stage['scale'], Vector(stage['letters'][1][1])
    ring = outline_of('V')
    shape = Polygon(ring)
    tall = ring[:, 1].max()
    impact = np.array((-.015, tall * .36))
    seeds = [impact + (r * math.cos(t), r * math.sin(t)) for r, t in zip(.06 + .42 * rng.random(38) ** .9, rng.random(38) * 2 * math.pi)]
    seeds = [s for s in seeds if shape.buffer(.03).contains(Point(s))]
    cells = voronoi_diagram(MultiPoint(seeds), envelope=shape.buffer(1))
    edge = shape.exterior
    hot = glowing('izzo', (1, .22, .02), 3, (.50, .51, .54))
    dark = material('v-oldal', (.35, .36, .38), .3, .3, .6)
    pieces = []
    for cell in cells.geoms:
        cut = cell.intersection(shape)
        for part in getattr(cut, 'geoms', [cut]):
            if part.area < 2e-4:
                continue
            points = np.array(part.exterior.coords)[:-1]
            if part.exterior.is_ccw is False:
                points = points[::-1]
            for low, high in ((-.30, .06), (.06, .30)):
                obj, middle = prism('szilank', points, low, high, (white, dark, hot), lambda p: edge.distance(Point(p)) < 2e-3)
                pieces.append((obj, home + Vector(middle) * scale, scale))
    # apró törmelék
    for _ in range(46):
        size = .010 + .022 * rng.random() ** 2
        points = np.array([(math.cos(t), math.sin(t)) for t in sorted(rng.random(4) * 2 * math.pi)]) * size
        if abs(Polygon(points).area) < size * size * .4:
            continue
        obj, _middle = prism('morzsa', points, 0, size * 1.4, (white, dark, hot), lambda p: False)
        at = impact + rng.normal(0, .05, 2)
        pieces.append((obj, home + Vector((*at, .1)) * scale, scale))
    center = home + Vector((*impact, 0)) * scale
    flying = []
    for obj, start, size in pieces:
        obj.parent = stage['root']
        away = Vector((start.x - center.x, start.y - center.y, 0))
        near = max(0, 1 - away.length / .55)
        chip = obj.name.startswith('morzsa')
        side = away.normalized() if away.length > 1e-3 else Vector((1, 0, 0))
        turn = Vector(rng.normal(0, 1, 3)).normalized()
        speed = .20 + .34 * near + .10 * rng.random() + (.22 * rng.random() if chip else 0)
        go = Vector((side.x * .82, side.y * (1.02 if side.y > 0 else .84), 0)) * speed + Vector(rng.normal(0, .035, 3)) + Vector((0, 0, .10 + .45 * near * rng.random() + .25 * rng.random()))
        flying.append((obj, start, size, go, turn, (.35 + 1.1 * rng.random()) * (2.5 if chip else 1)))

    spark = glowing('szikra', (1, .47, .12), 5)
    sparks = []
    for _ in range(80):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
        obj = bpy.context.object
        obj.data.materials.append(spark)
        obj.parent = stage['root']
        t, out = rng.random() * 2 * math.pi, .35 + .65 * rng.random()
        sparks.append((obj, Vector((math.cos(t) * out, math.sin(t) * out * .85, .1 + 1.1 * rng.random())), .5 + rng.random()))

    shot = bullet(.92, .165)
    shot.parent = stage['root']
    # a lövedék mögött maradó légörvények
    air = material('levego', (.75, .84, 1), 0, .1)
    shader(air).inputs['Alpha'].default_value = .30
    rings = [torus('orveny', 1, .035, air) for _ in range(4)]
    wave = torus('lokeshullam', 1, .012, glowing('hullam', (1, .74, .40), 2.2))
    for obj in (*rings, wave):
        obj.parent = stage['root']
    lamp = bpy.data.lights.new('robbanas', 'POINT')
    lamp.color, lamp.shadow_soft_size = (1, .50, .18), .12
    light = add('robbanas', lamp)
    light.parent, light.location = stage['root'], center + Vector((0, 0, .1))
    sweep = bpy.data.lights.new('csillanas', 'AREA')
    sweep.size, sweep.energy = .5, 0
    shine = add('csillanas', sweep)
    shine.location = (0, .4, 1.6)
    stage.update(flying=flying, sparks=sparks, shot=shot, rings=rings, wave=wave, light=light, hot=shader(hot), center=center, shine=shine)


def hide(obj, hidden):
    obj.hide_render = bool(hidden)


def step(stage, frame):
    s = spread(frame)
    since, after = (frame - HIT) / FPS, (frame - SLAM) / FPS
    broken = s > 0
    root = stage['root']
    p = smoothstep(HIT - 6, SLAM + 2, frame)
    shake = math.exp(-9 * after) * math.sin(60 * after) if after >= 0 else (math.exp(-9 * since) * math.sin(60 * since) if since >= 0 else 0)
    root.rotation_euler = (math.radians(7 * math.sin(math.pi * p) + 1.5 * shake), math.radians(24 * math.sin(2 * math.pi * p)), math.radians(1.2 * shake))
    far = 1 - .20 * min(1, s)
    root.scale = (far,) * 3

    ring = math.exp(-6 * after) * math.cos(2 * math.pi * 2.8 * after) * (1 - smoothstep(118, 130, frame)) if after >= 0 else 0
    flash = math.exp(-7 * after) * (1 - smoothstep(118, 130, frame)) if after >= 0 else 0
    # az ütés előtt a V megfeszül, az 1-esek összehúzódnak
    tense = smoothstep(HIT - 12, HIT, frame) if frame <= HIT else 0
    for (letter, home, front), side in zip(stage['letters'], (-1, 0, 1)):
        hide(letter, side == 0 and broken)
        lean = -11 * min(1.1, s) + 7 * ring + 2.5 * tense
        letter.rotation_euler = (0, math.radians(side * 20 * min(1.1, s)), math.radians(side * lean))
        size = stage['scale'] * (1 + (.12 * ring - .05 * tense if side == 0 else -.03 * tense))
        letter.scale = (size,) * 3
        letter.location = (home[0] + side * (.05 * s - .025 * tense), home[1] + (stage['scale'] - size) * .22, home[2] + (.2 * ring if side == 0 else -.1 * s))
        front.inputs['Emission Color'].default_value = (1, 1, 1, 1) if side == 0 else front.inputs['Base Color'].default_value
        front.inputs['Emission Strength'].default_value = float(flash * (.55 if side == 0 else 1.2))

    burst = math.exp(-4.5 * since) if since > 0 and frame < SLAM else 0
    back = smoothstep(REWIND + 6, SLAM, frame) if frame < SLAM else 0
    stage['hot'].inputs['Emission Strength'].default_value = float(.03 + 4 * burst ** 1.6 + 1.8 * back ** 1.5)
    for obj, start, size, go, turn, spin in stage['flying']:
        hide(obj, not broken)
        obj.location = start + go * s
        obj.rotation_euler = Quaternion(turn, spin * s).to_euler()
        obj.scale = (size,) * 3
    for obj, go, life in stage['sparks']:
        # kifelé a robbanáskor, visszafelé a visszapörgetéskor, és egy második, lapos kör az összecsapódáskor
        if broken:
            at, heat, way = go * (1.15 * s) + Vector((0, -.10 * s * s, 0)), max(burst, .22 * life * (1 - .5 * s), back), go
        else:
            drift = 1 - math.exp(-5 * after) if after >= 0 else 0
            way = Vector((go.x, go.y, .15))
            at, heat = way * (.35 + .75 * drift), (max(0, 1 - after * 1.5 / life) if after >= 0 else 0)
        hide(obj, heat < .03)
        obj.location = stage['center'] + at
        thick = .0065 * min(1, .35 + heat)
        obj.scale = (thick, thick, thick * (2 + 9 * max(burst, back, heat if not broken else 0)))
        obj.rotation_euler = way.to_track_quat('Z', 'Y').to_euler()

    shot, along = stage['shot'], -1.0 + 1.42 * s
    hide(shot, not broken)
    shot.location = stage['center'] + WAY * along
    shot.rotation_mode = 'QUATERNION'
    shot.rotation_quaternion = WAY.to_track_quat('Z', 'Y') @ Quaternion((0, 0, 1), 9 * s)
    for k, obj in enumerate(stage['rings']):
        gap = .60 + .22 * k
        place = along - gap
        hide(obj, not broken or s < .55)
        width = (.10 + .055 * k) * smoothstep(.55, .95, s)
        obj.scale = (max(width, 1e-3),) * 3
        obj.location = stage['center'] + WAY * place
        obj.rotation_euler = WAY.to_track_quat('Z', 'Y').to_euler()

    wave = stage['wave']
    t = after if after >= 0 else since
    grown = 1 - math.exp(-7 * t) if t > 0 else 0
    hide(wave, not 0 < t < .42)
    wave.scale = (.12 + .66 * grown, .12 + .66 * grown, max(.02, 1.6 * (1 - t / .42)))
    wave.location = stage['center'] + Vector((0, 0, .3))
    stage['light'].data.energy = float(60 * burst + 22 * back + 70 * flash + (6 if broken else 0))
    # a végén egy fénysáv úszik végig a betűkön
    q = (frame - 112) / 24
    stage['shine'].location = (-2.2 + 4.4 * q, .5, 1.5)
    stage['shine'].rotation_euler = (Vector((0, 0, 0)) - stage['shine'].location).to_track_quat('-Z', 'Y').to_euler()
    stage['shine'].data.energy = float(45 * math.sin(math.pi * q) ** 2) if 0 < q < 1 else 0
    # a képre utólag kerülő ragyogás: erő és szín (a render-1v1-logo.py teszi rá)
    stage['glow'] = float(burst * .8 + flash * .7 + .25 * back)
