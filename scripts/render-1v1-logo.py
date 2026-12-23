"""Az 1v1 Aréna logója (2026-12-23): önálló 3D-s 1V1 felirat, piros, fehér és zöld betűkkel, keret és háttér nélkül.

Ugyanaz az anyag és fény, mint a bot robotjáé (scripts/render-bot-robot.py), ezért a kettő összetartozik.
Futtatás (telepítés: a scripts/render-tulipan.py elején):

    ~/blender-venv/bin/python scripts/render-1v1-logo.py logo        állókép (1024x1024) és szélesre vágva
    ~/blender-venv/bin/python scripts/render-1v1-logo.py animacio    animált kép (512x512, 4 mp)

    ~/blender-venv/bin/python scripts/render-1v1-logo.py web         a weboldal másolatai a kész képekből (Blender nélkül)

    --proba  gyors próba    --ki=mappa    --kockak=mappa  a kész kockák megmaradnak    --csak=0,30  csak ezek a kockák
"""
import importlib
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
robot = importlib.import_module('render-bot-robot')
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix  # noqa: E402
from PIL import Image  # noqa: E402
from scipy.ndimage import distance_transform_edt  # noqa: E402

from blender3d import add, aim, area, new_scene, shader, word  # noqa: E402
from dombormu import card, smoothstep  # noqa: E402

OUT = os.path.abspath(robot.option('ki', os.path.join(robot.ROOT, 'assets', 'branding', '1v1')))
WIDTH = 1.50            # a felirat szélessége (a kép fele 1): mozgás közben is elfér a kör alakú kivágásban
GAPS = (.035, -.005)    # a betűk köze; a V jobb szára kifelé dől, ezért ott kisebb szám látszik ugyanakkorának
HIT = 40                # ekkor csapódik a két 1-es a V-nek


def scene(size, samples):
    view = new_scene(size, size, samples, (.030, .031, .035))
    view.render.film_transparent = True
    view.render.image_settings.color_mode = 'RGBA'
    lens = bpy.data.cameras.new('kamera')
    lens.lens, lens.sensor_width = 81.5, 36
    camera = add('kamera', lens)
    aim(camera, (0, 0, 2 * 85 / 36), (0, 0, 0))
    view.camera = camera

    made, x = [], 0
    dark = lambda color: tuple(.42 * c for c in color)
    for char, color, gap in zip('1V1', (robot.RED, robot.WHITE, robot.GREEN), (*GAPS, 0)):
        white = char == 'V'
        front = robot.paint('homlok', color, .24, 0 if white else .3, .8)
        letter, at = word(char, front, robot.paint('oldal', dark(color), .3, .3, .6), depth=.30, bevel=.035)
        low, high = at.min(0), at.max(0)
        # a betű a talpa közepe körül mozog
        letter.data.transform(Matrix.Translation((-(low[0] + high[0]) / 2, -low[1], 0)))
        made.append((letter, x + (high[0] - low[0]) / 2, front))
        x += high[0] - low[0] + gap
        tall = high[1] - low[1]
    scale = WIDTH / x
    root = add('felirat', None)
    letters = []
    for (letter, middle, front), z in zip(made, (0, .12, 0)):
        letter.scale = (scale,) * 3
        letter.parent = root
        home = ((middle - x / 2) * scale, -tall / 2 * scale, z)
        letter.location = home
        letters.append((letter, home, shader(front)))

    sky = card((0, 0, 9), (0, 0, 0), (18, 18), lambda x, y: .12 + .95 * smoothstep(-2, 5, y - .45 * x)
               + 1.5 * np.exp(-((x * .7 + y * .7 - 1.6) / .7) ** 2), pixels=1024)
    sky[0].visible_camera = False
    area((-3.2, 4.4, 4.2), (0, 0, 0), 1.5, (1, .985, .96), 420)
    area((3.6, -2.6, 3), (0, 0, 0), 2, (.88, .93, 1), 90)
    area((0, 6, 1.4), (0, 0, 0), 5, (1, 1, 1), 260, .7)
    return dict(root=root, letters=letters, scale=scale)


def move(stage, frame):
    """A felirat lassan körbefordul; a két 1-es hátradől, nekicsapódik a V-nek, az előreugrik és felvillan, aztán megnyugszanak."""
    t = 2 * math.pi * frame / robot.FRAMES
    since = (frame - HIT) / robot.FPS
    calm = 1 - smoothstep(62, 76, frame)
    back = smoothstep(HIT - 14, HIT - 4, frame) * (1 - smoothstep(HIT - 4, HIT, frame))
    ring = math.exp(-5 * since) * math.cos(2 * math.pi * 2.6 * since) * calm if since >= 0 else 0
    flash = math.exp(-6 * since) * calm if since >= 0 else 0
    stage['root'].rotation_euler = (math.radians(3 * math.sin(2 * t)), math.radians(12 * math.sin(t)), 0)
    for (letter, home, front), side in zip(stage['letters'], (-1, 0, 1)):
        lean = 5 * back - 5 * ring          # fok; pozitív: elfelé dől a V-től
        letter.rotation_euler = (0, 0, math.radians(-side * lean))
        pop = 1 + .10 * ring if side == 0 else 1
        letter.scale = (stage['scale'] * pop,) * 3
        letter.location = (home[0] + side * .01 * back, home[1] - (pop - 1) * .3, home[2] + (.16 * ring if side == 0 else 0))
        front.inputs['Emission Color'].default_value = (1, 1, 1, 1) if side == 0 else front.inputs['Base Color'].default_value
        front.inputs['Emission Strength'].default_value = float(flash * (.5 if side == 0 else 1.1))


def logo():
    size, up, samples = (512, 1, 16) if robot.DRAFT else (1024, 2, 40)
    move(scene(size * up, samples), 0)
    os.makedirs(OUT, exist_ok=True)
    image = robot.picture(up, size)
    image.save(os.path.join(OUT, '1v1-logo.png'), optimize=True)
    left, top, right, bottom = image.getchannel('A').getbbox()
    pad = size // 64
    image.crop((left - pad, top - pad, right + pad, bottom + pad)).save(os.path.join(OUT, '1v1-logo-szeles.png'), optimize=True)
    print(f'{OUT}: 1v1-logo.png, 1v1-logo-szeles.png')


def outlined(image, width):
    """Vékony sötét szegély a betűk köré: a weboldal zöld fejlécén a zöld 1-es enélkül beleolvadna a háttérbe."""
    wide = Image.new('RGBA', (image.width + 2 * width + 8, image.height + 2 * width + 8))
    wide.paste(image, (width + 4, width + 4))
    pixels = np.asarray(wide).astype(float)
    alpha = pixels[..., 3:] / 255
    edge = np.clip(width + .5 - distance_transform_edt(pixels[..., 3] < 128), 0, 1)[..., None]
    total = alpha + (1 - alpha) * edge
    color = (pixels[..., :3] * alpha + np.array((8, 14, 11)) * (1 - alpha) * edge) / np.maximum(total, 1e-6)
    return Image.fromarray(np.concatenate([color, total * 255], -1).round().astype('uint8'), 'RGBA')


def web():
    folder = os.path.join(robot.ROOT, 'website', 'public', 'img', '1v1')
    os.makedirs(folder, exist_ok=True)
    wide = outlined(Image.open(os.path.join(OUT, '1v1-logo-szeles.png')), 13)
    for name, width in (('logo', 720), ('logo-320', 320)):
        size = (width, round(wide.height * width / wide.width))
        wide.resize(size, Image.LANCZOS).save(os.path.join(folder, name + '.webp'), quality=90, method=6, exact=True)
    square = Image.open(os.path.join(OUT, '1v1-logo.png'))
    square.resize((512, 512), Image.LANCZOS).save(os.path.join(folder, 'logo-512.png'), optimize=True)
    print(f'{folder}: logo.webp, logo-320.webp, logo-512.png')
    frames = robot.option('kockak', '')
    if frames:
        # a mozgó változat és az állóképe (logo-mozgo.webp) ugyanaz a kivágás, hogy a csere ne látsszon; a kilendülő betűk is beleférnek
        def cut(image, edge, scale):
            left, top, right, bottom = (v * scale / 2 for v in square.getchannel('A').getbbox())
            shift, room = edge + 4, 38 * scale
            return outlined(image, edge).crop([round(v + shift) for v in (left - room, top - room, right + room, bottom + room)])

        cut(square, 12, 2).save(os.path.join(folder, 'logo-mozgo.webp'), quality=90, method=6, exact=True)
        pictures = [cut(Image.open(os.path.join(frames, f'{i:03}.png')), 6, 1) for i in range(robot.FRAMES)]
        out = os.path.join(folder, 'logo-animalt.webp')
        pictures[0].save(out, save_all=True, append_images=pictures[1:], duration=1000 // robot.FPS, loop=0, quality=80, method=4)
        print(f'{out}  {pictures[0].size}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    robot.OUT = OUT
    commands = {'logo': logo, 'web': web, 'animacio': lambda: robot.animation('1v1-logo', robot.FRAMES, move, make=scene)}
    chosen = [a for a in robot.ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-1v1-logo.py {"|".join(commands)} [--proba] [--ki=mappa] [--kockak=mappa]')
    commands[chosen[0]]()
