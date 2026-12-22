"""A bot profilképe (2026-12-22): zománcozott arany érme, fekete gravírozott mezőben arany célkereszttel, körben a zászló színeivel.

Az érme lapja egy sűrű rács, aminek a magasságát és a színét ugyanaz a rajz adja; a célkereszt szárai külön testek, hogy az
animációban szét tudjanak nyílni. Futtatás (telepítés: a scripts/render-tulipan.py elején):

    ~/blender-venv/bin/python scripts/render-bot-erme.py ikon        állókép (1024x1024)
    ~/blender-venv/bin/python scripts/render-bot-erme.py animacio    animált kép (512x512, 4 mp)

    --proba  gyors próba    --ki=mappa    --kockak=mappa  a kész kockák megmaradnak    --csak=0,30  csak ezek a kockák
"""
import math
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'brand'))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

from blender3d import Nodes, add, aim, area, finish, material, new_scene, render, shader  # noqa: E402
from dombormu import _picture, card, metal, relief, smoothstep  # noqa: E402

ARGS = sys.argv[1:]
DRAFT = '--proba' in ARGS
option = lambda name, default: next((a[len(name) + 3:] for a in ARGS if a.startswith(f'--{name}=')), default)
OUT = os.path.abspath(option('ki', os.path.join(ROOT, 'assets', 'branding', 'bot')))

RADIUS = .975                       # az érme sugara (a kép fele 1)
GOLD = (.93, .60, .24)
FPS, FRAMES = 20, 80
SHOTS = (26, 30, 34)                # a hármas sorozat kockái
SHINE = (44, 72)                    # ezalatt fut át a fény


def blur(a, r):
    """Elmosás a teljes pontosság megtartásával."""
    k = np.exp(-(np.arange(-math.ceil(3 * r), math.ceil(3 * r) + 1) / r) ** 2 / 2)
    k /= k.sum()
    pad = len(k) // 2
    for axis in (0, 1):
        wide = np.pad(a, [(pad, pad) if i == axis else (0, 0) for i in (0, 1)], 'edge')
        a = sum(w * np.take(wide, range(i, i + a.shape[axis]), axis) for i, w in enumerate(k))
    return a


def face(n):
    """Az érme lapja: magasság, szín, fém-maszk (n x n)."""
    y, x = np.mgrid[1:-1:n * 1j, -1:1:n * 1j].astype(np.float32)
    r, a = np.hypot(x, y) / RADIUS, np.arctan2(y, x)
    deg = np.degrees(a)
    ramp = lambda lo, hi: smoothstep(lo, hi, r)
    field, band = r < .592, (r > .655) & (r < .805)
    corner = np.abs((deg % 90) - 45) * math.pi / 180 * r        # távolság a négy átlós rekeszfaltól
    wall = (corner < .013) & band
    enamel = (field | band) & ~wall
    # recés perem, a két gyűrű és a rekeszfalak kiemelkednek, a zománc mélyebben ül
    rope = np.abs(np.cos(a * 60 + 9 * (r - .9) * 8)) ** .7
    h = .050 * ramp(.592, .606) * (1 - ramp(.968, .994))
    h = np.where(band, np.where(wall, .046, .020), h)
    h = h + .024 * rope * ramp(.845, .858) * (1 - ramp(.940, .953)) - .010 * (ramp(.836, .845) * (1 - ramp(.953, .962)))
    h = blur(h.astype(np.float32), n / 1000)
    # gravírozás a zománc alatt: a mezőben egymást metsző sugarak, a gyűrűben hullámok
    rays = (.5 + .5 * np.cos(a * 60 + 24 * r)) * (.5 + .5 * np.cos(a * 60 - 24 * r))
    waves = .5 + .5 * np.cos(a * 72 + 34 * r + 3 * np.sin(r * 26))
    flag = np.select([np.abs(deg - 90) < 45, np.abs(deg + 90) < 45], [0, 2], 1)
    tone = np.array([(.52, .002, .014), (.86, .87, .88), (0, .19, .055)], np.float32)[flag] * (.70 + .50 * waves[..., None])
    dark = np.array((.006, .0065, .009), np.float32) * (.5 + 5.5 * rays[..., None])
    color = np.where(enamel[..., None], np.where(field[..., None], dark, tone), np.float32(GOLD))
    return h, color.astype(np.float32), (~enamel).astype(np.float32)


def coin(detail):
    h, color, mask = face(2048)
    m = material('erme', GOLD, 1, .2)
    n, b = Nodes(m), shader(m)
    where = n.new('Mapping', Vector=n.coords(), Location=(.5, .5, 0), Scale=(.5, .5, 1)).outputs[0]
    texture = lambda name, a: n.new('TexImage', {'extension': 'EXTEND', 'image': _picture(name, a)}, Vector=where).outputs[0]
    n.put(b.inputs['Base Color'], texture('szin', color))
    is_metal = texture('fem', mask[..., None].repeat(3, -1))
    for socket, enamel, gold in (('Metallic', .35, 1), ('Roughness', .30, .19), ('Coat Weight', 1, 0)):
        n.put(b.inputs[socket], n.remap(is_metal, 0, 1, enamel, gold))
    b.inputs['Coat Roughness'].default_value = .03

    # körkörös rács: a pereme így tökéletesen sima
    rings, spokes = detail, detail * 3
    r = np.linspace(0, RADIUS, rings)[1:]
    a = np.arange(spokes) * 2 * math.pi / spokes
    x, y = (np.outer(r, f(a)).ravel() for f in (np.cos, np.sin))
    fx, fy = (x + 1) / 2 * 2047, (1 - y) / 2 * 2047
    ix, iy = fx.astype(int), fy.astype(int)
    tx, ty = fx - ix, fy - iy
    z = (h[iy, ix] * (1 - tx) + h[iy, ix + 1] * tx) * (1 - ty) + (h[iy + 1, ix] * (1 - tx) + h[iy + 1, ix + 1] * tx) * ty
    verts = [np.stack([x, y, z], -1), np.stack([RADIUS * np.cos(a), RADIUS * np.sin(a), np.full(spokes, -.10)], -1), [(0, 0, h[1024, 1024])]]
    i = np.arange(rings * spokes).reshape(rings, spokes)        # az utolsó sor az érme oldala
    j = np.roll(i, -1, 1)
    quads = np.stack([i[:-1], i[1:], j[1:], j[:-1]], -1).reshape(-1, 4)
    middle = [(rings * spokes, int(p), int(q)) for p, q in zip(i[0], j[0])]
    mesh = bpy.data.meshes.new('erme')
    mesh.from_pydata(np.concatenate(verts).tolist(), [], quads.tolist() + middle)
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    mesh.set_sharp_from_angle(angle=math.radians(50))
    mesh.materials.append(m)
    return add('erme', mesh)


def scene(size, samples):
    view = new_scene(size, size, samples, (.012, .013, .016))
    camera = bpy.data.cameras.new('kamera')
    camera.lens, camera.sensor_width = 85, 36
    eye = add('kamera', camera)
    aim(eye, (0, 0, 2 * 85 / 36), (0, 0, 0))
    view.camera = eye

    body = coin(300 if DRAFT else 700)
    gold = metal('arany', GOLD, .17, spread=.01)
    unit = 1 / 256
    # a szárak: egyenes hasábok széles, polírozott letöréssel és gerinccel, mint egy karóra számlapindexei
    profile = [(0, 3), (.5, 4), (1, 4.4), (6, 8.4), (6.6, 8.6), (19, 11.2)]
    arms = []
    for q in range(4):
        c, s = ((1, 0), (0, 1), (-1, 0), (0, -1))[q]
        bar = [(u * c - v * s, -(u * s + v * c)) for u, v in ((38, -17), (116, -17), (125, -8), (125, 8), (116, 17), (38, 17))]
        arm = relief('szar', [bar], profile, gold, unit, z=0, depth=2)
        arm.parent = body
        arms.append((arm, c, s))
    dot = relief('pont', [[(17 * math.cos(t), 17 * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 96, endpoint=False)]],
                 [(0, 3), (.5, 4), (1, 4.4)] + [(1 + 15 * (1 - math.cos(t)), 4.4 + 7 * math.sin(t)) for t in np.linspace(.2, 1.5, 9)], gold, unit, depth=2)
    dot.parent = body
    heat = shader(gold)
    heat.inputs['Emission Color'].default_value = (1, .42, .08, 1)

    sky = card((0, 0, 9), (0, 0, 0), (18, 18), lambda x, y: .10 + smoothstep(-1, 5, y - .5 * x) + 1.6 * np.exp(-((x * .8 + y * .6 - 1.2) / .5) ** 2))
    glint = card((0, 0, 8), (0, 0, 0), (26, 26), lambda x, y: np.exp(-((x + .45 * y) / .62) ** 2), 0, over=True, pixels=512)
    for lamp in (sky[0], glint[0]):
        lamp.visible_camera = False
    glint[0].visible_diffuse = False
    area((-3.5, 4.5, 3.2), (0, 0, 0), 1.6, (1, .97, .92), 380)
    area((4, -3, 2.4), (0, 0, 0), 1.6, (.85, .92, 1), 170)
    area((0, 6, 1.2), (0, 0, 0), 5, (1, 1, 1), 260, .6)
    return dict(body=body, arms=arms, heat=heat.inputs['Emission Strength'], glint=glint)


def move(stage, frame):
    """Az érme lassan billeg (közben a fény vándorol rajta), a célkereszt hármas sorozatra szétnyílik, a végén fény fut át."""
    t = 2 * math.pi * frame / FRAMES
    spread = heat = 0
    for shot in SHOTS:
        since = (frame - shot) / FPS
        if since >= 0:
            spread += math.exp(-5.5 * since) * min(1, (since + .025) / .05)
            heat += math.exp(-9 * since)
    fade = 1 - min(1, max(0, (frame - 58) / 14))
    spread, heat = min(1.5, spread) * fade, heat * fade
    stage['body'].rotation_euler = (math.radians(4.5) * math.sin(2 * t), math.radians(10) * math.sin(t), 0)
    stage['body'].location.z = -.03 * min(1, heat)
    for arm, c, s in stage['arms']:
        arm.location = (.062 * spread * c, .062 * spread * s, 0)
    stage['heat'].default_value = .30 * min(1, heat)
    g = min(1, max(0, (frame - SHINE[0]) / (SHINE[1] - SHINE[0])))
    stage['glint'][1].default_value = 5 * math.sin(math.pi * g)
    stage['glint'][0].location.x = -7 + 14 * g


def picture(up, size):
    img = render().convert('RGB')
    if up > 1:
        img = img.resize((size, size), Image.Resampling.BOX)
    return finish(img, size / 512, glow=((3, .10), (14, .08)), sharpen=30)


def icon():
    size, up, samples = (512, 1, 16) if DRAFT else (1024, 2, 40)
    move(scene(size * up, samples), 0)
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, 'bot-ikon.png')
    picture(up, size).save(out, optimize=True)
    print(f'{out}  {os.path.getsize(out) / 1e6:.2f} MB')


def animation():
    size, up, samples = (256, 1, 12) if DRAFT else (512, 2, 16)
    only = [int(f) for f in option('csak', '').split(',') if f]
    stage = scene(size * up, samples)
    with tempfile.TemporaryDirectory() as tmp:
        frames = option('kockak', tmp)
        os.makedirs(frames, exist_ok=True)
        for frame in only or range(FRAMES):
            path = os.path.join(frames, f'{frame:03}.png')
            if not os.path.exists(path):
                move(stage, frame)
                picture(up, size).save(path)
        if only:
            return
        os.makedirs(OUT, exist_ok=True)
        out = os.path.join(OUT, 'bot-ikon.gif')
        graph = ('bilateral=sigmaS=2:sigmaR=0.03,split[a][b];[a]palettegen=max_colors=256:reserve_transparent=0:stats_mode=single[p];'
                 '[b][p]paletteuse=dither=none:new=1')
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', os.path.join(frames, '%03d.png'),
                        '-filter_complex', graph, '-loop', '0', out], check=True)
        print(f'{out}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    commands = {'ikon': icon, 'animacio': animation}
    chosen = [a for a in ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-bot-erme.py {"|".join(commands)} [--proba] [--ki=mappa] [--kockak=mappa]')
    commands[chosen[0]]()
