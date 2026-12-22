"""A végleges, zászlós szerverikon (2026-12-22): lobogó magyar selyemzászló, előtte fekete acélból a C – katona – S jel.

Minden saját rajz: a jel a scripts/brand/katona.py-ban van, a selyem a scripts/brand/selyem.py-ban, a 3D-s testek és a
fémek a scripts/brand/dombormu.py-ból jönnek. Az arányok a régi szerverikonéi, mert a szerverlista 40 képpontján is
működnek.

Futtatás (telepítés: a scripts/render-tulipan.py elején):

    ~/blender-venv/bin/python scripts/render-zaszlos-ikon.py ikon        az állókép (1024x1024), kb. 2 perc
    ~/blender-venv/bin/python scripts/render-zaszlos-ikon.py animacio    az animált ikon (GIF), kb. 20 perc

    --proba       kicsi, gyors próbakép
    --ki=mappa    ide írjon az assets/branding/zaszlos helyett
    --kockak=mappa  az animáció kész kockái; a meglévőket nem számolja újra (megszakadt futás folytatásához)
    --csak=0,22,30  csak ezeket a kockákat számolja ki, GIF nélkül (--kockak mellé)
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

UNIT = 1 / 256              # az ikon egy képpontja térben (a kép 2 egység széles, 512 képpont)
AT = (-1, 1)                # az ikon bal felső sarka térben
FRONT = .24                 # ennyivel lebeg a jel a selyem előtt (a hullámok teteje is alatta marad)
LAYER = 2.5                 # a katona rétegei közti lépcső, képpontban
GLOSS = 1.3                 # a fekete lapokon tükröződő puha fény ereje
AWAY = -1.15                # itt a jelen átfutó fénycsík még a képen kívül van


def place(x, y):
    """Az ikon (x, y) képpontja térben."""
    return AT[0] + x * UNIT, AT[1] - y * UNIT


def black_steel():
    """Szatén fekete acél, polírozott letört élekkel: ahol a felület ferde, ott világos a fém.

    Vissza: az anyag és a rajta átfutó, a betűkkel egy irányba dőlő fénycsík helye (x, a jel közepén mérve).
    """
    from blender3d import Nodes, shader
    from dombormu import metal
    m = metal('fekete', (.007, .0075, .010), .27, .55, .12, spread=.02)
    n, b = Nodes(m), shader(m)
    b.inputs['Specular IOR Level'].default_value = .32
    slope = n.new('SeparateXYZ', Vector=n.new('TexCoord').outputs['Normal']).outputs[2]
    polished = n.new('Math', {'operation': 'MULTIPLY'})
    n.put(polished.inputs[0], n.remap(slope, .90, .97, 1, 0))
    n.put(polished.inputs[1], n.remap(slope, .30, .55, 0, 1))
    n.put(b.inputs['Base Color'], n.mix(polished.outputs[0], (.007, .0075, .010, 1), (.40, .41, .44, 1)))
    n.put(b.inputs['Metallic'], n.remap(polished.outputs[0], 0, 1, .2, 1))
    x, y = n.new('SeparateXYZ', Vector=n.coords()).outputs[:2]
    where = n.new('Value').outputs[0]
    where.default_value = AWAY
    off = n.math('ABSOLUTE', n.math('SUBTRACT', n.math('SUBTRACT', x, n.math('MULTIPLY', y, math.tan(math.radians(katona.SLANT)))), where))
    soft, core = n.remap(off, 0, .20, .08, 0, smooth=True), n.remap(off, .030, .055, .15, 0, smooth=True)
    b.inputs['Emission Color'].default_value = (.93, .96, 1, 1)
    n.put(b.inputs['Emission Strength'], n.math('ADD', soft, core))
    return m, where


def scene(size, samples, **fabric):
    """Az ikon jelenete; fabric: a selyem beállításai. Vissza: a mozgatható részek."""
    import bpy
    from blender3d import add, aim, area, new_scene
    import numpy as np
    from dombormu import card, chamfer, group, relief, smoothstep
    from selyem import Silk, silk_material

    view = new_scene(size, size, samples, (.03, .031, .034))
    camera = bpy.data.cameras.new('kamera')
    camera.lens, camera.sensor_width = 85, 36
    eye = add('kamera', camera)
    aim(eye, (0, 0, 2 * 85 / 36), (0, 0, 0))
    view.camera = eye

    cloth, ember = silk_material(**fabric)
    silk = Silk(cloth)
    steel, shine = black_steel()
    mark = add('jel', None)     # ez fogja össze a jel részeit, ennek a forgatásával dől meg az egész
    parts, hold = {'katona': [], 'C': [], 'S': []}, {}
    for name, x, y in (('katona', 252, 349), ('C', 134, 269), ('S', 366, 269)):  # részenként egy fogópont: e körül billen
        hold[name] = add(name, None)
        hold[name].parent = mark
        hold[name].location = (*place(x, y), FRONT)

    def solid(part, name, shape, profile, level=0.0, depth=6):
        for loops in katona.loops(shape):
            obj = relief(name, loops, profile, steel, UNIT, AT, FRONT + level * LAYER * UNIT, depth=depth + level * LAYER)
            obj.parent = hold[part]
            obj.location = -hold[part].location
            parts[part].append(obj)

    for name, shape, level in katona.soldier():
        thin = name == 'fegyver'
        solid('katona', name, shape, chamfer(.7 if thin else 1.0, .8 if thin else 1.1, .18), level)
    for name, shape, level in katona.soldier_details():
        solid('katona', name, shape, chamfer(.35, .4, .1, .5), level, 2)
    # a betűk élén széles letörés, beljebb egy vékony, a körvonalat követő vésett vonal
    edge = chamfer(1.7, 1.9, .28, 3.2)
    groove = [(5.6, 3.2), (6.5, 2.86), (7.4, 3.2)]
    for name, shape in katona.letters().items():
        solid(name, name, shape, edge + groove, depth=6)

    only = group([o for objects in parts.values() for o in objects], 'acel')
    # a redőket alacsonyról jövő fény rajzolja ki; ennek a jel nem vet árnyékot, mert az hosszan elnyúlna a fehér sávon
    folds = area((-6.4, 5.6, 4.9), (0, 0, 0), 2.6, (1, .985, .96), 520)
    folds.light_linking.blocker_collection = group([silk.obj], 'redok')
    area((-1.25, 2.25, 5.4), (0, 0, 0), .9, (1, .99, .97), 175)      # a jel puha, rövid árnyéka
    area((3.6, 1.4, 3.0), (0, 0, 0), 2.5, (.90, .95, 1), 45)
    card((0, 0, 9), (0, 0, 0), (13, 13), lambda x, y: .34 + .75 * smoothstep(-2.6, 3.4, y - .3 * x))
    # az élek fénye: a jel síkja közeléből jön, így csak a letöréseken látszik
    area((-1.5, 7, 2.2), (0, 0, 0), 12, (1, .985, .96), 1500, 3.4, only=only)
    area((-7, .5, 2.2), (0, 0, 0), 9, (1, .985, .96), 700, 3.4, only=only)
    area((7, -2, 2.2), (0, 0, 0), 9, (.82, .90, 1), 260, 3.4, only=only)
    # a sík lapokon ferde, puha fénysáv tükröződik (csak tükröződésben látszik, a színeket nem világosítja ki)
    glint = card((0, 0, 8.5), (0, 0, 0), (9, 9), lambda x, y: np.exp(-((x - .55 * y + 1.5) / .7) ** 2) * np.exp(-(y / 3.2) ** 4), GLOSS, over=True)
    glint[0].visible_diffuse = False
    return dict(silk=silk, ember=ember, mark=mark, hold=hold, shine=shine)


def picture(render_size, size):
    from blender3d import finish, render
    from PIL import Image
    img = render()
    if render_size != size:  # dupla felbontásból kicsinyítve a fényes élek is simák
        img = img.resize((size, size), Image.Resampling.BOX)
    return finish(img, size / 512, glow=((4, .05),), sharpen=30)


def icon():
    size, up, samples = (512, 1, 16) if DRAFT else (1024, 2, 48)
    scene(size * up, samples)
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, 'szerverikon.png')
    picture(size * up, size).save(out, optimize=True)
    print(f'{out}  {size}x{size}  {os.path.getsize(out) / 1e6:.2f} MB')


# --- Animáció ------------------------------------------------------------------------------------------------------------------
# Egyetlen folyamatos mozgás, minden kockája felismerhető ikon: a selyem hullámzik, a jel finoman himbálózik. Egyszer
# elsül a fegyver; a lökéshullám végigfut a selymen, meglebbenti a betűket, és nyomában felizzik a beleszőtt minta.
# A végén egy fénysáv úszik át a fekete acélon. Az első kocka az állókép.

FPS, FRAMES = 20, 84
SHOT = 22                                   # ebben a kockában sül el
SPEED = 1.40                                # a lökéshullám sebessége (egység/mp; a kép 2 egység széles)
SHINE = (50, 76)                            # ennyi kocka alatt fut át a fénycsík a jelen


def flash():
    """Torkolattűz: a cső végén előrecsapó láng, három változatban. Vissza: a három test."""
    import bpy
    import numpy as np
    from blender3d import Nodes, shader
    from dombormu import _picture, _quad
    out = []
    for i, (length, height, power, seed) in enumerate(((56, 23, 1.0, 1), (72, 27, .9, 5), (44, 16, .55, 9))):
        y, x = np.mgrid[1:-1:192j, -.25:1:256j]
        rng = np.random.default_rng(seed)
        wave = sum(a * np.sin(k * x * 9 + p) for a, k, p in zip((.10, .07, .05), (1, 2.3, 3.7), rng.uniform(0, 6, 3)))
        width = np.where(x > 0, .16 + .62 * np.clip(x / .28, 0, 1) * np.clip(1 - x, 0, 1) ** 1.25, .16 * np.clip(1 + x * 5, 0, 1))
        tongue = np.clip(1.15 - np.abs(y + .35 * wave * x) / np.maximum(width * (1 + wave), .01), 0, 1)
        ball = np.exp(-((x - .06) ** 2 / .009 + y ** 2 / .16))        # gömb a csőszájnál
        spikes = np.exp(-(np.abs(y) - np.abs(x - .05) * 2.2) ** 2 / .006) * np.exp(-((x - .05) ** 2 + y ** 2 * .35) / .06)
        heat = np.clip(tongue * (1 - .85 * np.clip(x, 0, 1) ** 1.6) + ball + .7 * spikes, 0, 1.15)
        rgb = np.stack([np.ones_like(heat), np.clip(.10 + 1.0 * heat ** 1.7, 0, 1), np.clip(1.1 * heat ** 4 - .1, 0, 1)], -1)
        cover = np.clip(heat * 1.7, 0, 1) ** 1.3 * power
        m = bpy.data.materials.new('torkolattuz')
        m.use_nodes = True
        n = Nodes(m)
        n.nodes.remove(shader(m))
        color = n.new('TexImage', {'extension': 'CLIP', 'image': _picture('lang', rgb.astype(np.float32))}).outputs[0]
        alpha = n.new('TexImage', {'extension': 'CLIP', 'image': _picture('lang-fedes', cover[..., None].repeat(3, -1).astype(np.float32))}).outputs[0]
        blend = n.new('MixShader')
        n.put(blend.inputs[0], alpha)
        n.put(blend.inputs[1], n.new('BsdfTransparent').outputs[0])
        n.put(blend.inputs[2], n.new('Emission', Color=color, Strength=1.5).outputs[0])
        n.put(next(o for o in n.nodes if o.type == 'OUTPUT_MATERIAL').inputs['Surface'], blend.outputs[0])
        quad = _quad('torkolattuz', length * UNIT * 1.25, height * UNIT * 2, m)
        quad.location = (length * UNIT * .375, 0, .012 + .001 * i)
        quad.visible_diffuse = quad.visible_shadow = quad.visible_glossy = False
        out.append(quad)
    return out


def shell():
    """A kirepülő üres hüvely (7,62x39), nagyítva, hogy az ikonon is látsszon."""
    from blender3d import add, lathe, material
    brass = material('rez', (.83, .50, .14), 1, .24)
    soot = material('korom', (.05, .04, .03), 1, .4)
    profile = [(0, 0, 0), (4.6, 0, 0), (5.65, .4, 0), (5.65, 1.5, 0), (4.8, 2.3, 0), (4.8, 3.1, 0), (5.6, 4, 0), (5, 30, 0), (4.3, 33, 0), (4.25, 38.7, 0),
               (3.9, 38.7, 1), (3.9, 33, 1), (4.4, 29, 1), (0, 28, 1)]
    return add('huvely', lathe('huvely', profile, 19, [brass, soot], UNIT * 23 / 39, 32))


def actors(stage):
    """Az animáció szereplői a jelenethez: torkolattűz, a fénye, hüvely."""
    import bpy
    from blender3d import add
    muzzle = (*place(*katona.MUZZLE), FRONT + 3 * LAYER * UNIT)
    stage['flash'] = flash()
    for quad in stage['flash']:
        quad.parent = stage['hold']['katona']
        quad.location = [q + m - h for q, m, h in zip(quad.location, muzzle, stage['hold']['katona'].location)]
    lamp = bpy.data.lights.new('torkolatfeny', 'POINT')
    lamp.color, lamp.shadow_soft_size = (1, .55, .18), .06
    stage['lamp'] = add('torkolatfeny', lamp)
    stage['lamp'].location = (muzzle[0] + .10, muzzle[1], muzzle[2] + .34)
    stage['shell'] = shell()
    stage['home'] = {name: tuple(o.location) for name, o in stage['hold'].items()}
    return stage


def move(stage, frame):
    """Beállítja az adott kockát."""
    import numpy as np
    turn = 2 * math.pi
    t = frame / FRAMES
    since = ((frame - SHOT) % FRAMES) / FPS     # ennyi másodperc telt el a lövés óta
    quiet = 1 - min(1, max(0, (since - 1.9) / .8))  # a lövés hatásai a kör végéig biztosan elülnek

    # a selyem: állandó hullámzás és a csőtől szétfutó lökéshullám
    cx, cy = place(*katona.MUZZLE)
    front = SPEED * since

    def gust(u, v):
        r = np.hypot(u - cx, v - cy)
        k = (r - front) / .17
        return .060 * np.exp(-k * k) * np.cos(2.1 * k) * math.exp(-.75 * since) * np.clip(r / .12, 0, 1) * quiet
    stage['silk'].pose(t, gust)
    ember = stage['ember']
    ember['x'].default_value, ember['y'].default_value = cx, cy
    ember['radius'].default_value = front
    ember['power'].default_value = 1.35 * quiet * math.exp(-.35 * since)

    # a jel egésze lassan himbálózik, a betűk megbillennek, amikor eléri őket a hullám
    stage['mark'].rotation_euler = (math.radians(-1.6) * math.sin(turn * t), math.radians(4) * math.sin(turn * t), 0)
    for name, side in (('C', -1), ('S', 1)):
        x, y, z = stage['home'][name]
        late = since - math.hypot(x - cx, y - cy) / SPEED
        swing = math.exp(-3.1 * late) * math.sin(11 * late) * quiet if late > 0 else 0
        o = stage['hold'][name]
        o.location = (x + .012 * side * swing, y, z + .05 * swing)
        o.rotation_euler = (math.radians(3) * swing, math.radians(11) * side * swing, 0)
    # a katona hátrarúg, aztán visszaáll
    kick = min(1, since / .05) * math.exp(-7.5 * since) * quiet
    x, y, z = stage['home']['katona']
    stage['hold']['katona'].location = (x - .016 * kick, y, z)
    stage['hold']['katona'].rotation_euler = (0, 0, math.radians(3.4) * kick)

    # torkolattűz: három kocka, mindegyik más láng
    k = (frame - SHOT) % FRAMES
    for i, quad in enumerate(stage['flash']):
        quad.hide_render = quad.hide_viewport = k != i
    stage['lamp'].data.energy = {0: 15, 1: 12, 2: 4.5}.get(k, 0)

    # a hüvely a závárzattól felfelé, a néző felé pattan ki, aztán lehullik a képből
    q = since - .05
    hull = stage['shell']
    hull.hide_render = not 0 <= q < 1.35
    x, y = place(283, 190)
    hull.location = (x + .34 * q, y + 1.02 * q - 1.75 * q * q, FRONT + .05 + .42 * q)
    hull.rotation_euler = (math.radians(78 + 190 * q), math.radians(560 * q), math.radians(-70 - 420 * q))

    # a fénycsík balról jobbra átfut a jelen
    g = min(1, max(0, (frame - SHINE[0]) / (SHINE[1] - SHINE[0])))
    stage['shine'].default_value = AWAY + 2 * abs(AWAY) * (.6 * g + .4 * g * g * (3 - 2 * g))


def gif(frames, out, step):
    """Összefűzés. Minden kocka saját palettát kap, mert a redők árnyalatai folyton változnak; a finom simítás a szemcsét
    veszi le, amitől a fájl kisebb, az átmenetek pedig csíkmentesek."""
    graph = ('bilateral=sigmaS=2.5:sigmaR=0.045,split[a][b];[a]palettegen=max_colors=256:reserve_transparent=0:stats_mode=single[p];'
             '[b][p]paletteuse=dither=none:new=1')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS / step), '-i', os.path.join(frames, '%03d.png'),
                    '-filter_complex', graph, '-loop', '0', out], check=True)


def animation():
    size, up, samples, step = (256, 1, 8, 2) if DRAFT else (512, 2, 12, 1)
    only = [int(f) for f in option('csak', '').split(',') if f]
    # a szövés szálai ekkora képen már nem látszanak, a GIF-et viszont a duplájára növelnék
    stage = actors(scene(size * up, samples, weave=0))
    with tempfile.TemporaryDirectory() as tmp:
        frames = option('kockak', tmp)
        os.makedirs(frames, exist_ok=True)
        for i, frame in enumerate(range(0, FRAMES, step)):
            path = os.path.join(frames, f'{i:03}.png')
            if os.path.exists(path) or only and frame not in only:
                continue
            move(stage, frame)
            picture(size * up, size).save(path)
        if only:
            return
        out = os.path.join(OUT, 'szerverikon.gif')
        os.makedirs(OUT, exist_ok=True)
        gif(frames, out, step)
        print(f'{out}  {size}x{size}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    commands = {'ikon': icon, 'animacio': animation}
    chosen = [a for a in ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-zaszlos-ikon.py {"|".join(commands)} [--proba] [--ki=mappa] [--kockak=mappa]')
    commands[chosen[0]]()
