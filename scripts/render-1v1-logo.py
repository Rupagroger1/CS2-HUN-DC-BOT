"""Az 1v1 Aréna logója (2026-12-23): önálló 3D-s 1V1 felirat, piros, fehér és zöld betűkkel, keret és háttér nélkül.

Ugyanaz az anyag és fény, mint a bot robotjáé (scripts/render-bot-robot.py), ezért a kettő összetartozik.
Futtatás (telepítés: a scripts/render-tulipan.py elején):

    ~/blender-venv/bin/python scripts/render-1v1-logo.py logo        állókép (1024x1024) és szélesre vágva
    ~/blender-venv/bin/python scripts/render-1v1-logo.py animacio    animált kép (512x512, 5,6 mp)

    ~/blender-venv/bin/python scripts/render-1v1-logo.py web         a weboldal másolatai a kész képekből (Blender nélkül)

    --proba  gyors próba    --ki=mappa    --kockak=mappa  a kész kockák megmaradnak    --csak=0,30  csak ezek a kockák
"""
import importlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
robot = importlib.import_module('render-bot-robot')
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix  # noqa: E402
from PIL import Image  # noqa: E402
from scipy.ndimage import binary_opening, distance_transform_edt  # noqa: E402

import attores  # noqa: E402
from blender3d import add, aim, area, new_scene, shader, word  # noqa: E402
from dombormu import card, smoothstep  # noqa: E402

OUT = os.path.abspath(robot.option('ki', os.path.join(robot.ROOT, 'assets', 'branding', '1v1')))
WIDTH = 1.50            # a felirat szélessége (a kép fele 1): mozgás közben is elfér a kör alakú kivágásban
GAPS = (.035, -.005)    # a betűk köze; a V jobb szára kifelé dől, ezért ott kisebb szám látszik ugyanakkorának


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


def shattering(size, samples):
    stage = scene(size, samples)
    attores.build(stage, robot.paint('v-homlok', robot.WHITE, .24, 0, .8))
    return stage


def shining(image, stage):
    """Meleg ragyogás a robbanás és az összecsapódás közepe köré; az átlátszó háttéren is fény, nem folt."""
    power = stage['glow']
    if power < .01:
        return image
    size = image.width
    y, x = np.mgrid[:size, :size] / size * 2 - 1
    away = np.hypot(x, y * 1.15 + .02)
    light = np.clip(power * (.95 * np.exp(-(away / .20) ** 2) + .50 * np.exp(-(away / .48) ** 2)) * np.clip((1 - away) * 5, 0, 1), 0, 1)[..., None]
    data = np.asarray(image).astype(float) / 255
    alpha = data[..., 3:]
    glow = light * (np.array((1, .46, .13)) + np.array((0, .46, .62)) * np.clip(light * 1.5 - .5, 0, 1))
    total = 1 - (1 - alpha) * (1 - light)
    color = np.clip(data[..., :3] * alpha + glow * (1 - .35 * alpha), 0, 1)
    color = np.clip(color / np.maximum(total, 1e-4), 0, 1)
    return Image.fromarray((np.concatenate([color, total], -1) * 255 + .5).astype('uint8'), 'RGBA')


def logo():
    size, up, samples = (512, 1, 16) if robot.DRAFT else (1024, 2, 40)
    scene(size * up, samples)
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
    # a szikrák, a gyűrű és a törmelék vékony: azok nem kapnak szegélyt
    solid = binary_opening(pixels[..., 3] > 127, iterations=max(3, width // 2))
    edge = np.clip(width + .5 - distance_transform_edt(~solid), 0, 1)[..., None]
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
        # a mozgó változat és az állóképe (robbanas-allo.webp) ugyanaz a kivágás (a teljes kép), hogy a csere ne látsszon
        def cut(image, edge):
            wide = outlined(image, edge)
            return wide.crop((4, 4, wide.width - 4, wide.height - 4)).resize((880, 880) if edge > 6 else (440, 440), Image.LANCZOS)

        cut(square, 12).save(os.path.join(folder, 'robbanas-allo.webp'), quality=90, method=6, exact=True)
        pictures = [cut(Image.open(os.path.join(frames, f'{i:03}.png')), 6) for i in range(attores.FRAMES)]
        out = os.path.join(folder, 'robbanas.webp')
        pictures[0].save(out, save_all=True, append_images=pictures[1:], duration=1000 // robot.FPS, loop=0, quality=68, alpha_quality=40, method=4)
        print(f'{out}  {pictures[0].size}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    robot.OUT, robot.FPS = OUT, attores.FPS
    commands = {'logo': logo, 'web': web, 'animacio': lambda: robot.animation('1v1-logo', attores.FRAMES, attores.step, make=shattering, after=shining)}
    chosen = [a for a in robot.ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-1v1-logo.py {"|".join(commands)} [--proba] [--ki=mappa] [--kockak=mappa]')
    commands[chosen[0]]()
