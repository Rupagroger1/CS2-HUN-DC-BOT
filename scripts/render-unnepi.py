"""Ünnepi GIF-ek a bejelentésekhez (2026-12-24): ünnepi C4 a hóban visszaszámol, felrobban, és a robbanásból 3D-s felirat csapódik a
hóba. Utána visszapörög az idő, a bomba összeáll: az ismétlésnek nincs varrata.

Változatok: karacsony (a kijelzőn a végén 12:24, a felirat BOLDOG KARÁCSONYT!), ujev (a kijelzőn és 3D-ben is 2027, tűzijátékkal).
Két lépés (telepítés: a scripts/render-tulipan.py elején; a másodikhoz ffmpeg és gifsicle is kell):

    ~/blender-venv/bin/python scripts/render-unnepi.py karacsony kockak <mappa> [név,név...]    a 3D-s kockák (a már készeket kihagyja)
    ~/blender-venv/bin/python scripts/render-unnepi.py karacsony gif <mappa>                    utómunka: fények, hó, feliratok, GIF

A kockák: a0–a7 (a bomba négy kijelzőállása, a lámpája ki- és bekapcsolva), b00–b30 (robbanás), h00–h71 (a felirat lassú fordulása).
"""
import math
import os
import random
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'brand'))
VARIANT = sys.argv[1] if len(sys.argv) > 1 else 'karacsony'
XMAS = VARIANT != 'ujev'
OUT = os.path.join(ROOT, 'assets', 'branding', 'winter', 'karacsony-bejelentes.gif' if XMAS else 'ujev-2027.gif')
W, H, FPS = 800, 450, 20
BURST, HOLD = 30, 72
DISPLAYS = ['00:03', '00:02', '00:01', '12:24' if XMAS else '2027']


def hold_frame(i):
    """A fordulás oda-vissza ugyanazokat a szögeket járja be: mindegyikből elég egy kocka."""
    i %= HOLD
    mirror = (HOLD // 2 - i) % HOLD
    return min(i, mirror) if HOLD % 4 == 0 else i


# --- 3D ------------------------------------------------------------------------------------------------------------------------------

def frames_3d(folder, only):
    import bpy
    import bmesh
    import numpy as np
    from mathutils import Matrix, Vector
    from blender3d import Nodes, add, aim, area, lathe, linear, material, new_scene, shader, simplify, inset, text_mesh

    rnd = random.Random(2027)
    scene = new_scene(W, H, 22, ambient=(.008, .012, .026))
    scene.render.use_persistent_data = True
    scene.render.film_transparent = True
    scene.render.use_motion_blur = True
    scene.render.motion_blur_shutter = .45
    cam = bpy.data.cameras.new('kamera')
    cam.lens, cam.dof.use_dof, cam.dof.focus_distance, cam.dof.aperture_fstop = 50, True, 8.9, .55
    camera = add('kamera', cam)
    aim(camera, (0, -9, 1.75), (0, 0, .93))
    scene.camera = camera

    red, white, green = linear('#e5394a'), linear('#eef2f7'), linear('#2db56e')
    deep_red, deep_green = linear('#c4122a'), linear('#0c7f45')
    plastic = material('haz', (.022, .024, .03), 0, .42, .3, bump=.05, bump_scale=60)
    key_mat = material('gomb', (.10, .11, .13), 0, .5, .2)
    lcd_mat = material('lcd', (.003, .006, .005), 0, .5)
    satin = material('szalag', deep_red, 0, .3, .5)
    tape = material('pant', deep_green, 0, .35, .4)
    gold = material('arany', (.95, .62, .22), 1, .22)
    wire_mat = material('vezetek', (.012, .05, .025), 0, .4, .3)
    snow_mat = material('ho', (.80, .87, .97), 0, .75, bump=.35, bump_scale=16)
    shader(snow_mat).inputs['Subsurface Weight'].default_value = .15

    def emit(name, color, power):
        m = material(name, [c * .3 for c in color], 0, .3)
        shader(m).inputs['Emission Color'].default_value = (*color, 1)
        shader(m).inputs['Emission Strength'].default_value = power
        return m

    seg_off = material('szegmens', (.010, .020, .014), 0, .4)
    seg_red, seg_green = emit('piros', (1, .02, .015), 2.6), emit('zold', (.02, 1, .16), 1.9)
    led_on, led_off = emit('led', (1, .02, .02), 14), material('led ki', (.12, .005, .005), 0, .2, 1)
    bulbs = [emit(f'izzo{i}', c, 3.2) for i, c in enumerate([(1, .03, .04), (1, .62, .25), (.02, .9, .14)])]

    def candy():
        m = material('cukorpalca', white, 0, .22, 1)
        n = Nodes(m)
        xyz = n.new('SeparateXYZ', Vector=n.coords()).outputs
        turn = n.math('DIVIDE', n.math('ARCTAN2', xyz[1], xyz[0]), 2 * math.pi)
        wave = n.math('FRACT', n.math('ADD', turn, n.math('MULTIPLY', xyz[2], 1.7)))
        edge = n.math('MULTIPLY', n.remap(wave, .0, .02, 0, 1), n.remap(wave, .52, .54, 1, 0))
        n.put(shader(m).inputs['Base Color'], n.mix(edge, (*white, 1), (*deep_red, 1)))
        return m
    candy_mat = candy()

    def rounded(name, size, at, mat, r=.05):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=size, verts=bm.verts)
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=r, segments=4, profile=.5, affect='EDGES')
        bmesh.ops.translate(bm, vec=at, verts=bm.verts)
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        for p in mesh.polygons:
            p.use_smooth = True
        mesh.set_sharp_from_angle(angle=math.radians(40))
        mesh.materials.append(mat)
        return add(name, mesh)

    def tube(points, radius, mat, extrude=0, cyclic=False):
        curve = bpy.data.curves.new('iv', 'CURVE')
        curve.dimensions, curve.bevel_depth, curve.extrude, curve.bevel_resolution, curve.resolution_u = '3D', radius, extrude, 3, 16
        s = curve.splines.new('BEZIER')
        s.bezier_points.add(len(points) - 1)
        for bp, p in zip(s.bezier_points, points):
            bp.co, bp.handle_left_type, bp.handle_right_type = p, 'AUTO', 'AUTO'
        s.use_cyclic_u = cyclic
        curve.materials.append(mat)
        return add('iv', curve)

    def snow(name, balls, squash=.55, voxel=.03):
        """Hókupac: összeolvasztott, lapított gömbök."""
        bm = bmesh.new()
        for x, y, z, r in balls:
            bmesh.ops.create_icosphere(bm, subdivisions=3, radius=r, matrix=Matrix.Translation((x, y, z)) @ Matrix.Diagonal((1, 1, squash, 1)))
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(snow_mat)
        obj = add(name, mesh)
        rm = obj.modifiers.new('remesh', 'REMESH')
        rm.mode, rm.voxel_size, rm.use_smooth_shade = 'VOXEL', voxel, True
        sm = obj.modifiers.new('sima', 'SMOOTH')
        sm.factor, sm.iterations = .5, 6
        return obj

    # --- Hómező ---
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=220, y_segments=160, size=1)
    from mathutils import noise
    for v in bm.verts:
        x, y = v.co.x * 11, v.co.y * 8 + 3
        far = max(0, y - 1)
        z = .16 * noise.noise((x * .35, y * .45, 3)) + .035 * noise.noise((x * 1.9, y * 1.9, 7)) + .03 * far ** 1.35 - .06
        near = math.exp(-(x * x / 7 + y * y / 1.6))
        v.co = (x, y, z * (1 - near) - .05 * near)
    mesh = bpy.data.meshes.new('homezo')
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.materials.append(snow_mat)
    add('homezo', mesh)

    # --- Fenyők a háttérben: sok vékony, lehajló ág, havas végekkel ---
    needle = material('fenyo', (.012, .085, .045), 0, .7)
    def tree(x, y, h, seed):
        r = random.Random(seed)
        verts, faces, slots = [], [], []
        for i in range(1500):
            k = r.random() ** .75
            z, a = h * (.08 + .9 * k), r.random() * 2 * math.pi
            reach = h * .36 * (1 - k) ** .85 * (.7 + .3 * r.random()) + .03
            d, s = Vector((math.cos(a), math.sin(a), 0)), Vector((-math.sin(a), math.cos(a), 0))
            wid = .05 + .06 * reach
            base, mid, tip = d * reach * .15 + Vector((0, 0, z)), d * reach * .65 + Vector((0, 0, z - reach * .20)), d * reach + Vector((0, 0, z - reach * .38))
            f = len(verts)
            verts += [base + s * wid * .4, base - s * wid * .4, mid - s * wid, tip, mid + s * wid]
            faces.append((f, f + 1, f + 2, f + 3, f + 4))
            slots.append(1 if r.random() < .30 else 0)
        m = bpy.data.meshes.new('fenyo')
        m.from_pydata(verts, [], faces)
        m.materials.append(needle)
        m.materials.append(snow_mat)
        for p, slot in zip(m.polygons, slots):
            p.material_index = slot
        add('fenyo', m).location = (x, y, -.05)
        for i in range(34):
            k = (i + .5) / 34
            a = i * 2.4
            reach = h * .36 * (1 - k) ** .85 * .97
            bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=.045, location=(x + math.cos(a) * reach, y + math.sin(a) * reach, h * (.08 + .9 * k) - reach * .34))
            bpy.context.object.data.materials.append(bulbs[i % 3])
    for args in ((-3.75, 2.2, 3.3, 1), (3.8, 2.4, 3.5, 2), (-5.6, 5, 4.2, 3), (5.7, 5.2, 4.0, 4), (-2.6, 6.5, 3.2, 5), (2.5, 7, 3.0, 6)):
        tree(*args)

    # --- A bomba, a saját síkjában (x jobbra, z fel, -y felé néz), aztán hátradöntve ---
    lean = Matrix.Translation((0, .1, .02)) @ Matrix.Rotation(math.radians(-13), 4, 'X') @ Matrix.Rotation(math.radians(-7), 4, 'Z')
    pieces = []  # (testek, középpont, sebesség, forgástengely, forgás)

    def piece(objs, center, vel, spin):
        for o in objs:
            o.rotation_mode = 'QUATERNION'
            o.matrix_world = lean @ o.matrix_world
        axis = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))).normalized()
        bpy.context.view_layer.update()
        pieces.append(([(o, o.matrix_world.copy()) for o in objs], lean @ Vector(center), Vector(vel), axis, spin))

    R, TALL = .235, 1.95
    for i in range(7):
        x = (i - 3) * R * 2.02
        prof = [(0, 0, 0), (R - .05, 0, 0), (R - .012, .015, 0), (R, .05, 0), (R, TALL - .05, 0), (R - .012, TALL - .015, 0), (R - .05, TALL, 0), (0, TALL, 0)]
        obj = add('rud', lathe('rud', prof, TALL / 2, [candy_mat], segments=48))
        obj.location = (x, 0, TALL / 2)
        obj.rotation_euler = (0, 0, i * .9)
        bpy.context.view_layer.update()
        piece([obj], (x, 0, TALL / 2), (x * 5.5 + rnd.uniform(-.8, .8), rnd.uniform(-5, -1) if i % 2 else rnd.uniform(1, 4), 5.5 + rnd.random() * 3), rnd.uniform(5, 11))
    span = 7 * R * 2.02
    for z, s in ((.36, -1), (1.60, 1)):
        piece([rounded('pant', (span + .06, R * 2 + .07, .2), (0, 0, z), tape, .04)], (0, 0, z), (s * 5, -2, 5 + s), 7)

    F = -R - .02  # a doboz hátlapja
    body = [rounded('doboz', (2.16, .34, 1.36), (0, F - .15, .98), plastic, .07),
            rounded('keret', (1.84, .06, .68), (0, F - .33, 1.26), key_mat, .025),
            rounded('lcd', (1.74, .04, .58), (0, F - .35, 1.26), lcd_mat, .015)]
    face = F - .378
    # Hétszegmenses számjegyek
    SEG = {'0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '7': 'abc', ' ': ''}
    digits = []
    dw, dh, th = .25, .42, .058
    for k, cx in enumerate((-.60, -.235, .235, .60)):
        segs = {}
        for name, (sx, sz, horiz) in {'a': (0, 1, 1), 'g': (0, 0, 1), 'd': (0, -1, 1), 'f': (-1, .5, 0), 'b': (1, .5, 0), 'e': (-1, -.5, 0), 'c': (1, -.5, 0)}.items():
            L = (dw if horiz else dh / 2) - .02
            hx = [(-L / 2, 0), (-L / 2 + th / 2, th / 2), (L / 2 - th / 2, th / 2), (L / 2, 0), (L / 2 - th / 2, -th / 2), (-L / 2 + th / 2, -th / 2)]
            pts = [(u, v) if horiz else (v, u) for u, v in hx]
            m = bpy.data.meshes.new('szegmens')
            m.from_pydata([(cx + sx * dw / 2 + u + (sz * dh / 2 + v) * .12, face, 1.26 + sz * dh / 2 + v) for u, v in pts], [], [tuple(range(6))])
            m.materials.append(seg_off)
            segs[name] = add('szegmens', m)
            body.append(segs[name])
        digits.append(segs)
    colon = [rounded('pont', (.06, .012, .06), (dx, face, 1.26 + dz), seg_off, .004) for dx, dz in ((.012, .1), (-.012, -.1))]
    body += colon
    for r in range(2):
        for c in range(6):
            body.append(rounded('gomb', (.2, .07, .13), (-.62 + c * .25, F - .335, .72 - r * .175), key_mat, .02))
    led = lathe('led', [(.065, 0, 0), (.065, .03, 0), (.045, .065, 0), (0, .08, 0)], 0, [led_off], segments=24)
    led = add('led', led)
    led.matrix_world = Matrix.Translation((.93, F - .32, .64)) @ Matrix.Rotation(math.radians(90), 4, 'X')
    body.append(led)
    bpy.context.view_layer.update()
    # Névtábla a kijelző fölött
    for txt, dx, mat in (('CS2HUN', -.36, emit('nev', white, .9)), ('.HU', .145, emit('nev2', red, 1.3))):
        m = text_mesh(txt, .004)
        m.materials.clear()
        m.materials.append(mat)
        o = add('nev', m)
        o.matrix_world = Matrix.Translation((dx * .62 - .02, F - .325, .385)) @ Matrix.Rotation(math.radians(90), 4, 'X') @ Matrix.Scale(.17, 4)
        body.append(o)
    bpy.context.view_layer.update()
    piece(body, (0, F, 1), (.6, -6.5, 6.5), 5)
    # Masni
    bow = []
    for s in (-1, 1):
        bow.append(tube([(0, 0, 0), (s * .34, -.05, .30), (s * .74, 0, .30), (s * .70, .04, .04), (s * .3, .03, -.02), (0, 0, 0)], .012, satin, .13))
        bow.append(tube([(0, -.02, 0), (s * .24, -.20, -.04), (s * .42, -.29, -.24), (s * .62, -.30, -.42)], .012, satin, .10))
    bow.append(rounded('csomo', (.2, .22, .19), (0, -.02, .04), satin, .07))
    for o in bow:
        o.matrix_world = Matrix.Translation((0, -.05, TALL + .05)) @ o.matrix_world
    bpy.context.view_layer.update()
    piece(bow, (0, 0, TALL + .1), (-1.2, -2.5, 9), 8)
    # Hó a rudak tetején
    for side in (-1, 1):
        caps = [(side * (.42 + j * .155), rnd.uniform(-.06, .06), TALL + .02 + rnd.uniform(-.01, .05), .17 + rnd.uniform(0, .07)) for j in range(8)]
        piece([snow('hosapka', caps)], (side, 0, TALL), (side * 3.5, -1, 7), 6)

    # A vezetékek izzósorban végződnek a havon
    def string(points, seed):
        out = [tube(points, .022, wire_mat)]
        for i, (x, y, z) in enumerate(points[2:]):
            m = lathe('izzo', [(.045, 0, 1), (.05, .09, 1), (.075, .13, 0), (.085, .2, 0), (.06, .3, 0), (.02, .37, 0), (0, .38, 0)], 0, [bulbs[(i + seed) % 3], gold], segments=24)
            o = add('izzo', m)
            o.location, o.rotation_euler = (x, y, z + .02), (1.25, 0, (i * 1.9 + seed) % 6.28)
            out.append(o)
        return out
    for s, seed in ((-1, 0), (1, 1)):
        pts = [(s * 1.0, -.45, .55), (s * 1.60, -.72, .40), (s * 1.72, -1.0, .05), (s * 1.42, -1.42, .04), (s * 1.02, -1.62, .04), (s * .58, -1.50, .04), (s * .22, -1.72, .04)]
        objs = string(pts, seed)
        bpy.context.view_layer.update()
        keep = lean.copy()
        lean = Matrix.Identity(4)
        piece(objs, (s * 1.9, -1, .1), (s * 7, -2.5, 4), 4)
        lean = keep
    # Gömbdíszek
    ball_mats = [material('gomb piros', deep_red, .55, .14, 1), material('gomb feher', white, .1, .16, 1), material('gomb zold', deep_green, .55, .14, 1)]
    for x, y, r, k in ((-2.36, -1.70, .18, 2), (-1.99, -1.95, .14, 1), (-2.32, -2.15, .10, 0), (2.36, -1.70, .18, 0), (1.99, -1.95, .14, 2), (2.32, -2.15, .10, 1)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=r, location=(x, y, r - .05))
        ball = bpy.context.object
        bpy.ops.object.shade_smooth()
        ball.data.materials.append(ball_mats[k])
        cap = add('kupak', lathe('kupak', [(r * .24, 0, 0), (r * .24, r * .2, 0), (0, r * .22, 0)], 0, [gold], segments=24))
        cap.matrix_world = Matrix.Translation((x, y, r - .05)) @ Matrix.Rotation(.5, 4, 'Y') @ Matrix.Rotation(.5, 4, 'X') @ Matrix.Translation((0, 0, r * .96))
    # Hórögök, amelyek csak a robbanáskor válnak ki a hóból
    keep, lean = lean, Matrix.Identity(4)
    for i in range(70):
        a, r = rnd.random() * 6.283, rnd.uniform(.3, 1.6)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=rnd.uniform(.03, .11), location=(math.cos(a) * r, math.sin(a) * r * .6, -.16))
        o = bpy.context.object
        o.data.materials.append(snow_mat)
        piece([o], tuple(o.location), (math.cos(a) * rnd.uniform(2, 7), math.sin(a) * 3 - 1, rnd.uniform(4, 10)), 3)

    # --- A felirat ---
    from mathutils.geometry import tessellate_polygon
    from shapely.geometry import LineString, Polygon
    from shapely.ops import unary_union

    cap_h = max(v.co.y for v in text_mesh('H').vertices)
    side_mat = material('oldal', deep_green, 0, .25, 1) if XMAS else material('acel', (.62, .66, .74), 1, .22)

    def enamel(colors):
        """Zománc: egy szín, vagy három sáv alulról fölfelé."""
        m = material('zomanc', colors[0], 0, .2, 1)
        n, b = Nodes(m), shader(m)
        y = n.new('SeparateXYZ', Vector=n.coords()).outputs[1]
        color = (*colors[0], 1)
        for c, edge in zip(colors[1:], (.355, .663)):
            color = n.mix(n.remap(y, cap_h * (edge - .003), cap_h * (edge + .003), 0, 1), color, (*c, 1))
        n.put(b.inputs['Base Color'], color)
        n.put(b.inputs['Emission Color'], color)
        b.inputs['Emission Strength'].default_value = .32
        return m

    def solid_word(text, front, depth, bevel=.022, spacing=1.05):
        """Letört élű szó; a lyukas betűk (O, D, Á) homloka is egy darab. Visszaad: test, alakzat."""
        flat = text_mesh(text, 0, spacing)
        xy = [tuple(v.co)[:2] for v in flat.vertices]
        shape = unary_union([Polygon([xy[i] for i in p.vertices]).buffer(1e-5, join_style=2) for p in flat.polygons if p.area > 1e-9])
        verts, faces, slots, flats = [], [], [], []
        for poly in getattr(shape, 'geoms', [shape]):
            tops = []
            for k, ring in enumerate((poly.exterior, *poly.interiors)):
                pts = np.array(ring.coords)[:-1]
                if ring.is_ccw == (k > 0):
                    pts = pts[::-1]
                pts = simplify(pts, .0012)
                if (ring.length < .02) or len(pts) < 3:
                    continue
                rings = [(pts, -depth)] + [(inset(pts, bevel * (1 - math.cos(math.radians(a)))), depth - bevel + bevel * math.sin(math.radians(a)))
                                           for a in (0, 22.5, 45, 67.5, 90)]
                first, n = len(verts), len(pts)
                for loop, z in rings:
                    verts += [(x, y, z) for x, y in loop]
                for q in range(len(rings) - 1):
                    for i in range(n):
                        j = (i + 1) % n
                        faces.append((first + q * n + i, first + q * n + j, first + (q + 1) * n + j, first + (q + 1) * n + i))
                        slots.append(1 if q == 0 else 0)
                        flats.append(False)
                tops.append(range(first + (len(rings) - 1) * n, first + len(rings) * n))
            index = [i for t in tops for i in t]
            for tri in tessellate_polygon([[Vector(verts[i]) for i in t] for t in tops]):
                tri = [index[i] for i in tri]
                (ax, ay, _), (bx, by, _), (cx, cy, _) = (verts[i] for i in tri)
                faces.append(tuple(tri if (bx - ax) * (cy - ay) - (cx - ax) * (by - ay) > 0 else tri[::-1]))
                slots.append(0)
                flats.append(True)
        mesh = bpy.data.meshes.new(text)
        mesh.from_pydata(verts, [], faces)
        mesh.materials.append(front)
        mesh.materials.append(side_mat)
        for p, slot, level in zip(mesh.polygons, slots, flats):
            p.material_index, p.use_smooth = slot, not level
        mesh.set_sharp_from_angle(angle=math.radians(30))
        return add(text, mesh), shape

    greeting = []  # (test, helye a feliraton belül)
    rows = [('KARÁCSONYT!', [deep_red], .69, .02, .13), ('BOLDOG', [white], .84, .93, .13)] if XMAS else [('2027', [deep_green, white, deep_red], 1.66, 0, .15)]
    for text, colors, tall, z0, depth in rows:
        obj, shape = solid_word(text, enamel(colors), depth)
        size = tall / cap_h
        x0, _, x1, _ = shape.bounds
        local = Matrix.Translation((0, 0, z0)) @ Matrix.Rotation(math.radians(90), 4, 'X') @ Matrix.Scale(size, 4) @ Matrix.Translation((-(x0 + x1) / 2, 0, 0))
        greeting.append((obj, local))
        if XMAS:  # hó a betűk tetején
            balls, x = [], x0
            while x < x1:
                cut = shape.intersection(LineString([(x, -1), (x, 3)]))
                if not cut.is_empty and cut.bounds[3] > cap_h * .93:
                    for d in (-.55, .1, .7):
                        balls.append(((x - (x0 + x1) / 2) * size, -d * depth * size, z0 + cut.bounds[3] * size + rnd.uniform(-.012, .012), rnd.uniform(.045, .075)))
                x += .035
            greeting.append((snow('betuho', balls, .7, .016), Matrix.Identity(4)))
    for o, _ in greeting:
        o.rotation_mode = 'QUATERNION'

    def pose_year(t, sway=0):
        q = max(0, min(1, (t - 1) / 13))
        grow = 0 if q <= 0 else 1 + 2.4 * (q - 1) ** 3 + 1.4 * (q - 1) ** 2  # túllendülő érkezés
        turn = (1 - q) ** 2 * 1.5 + sway
        whole = Matrix.Translation((0, .1, .9 * (1 - q) ** 2 - .05)) @ Matrix.Rotation(turn, 4, 'Z') @ Matrix.Scale(max(.0005, grow), 4)
        for o, local in greeting:
            o.matrix_world = whole @ local

    # --- Fények ---
    area((-4.5, -6, 6), (0, 0, 1), 3.2, (.80, .89, 1), 330)
    area((5, -5, 3.2), (0, 0, 1), 2.2, (1, .90, .80), 110)
    area((-6, 3.2, 3.6), (0, 0, 1), 2.6, (1, .05, .08), 330)
    area((6, 3.2, 3.6), (0, 0, 1), 2.6, (.04, 1, .28), 230)
    area((0, -7, .3), (0, 0, 1.2), 4, (.9, .95, 1), 45, .5)
    blast = bpy.data.lights.new('robbanas', 'POINT')
    blast.color, blast.shadow_soft_size = (1, .62, .30), .5
    blast_obj = add('robbanas', blast)
    blast_obj.location = (0, -1.1, 1.3)

    def show(text, lamp):
        chars = text.replace(':', '')
        on = seg_green if text == DISPLAYS[3] else seg_red
        for ch, segs in zip(chars, digits):
            for name, o in segs.items():
                o.data.materials[0] = on if name in SEG[ch] else seg_off
        for o in colon:
            o.data.materials[0] = on if ':' in text else seg_off
        led.data.materials[0] = led_on if lamp else led_off

    def pose(t):
        """t: a robbanás óta eltelt kockák száma; 0-nál a bomba ép."""
        s = max(0, t) / FPS
        for objs, center, vel, axis, spin in pieces:
            k = 1.5
            d = vel * ((1 - math.exp(-k * s)) / k) + Vector((0, 0, -4.6 * s * s))
            m = Matrix.Translation(center + d) @ Matrix.Rotation(spin * s, 4, axis) @ Matrix.Translation(-center)
            for o, base in objs:
                o.matrix_world = m @ base
        pose_year(t)
        blast.energy = 0 if t <= 0 else 5200 * math.exp(-(t - 1) / 3.2)

    def key(objs, frame):
        for o in objs:
            if o.animation_data and o.animation_data.action and 'q' in o:
                last = o['q']
                if sum(a * b for a, b in zip(last, o.rotation_quaternion)) < 0:
                    o.rotation_quaternion = [-v for v in o.rotation_quaternion]
            o['q'] = list(o.rotation_quaternion)
            for path in ('location', 'rotation_quaternion', 'scale'):
                o.keyframe_insert(path, frame=frame)

    movers = [o for objs, *_ in pieces for o, _ in objs]
    names = [f'a{i}' for i in range(8)] + [f'b{i:02d}' for i in range(BURST + 1)] + sorted({f'h{hold_frame(i):02d}' for i in range(HOLD)})
    names = [x for x in (only or names) if only or not os.path.exists(os.path.join(folder, x + '.png'))]

    def shoot(name):
        scene.render.filepath = os.path.join(folder, name + '.png')
        bpy.ops.render.render(write_still=True)

    scene.render.image_settings.color_mode = 'RGBA'
    pose(0)
    for name in [x for x in names if x[0] == 'a']:
        i = int(name[1:])
        for o, _ in greeting:
            o.hide_render = True
        show(DISPLAYS[i // 2], i % 2)
        shoot(name)
    for o, _ in greeting:
        o.hide_render = False
    todo = [x for x in names if x[0] == 'b']
    if todo:
        show(DISPLAYS[3], True)
        for f in range(-1, BURST + 2):
            pose(f)
            key(movers + [o for o, _ in greeting], f + 10)
            blast.keyframe_insert('energy', frame=f + 10)
        for name in todo:
            scene.frame_set(int(name[1:]) + 10)
            shoot(name)
    todo = [x for x in names if x[0] == 'h']
    if todo:
        for o in movers:
            o.animation_data_clear()
            o.hide_render = True
        for o, _ in greeting:
            o.animation_data_clear()
        blast.animation_data_clear()
        blast.energy = 0
        scene.render.use_motion_blur = False
        for name in todo:
            p = 2 * math.pi * int(name[1:]) / HOLD
            pose_year(99, (.10 if XMAS else .13) * math.sin(p))
            shoot(name)


# --- Utómunka --------------------------------------------------------------------------------------------------------------------------

INTRO, COUNT, PANIC, REWIND = 52, 14, 16, 18     # kockák: 2027 a hurok elején, egy másodperc, a kijelzőn a 2027, visszapörgetés
START = INTRO + REWIND                           # itt áll össze a bomba
BOOM = START + 3 * COUNT + PANIC                 # itt robban
LOSSY = 95                                       # a Discord ingyenes határa 10 MB
FRAMES = BOOM + BURST + (HOLD - INTRO)


def compose(folder, only=None):
    import tempfile

    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

    rng = np.random.default_rng(27)
    SS = 2
    cache = {}
    clamp = lambda v: max(0., min(1., v))
    smooth = lambda v: clamp(v) ** 2 * (3 - 2 * clamp(v))
    RED, WHITE, GREEN, GOLD = (1, .16, .20), (1, .96, .88), (.12, 1, .42), (1, .70, .28)

    def load(name):
        if name not in cache:
            cache[name] = np.asarray(Image.open(os.path.join(folder, name + '.png')).convert('RGBA'), np.float32) / 255
        return cache[name]

    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)

    def blob(x, y, r, color, a, squash=1):
        d = np.hypot(xx - x, (yy - y) / squash) / r
        return (np.clip(1 - d, 0, 1) ** 2 * a)[..., None] * np.array(color, np.float32)

    def cloud(seed, cells):
        """Lágy, gomolygó zaj (0-1), a banner füstjéhez."""
        g, out, amp = np.random.default_rng(seed), 0, 1
        for o in range(5):
            n = cells * 2 ** o
            img = Image.fromarray((g.random((n * H // W + 3, n + 3)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)
            out = out + np.asarray(img, np.float32) / 255 * amp
            amp *= .5
        out = (out - out.min()) / (out.max() - out.min())
        return np.clip((out - .32) / .5, 0, 1) ** 1.4

    smoke_a, smoke_b = cloud(5, 3), cloud(9, 4)
    sky = np.zeros((H, W, 3), np.float32) + np.array([.018, .022, .040], np.float32)
    sky += (blob(120, 40, 420, (.75, .07, .11), .62) + blob(330, 120, 300, (.40, .12, .18), .25)) * smoke_a[..., None]
    sky += (blob(690, 150, 420, (.08, .62, .30), .62) + blob(470, 90, 300, (.20, .28, .32), .35)) * smoke_b[..., None]
    for _ in range(70):  # csillagok
        x, y = rng.integers(0, W), rng.integers(0, 190)
        sky[y, x] += rng.uniform(.12, .5)

    # --- Feliratok ---
    def font(size):
        return ImageFont.truetype(os.path.join(ROOT, 'assets', 'fonts', 'SairaCondensed-Black.ttf'), size)

    def lettering(parts, size, y):
        """Középre zárt, 12 fokban dőlő sor. parts: (szöveg, szín). Visszaad: szín és fedés."""
        k = 3
        f = font(size * k)
        big = Image.new('RGBA', (W * k, size * 2 * k), (255, 255, 255, 0))
        d = ImageDraw.Draw(big)
        total = sum(d.textlength(t, f) for t, _ in parts)
        x = (W * k - total) / 2
        for t, col in parts:
            d.text((x, size * 1.5 * k), t, col, f, anchor='ls')
            x += d.textlength(t, f)
        lean = math.tan(math.radians(12))
        big = big.transform(big.size, Image.AFFINE, (1, lean, -lean * size * 1.15 * k, 0, 1, 0), Image.BICUBIC)
        a = np.asarray(big.resize((W, size * 2), Image.BOX), np.float32)
        pre = np.dstack([a[..., :3] * a[..., 3:] / 255, a[..., 3]])
        out = np.zeros((H, W, 4), np.float32)
        pre = pre[size // 3:] if y == 0 else pre  # a legfelső sor a kép széléhez közel
        out[y:y + len(pre)] = pre[:H - y] / 255
        return out

    title = lettering([('CS2HUN', '#eef2f7'), ('.HU', '#e5394a')], *((56, 0) if XMAS else (62, 2)))
    wish = lettering([('BOLDOG KARÁCSONYT ', '#ffffff'), ('ÉS ', '#ffffff'), ('ÚJ ÉVET!', '#ffffff')], 58, 348)

    def shadow(layer, r, strength):
        img = Image.fromarray((layer[..., 3] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))
        return np.clip(np.asarray(img, np.float32)[..., None] / 255 * strength, 0, 1)
    if XMAS:  # itt maga a köszöntés 3D-s
        wish = wish * 0
    shades = [shadow(title, 7, 1.1), shadow(wish, 8, 1.25)]
    floor = np.clip((yy - 340) / 110, 0, 1)[..., None] ** .8  # a felirat alatt sötétebb a hó

    # --- Tűzijáték ---
    def rocket(birth, x, y, power, color, n, seed, gold=.25, life=26):
        g = np.random.default_rng(seed)
        a, e = g.random(n) * 2 * np.pi, np.sqrt(g.uniform(.25, 1, n))
        if XMAS and birth > BOOM:  # hópehely: hat ág, ágankénti oldalágakkal
            arm, k = g.integers(0, 6, n) * np.pi / 3 + np.pi / 6, np.sqrt(g.random(n))
            twig = g.random(n) < .55
            at, out_ = g.choice([.42, .68, .88], n), g.random(n)
            side = g.choice([-1, 1], n) * np.pi / 3
            px = np.where(twig, at + out_ * .30 * np.cos(side), k)
            py = np.where(twig, out_ * .30 * np.sin(side), 0)
            c, s = np.cos(arm), np.sin(arm)
            return dict(birth=birth, x=x, y=y, vx=(px * c - py * s) * power * .72, vy=(px * s + py * c) * power * .72, cols=np.repeat([color], n, axis=0), life=life * g.uniform(.85, 1, n), end=life, fall=.012)
        speed = power * (1.5 if birth > BOOM else 1) * (.55 + .45 * g.random(n)) * (e if gold < .9 else 1)
        cols = np.where(g.random(n)[:, None] < gold, np.array([GOLD]), np.array([color]))
        return dict(birth=birth, x=x, y=y, vx=np.cos(a) * speed, vy=np.sin(a) * speed, cols=cols, life=life * g.uniform(.7, 1, n), end=life)

    T = BOOM
    shells = [rocket(T, 400, 225, 62, RED, 90, 1, .5, 24), rocket(T, 400, 225, 66, GREEN, 90, 2, .3, 24), rocket(T, 400, 225, 50, WHITE, 90, 3, .4, 22),
              rocket(T + 9, 205, 95, 17, RED, 80, 4), rocket(T + 14, 600, 80, 18, GREEN, 80, 5), rocket(T + 20, 405, 72, 17, WHITE, 80, 6),
              rocket(T + 28, 118, 120, 14, GREEN, 70, 7), rocket(T + 33, 690, 112, 15, RED, 70, 8), rocket(T + 41, 300, 78, 17, GOLD, 80, 9),
              rocket(T + 49, 520, 84, 16, RED, 80, 10), rocket(T + 57, 170, 88, 16, WHITE, 80, 11), rocket(T + 65, 640, 92, 16, GREEN, 80, 12),
              rocket(T + 72, 400, 74, 15, RED, 70, 13, life=22)]

    if XMAS:
        ICE = (.55, .82, 1)
        shells = shells[:3] + [rocket(T + b, x, y, power, color, 150, 20 + i, life=26) for i, (b, x, y, power, color) in enumerate((
            (10, 175, 92, 17, GOLD), (16, 640, 84, 17, ICE), (30, 95, 150, 13, ICE), (37, 705, 140, 14, GOLD), (50, 190, 80, 17, ICE),
            (58, 625, 96, 18, GOLD), (68, 110, 120, 14, GOLD)))]

    def sparks(f):
        """Rakéták fénye az f. kockában: (éles csíkok és ragyogásuk, az ég megvilágítása)."""
        img = Image.new('RGB', (W * SS, H * SS))
        d = ImageDraw.Draw(img)
        light = np.zeros(3, np.float32)
        def at(s, t):
            k = .13
            q = (1 - np.exp(-k * t)) / k
            return s['x'] + s['vx'] * q, s['y'] + s['vy'] * q + s.get('fall', .055) * t * t
        for s in shells:
            t = (f - s['birth'] + 9) % FRAMES - 9
            if t < 0 and s['birth'] > T:  # felszálló csóva
                u = (t + 9) / 9
                y = lambda v: 300 + (s['y'] - 300) * (1 - (1 - v) ** 2)
                x = lambda v: s['x'] + 16 * (1 - v)
                d.line([(x(u) * SS, y(u) * SS), (x(max(0, u - .22)) * SS, y(max(0, u - .22)) * SS)], fill=(200, 150, 80), width=3)
            if not 0 <= t < s['end']:
                continue
            t += .6
            x1, y1 = at(s, t)
            x0, y0 = at(s, max(0, t - 1.7))
            fade = np.clip(1 - t / s['life'], 0, 1) ** .8
            twinkle = np.where(t > 11, .55 + .45 * np.sin(t * 2.6 + np.arange(len(fade)) * 1.7), 1)
            for i in np.nonzero(fade > .02)[0]:
                c = tuple(int(255 * clamp(v * fade[i] * twinkle[i])) for v in s['cols'][i])
                d.line([(x0[i] * SS, y0[i] * SS), (x1[i] * SS, y1[i] * SS)], fill=c, width=3)
            light += np.array(s['cols'].mean(axis=0), np.float32) * math.exp(-t / 5) * .16
        sharp = np.asarray(img.resize((W, H), Image.BOX), np.float32) / 255
        glow = np.asarray(img.resize((W // 2, H // 2), Image.BOX).filter(ImageFilter.GaussianBlur(5)).resize((W, H), Image.BILINEAR), np.float32) / 255
        near = np.asarray(img.resize((W, H), Image.BOX).filter(ImageFilter.GaussianBlur(1.6)), np.float32) / 255
        return sharp * 1.5 + near * 1.1 + glow * 1.6, light

    # --- Hóesés: a hurok alatt egész számú kör; visszapörgetéskor felfelé esik ---
    clock = np.cumsum([-2.2 if INTRO <= f < START else 1 for f in range(FRAMES)])
    total = float(clock[-1])
    n = 75
    flakes = dict(x=rng.random(n) * W, y=rng.random(n), r=np.where(np.arange(n) < 58, rng.uniform(.7, 1.4, n), rng.uniform(1.8, 3, n)),
                  k=np.where(np.arange(n) < 58, 1, 2), p=rng.random(n) * 6.28, a=rng.uniform(.35, .85, n))

    def snowfall(f):
        img = Image.new('L', (W * SS, H * SS))
        d = ImageDraw.Draw(img)
        u = clock[f] / total
        wind = 0
        if f >= BOOM:  # a robbanás szétfújja
            wind = 95 * math.exp(-(f - BOOM) / 9) * (1 - math.exp(-(f - BOOM) / 2))
        for x, y, r, k, p, a in zip(*(flakes[i] for i in ('x', 'y', 'r', 'k', 'p', 'a'))):
            fy = (y + k * u) % 1 * (H + 20) - 10
            fx = x + 9 * math.sin(2 * math.pi * u * 2 + p)
            dx, dy = fx - 400, fy - 220
            m = math.hypot(dx, dy) + 30
            fx, fy = fx + dx / m * wind, fy + dy / m * wind
            d.ellipse([(fx - r) * SS, (fy - r) * SS, (fx + r) * SS, (fy + r) * SS], fill=int(255 * a))
        return np.asarray(img.resize((W, H), Image.BOX), np.float32)[..., None] / 255

    def zoom(img, k, dx=0, dy=0):
        """Nagyítás a kijelző körül és rázkódás."""
        if k == 1 and not dx and not dy:
            return img
        cx, cy = 393, 185
        box = (cx - cx / k - dx, cy - cy / k - dy)
        coef = (1 / k, 0, box[0], 0, 1 / k, box[1])
        return np.dstack([np.asarray(Image.fromarray(img[..., c]).transform((W, H), Image.AFFINE, coef, Image.BICUBIC)) for c in range(img.shape[2])])

    def picture(f):
        light = np.zeros(3, np.float32)
        flash, burst, k, dx, dy = 0, None, 1, 0, 0
        text = 0
        if f < INTRO or f >= BOOM + BURST:                       # 2027
            i = f + HOLD - INTRO if f < INTRO else f - BOOM - BURST
            body = load(f'h{hold_frame(i):02d}')
            text = 1 if f < INTRO - 6 else clamp((INTRO - f) / 6) if f < INTRO else 1
        elif f < START:                                           # visszapörgetés
            u = (f - INTRO + 1) / REWIND
            burst = BURST * (1 - smooth(u) * .6 - u * .4)
            body = load(f'b{int(round(burst)):02d}')
        elif f < BOOM:                                            # visszaszámlálás
            c = f - START
            step = min(3, c // COUNT)
            age = c - step * COUNT
            lamp = age < 4 if step < 3 else age % 4 < 2
            body = load(f'a{step * 2 + lamp}')
            k = 1 + .034 * (step - 1 + smooth((age + 1) / 4)) if step else 1  # ütemre közelít, két ütem közt áll a kép (a fájl is kisebb)
            if step == 3:
                q = age / PANIC
                dx, dy = 2.6 * q * math.sin(age * 2.4), 2.0 * q * math.cos(age * 3.1)
                light = np.array([.02, .16, .06], np.float32) * q
            elif lamp:
                light = np.array([.05, .004, .004], np.float32)
        else:                                                     # robbanás
            burst = f - BOOM
            body = load(f'b{burst:02d}')
            k = 1 + .10 * math.exp(-burst / 2.2)
            shake = 9 * math.exp(-burst / 5)
            dx, dy = shake * math.sin(burst * 2.7), shake * math.cos(burst * 3.7)
            flash = math.exp(-burst / 1.4)
            text = smooth((burst - 15) / 9)
        fire, glow = sparks(f) if f < INTRO or f >= BOOM else (0, 0)
        back = sky * (1 + (0 if XMAS else 3.2) * np.array(glow, np.float32)) + fire + light * .5
        body = zoom(body, k, dx, dy)
        a = body[..., 3:]
        fog = np.clip(1 - np.abs(yy - 196) / 46, 0, 1)[..., None] ** 1.5 * .16  # pára a hómező szélén
        rgb = body[..., :3] * (1 + (0 if XMAS else .5) * np.array(glow, np.float32)) + light * body[..., :3] * 4
        out = back * (1 - a) + rgb * a
        out = out + fog * (np.array([.22, .27, .36], np.float32) - out) * (0.6 + 0.4 * (1 - a))
        out = out + (fire * .12 if not np.isscalar(fire) else 0)
        # A fényes részek ragyogása
        hot = np.clip(out - .72, 0, 1)
        halo = np.dstack([np.asarray(Image.fromarray((hot[..., c] * 255).astype(np.uint8)).resize((W // 4, H // 4), Image.BOX).filter(ImageFilter.GaussianBlur(3.2)).resize((W, H), Image.BILINEAR), np.float32) / 255
                          for c in range(3)])
        out = out + halo * (.5 if XMAS else .9)
        if burst is not None:                                      # tűzgömb, lökéshullám, villanás
            e = burst if f >= BOOM else burst * .9
            ball = math.exp(-e / 4.5)
            r = 90 + 330 * (1 - math.exp(-e / 3))
            puff = (.45 + .75 * smoke_b[..., None])
            out = out + (blob(400, 215, r, (1, .46, .15), .95 * ball) + blob(400, 215, r * .6, (1, .80, .52), .9 * ball)) * puff
            ring = 40 + 470 * (1 - math.exp(-e / 6))
            d = np.hypot(xx - 400, (yy - 245) / .55)
            out = out + (np.exp(-((d - ring) / (7 + e * 1.4)) ** 2) * .75 * math.exp(-e / 6))[..., None] * np.array([1, .88, .70], np.float32)
        out = out + flash * np.array([.80, .70, .56], np.float32)
        if INTRO <= f < START:                                     # visszapörgetés: hideg árnyalat, sávok, mint egy visszatekert felvétel
            q = math.sin(math.pi * (f - INTRO + .5) / REWIND)
            out = out * (1 - q * np.array([.22, .08, 0], np.float32))
            for j in range(3):
                y0 = int((f * 53 + j * 149) % H)
                out[y0:y0 + 5] = np.roll(out[y0:y0 + 5], 14, axis=1) * 1.25 + .05 * q
        if burst is not None:                                      # a kiégő részek lágyan telítődnek, nem lapos fehérbe
            warm = clamp(math.exp(-(burst - 1) / 7))
            out = out * (1 - warm * np.array([-.12, .15, .32], np.float32))
            over = np.maximum(out - .74, 0)
            out = np.minimum(out, .74) + .26 * (1 - np.exp(-over / .40))
        fall = snowfall(f)
        out = out * (1 - fall * .85) + np.array([.93, .96, 1], np.float32) * fall * .85
        if text > 0:
            out = out * (1 - floor * (.25 if XMAS else .62) * text)
            for layer, shade, delay, rise in ((title, shades[0], 0, -14), (wish, shades[1], 0, 16)):
                if text < 1 and f >= BOOM:
                    layer, shade = (np.roll(v, int(round(rise * (1 - text))), axis=0) for v in (layer, shade))
                out = out * (1 - shade * .72 * text)
                out = out * (1 - layer[..., 3:] * text) + layer[..., :3] * text
            t = (f - (BOOM + 34)) / 20                                # csillanás a feliratokon
            if 0 < t < 1:
                band = np.exp(-((xx + yy * .3 - (-60 + 1050 * t)) / 34) ** 2)[..., None]
                out = out + band * (wish[..., 3:] * np.array([.0, -.18, -.55], np.float32) + title[..., 3:] * .4)
        edge = np.hypot((xx - W / 2) / W, (yy - H / 2) / H)[..., None]
        out = out * (1 - np.clip(edge - .42, 0, 1) * 1.1)
        return Image.fromarray((np.clip(out, 0, 1) * 255 + .5).astype(np.uint8))

    if only:
        return [picture(f) for f in only]
    from concurrent.futures import ProcessPoolExecutor
    import multiprocessing
    global _picture
    _picture = picture
    with tempfile.TemporaryDirectory() as tmp:
        with ProcessPoolExecutor(os.cpu_count(), mp_context=multiprocessing.get_context('fork')) as pool:
            for f, img in enumerate(pool.map(_call, range(FRAMES), chunksize=4)):
                img.save(os.path.join(tmp, f'{f:03d}.png'), compress_level=1)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-framerate', str(FPS), '-i', os.path.join(tmp, '%03d.png'), '-filter_complex',
                        '[0]split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
                        '-loop', '0', OUT], check=True)
    subprocess.run(['gifsicle', '-b', '-O3', f'--lossy={LOSSY}', OUT], check=True)
    print(OUT, FRAMES, 'kocka', round(os.path.getsize(OUT) / 1048576, 2), 'MB')


_picture = None


def _call(f):
    return _picture(f)


if __name__ == '__main__':
    mode, folder = sys.argv[2], os.path.abspath(sys.argv[3])
    os.makedirs(folder, exist_ok=True)
    if mode == 'kockak':
        frames_3d(folder, sys.argv[4].split(',') if len(sys.argv) > 4 else None)
    else:
        compose(folder)
