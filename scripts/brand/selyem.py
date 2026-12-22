"""Lobogó selyemzászló 3D-ben: a szerverikon háttere (scripts/render-zaszlos-ikon.py).

A selyem egy sűrű rács, aminek a pontjait haladó hullámok mozgatják. Minden hullám egész számú kört tesz meg egy
ismétlés alatt, ezért az animáció vége varrat nélkül folytatódik az elején. A sávok, a varrás és a beleszőtt minta a
szövet saját koordinátáihoz tartozik, így együtt hullámzik vele.
"""
import math

import bpy
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from blender3d import Nodes, add, shader
from dombormu import _picture
from tulipan import CENTER_Y, MARK

HALF = 1.32       # a szövet fele (a kép 2 egység széles, a széle a képen kívül van)
CELLS = 420       # a rács felosztása
SEAM = .414       # a fehér sáv széle a közepétől

# (hullámok száma egységenként x és y irányban, magasság, körök száma ismétlésenként, fázis, élesség)
WAVES = (
    (.56, -.20, .080, 1, .30, .35),
    (.92, .26, .026, 1, .05, .45),
    (1.55, -.55, .0105, 2, .62, .50),
    (.30, .62, .022, 1, .40, .20),
    (2.45, .70, .0042, 3, .15, .40),
)


def drape(u, v, t, gust=None):
    """A szövet pontjai a t. pillanatban (0–1 egy teljes kör). gust(u, v): plusz magasság, pl. egy lökéshullám."""
    turn = 2 * math.pi
    bend = .11 * np.sin(turn * (.42 * v + .18 * u)) + .05 * np.sin(turn * (.8 * v - .3 * u) + 1.1)  # a redők nem nyílegyenesek
    x, y, z = u.copy(), v.copy(), np.zeros_like(u)
    for kx, ky, high, rounds, phase, sharp in WAVES:
        a = turn * (kx * (u + bend) + ky * v + phase - rounds * t)
        a = a + sharp * np.sin(a)
        z += high * np.sin(a)
        size = math.hypot(kx, ky)
        x += .55 * high * kx / size * np.cos(a)  # a szövet a redők felé húzódik össze
        y += .30 * high * ky / size * np.cos(a)
    if gust is not None:
        z += gust(u, v)
    return x, y, z


class Silk:
    def __init__(self, mat):
        n = CELLS + 1
        line = np.linspace(-HALF, HALF, n)
        self.u, self.v = np.meshgrid(line, line)
        i = np.arange(n * n).reshape(n, n)
        faces = np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, 1:], i[1:, :-1]], -1).reshape(-1, 4)
        mesh = bpy.data.meshes.new('selyem')
        mesh.vertices.add(n * n)
        mesh.loops.add(faces.size)
        mesh.polygons.add(len(faces))
        mesh.loops.foreach_set('vertex_index', faces.ravel())
        mesh.polygons.foreach_set('loop_start', np.arange(0, faces.size, 4))
        mesh.polygons.foreach_set('use_smooth', np.ones(len(faces), bool))
        uv = mesh.uv_layers.new(name='szovet')
        where = np.stack([self.u, self.v], -1).reshape(-1, 2)[faces.ravel()]
        uv.data.foreach_set('uv', (where / (2 * HALF) + .5).ravel().astype(np.float32))
        mesh.materials.append(mat)
        self.mesh, self.obj = mesh, add('selyem', mesh)
        self.pose(0)
        mesh.validate()

    def pose(self, t, gust=None):
        points = np.stack(drape(self.u, self.v, t, gust), -1)
        self.mesh.vertices.foreach_set('co', points.reshape(-1).astype(np.float32))
        self.mesh.update()


# --- Anyag -------------------------------------------------------------------------------------------------------------------

def _pattern(n=2640):
    """A szövet rajza két rétegben (0–1): a beleszőtt minta a kékfestő rendje szerint, és a varrás."""
    up, per = 2, n / (2 * HALF)
    img = Image.new('L', (n * up, n * up), 0)
    d = ImageDraw.Draw(img)
    k = per * up
    where = lambda x, y: ((x + HALF) * k, (HALF - y) * k)
    step, size = (.232, .150), .00098
    for band in (1, -1):
        for row in range(6):
            y = band * (SEAM + .088 + row * step[1])
            for col in range(-7, 8):
                cx, cy = where((col + .5 * (row % 2)) * step[0], y)
                if row % 2:
                    r = .0125 * k
                    d.polygon([(cx, cy - r * 1.6), (cx + r, cy), (cx, cy + r * 1.6), (cx - r, cy)], fill=255)
                    continue
                for loops in MARK.values():
                    for hole, loop in enumerate(loops):
                        d.polygon([(cx + px * size * k, cy + (py - CENTER_Y) * size * k) for px, py in loop], fill=0 if hole else 255)
    motif = np.asarray(img.resize((n, n), Image.LANCZOS).filter(ImageFilter.GaussianBlur(.8)), np.float32) / 255
    y = HALF - (np.arange(n) + .5) / per
    x = (np.arange(n) + .5) / per
    seam = np.zeros((n, n), np.float32)
    for side in (1, -1):
        off = side * y - SEAM                                       # kifelé, a színes sávra hajtva
        fold = np.clip((off + .001) / .003, 0, 1) * np.clip((.026 - off) / .004, 0, 1)
        seam += .55 * fold[:, None]
        for at in (.0055, .0205):                                   # két sor apró öltés
            thread = np.exp(-((off - at) / .0017) ** 2)[:, None] * np.clip(np.abs(((x / .0165) % 1) - .5) * 14 - 1.6, 0, 1)[None]
            seam += np.where(fold[:, None] > .5, thread * .8, 0).astype(np.float32)
    return motif, np.clip(seam, 0, 1.4).astype(np.float32)


def _ember(n, uv, motif):
    """A lökéshullám gyűrűje, ami mögött aranyan felizzik a beleszőtt minta. Vissza: az izzás és a két állítható érték."""
    x, y = (n.remap(out, 0, 1, -HALF, HALF) for out in n.new('SeparateXYZ', Vector=uv).outputs[:2])
    radius, power, cx, cy = (n.new('Value') for _ in range(4))
    dx, dy = _math(n, 'SUBTRACT', x, cx.outputs[0]), _math(n, 'SUBTRACT', y, cy.outputs[0])
    away = _math(n, 'SQRT', _math(n, 'ADD', _math(n, 'MULTIPLY', dx, dx), _math(n, 'MULTIPLY', dy, dy)))
    behind = _math(n, 'SUBTRACT', radius.outputs[0], away)                    # pozitív, ahol a hullám már átment
    rise = n.remap(behind, -.05, .03, 0, 1, smooth=True)
    fade = n.remap(behind, .06, .62, 1, 0, smooth=True)
    glow = _math(n, 'MULTIPLY', _math(n, 'MULTIPLY', rise, fade), _math(n, 'MULTIPLY', motif, power.outputs[0]))
    for node in (radius, power, cx, cy):
        node.outputs[0].default_value = 0
    return glow, {'radius': radius.outputs[0], 'power': power.outputs[0], 'x': cx.outputs[0], 'y': cy.outputs[0]}


def _math(n, operation, a, b=None):
    node = n.new('Math', {'operation': operation})
    n.put(node.inputs[0], a)
    if b is not None:
        n.put(node.inputs[1], b)
    return node.outputs[0]


def silk_material(red=(.41, .0032, .014), white=(.93, .935, .945), green=(.003, .255, .085), weave=.10):
    """weave: a szövés szálainak ereje. Vissza: az anyag és a minta felizzásának állítható értékei (radius, power, x, y)."""
    m = bpy.data.materials.new('selyem')
    m.use_nodes = True
    n, b = Nodes(m), shader(m)
    uv = n.new('UVMap', {'uv_map': 'szovet'}).outputs[0]
    motif, seam = _pattern()
    draw = n.new('TexImage', {'interpolation': 'Cubic', 'extension': 'EXTEND', 'image': _picture('szovet', np.stack([motif, seam, seam * 0], -1))},
                 Vector=uv).outputs[0]
    split = n.new('SeparateColor', Color=draw)
    motif, seam = split.outputs[0], split.outputs[1]
    v = n.remap(n.new('SeparateXYZ', Vector=uv).outputs[1], 0, 1, -HALF, HALF)
    colored = _math(n, 'GREATER_THAN', _math(n, 'ABSOLUTE', v), SEAM)
    top = _math(n, 'GREATER_THAN', v, 0)
    tone = lambda c, k: (*(min(1, x * k) for x in c), 1)
    band = n.mix(top, n.mix(motif, tone(green, 1), tone(green, 1.32)), n.mix(motif, tone(red, 1), tone(red, 1.30)))
    color = n.mix(colored, tone(white, 1), band)
    n.put(b.inputs['Base Color'], color)
    n.put(b.inputs['Specular Tint'], color)      # fehér csillanástól a piros rózsaszínnek látszana
    # selyemfény: a szálak irányában elnyúló, a szövet színét felvevő csillanás
    n.put(b.inputs['Metallic'], n.remap(colored, 0, 1, .10, .55))
    n.put(b.inputs['Roughness'], n.remap(motif, 0, 1, .46, .34))
    b.inputs['Anisotropic'].default_value = .55
    n.put(b.inputs['Tangent'], n.new('Tangent', {'direction_type': 'UV_MAP', 'uv_map': 'szovet'}).outputs[0])
    # a szövés szálai, a minta és a varrás domborulata
    pitch = 300 * 2 * math.pi
    axes = n.new('SeparateXYZ', Vector=uv)
    thread = lambda out, k: _math(n, 'SINE', _math(n, 'MULTIPLY', out, pitch * k))
    first = n.bump(_math(n, 'MULTIPLY', thread(axes.outputs[0], 1.0), thread(axes.outputs[1], .72)), weave, .0016)
    second = n.new('Bump', Height=motif, Strength=.30, Distance=.0030, Normal=first).outputs[0]
    n.put(b.inputs['Normal'], n.new('Bump', Height=seam, Strength=.55, Distance=.0060, Normal=second).outputs[0])
    glow, controls = _ember(n, uv, motif)
    b.inputs['Emission Color'].default_value = (1, .50, .10, 1)
    n.put(b.inputs['Emission Strength'], glow)
    return m, controls
