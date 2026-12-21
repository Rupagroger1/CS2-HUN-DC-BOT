"""A CS2 HUN Discord-arculat képei (2026-12-21): a tulipánkés jel, a felirat, a szerverikon és a szerverbanner.

Az ikon és a banner ugyanabból a világból való: a jel szatén acélból és eloxált markolatokkal az ikon; a banneren ez a
CS2 HUN felirat „U” betűje, bal oldalt pedig fekete acélból, óriásméretben is ott van. Minden saját rajz és modell.
A rajz: scripts/brand/tulipan.py, a 3D-s testek és anyagok: scripts/brand/dombormu.py; a miértek: docs/arculat.md.

Csak a fejlesztői gépen (vagy a felhőben) fut, a szervernek nem kell. Előtte egyszer, a repón kívüli mappába:

    python3 -m venv ~/blender-venv && ~/blender-venv/bin/pip install bpy numpy pillow shapely

Futtatás (ffmpeg csak az animációhoz kell):

    ~/blender-venv/bin/python scripts/render-tulipan.py logo       a síkbeli jel és felirat (SVG, PNG), pár másodperc
    ~/blender-venv/bin/python scripts/render-tulipan.py ikon       a szerverikon (1024x1024), kb. 3 perc
    ~/blender-venv/bin/python scripts/render-tulipan.py animacio   az animált ikon (512x512 GIF), kb. 5 perc
    ~/blender-venv/bin/python scripts/render-tulipan.py banner     a szerverbanner (2560x1440), kb. 12 perc

    --proba       kicsi, gyors próbakép
    --ki=mappa    ide írjon az assets/branding/tulipan helyett
"""
import math
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'brand'))
import tulipan  # noqa: E402

ARGS = sys.argv[1:]
DRAFT = '--proba' in ARGS
OUT = os.path.abspath(next((a[5:] for a in ARGS if a.startswith('--ki=')), os.path.join(ROOT, 'assets', 'branding', 'tulipan')))


def target(*path):
    full = os.path.join(OUT, *path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    return full


def save(img, *path):
    full = target(*path)
    img.save(full, optimize=True)
    print(f'{os.path.relpath(full, ROOT)}  {img.width}x{img.height}  {os.path.getsize(full) / 1e6:.2f} MB')


def halved(img):
    """Az állóképek dupla felbontáson készülnek: így a vakítóan fényes fémélek sem lesznek lépcsősek."""
    from PIL import Image
    return img.resize((img.width // 2, img.height // 2), Image.Resampling.BOX)


# --- Síkbeli jel és felirat --------------------------------------------------------------------------------------------------------

def logo():
    dark = dict(blade=tulipan.INK, ink=tulipan.INK)  # világos háttérre
    one = lambda c: dict(left=c, blade=c, right=c, ink=c)
    for kind, height in (('jel', 1024), ('felirat', 512)):
        for name, colors in ((kind, {}), (f'{kind}-vilagos-hatterre', dark), (f'{kind}-feher', one('#ffffff')), (f'{kind}-fekete', one('#000000'))):
            drawn, box = tulipan.shapes(kind, **colors)
            with open(target('logo', f'{name}.svg'), 'w', encoding='utf8') as f:
                f.write(tulipan.svg(drawn, box))
            save(tulipan.png(drawn, box, height), 'logo', f'{name}.png')


# --- Szerverikon ---------------------------------------------------------------------------------------------------------------------

FPS, FRAMES = 20, 110          # 5,5 másodperces kör
SWEEP = (14, 62)               # ennyi idő alatt fut végig a csillanás
BREATH, CLOSE = (22, 86), 2.6  # közben a szirmok ennyi fokkal a penge felé hajlanak, aztán visszanyílnak
MARK_SCALE = .0163             # a kör alakú kivágásban is marad levegő a szirmok hegye körül


def icon_scene(size, samples):
    """A jel sötét lapon, szemből. Visszaad egy függvényt, ami beállítja az animáció adott kockáját (a 0. a nyugalmi kép)."""
    import bpy
    from blender3d import add, aim, area, new_scene
    from dombormu import card, center, emblem, enamel, plain_plate, smoothstep
    import numpy as np

    scene = new_scene(size, size, samples, (.006, .007, .009))
    camera = bpy.data.cameras.new('kamera')
    camera.lens, camera.sensor_width = 85, 36
    eye = add('kamera', camera)
    aim(eye, (0, 0, 2 * 85 / 36), (0, 0, 0))  # a kép 2 egység széles
    scene.camera = eye

    s = MARK_SCALE
    at = center(s, 0, .008)
    plain_plate((8, 8), (.0105, .0112, .0135))
    parts = emblem(enamel(), s, at, 5.5 * s)
    # szemből: felülről lefelé sötétedő fény; oldalról a penge két lapjának külön fény, hogy a gerinc éles maradjon
    card((0, 0, 9), (0, 0, 0), (13, 13), lambda x, y: .42 + 1.1 * smoothstep(-2.6, 3.4, y - .3 * x))
    # (magas lapok, mert a penge keskenyedő alja messze lefelé tükröz)
    card((-6.5, 0, 6.5), (0, 0, 0), (9, 44), lambda x, y: .50 + .85 * smoothstep(-3, 1.6, y), pixels=512)
    card((6.5, 0, 6.5), (0, 0, 0), (9, 44), lambda x, y: .19 + .22 * smoothstep(-3, 2.4, y), pixels=512)
    area((-3.6, 3.2, 3.2), (0, 0, 0), 1.6, (1, .98, .95), 170)
    area((3.8, 1.2, 2.2), (0, -.1, 0), 1.1, (.85, .92, 1), 60)
    area((0, -4, 1.8), (0, 0, 0), 2.2, (.8, .88, 1), 26)

    # a csillanás: ferde fénysáv a lap előtt, és egy-egy keskeny sáv, ami a pengén alulról fölfelé fut
    soft = lambda d, w: np.exp(-(d / w) ** 2)
    band, band_light = card((0, 0, 8.5), (0, 0, 0), (5, 13), lambda x, y: soft(x - .45 * y, .55) * (np.abs(x) < 2.45), 0, over=True)
    glints = [card((x, 0, 6), (0, 0, 0), (6, 4), lambda x, y: soft(y, .75), 0, over=True) for x in (-6, 6)]
    hinges = []
    for side, k in (('left', -1), ('right', 1)):
        hinge = add('csap', None)
        hinge.location = (at[0] + k * tulipan.PIVOT[0] * s, at[1] - tulipan.PIVOT[1] * s, 0)
        bpy.context.view_layer.update()
        for o in parts[side]:
            o.parent, o.matrix_parent_inverse = hinge, hinge.matrix_world.inverted()
        hinges.append((hinge, k))

    def pose(frame):
        ease = lambda a, b: float(smoothstep(a, b, frame))
        t = ease(*SWEEP)
        lit = math.sin(math.pi * t) ** .6 if 0 < t < 1 else 0
        band.location.x = -5.6 + 11.2 * t
        band_light.default_value = 1.5 * lit
        for obj, light in glints:
            obj.location.y = -5.5 + 11 * t
            light.default_value = 1.5 * lit
        middle = (BREATH[0] + BREATH[1]) / 2 - 8
        closed = ease(BREATH[0], middle) * (1 - ease(middle, BREATH[1]))
        for hinge, k in hinges:
            hinge.rotation_euler.z = math.radians(k * CLOSE * closed)
        return lit > 0 or closed > 0
    pose(0)
    return pose


def icon():
    from blender3d import finish, render
    size, samples = (400, 8) if DRAFT else (1024, 48)
    icon_scene(size * 2, samples)
    save(finish(halved(render()), size / 512, glow=((4, .10),), sharpen=30), 'discord', 'szerver-ikon.png')


def animation():
    from blender3d import finish, render
    from PIL import Image, ImageChops, ImageFilter
    size, samples, step = (200, 8, 4) if DRAFT else (512, 28, 1)
    pose = icon_scene(size, samples)
    still = None
    with tempfile.TemporaryDirectory() as tmp:
        for i, frame in enumerate(range(0, FRAMES, step)):
            moving = pose(frame)
            if still and not moving:
                img = still  # a nyugalmi kockák képpontra egyformák, így nem növelik a fájlt
            else:
                img = finish(render(), size / 512, glow=((4, .10),), sharpen=30)
                still = still or img
                # ahol alig változott valami, ott is a nyugalmi kép marad: a háttér így nem vibrál
                change = ImageChops.difference(img, still).convert('L').filter(ImageFilter.GaussianBlur(size / 256))
                img = Image.composite(img, still, change.point(lambda v: min(255, max(0, v - 1) * 85)))
            img.save(os.path.join(tmp, f'{i:03}.png'))
        out = target('discord', 'szerver-ikon-animalt.gif')
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS / step), '-i', os.path.join(tmp, '%03d.png'), '-filter_complex',
                        'split[a][b];[a]palettegen=max_colors=255:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
                        '-loop', '0', out], check=True)
        print(f'{os.path.relpath(out, ROOT)}  {size}x{size}  {os.path.getsize(out) / 1e6:.2f} MB')


# --- Szerverbanner ---------------------------------------------------------------------------------------------------------------------

WORLD = 16                 # a kép szélessége térbeli egységben (a magassága 9)
WORD_X = (.333, .958)      # a felirat bal és jobb széle a kép szélességéhez képest: az ikon a bal 30%-ra lóg rá
GIANT = dict(scale=.069, x=-5.88)


def banner():
    import bpy
    from blender3d import add, aim, area, finish, new_scene, render
    from dombormu import card, center, chamfer, emblem, enamel, group, metal, relief, smoothstep, stamped_plate
    import numpy as np

    width, samples = (960, 8) if DRAFT else (2560, 36)
    scene = new_scene(width * 2, width * 9 // 8, samples, (.006, .007, .009))
    camera = bpy.data.cameras.new('kamera')
    camera.lens, camera.sensor_width = 70, 36
    eye = add('kamera', camera)
    aim(eye, (0, 0, WORLD * 70 / 36), (0, 0, 0))
    scene.camera = eye
    others = [stamped_plate((60, 40), (.024, .0255, .030), strength=.24)]

    # a felirat: szálcsiszolt acél, a saját árnyékával a lap előtt; az U maga a jel
    steel = metal('betu', (.90, .915, .94), .20, grain=(1.2, 90, 1), scratch=.004)
    letters, length = tulipan.word()
    s = (WORD_X[1] - WORD_X[0]) * WORLD / length
    x0, y0, z = (WORD_X[0] - .5) * WORLD, 41 * s, 8 * s
    for ch, parts in letters:
        if ch == 'U':
            u_x = x0 + parts['blade'][0][0][0] * s
            u = emblem(enamel(), s, (u_x, y0), z)
            others += u['left'] + u['right']
            for o in u['left'] + u['right']:
                o.visible_glossy = False  # a színük ne tükröződjön a szomszédos betűk élén
        else:
            others += [relief(ch, loops, chamfer(1.9, 1.7), steel, s, (x0, y0), z, depth=11) for loops in parts]
    # az U pengéje ugyanúgy kapja a fényt, mint az ikonon: a bal lapja világos, a jobb árnyékos
    lit = group(u['blade'], 'u penge')
    area((u_x - 11, 2, 11), (u_x, 0, 0), 10, (.98, .99, 1), 1700, 50, only=lit)
    area((u_x + 11, 2, 11), (u_x, 0, 0), 10, (.90, .95, 1), 560, 50, only=lit)

    # az óriás jel fekete acélból: csak a peremén futnak végig a zászló színei, mindegyik a maga szirmán
    black = metal('fekete', (.020, .0215, .026), .30, .5, .35, spread=.01)
    dark_blade = metal('fekete penge', (.045, .048, .056), .30, .9, grain=(90, 1.2, 1), scratch=.006, spread=.03)
    k = GIANT['scale']
    giant = emblem(dict(left=black, right=black, pin=black, blade=dark_blade), k, center(k, GIANT['x']), .10)
    red, white, green = (group(giant[side], side) for side in ('left', 'blade', 'right'))
    others += [o for side in giant.values() for o in side]
    others = group(others, 'minden mas')
    area((-13, 1.2, 1.6), (-7.5, -.3, .3), 1.2, (1, .03, .05), 820, 9, only=red)
    area((-3.6, 1.2, 1.5), (-7.6, -.3, .3), .8, (1, .03, .05), 150, 8, only=red)
    area((2.6, 1, 1.9), (-4.4, -.3, .3), 1, (.03, 1, .30), 400, 8, only=green)
    area((-8.8, 1, 1.5), (-4.6, -.3, .3), .8, (.03, 1, .30), 110, 8, only=green)
    area((-12.5, 3, 3.2), (-6, .6, .3), 1, (.92, .96, 1), 330, 5, only=white)
    area((1, 2, 2.4), (-6, .3, .3), .8, (.86, .92, 1), 150, 6, only=white)

    # ezt tükrözik a betűk: a magasságukon belül fentről lefelé sötétedik, és egy ferde fénysáv megy át rajta
    def sky(x, y):
        sheen = .55 * np.exp(-((x - 6.5 + .9 * y) / 1.1) ** 2)
        return .16 + .98 * smoothstep(-2.3, 1.9, y + .05 * x) + .10 * smoothstep(3, 12, y) + sheen
    card((0, 0, 34), (0, 0, 0), (44, 30), sky)
    area((-11, 8, 6.5), (-1, 0, 0), 4, (1, .98, .95), 1350, only=others)
    area((11, 4, 6), (4, 0, 0), 3, (.86, .92, 1), 520, only=others)
    area((3.5, 9.5, 6.5), (2.5, .4, 0), 7, (.93, .96, 1), 380, 2)
    area((3, -10.5, 5), (3.5, -1.5, 0), 9, (.84, .90, 1), 900, 2)
    save(finish(halved(render()), width / 960, glow=((5, .08),), sharpen=30), 'discord', 'szerver-banner.png')


if __name__ == '__main__':
    commands = {'logo': logo, 'ikon': icon, 'animacio': animation, 'banner': banner}
    chosen = [a for a in ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-tulipan.py {"|".join(commands)} [--proba] [--ki=mappa]')
    commands[chosen[0]]()
