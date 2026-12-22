"""A bot profilképe (2026-12-22): fehér robotfej, a kijelzőjén két világító célkereszt a szeme, a fején zászlószínű fejhallgató.

A háttér teljesen átlátszó, és az egész robot elfér abban a körben, amire a Discord a profilképet vágja.
Futtatás (telepítés: a scripts/render-tulipan.py elején):

    ~/blender-venv/bin/python scripts/render-bot-robot.py ikon        állókép (1024x1024)
    ~/blender-venv/bin/python scripts/render-bot-robot.py animacio    animált kép (512x512, 4 mp)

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
from scipy.ndimage import distance_transform_edt  # noqa: E402
from shapely.geometry import box  # noqa: E402

from blender3d import add, aim, area, finish, material, new_scene, render, shader  # noqa: E402
from dombormu import card, metal, relief, smoothstep  # noqa: E402

ARGS = sys.argv[1:]
DRAFT = '--proba' in ARGS
option = lambda name, default: next((a[len(name) + 3:] for a in ARGS if a.startswith(f'--{name}=')), default)
OUT = os.path.abspath(option('ki', os.path.join(ROOT, 'assets', 'branding', 'bot')))

UNIT, CX, CY = 1 / 256, 256, 302    # a rajz 512x512-es, a kép fele 1
RED, WHITE, GREEN, BLACK = (.60, .004, .020), (.84, .86, .90), (0, .24, .075), (.016, .017, .021)
FPS, FRAMES = 20, 80
BLINK, SHOTS, WINK = 14, (28, 32, 36), 58


def paint(name, color, rough=.24, metallic=.3, coat=.7):
    m = metal(name, color, rough, metallic, coat, spread=.01)
    shader(m).inputs['Coat Roughness'].default_value = .05
    return m


def smooth(name, rings, caps, mat):
    """Sima felület egymás utáni, azonos pontszámú zárt gyűrűkből; caps: melyik gyűrűt zárja le lap."""
    count, around = rings.shape[:2]
    i = np.arange(count * around).reshape(count, around)
    j = np.roll(i, -1, 1)
    quads = np.stack([i[:-1], j[:-1], j[1:], i[1:]], -1).reshape(-1, 4).tolist()
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(((rings - (256, 256, 0)) * (UNIT, -UNIT, UNIT)).reshape(-1, 3).tolist(), [],
                     quads + [i[k, ::-1 if k else 1].tolist() for k in caps])
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    mesh.set_sharp_from_angle(angle=math.radians(50))
    mesh.materials.append(mat)
    return add(name, mesh)


def pillow(x, y, a, b, n, mat, z, wide, high, crown=3):
    """Párnás test szuperellipszis alappal: a pereme wide szélesen, negyed ellipszisben emelkedik, a közepe crown-nal domborodik."""
    t = np.linspace(0, 2 * math.pi, 512, endpoint=False)
    c, s = np.cos(t), np.sin(t)
    # a pontok a sarkokban sűrűbbek: a sugár irányából számolt szuperellipszis
    rings = [(0, 0, -24)]
    rings += [(wide * (1 - math.cos(u)), 0, high * math.sin(u)) for u in np.linspace(0, math.pi / 2, 40)]
    rings += [(wide, q, high + crown * (1 - (1 - q) ** 2) ** 2) for q in np.linspace(0, .98, 30)[1:]]
    out = []
    for inset, q, height in rings:
        w, h = (a - inset) * (1 - q), (b - inset) * (1 - q)
        r = (np.abs(c) ** n + np.abs(s) ** n) ** (-1 / n)
        out.append(np.stack([x + w * r * c, y + h * r * s, np.full(512, z / UNIT + height)], -1))
    return smooth('test', np.stack(out), [-1], mat)


def band(start, end, half, high, mat, z, bevel=0):
    """A pánt egy szakasza: ellipszis keresztmetszet az ív mentén (fok), bevel sugárral lekerekített, sima végekkel."""
    t = np.radians(np.linspace(start, end, 400))
    x, y = CX + 208 * np.cos(t), CY - 24 - 244 * np.sin(t)
    dx, dy = np.gradient(x), np.gradient(y)
    step = np.hypot(dx, dy)
    along = np.concatenate([[0], np.cumsum((step[1:] + step[:-1]) / 2)])
    edge = np.minimum(along, along[-1] - along)
    inset = bevel * (1 - np.sqrt(1 - np.clip(1 - edge / bevel, 0, 1) ** 2)) if bevel else np.zeros(400)
    around = np.arange(96) * 2 * math.pi / 96
    side = np.outer(half - inset, np.cos(around))
    rings = np.stack([x[:, None] - side * (dy / step)[:, None], y[:, None] + side * (dx / step)[:, None],
                      z / UNIT + np.outer(high - inset, np.sin(around))], -1)
    return smooth('pant', rings, [0, -1], mat)


def eye(x, y, mat):
    """Célkereszt: négy szár, a közös szülőjük körül mozognak; a z tengelyük a kijelző síkjára merőleges."""
    root = add('szem', None)
    root.location = ((x - 256) * UNIT, (256 - y) * UNIT, 0)
    arms = []
    for c, s in ((1, 0), (0, 1), (-1, 0), (0, -1)):
        bar = box(15, -13, 57, 13).buffer(-3.5).buffer(3.5, 10)
        loop = [(u * c - v * s, -(u * s + v * c)) for u, v in list(bar.exterior.coords)[:-1]]
        arm = relief('szar', [loop], [(0, 0), (1.5, 1.5), (4, 1.7)], mat, UNIT, z=.428, depth=2)
        arm.parent = root
        arms.append((arm, c, s))
    return root, arms


def scene(size, samples):
    view = new_scene(size, size, samples, (.030, .031, .035))
    view.render.film_transparent = True
    view.render.image_settings.color_mode = 'RGBA'
    lens = bpy.data.cameras.new('kamera')
    lens.lens, lens.sensor_width = 81.5, 36
    camera = add('kamera', lens)
    aim(camera, (0, 0, 2 * 85 / 36), (0, 0, 0))
    view.camera = camera

    red, white, green = paint('piros', RED), paint('feher', WHITE, .26, 0, .8), paint('zold', GREEN)
    black, glass = paint('fekete', BLACK, .26, .75, .6), paint('uveg', (.004, .0045, .006), .12, 0, 1)
    parts = [band(-6, 186, 17, 19, black, .05)]     # a sötét mag köti össze a pánt színes szakaszait
    parts += [band(a, b, 23, 27, m, .05, 9) for a, b, m in ((116.5, 186, red), (64.5, 115.5, white), (-6, 63.5, green))]
    parts.append(pillow(CX, CY, 178, 192, 2.8, white, .12, 62, 66))
    parts.append(pillow(CX, CY + 4, 147, 138, 3.2, black, .36, 14, 8))
    parts.append(pillow(CX, CY + 4, 133, 124, 3.2, glass, .40, 10, 4))
    parts += [pillow(CX + x, CY - 12, 41, 86, 2.8, m, .16, 24, 44) for x, m in ((-201, red), (201, green))]
    light = material('szem', (0, 0, 0), 0, .4)
    eyes = [eye(CX + x, CY + 4, light) for x in (-67, 67)]
    head = add('fej', None)
    for part in parts + [e[0] for e in eyes]:
        part.parent = head

    sky = card((0, 0, 9), (0, 0, 0), (18, 18), lambda x, y: .12 + .95 * smoothstep(-2, 5, y - .45 * x)
               + 1.5 * np.exp(-((x * .7 + y * .7 - 1.6) / .7) ** 2), pixels=1024)
    sky[0].visible_camera = False
    area((-3.2, 4.4, 4.2), (0, 0, 0), 1.5, (1, .985, .96), 420)
    area((3.6, -2.6, 3), (0, 0, 0), 2, (.88, .93, 1), 90)
    area((0, 6, 1.4), (0, 0, 0), 5, (1, 1, 1), 260, .7)
    return dict(head=head, eyes=eyes, light=shader(light))


def move(stage, frame):
    """A fej lassan körbenéz, pislog, lő egy hármas sorozatot (a szemei szétnyílnak és pirosra váltanak), a végén kacsint."""
    t = 2 * math.pi * frame / FRAMES
    spread = kick = 0
    for shot in SHOTS:
        since = (frame - shot) / FPS
        if since >= 0:
            spread += math.exp(-5 * since)
            kick += math.exp(-10 * since)
    fade = 1 - min(1, max(0, (frame - 48) / 12))
    spread, kick = min(1.4, spread) * fade, min(1, kick) * fade
    head = stage['head']
    head.rotation_euler = (math.radians(3 * math.sin(2 * t) - 3 * kick), math.radians(11 * math.sin(t)), 0)
    head.location.z = -.05 * kick
    close = lambda at, hold: max(0, 1 - max(0, abs(frame - at) - hold) / 2)
    for (_, arms), side in zip(stage['eyes'], (-1, 1)):
        shut = max(close(BLINK, .5), close(WINK, 4) if side < 0 else 0)
        for arm, c, s in arms:      # csukva a két vízszintes szár vonallá ér össze, a függőlegesek belelapulnak
            arm.location = ((.021 * spread - 17 * UNIT * shut) * c, .021 * spread * s, 0)
            arm.scale = (1, 1 - .82 * shut if s else 1, 1)
    hot = min(1, spread)
    stage['light'].inputs['Emission Color'].default_value = (1, 1 - .97 * hot, 1 - .94 * hot, 1)
    stage['light'].inputs['Emission Strength'].default_value = 1


def picture(up, size):
    """Körbevágott kép: a színek a robot szélén túl is folytatódnak, így sem sötét, sem világos szegély nem marad."""
    img = render().convert('RGBA')
    if up > 1:
        premultiplied = np.asarray(img, np.float32)
        a = premultiplied[..., 3:] / 255
        both = np.concatenate([premultiplied[..., :3] * a, premultiplied[..., 3:]], -1)
        both = both.reshape(size, up, size, up, 4).mean((1, 3))
        both[..., :3] /= np.maximum(both[..., 3:] / 255, 1e-4)
        img = Image.fromarray((both + .5).clip(0, 255).astype(np.uint8), 'RGBA')
    data = np.asarray(img)
    near = distance_transform_edt(data[..., 3] < 250, return_distances=False, return_indices=True)
    done = finish(Image.fromarray(data[..., :3][near[0], near[1]]), size / 512, glow=((4, .10), (18, .08)), sharpen=25)
    done.putalpha(img.getchannel('A'))
    return done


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
        graph = ('split[a][b];[a]palettegen=max_colors=256:reserve_transparent=1:stats_mode=single[p];'
                 '[b][p]paletteuse=dither=none:new=1:alpha_threshold=128')
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', os.path.join(frames, '%03d.png'),
                        '-filter_complex', graph, '-loop', '0', out], check=True)
        print(f'{out}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    commands = {'ikon': icon, 'animacio': animation}
    chosen = [a for a in ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-bot-robot.py {"|".join(commands)} [--proba] [--ki=mappa] [--kockak=mappa]')
    commands[chosen[0]]()
