"""A tulipánkés és a felirat 3D-ben: domborművek a tulipan.py rajzából, fémek és a dombornyomott lap.

A blender3d.py közös részeire épül. A rajzegység (a nagybetű 80) a `scale` szorzóval lesz térbeli méret.
"""
import math

from blender3d import Nodes, add, aim, material, shader
import bpy
import bmesh
import numpy as np
import shapely
from PIL import Image, ImageDraw, ImageFilter
from shapely.geometry import Polygon

from tulipan import BLADE, CENTER_Y, MARK, PIVOT, circle


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# --- Testek --------------------------------------------------------------------------------------------------------------------

def _mesh(name, verts, faces, mat, sharp):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(mat)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.set_sharp_from_angle(angle=math.radians(sharp))
    obj = add(name, mesh)
    # a nagy lapok normálisa számít, ne a keskeny háromszögeké: így a sík lapok tényleg síknak látszanak
    weighted = obj.modifiers.new('normalis', 'WEIGHTED_NORMAL')
    weighted.keep_sharp, weighted.weight = True, 100
    return obj


def chamfer(width, height, radius=.35, top=2.4):
    """Letört él: (távolság a peremtől, magasság) párok, a törés két élén apró lekerekítéssel (ezeken csillan a fény)."""
    r = radius
    profile = [(0, -height - r * .9)]
    profile += [(r * (1 - math.cos(math.radians(a))), -height - r * .9 + r * .9 * math.sin(math.radians(a))) for a in (30, 60)]
    profile += [(r * 1.1, -height), (width, -r * .3), (width + r * .8, -r * .05), (width + r * 2, 0)]
    return [(d, z + top) for d, z in profile]


def relief(name, loops, profile, mat, scale, at=(0, 0), z=0, depth=8):
    """Test a körvonalakból: a magassága a peremtől mért távolságtól függ (profile), a hegyes végeken is pontosan."""
    shape = shapely.set_precision(shapely.make_valid(Polygon(loops[0], loops[1:])), 1e-4)
    polygons = lambda g: [p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon' and p.area > 1e-6]
    steps, heights = zip(*profile)
    rings = [shape] + [shape.buffer(-d, join_style='mitre', mitre_limit=30) for d in steps[1:]]
    triangles = []
    for i, ring in enumerate(rings):
        band = ring.difference(rings[i + 1]) if i + 1 < len(rings) else ring
        for p in polygons(band):
            triangles += [list(t.exterior.coords)[:3] for t in shapely.constrained_delaunay_triangles(p).geoms if t.area > 1e-9]
    points = np.array([p for t in triangles for p in t])
    z_at = np.interp(shapely.distance(shapely.points(points), shape.boundary), steps, heights)

    index, verts, faces = {}, [], []

    def vertex(x, y, h):
        key = (round(x, 3), round(y, 3), round(h, 3))
        if key not in index:
            index[key] = len(verts)
            verts.append((at[0] + x * scale, at[1] - y * scale, z + h * scale))
        return index[key]

    for i in range(0, len(points), 3):
        face = [vertex(*points[i + j], z_at[i + j]) for j in range(3)]
        if len(set(face)) == 3:
            faces.append(face)
    for p in polygons(shape):  # oldalfal
        for ring in [p.exterior, *p.interiors]:
            c = list(ring.coords)
            faces += [[vertex(*a, heights[0]), vertex(*b, heights[0]), vertex(*b, -depth), vertex(*a, -depth)] for a, b in zip(c, c[1:])]
    return _mesh(name, verts, faces, mat, 24)


def blade(mat, scale, at=(0, 0), z=0, height=5.6, edge=.085, edge_height=.9, depth=6, rows=260):
    """A penge: két, középen gerincben találkozó köszörült lap és keskeny élszalag, soronként kiszámolva."""
    half = sorted((p for p in BLADE if p[0] >= 0), key=lambda p: p[1])
    ys, xs = np.array([p[1] for p in half]), np.array([p[0] for p in half])
    rows_y = ys[0] + (ys[-1] - ys[0]) * (1 - np.cos(np.linspace(0, np.pi, rows))) / 2  # a két végén sűrűbben
    widths = np.interp(rows_y, ys, xs)
    across = (-1, -1 + edge, -.66, -.33, 0, .33, .66, 1 - edge, 1)
    n, verts, faces = len(across), [], []
    for y, w in zip(rows_y, widths):
        k = w / widths.max()  # a köszörülés szöge végig ugyanaz, így a hegy és a szár felé laposodik
        for q in across:
            a = 1 - abs(q)
            h = edge_height * k * a / edge if a <= edge else k * (edge_height + (height - edge_height) * (a - edge) / (1 - edge))
            verts.append((q * w, y, h))
    base = len(verts)
    for y, w in zip(rows_y, widths):
        verts += [(-w, y, -depth), (w, y, -depth)]
    for r in range(rows - 1):
        faces += [(r * n + c, (r + 1) * n + c, (r + 1) * n + c + 1, r * n + c + 1) for c in range(n - 1)]
        faces += [(r * n, base + 2 * r, base + 2 * r + 2, (r + 1) * n), (r * n + n - 1, (r + 1) * n + n - 1, base + 2 * r + 3, base + 2 * r + 1)]
    return _mesh('penge', [(at[0] + x * scale, at[1] - y * scale, z + h * scale) for x, y, h in verts], faces, mat, 7)


def emblem(mats, scale, at=(0, 0), z=0):
    """A teljes jel. mats: bal, penge, jobb, csap anyaga; at: ide kerül a rajz (0, 0) pontja. Vissza: részek név szerint."""
    # a penge a markolatok fölé emelkedik, különben a szára a falukat tükrözné
    out = {'blade': [blade(mats['blade'], scale, at, z + 3.4 * scale, depth=9)]}
    screw = [(0, .6), (.3, 1), (.8, 1.3), (1.35, 1.3), (1.6, .7), (1.9, .7)]
    for side, s in (('left', -1), ('right', 1)):
        out[side] = [relief(side, MARK[side], chamfer(2.1, 2, .4), mats[side], scale, at, z),
                     relief('csap', [circle(s * PIVOT[0], PIVOT[1], 2.75)], screw, mats['pin'], scale, at, z)]
    return out


def center(scale, x=0, y=0):
    """Hova kell tenni a rajzot, hogy a jel köré írt kör középpontja (x, y)-ra essen."""
    return x, y + CENTER_Y * scale


def group(objects, name):
    """Gyűjtemény a célzott fényekhez (blender3d.area: only)."""
    c = bpy.data.collections.new(name)
    for o in objects:
        c.objects.link(o)
    return c


# --- Anyagok, fények --------------------------------------------------------------------------------------------------------------

def metal(name, color, rough, metallic=1, coat=0, grain=(1, 1, 1), scratch=0, spread=.02):
    """Fém finom csiszolással: a csiszolás iránya az, amelyikben a grain kicsi; scratch: a karcok mélysége."""
    m = material(name, color, metallic, rough, coat)
    n, b = Nodes(m), shader(m)
    noise = n.noise(n.new('Mapping', Vector=n.coords(), Scale=grain).outputs[0], 4, 8)
    n.put(b.inputs['Roughness'], n.remap(noise, .3, .7, rough - spread, rough + spread))
    if scratch:
        n.put(b.inputs['Normal'], n.bump(noise, scratch, .004))
    return m


def enamel():
    """A jel négy anyaga: eloxált piros és zöld markolat, szatén penge, fényes csap."""
    return {
        'left': metal('piros', (.62, .006, .024), .30, .70, .5),
        'right': metal('zold', (.002, .235, .075), .30, .70, .5),
        'blade': metal('penge', (.88, .90, .93), .22, grain=(150, 1.3, 1), scratch=.004, spread=.035),
        'pin': metal('csap', (.70, .72, .75), .18),
    }


def _picture(name, pixels):
    """Lineáris kép (sorok felülről lefelé) a memóriából."""
    h, w = pixels.shape[:2]
    img = bpy.data.images.new(name, w, h, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., :3] = pixels[::-1]
    img.pixels = rgba.ravel()
    img.pack()
    return img


def _quad(name, w, h, mat):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [(0, 1, 2, 3)])
    uv = mesh.uv_layers.new()
    for i, c in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[i].uv = c
    mesh.materials.append(mat)
    return add(name, mesh)


def card(loc, to, size, light, strength=1, over=False, pixels=256):
    """Fénylap, amit a fém tükröz. light(x, y): a lap fényessége a saját síkjában, térbeli egységben.

    over: csak hozzáadja a fényét ahhoz, ami mögötte van (mozgó csillanáshoz). Vissza: a test és az erőssége.
    """
    w, h = size
    y, x = np.mgrid[h / 2:-h / 2:pixels * 1j, -w / 2:w / 2:pixels * 1j]
    q = light(x, y)
    m = bpy.data.materials.new('fenylap')
    m.use_nodes = True
    n = Nodes(m)
    n.nodes.remove(shader(m))
    tex = n.new('TexImage', {'extension': 'EXTEND', 'image': _picture('fenylap', np.stack([q, q, q * 1.03], -1))})
    glow = n.new('Emission', Color=tex.outputs[0], Strength=strength)
    surface = glow.outputs[0]
    if over:
        both = n.new('AddShader')
        n.put(both.inputs[0], surface)
        n.put(both.inputs[1], n.new('BsdfTransparent').outputs[0])
        surface = both.outputs[0]
    n.put(next(o for o in n.nodes if o.type == 'OUTPUT_MATERIAL').inputs['Surface'], surface)
    obj = _quad('fenylap', w, h, m)
    aim(obj, loc, to)
    return obj, glow.inputs['Strength']


def stamp(mat, rough, raised, tile=(.84, .99), scale=.0034, strength=.32, depth=.010, pixels=1100):
    """Alig látható dombornyomás egy anyagra: apró jelek és rombuszok, fél lépéssel eltolva, a kékfestő rendje szerint.

    rough, raised: a lap és a dombor érdessége; tile: egy csempe mérete; scale: a jelek nagysága.
    """
    w, h, up = pixels, round(pixels * tile[1] / tile[0]), 2
    img = Image.new('L', (w * up, h * up), 0)
    d = ImageDraw.Draw(img)
    per_unit = w * up / tile[0]
    around = [(i, j) for i in (-1, 0, 1) for j in (-1, 0, 1)]
    for cx, cy in ((.25, .25), (.75, .75)):
        for i, j in around:
            ox, oy, k = (cx + i) * w * up, (cy + j) * h * up, scale * per_unit
            for loops in MARK.values():
                for hole, loop in enumerate(loops):
                    d.polygon([(ox + x * k, oy + (y - CENTER_Y) * k) for x, y in loop], fill=0 if hole else 255)
    for cx, cy in ((.75, .25), (.25, .75)):
        for i, j in around:
            x, y, r = (cx + i) * w * up, (cy + j) * h * up, .028 * per_unit
            d.polygon([(x, y - r * 1.5), (x + r, y), (x, y + r * 1.5), (x - r, y)], fill=255)
    tiled = np.tile(np.asarray(img.resize((w, h), Image.LANCZOS)), (3, 3))  # hogy az elmosás a csempe szélén is folytonos legyen
    soft = np.asarray(Image.fromarray(tiled).filter(ImageFilter.GaussianBlur(3)), np.float32)[h:2 * h, w:2 * w] / 255
    n, b = Nodes(mat), shader(mat)
    where = n.new('Mapping', Vector=n.coords(), Scale=(1 / tile[0], 1 / tile[1], 1)).outputs[0]
    tex = n.new('TexImage', {'interpolation': 'Cubic', 'image': _picture('minta', soft[..., None].repeat(3, -1))}, Vector=where)
    n.put(b.inputs['Normal'], n.bump(tex.outputs[0], strength, depth))
    n.put(b.inputs['Roughness'], n.remap(tex.outputs[0], 0, 1, rough, raised))
    return mat


def stamped_plate(size, color, **pattern):
    """Sötét lap a dombornyomott mintával."""
    return _quad('lap', *size, stamp(material('lap', color, .3, .46), .46, .36, **pattern))


def plain_plate(size, color):
    return _quad('lap', *size, metal('lap', color, .50, .3, spread=.01))
