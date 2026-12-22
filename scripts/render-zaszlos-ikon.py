"""A zászlós CS-ikon új, 3D-s változata (2026-12-21): a régi, animált szerverikon ötlete a mostani banner anyagaiból.

A magyar zászló három fémlapja, előtte fekete acélból a „CS” és köztük az álló katona. Minden saját rajz: a katona a
scripts/brand/katona.py-ban van, a betűk a banner feliratának betűi (scripts/brand/tulipan.py), a 3D-s testek és anyagok
a scripts/brand/dombormu.py-ból jönnek.

Futtatás (telepítés: a scripts/render-tulipan.py elején):

    ~/blender-venv/bin/python scripts/render-zaszlos-ikon.py ikon        az állókép (1024x1024), kb. 3 perc
    ~/blender-venv/bin/python scripts/render-zaszlos-ikon.py animacio    az animált ikon (512x512 GIF), kb. 20 perc

    --proba       kicsi, gyors próbakép
    --ki=mappa    ide írjon az assets/branding/zaszlos helyett
    --kockak=mappa  az animáció kész kockái; a meglévőket nem számolja újra (megszakadt futás folytatásához)
"""
import math
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'brand'))
import katona  # noqa: E402

ARGS = sys.argv[1:]
DRAFT = '--proba' in ARGS
option = lambda name, default: next((a[len(name) + 3:] for a in ARGS if a.startswith(f'--{name}=')), default)
OUT = os.path.abspath(option('ki', os.path.join(ROOT, 'assets', 'branding', 'zaszlos')))

SCALE = .0060               # a rajzegység térbeli mérete (a kép 2 egység széles)
EDGE = .47                  # ennyire van a kép közepétől a két csatorna, ami a fehér sávot határolja
LAYER = 2.6                 # a katona rétegei közti lépcső, rajzegységben


def scene(size, samples):
    """Az ikon jelenete. Vissza: a mozgatható részek (katona, C, S; piros, feher, zold; hatter; élfény)."""
    import bpy
    from blender3d import Nodes, add, aim, area, new_scene, shader
    import numpy as np
    from dombormu import card, chamfer, group, metal, relief, smoothstep, stamp

    view = new_scene(size, size, samples, (.02, .021, .024))
    camera = bpy.data.cameras.new('kamera')
    camera.lens, camera.sensor_width = 85, 36
    eye = add('kamera', camera)
    aim(eye, (0, 0, 2 * 85 / 36), (0, 0, 0))
    view.camera = eye

    s = SCALE
    at = (-katona.CENTER[0] * s, katona.CENTER[1] * s)
    # a zászló három lapja, köztük keskeny csatorna; a lapok a képből kifutnak
    paint = {'piros': metal('piros', (.60, .0045, .020), .34, .45, .3),
             'feher': metal('feher', (.90, .91, .925), .34, .15, .3, grain=(1.2, 90, 1), scratch=.002),
             'zold': metal('zold', (.0015, .285, .088), .34, .45, .3)}
    for name in ('piros', 'zold'):
        stamp(paint[name], .36, .30, tile=(.30, .354), scale=.00115, strength=.13, depth=.004)
    edge, gap, far = EDGE, .009, 1.3
    flag = {}
    for name, y0, y1 in (('piros', edge + gap, far), ('feher', -edge + gap, edge - gap), ('zold', -far, -edge - gap)):
        loop = [(-far / s, -y1 / s), (far / s, -y1 / s), (far / s, -y0 / s), (-far / s, -y0 / s)]
        flag[name] = relief(name, [loop], chamfer(2.6, 2.2, .5), paint[name], s, (0, 0), -2.4 * s, depth=12)
    dark = metal('alap', (.01, .01, .012), .6)
    base = [(-far / s, -far / s), (far / s, -far / s), (far / s, far / s), (-far / s, far / s)]
    relief('alap', [base], chamfer(1, 1), dark, s, (0, 0), -12 * s, depth=2)

    black = metal('fekete', (.014, .015, .019), .26, .75, .3, spread=.01)
    # a letört élek polírozott acélból: ahol a felület ferde, ott világosabb a fém
    n, b = Nodes(black), shader(black)
    slope = n.new('SeparateXYZ', Vector=n.new('NewGeometry').outputs['True Normal']).outputs[2]
    polished = n.new('Math', {'operation': 'MULTIPLY'})
    n.put(polished.inputs[0], n.remap(slope, .90, .97, 1, 0))
    n.put(polished.inputs[1], n.remap(slope, .30, .55, 0, 1))
    n.put(b.inputs['Base Color'], n.mix(polished.outputs[0], (.014, .015, .019, 1), (.42, .43, .46, 1)))
    n.put(b.inputs['Metallic'], n.remap(polished.outputs[0], 0, 1, .4, 1))
    front = 6 * s
    parts = {'katona': [], 'C': [], 'S': []}
    for name, shape, level in katona.layers():
        for loops in katona.loops(shape):
            thin = name == 'fegyver'
            parts['katona'].append(relief(name, loops, chamfer(.9 if thin else 1.35, .9 if thin else 1.3, .22), black, s, at,
                                          front + level * LAYER * s, depth=7 + level * LAYER))
    for name, shape in katona.letters().items():
        for loops in katona.loops(shape):
            parts[name].append(relief(name, loops, chamfer(1.9, 1.7, .3), black, s, at, front, depth=7))

    card((0, 0, 9), (0, 0, 0), (13, 13), lambda x, y: .46 + 1.0 * smoothstep(-2.6, 3.4, y - .3 * x))
    area((-3.4, 3.6, 3.4), (0, 0, 0), 1.3, (1, .985, .96), 300)
    # a fekete acél letört élein végigfutó fény: a lap síkja közeléből jön, így csak az éleken látszik
    steel = group([o for objects in parts.values() for o in objects], 'acel')
    area((-1.5, 7, 2.2), (0, 0, 0), 12, (1, .985, .96), 900, 3.4, only=steel)
    area((-7, .5, 2.2), (0, 0, 0), 9, (1, .985, .96), 420, 3.4, only=steel)
    area((7, -2, 2.2), (0, 0, 0), 9, (.82, .90, 1), 160, 3.4, only=steel)
    area((3.8, 1.2, 2.2), (0, -.1, 0), 1.1, (.85, .92, 1), 55)
    area((0, -4, 1.8), (0, 0, 0), 2.2, (.8, .88, 1), 22)
    # a záró csillanás: ferde fénysáv, amit csak a fényes felületek tükröznek, a színeket nem világosítja ki
    glint = card((0, 0, 8.5), (0, 0, 0), (5, 13), lambda x, y: np.exp(-((x - .45 * y) / .42) ** 2) * (np.abs(x) < 2.45), 0, over=True)
    glint[0].visible_diffuse = False
    return dict(parts=parts, flag=flag, backdrop=shader(dark).inputs, glint=glint)


def picture(render_size, size):
    from blender3d import finish, render
    from PIL import Image
    img = render()
    if render_size != size:  # dupla felbontásból kicsinyítve a fényes élek is simák
        img = img.resize((size, size), Image.Resampling.BOX)
    return finish(img, size / 512, glow=((4, .08),), sharpen=30)


def icon():
    size, up, samples = (512, 1, 16) if DRAFT else (1024, 2, 48)
    scene(size * up, samples)
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, 'ikon-cs.png')
    picture(size * up, size).save(out, optimize=True)
    print(f'{out}  {size}x{size}  {os.path.getsize(out) / 1e6:.2f} MB')


# --- Animáció: a régi ikon története ---------------------------------------------------------------------------------------------
# Berepül egy villanógránát, fehérre vakul a kép, aztán a zászló, a katona és a betűk újra összeállnak.

FPS, FRAMES = 20, 112             # 5,6 másodperces kör
FLY = (14, 32)                    # a gránát repülése
BLAST = (32, 36)                  # a robbanás: ennyi kocka alatt lesz fehér a kép
BLIND = (40, 59)                  # a vakság: eddig teljesen fehér, aztán lassan tisztul
RED_IN, GREEN_IN = (41, 51), (42, 52)       # a két színes sáv becsúszik, balról és jobbról
SOLDIER_IN, LETTERS_IN = (52, 65), (58, 72)  # a katona, aztán a betűk kiemelkednek a fehér lapból
GLINT = (68, 90)                  # végül egy csillanás fut végig az éleken
LANDING = (.04, .02, .62)         # itt robban a gránát


def move(frame, stage, grenade, lamp):
    """Beállítja az adott kockát. Vissza: mozog-e valami (ha nem, a kép a nyugalmi állókép)."""
    from dombormu import smoothstep
    ease = lambda span: float(smoothstep(*span, frame))
    settle = lambda span: 1 - (1 - min(1, max(0, (frame - span[0]) / (span[1] - span[0])))) ** 3  # gyors indulás, puha érkezés
    s = SCALE

    flying = FLY[0] <= frame < BLAST[1]
    for o in grenade.children_recursive:
        if o.name.startswith('Cylinder'):  # a lyukak szerszáma sosem látszik
            continue
        o.hide_render = not flying
    t = min(1, max(0, (frame - FLY[0]) / (FLY[1] - FLY[0])))
    grenade.location = (LANDING[0] + 1.55 * (1 - t), LANDING[1] + 1.05 * (1 - t) + 1.5 * t * (1 - t), LANDING[2] + .35 * (1 - t))
    grenade.rotation_euler = (math.radians(68 + 40 * (1 - t)), math.radians(28), math.radians(-24 - 430 * (1 - t)))
    lamp.location = grenade.location
    lamp.data.energy = {0: 90, 1: 420, 2: 900, 3: 900}.get(frame - BLAST[0], 0)

    before = frame < BLIND[0] - 2  # a robbanás alatt még a régi kép áll, a fehér mögött cserélődik
    red, green = (1, 1) if before else (settle(RED_IN), settle(GREEN_IN))
    stage['flag']['piros'].location.x = -2.65 * (1 - red)
    stage['flag']['zold'].location.x = 2.65 * (1 - green)
    white = 0 if before else 1 - ease((GREEN_IN[1] - 3, GREEN_IN[1] + 1))
    stage['backdrop']['Base Color'].default_value = (.01 + .85 * white, .01 + .86 * white, .012 + .87 * white, 1)
    up = 1 if before else ease(SOLDIER_IN)
    for o in stage['parts']['katona']:
        o.location.z, o.hide_render = -23 * s * (1 - up), not up  # a lap alatt ne látsszon ki a résekben
    up = 1 if before else ease(LETTERS_IN)
    for name, side in (('C', 1), ('S', -1)):
        for o in stage['parts'][name]:
            o.location, o.hide_render = (side * 26 * s * (1 - up), 0, -10 * s * (1 - up)), not up

    g = ease(GLINT)
    band, light = stage['glint']
    band.location.x = -6.2 + 12.4 * g
    light.default_value = 4.5 * math.sin(math.pi * g) ** .5 if 0 < g < 1 else 0
    return flying or BLAST[0] <= frame < LETTERS_IN[1] or 0 < g < 1


def blinded(img, frame):
    """A villanás: a gránáttól szétterjedő fehér fény, ami lassan tisztul (ahogy a játékban)."""
    import numpy as np
    from PIL import Image
    if not BLAST[0] <= frame < BLIND[1]:
        return img
    n = img.width
    y, x = np.mgrid[0:n, 0:n] / n
    r = np.hypot(x - .5 - LANDING[0] / 2, y - .5 + LANDING[1] / 2)
    if frame < BLAST[1]:
        k = (frame - BLAST[0] + 1) / (BLAST[1] - BLAST[0])
        a = np.clip(1.9 * k - r / (.10 + .55 * k), 0, 1)
        a = a * a * (3 - 2 * a)
    else:
        k = max(0, frame - BLIND[0]) / (BLIND[1] - BLIND[0])
        a = np.full_like(r, (1 - k) ** 1.7)
    a = a[..., None]
    base = np.asarray(img.convert('RGB'), np.float32)
    return Image.fromarray((base * (1 - a) + np.array((252, 252, 253)) * a + .5).astype(np.uint8))


def gif(frames, out, step):
    """Összefűzés. A villanás kockái saját palettát kapnak (a fehérbe oldódó színek 256-ba nem férnének), a többi egy közöset."""
    from PIL import Image
    pattern = os.path.join(frames, '%03d.png')
    own = f'between(n,{BLAST[0] // step},{BLIND[1] // step})'
    use = 'paletteuse=dither=bayer:bayer_scale=4'
    with tempfile.TemporaryDirectory() as tmp:
        for name, graph in (('kozos', f"split[a][b];[a]select='not({own})',palettegen=max_colors=255:reserve_transparent=0[p];[b][p]{use}"),
                            ('sajat', f'split[a][b];[a]palettegen=max_colors=255:reserve_transparent=0:stats_mode=single[p];[b][p]{use}:new=1')):
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', pattern, '-filter_complex', graph, '-pix_fmt', 'pal8',
                            os.path.join(tmp, f'{name}-%03d.png')], check=True)
        count = len([f for f in os.listdir(tmp) if f.startswith('kozos')])
        images = [Image.open(os.path.join(tmp, f"{'sajat' if BLAST[0] <= i * step < BLIND[1] else 'kozos'}-{i + 1:03}.png")) for i in range(count)]
        images[0].save(out, save_all=True, append_images=images[1:], duration=round(1000 * step / FPS), loop=0, optimize=False)


def animation():
    from blender3d import add
    from villanogranat import grenade
    from PIL import Image, ImageChops, ImageFilter
    import bpy
    size, up, samples, step = (256, 1, 8, 2) if DRAFT else (512, 2, 10, 1)
    stage = scene(size * up, samples)
    can = grenade()
    can.scale = (.72,) * 3
    lamp = bpy.data.lights.new('robbanas', 'POINT')
    lamp.shadow_soft_size = .05
    lamp = add('robbanas', lamp)
    with tempfile.TemporaryDirectory() as tmp:
        frames = option('kockak', tmp)
        os.makedirs(frames, exist_ok=True)
        still = None
        for i, frame in enumerate(range(0, FRAMES, step)):
            path = os.path.join(frames, f'{i:03}.png')
            if os.path.exists(path):
                with Image.open(path) as img:
                    still = still or img.convert('RGB')
                continue
            moving = move(frame, stage, can, lamp)
            if still and not moving:
                img = still  # a nyugalmi kockák képpontra egyformák, így nem növelik a fájlt
            elif BLAST[1] <= frame <= BLIND[0]:
                img = blinded(still, BLAST[1])  # teljesen fehér, nincs mit kiszámolni
            else:
                img = blinded(picture(size * up, size), frame)
                still = still or img
                if not BLAST[0] <= frame < LETTERS_IN[1]:  # ahol alig változott valami, ott is a nyugalmi kép marad: a háttér így nem vibrál
                    change = ImageChops.difference(img, still).convert('L').filter(ImageFilter.GaussianBlur(size / 256))
                    img = Image.composite(img, still, change.point(lambda v: min(255, max(0, v - 2) * 85)))
            img.save(path)
        out = os.path.join(OUT, 'ikon-cs.gif')
        os.makedirs(OUT, exist_ok=True)
        gif(frames, out, step)
        print(f'{out}  {size}x{size}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    commands = {'ikon': icon, 'animacio': animation}
    chosen = [a for a in ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-zaszlos-ikon.py {"|".join(commands)} [--proba] [--ki=mappa] [--kockak=mappa]')
    commands[chosen[0]]()
