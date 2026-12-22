"""A végleges, zászlós szerverikon és a bot profilképe (2026-12-22): lobogó magyar selyemzászló, előtte fekete acélból a
C – katona – S jel, illetve a botnál ugyanez a katona közelről.

Minden saját rajz: a jelek a scripts/brand/katona.py-ban és mellkep.py-ban vannak, a selyem a scripts/brand/selyem.py-ban,
a 3D-s testek és a fémek a scripts/brand/dombormu.py-ból jönnek. Az arányok a régi szerverikonéi, mert a szerverlista 40 képpontján is
működnek.

Futtatás (telepítés: a scripts/render-tulipan.py elején):

    ~/blender-venv/bin/python scripts/render-zaszlos-ikon.py ikon        az állókép (1024x1024), kb. 8 perc
    ~/blender-venv/bin/python scripts/render-zaszlos-ikon.py animacio    az animált ikon (GIF), kb. 30 perc
    ... bot, illetve bot-animacio                                        ugyanez a bot profilképéhez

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
import mellkep  # noqa: E402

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


def server_emblem(mark, steel):
    """A szerverikon jele: C, álló katona, S. Vissza: fogópontok név szerint, a testek, és a többi mozgatható rész."""
    from blender3d import add
    from dombormu import chamfer, relief
    hold, objects = {}, []
    for name, x, y in (('katona', 252, 349), ('C', 134, 269), ('S', 366, 269)):  # részenként egy fogópont: e körül billen
        hold[name] = add(name, None)
        hold[name].parent = mark
        hold[name].location = (*place(x, y), FRONT)

    def solid(part, name, shape, profile, level=0.0, depth=6):
        for loops in katona.loops(shape):
            obj = relief(name, loops, profile, steel, UNIT, AT, FRONT + level * LAYER * UNIT, depth=depth + level * LAYER)
            obj.parent = hold[part]
            obj.location = -hold[part].location
            objects.append(obj)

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
    return hold, objects, {}


# --- A bot profilképének jele: a katona közelről ---------------------------------------------------------------------------------

BOT_LAYER = 5.0             # a mellkép rétegei közti lépcső, képpontban


def dome(width, height, steps=7):
    """Domborodó felület: a peremtől befelé negyed ellipszis, a közepe sík."""
    return [(width * (1 - math.cos(a)), height * math.sin(a)) for a in (math.pi / 2 * i / steps for i in range(steps + 1))]


def gear(name, color, rough, grain, bump, edge):
    """Matt szövet vagy gumi: a peremén, ahol elfordul, enyhén világosabb, így a rétegek feketén is elválnak."""
    from blender3d import Nodes, material, shader
    m = material(name, color, 0, rough)
    n, b = Nodes(m), shader(m)
    b.inputs['Specular IOR Level'].default_value = .30
    slope = n.new('SeparateXYZ', Vector=n.new('TexCoord').outputs['Normal']).outputs[2]
    n.put(b.inputs['Base Color'], n.mix(n.remap(slope, .55, .98, 1, 0, smooth=True), (*color, 1), (*edge, 1)))
    n.put(b.inputs['Normal'], n.bump(n.noise(n.coords(), grain, 3), bump, .004))
    return m


def amber():
    """A szemüveg lencséje: belülről világító borostyán. Vissza: az anyag és a fénye."""
    from blender3d import Nodes, material, shader
    m = material('borostyan', (.12, .025, .002), 0, .10, .3)
    n, b = Nodes(m), shader(m)
    x, y = n.new('SeparateXYZ', Vector=n.coords()).outputs[:2]
    left, top, k = mellkep.HEAD
    at = place(left + 76 * k, top + 60 * k)      # a lencse közepe
    x, y = n.math('SUBTRACT', x, at[0]), n.math('SUBTRACT', y, at[1])
    color = n.mix(n.remap(y, -10 * k * UNIT, 10 * k * UNIT, 0, 1), (.95, .22, .008, 1), (1, .62, .10, 1))
    streak = n.math('ABSOLUTE', n.math('SUBTRACT', n.math('SUBTRACT', x, n.math('MULTIPLY', y, .55)), .035))
    n.put(b.inputs['Emission Color'], n.mix(n.remap(streak, .018, .024, .62, 0, smooth=True), color, (1, .86, .50, 1)))
    b.inputs['Emission Strength'].default_value = .85
    return m, b.inputs['Emission Strength']


def bot_emblem(mark, steel):
    """A bot jele: a rádiós katona mellképe, világító szemüveggel, a vállán arany tulipánnal."""
    from blender3d import add
    from dombormu import chamfer, metal, relief
    hold, objects = {}, []
    mark.scale, mark.location = (.96, .96, .96), (-.012, 0, .01)    # hogy a kör alakú vágásban a csőszájnak is maradjon helye
    for name, x, y in (('test', 160, 512), ('fej', *mellkep.NECK), ('fegyver', 230, 330)):
        hold[name] = add(name, None)
        hold[name].parent = mark
        hold[name].location = (*place(x, y), FRONT)
    cloth = gear('ruha', (.0085, .009, .0118), .60, 170, .28, (.095, .098, .108))
    rubber = gear('gumi', (.0125, .013, .0155), .44, 60, .10, (.14, .144, .155))
    gold = metal('arany', (.86, .47, .10), .24)
    glass, light = amber()
    # varrott szövet: letört él, vele párhuzamosan egy bemélyedő varrás, befelé enyhe domborodás
    sewn = lambda puff=3.0, reach=24: chamfer(2.2, 2.4, .45, 3) + [(7.6, 3.1), (8.4, 2.5), (9.2, 3.1), (13, 3.5), (reach * .7 + 4, 3 + puff * .85), (reach + 9, 3 + puff)]
    plain = chamfer(1.8, 2.0, .4, 2.6) + [(7, 3.2), (12, 3.6)]
    profiles = {'torzs': sewn(4, 40), 'kar': sewn(4.5, 30), 'hatso kar': plain, 'nyak': plain, 'arc': dome(12, 5), 'melleny': sewn(1.5, 40), 'alkar': sewn(3.5, 20), 'heveder': plain, 'tarzseb': plain,
                'mandzsetta': plain, 'hatso kez': plain, 'elso kez': plain, 'konyok': plain, 'mikrofon': dome(2.8, 2.8), 'antenna': dome(2.8, 2.8),
                'sisak': chamfer(1.8, 2.2, .4, 3) + [(8, 3.8), (15, 4.8), (24, 5.8), (34, 6.6), (46, 7.2)], 'fulhallgato': dome(6, 5), 'keret': dome(4.5, 4),
                'rogzito': chamfer(2.2, 2.2, .4)}
    matte = ('torzs', 'melleny', 'kar', 'alkar', 'hatso kar', 'nyak', 'arc', 'heveder', 'tarzseb', 'mandzsetta')
    grip = ('hatso kez', 'elso kez', 'konyok', 'mikrofon', 'antenna', 'markolat')
    head = ('arc', 'mikrofon', 'keret', 'sisak', 'sin', 'rogzito', 'fulhallgato')
    body = ('antenna', 'torzs', 'melleny', 'nyak', 'heveder', 'tarzseb')

    def solid(part, name, shape, profile, mat, level, depth=6):
        for loops in katona.loops(shape):
            obj = relief(name, loops, profile, mat, UNIT, AT, FRONT + level * BOT_LAYER * UNIT, depth=depth)
            obj.parent = hold[part]
            obj.location = -hold[part].location
            objects.append(obj)

    part_of = lambda name: 'fej' if name in head else 'test' if name in body else 'fegyver'
    for name, shape, level in mellkep.layers():
        mat = rubber if name in grip else cloth if name in matte else steel
        solid(part_of(name), name, shape, profiles.get(name) or chamfer(1.7, 1.8, .3), mat, level, 6 + level * BOT_LAYER)
    for name, shape, level in mellkep.details():
        part = 'fej' if name in ('perem', 'gomb', 'csavar') else 'test' if name in ('sor', 'fedel') else 'fegyver'
        style = {'ujj': (dome(3.8, 3.4, 5), rubber), 'parna': (plain, rubber), 'sor': (dome(2, 1.6, 4), cloth), 'fedel': (plain, cloth)}
        profile, mat = style.get(name) or (chamfer(.9, 1.0, .2, 1.2), steel)
        solid(part, name, shape, profile, mat, level, 4)
    solid('fej', 'lencse', mellkep.lens(), dome(10, 4), glass, 3.0, 2)
    for loops in mellkep.patch().values():
        solid('fegyver', 'jelveny', katona.Polygon(loops[0], loops[1:]), chamfer(.7, .8, .15, 1), gold, 6.1, 3)
    return hold, objects, dict(lens=light)


def scene(size, samples, emblem=server_emblem, **fabric):
    """Az ikon jelenete; emblem: a jel, fabric: a selyem beállításai. Vissza: a mozgatható részek."""
    import bpy
    from blender3d import add, aim, area, new_scene
    import numpy as np
    from dombormu import card, group, smoothstep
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
    hold, objects, extra = emblem(mark, steel)
    only = group(objects, 'acel')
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
    return dict(silk=silk, ember=ember, mark=mark, hold=hold, shine=shine, **extra)


def picture(render_size, size):
    from blender3d import finish, render
    from PIL import Image
    img = render()
    if render_size != size:  # dupla felbontásból kicsinyítve a fényes élek is simák
        img = img.resize((size, size), Image.Resampling.BOX)
    return finish(img, size / 512, glow=((4, .05),), sharpen=30)


def icon(name='szerverikon.png', emblem=server_emblem):
    size, up, samples = (512, 1, 16) if DRAFT else (1024, 2, 48)
    scene(size * up, samples, emblem)
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, name)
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


def ripple(stage, frame, cx, cy, high=.060):
    """A selyem: állandó hullámzás, és a (cx, cy) pontból a SHOT kockában szétfutó gyűrű, nyomában a felizzó mintával.

    Vissza: a gyűrű indulása óta eltelt másodpercek, és egy szorzó, amivel a hatásai a kör végéig elülnek.
    """
    import numpy as np
    since = ((frame - SHOT) % FRAMES) / FPS
    quiet = 1 - min(1, max(0, (since - 1.9) / .8))
    front = SPEED * since

    def gust(u, v):
        r = np.hypot(u - cx, v - cy)
        k = (r - front) / .17
        return high * np.exp(-k * k) * np.cos(2.1 * k) * math.exp(-.75 * since) * np.clip(r / .12, 0, 1) * quiet
    stage['silk'].pose(frame / FRAMES, gust)
    ember = stage['ember']
    ember['x'].default_value, ember['y'].default_value = cx, cy
    ember['radius'].default_value = front
    ember['power'].default_value = 1.35 * quiet * math.exp(-.35 * since)
    return since, quiet


def shine(stage, frame):
    """A fénycsík balról jobbra átfut a jelen."""
    g = min(1, max(0, (frame - SHINE[0]) / (SHINE[1] - SHINE[0])))
    stage['shine'].default_value = AWAY + 2 * abs(AWAY) * (.6 * g + .4 * g * g * (3 - 2 * g))


def move(stage, frame):
    """Beállítja az adott kockát."""
    turn = 2 * math.pi
    t = frame / FRAMES
    cx, cy = place(*katona.MUZZLE)
    since, quiet = ripple(stage, frame, cx, cy)     # a lövés óta eltelt idő; a lökéshullám a csőtől indul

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

    shine(stage, frame)


# --- A bot animációja ------------------------------------------------------------------------------------------------------------
# Ugyanaz a lobogó selyem, de lövés helyett rádiójel: a szemüveg fénye egy pillanatra elhalkul, aztán felfénylik, és a
# fejhallgatóból induló gyűrű fut végig a zászlón. A katona közben lélegzik.

def bot_actors(stage):
    import bpy
    from blender3d import add
    lamp = bpy.data.lights.new('lencsefeny', 'POINT')
    lamp.color, lamp.shadow_soft_size = (1, .48, .10), .08
    stage['lamp'] = add('lencsefeny', lamp)
    left, top, k = mellkep.HEAD
    x, y = place(left + 92 * k, top + 62 * k)
    stage['lamp'].location = (x + .05, y - .02, FRONT + .42)
    stage['home'] = {name: tuple(o.location) for name, o in stage['hold'].items()}
    return stage


def bot_move(stage, frame):
    turn = 2 * math.pi
    t = frame / FRAMES
    left, top, k = mellkep.HEAD
    since, _ = ripple(stage, frame, *place(left + 33 * k, top + 66 * k), .052)

    # lélegzés: a mellkas alig emelkedik, a fegyver és a fej ezt kissé késve követi
    stage['mark'].rotation_euler = (math.radians(-.8) * math.sin(turn * t), math.radians(2.4) * math.sin(turn * t), 0)
    for name, rise, tilt, late in (('test', .005, 0, 0), ('fegyver', .009, .55, .06), ('fej', .010, -.7, .10)):
        x, y, z = stage['home'][name]
        breath = math.sin(turn * (2 * t - late)) + math.sin(turn * late)    # az első kocka az állókép
        stage['hold'][name].location = (x, y + rise * breath, z)
        stage['hold'][name].rotation_euler = (0, 0, math.radians(tilt) * breath)

    # a szemüveg: elhalkul, felfénylik, lassan visszaáll
    before = (SHOT - frame) / FPS
    dim = max(0, 1 - abs(before - .16) / .16) if before > 0 else 0
    pulse = math.exp(-3.2 * since) * min(1, max(0, (1.6 - since) / .5))
    stage['lens'].default_value = .85 * (1 - .72 * dim) + .75 * pulse
    stage['lamp'].data.energy = 5.5 * pulse
    shine(stage, frame)


def gif(frames, out, step):
    """Összefűzés. Minden kocka saját palettát kap, mert a redők árnyalatai folyton változnak; a finom simítás a szemcsét
    veszi le, amitől a fájl kisebb, az átmenetek pedig csíkmentesek."""
    graph = ('bilateral=sigmaS=2.5:sigmaR=0.045,split[a][b];[a]palettegen=max_colors=256:reserve_transparent=0:stats_mode=single[p];'
             '[b][p]paletteuse=dither=none:new=1')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS / step), '-i', os.path.join(frames, '%03d.png'),
                    '-filter_complex', graph, '-loop', '0', out], check=True)


def animation(name='szerverikon.gif', emblem=server_emblem, cast=actors, step_to=move):
    size, up, samples, step = (256, 1, 8, 2) if DRAFT else (512, 2, 12, 1)
    only = [int(f) for f in option('csak', '').split(',') if f]
    # a szövés szálai ekkora képen már nem látszanak, a GIF-et viszont a duplájára növelnék
    stage = cast(scene(size * up, samples, emblem, weave=0))
    with tempfile.TemporaryDirectory() as tmp:
        frames = option('kockak', tmp)
        os.makedirs(frames, exist_ok=True)
        for i, frame in enumerate(range(0, FRAMES, step)):
            path = os.path.join(frames, f'{i:03}.png')
            if os.path.exists(path) or only and frame not in only:
                continue
            step_to(stage, frame)
            picture(size * up, size).save(path)
        if only:
            return
        out = os.path.join(OUT, name)
        os.makedirs(OUT, exist_ok=True)
        gif(frames, out, step)
        print(f'{out}  {size}x{size}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    commands = {'ikon': icon, 'animacio': animation, 'bot': lambda: icon('bot-ikon.png', bot_emblem),
                'bot-animacio': lambda: animation('bot-ikon.gif', bot_emblem, bot_actors, bot_move)}
    chosen = [a for a in ARGS if not a.startswith('--')]
    if len(chosen) != 1 or chosen[0] not in commands:
        sys.exit(f'Használat: render-zaszlos-ikon.py {"|".join(commands)} [--proba] [--ki=mappa] [--kockak=mappa]')
    commands[chosen[0]]()
