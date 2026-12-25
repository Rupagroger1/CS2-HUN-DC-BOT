"""A mozgó logóhoz illő animált szerverbanner (2026-12-25): ugyanaz a jelenet, mint a szerverikonon, szélesben.

Hullámzó selyemzászló előtt balról a katona céloz. Elalszik a fény, és a három lövése sorra felgyújtja a zászló sávjait (piros,
fehér, zöld), közben izzó fémként becsapódik a CS2, a HUN és a .HU, majd a helyükön kihűlnek. Az első kocka a kész kép: a Discord
csak ráhúzott egérnél játssza le, addig ezt mutatja. A csatornalista tetején a 63-490. sor látszik, és a szerver neve a 115-170.
sorra kerül, ezért minden lényeges ez alatt van. Leírás: docs/arculat.md.

Futtatás (Python: numpy, scipy, Pillow és bpy, lásd scripts/render-banner-3d.py; mellé a gifsicle program: apt install gifsicle,
enélkül a fájl kb. 17 MB, a Discord pedig csak 10 MB-ig fogadja el), kb. két perc:

    python scripts/render-banner-mozgo.py [--ki=mappa] [--csak=0,20,58] [--betuk=mappa]

    --ki=mappa      ide írjon az assets/branding/logo helyett
    --csak=0,20     csak ezek a kockák, PNG-ben, GIF nélkül (próbához)
    --betuk=mappa   a fém betűk képei ide kerülnek, és ha már ott vannak, nem számolja újra
"""
import math
import os
import shutil
import subprocess
import sys
import tempfile
from multiprocessing import Pool

import numpy as np
from PIL import Image
from scipy import ndimage as nd

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'brand'))
from mozgo import FOLDER, WARM, casing, cutout, flame, gif, layers, place, put, ramp  # noqa: E402

option = lambda name, default: next((a[len(name) + 3:] for a in sys.argv[1:] if a.startswith(f'--{name}=')), default)

W, H = 960, 540
FPS, FRAMES = 25, 100           # 4 másodperces kör
OFF = (1, 8)                    # elalszik a fény
SHOTS = (12, 21, 30)            # a három lövés: piros + CS2, fehér + HUN, zöld + .HU
LAND = 2                        # ennyi kockával a lövés után csapódik be a felirat
COOL = 26                       # ennyi kocka alatt hűl ki
SHINE = (64, 84)                # a fénycsík
STRIPES = (198, 442)            # a zászló sávjainak határa
COLORS = np.array([[205, 16, 44], [238, 238, 236], [20, 106, 60]], np.float32)
MUZZLE, AIM, CLOSE = (727, 391), (403, 243), 1.595      # a cső vége a logón és a banneren, a katona nagyítása
TEXT, BASE = (268, 936), 428    # a felirat két széle és az alja
WORDS = ('CS2', 'HUN', '.HU')
YY, XX = np.mgrid[0:H, 0:W].astype(np.float32)
# a selyem hullámai: irány (x, y), hány kör fut le egy ismétlés alatt, magasság, kezdet
WAVES = ((1.05, .38, 1, .046, 0), (.72, -.62, 1, .030, 1.7), (2.2, .95, 2, .018, .6), (1.7, -1.8, 2, .011, 4), (3.6, -.9, 3, .0082, 2.4), (6.1, 1.5, 4, .0036, 1.1))
GY, GX = np.mgrid[0:H // 2, 0:W // 2].astype(np.float32) * 2 / H


# --- A fém betűk (Blender Cycles) ------------------------------------------------------------------------------------------

def render_letters(folder):
    """Szavanként három kép, fényenként egy: a stúdiófény, a torkolattűz és a hideg ellenfény. Kétszeres méretben."""
    import blender3d as b3
    import bpy
    scene = b3.new_scene(W * 2, H * 2, 20, ambient=(0, 0, 0))
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = 'RGBA'
    scene.view_settings.view_transform = 'Standard'
    black = b3.material('fekete', (.012, .012, .014), .9, .26, coat=1)
    red = b3.material('piros', b3.linear('#d0122e'), .75, .3, coat=1)
    cap = b3.cap_height()
    words = [b3.word(text, paint, paint, depth=.16, bevel=.034) for text, paint in zip(WORDS, (black, black, red))]
    foot = lambda points: points[points[:, 1] < cap * .2][:, 0]
    at = [0]
    for (_, before), (_, after) in zip(words, words[1:]):       # a dőlés miatt a betűk talpa számít
        at.append(at[-1] + foot(before).max() - foot(after).min() + .052)
    left, right = words[0][1][:, 0].min(), words[2][1][:, 0].max() + at[2]
    unit = (TEXT[1] - TEXT[0]) / (right - left)
    boxes = []
    for (obj, points), x in zip(words, at):
        obj.scale, obj.location = (unit,) * 3, ((x - left) * unit + TEXT[0], H - BASE, 0)
        x0, x1 = ((points[:, 0].min() + x - left) * unit + TEXT[0] - 8, (points[:, 0].max() + x - left) * unit + TEXT[0] + 8)
        y0, y1 = BASE - points[:, 1].max() * unit - 8, BASE - points[:, 1].min() * unit + 8
        boxes.append([int(v) for v in (x0, y0, x1 + 1, y1 + 1)])
    camera = b3.add('kamera', bpy.data.cameras.new('kamera'))
    scene.camera = camera
    camera.data.type, camera.data.ortho_scale, camera.data.clip_end = 'ORTHO', W, 3000
    camera.location = (W / 2, H / 2, 900)
    cx = sum(TEXT) / 2
    lights = {
        'studio': [b3.area((cx, 640, 420), (cx, 150, 0), 1100, (1, .98, .95), 9e6, 160), b3.area((-160, 260, 300), (cx, 150, 0), 90, (.85, .92, 1), 2.6e6, 500),
                   b3.area((cx, -260, 500), (cx, 150, 0), 1200, (.8, .88, 1), 7e5, 200)],
        'tuz': [b3.area((410, 330, 90), (520, 170, 0), 70, (1, .55, .2), 2.4e6), b3.area((560, 340, 120), (720, 170, 0), 90, (1, .55, .2), 2e6)],
        'hideg': [b3.area((cx + 300, 700, -160), (cx, 200, 0), 900, (.7, .85, 1), 1.2e7, 200)],
    }
    for i, (obj, _) in enumerate(words):
        for other, _ in words:
            other.hide_render = other is not obj
        for name, group in lights.items():
            for other, members in lights.items():
                for light in members:
                    light.hide_render = other != name
            x0, y0, x1, y1 = boxes[i]
            b3.render((x0 / W, y0 / H, x1 / W, y1 / H)).save(os.path.join(folder, f'{i}-{name}.png'))
    with open(os.path.join(folder, 'helyek.txt'), 'w') as file:
        file.write('\n'.join(' '.join(map(str, box)) for box in boxes))


def load_letters(folder):
    with open(os.path.join(folder, 'helyek.txt')) as file:
        boxes = [[int(v) for v in line.split()] for line in file]
    parts = []
    for i, (x0, y0, x1, y1) in enumerate(boxes):
        read = lambda name: np.asarray(Image.open(os.path.join(folder, f'{i}-{name}.png')).convert('RGBA')).astype(np.float32)
        body = read('studio')
        alpha = body[..., 3] / 255
        core = nd.gaussian_filter(np.clip((nd.distance_transform_edt(alpha > .9) - 2) / 9, 0, 1), 1.5)
        bevel = body[..., :3].max(-1) if i < 2 else np.clip((body[..., 1] - 12) * 2.2, 0, 255)
        light = np.dstack([core * 255, bevel, read('tuz')[..., :3].max(-1), read('hideg')[..., :3].max(-1)])
        parts.append({'at': (x0, y0), 'k': 2, 'center': ((x0 + x1) / 2, (y0 + y1) / 2), 'box': (x0, y0, x1, y1), 'body': Image.fromarray(body.astype(np.uint8), 'RGBA'),
                      'light': Image.fromarray(light.clip(0, 255).astype(np.uint8), 'RGBX')})
    return parts


# --- A selyemzászló --------------------------------------------------------------------------------------------------------

def silk(f):
    """A hullámzó selyem az f. kockánál: (fény, csillogás, a torkolattűz fénye, a sávok függőleges eltolása). Tökéletesen ismétlődik."""
    p = 2 * math.pi * f / FRAMES
    u = GX + .055 * np.sin(6.283 * (1.1 * GY + .3 * GX) - p) + .03 * np.sin(6.283 * (.7 * GX - 1.6 * GY) + p + 1)
    v = GY + .045 * np.sin(6.283 * (.9 * GX + .5 * GY) - p + 2)
    height = 0
    for kx, ky, turns, size, start in WAVES:
        t = 6.283 * (kx * u + ky * v) - turns * p + start
        height = height + size * (np.sin(t) + .30 * np.sin(2 * t + .9))     # az egyik oldala meredekebb, mint a másik
    gy, gx = np.gradient(height, 2 / H)
    z = 1 / np.sqrt(gx * gx + gy * gy + 1)
    normal = np.stack([-gx * z, -gy * z, z])
    key = np.array([-.50, -.62, .60])
    key /= np.linalg.norm(key)
    half = key + [0, 0, 1]
    half /= np.linalg.norm(half)
    light = np.clip(np.tensordot(key, normal, 1), 0, 1) / key[2]
    fold = np.clip(1 + 2.6 * (height - nd.gaussian_filter(height, 14)), .7, 1.2)      # a redők mélye sötétebb
    gloss = np.clip(np.tensordot(half, normal, 1), 0, 1) ** 34
    dx, dy = (AIM[0] + 70) / H - GX, AIM[1] / H - GY
    far = np.sqrt(dx * dx + dy * dy + .05)
    fire = np.clip(normal[0] * dx + normal[1] * dy + normal[2] * .22, 0, None) / far / (1 + (far / .52) ** 2)
    big = lambda a: nd.zoom(a.astype(np.float32), 2, order=1, mode='nearest', grid_mode=True)
    return big(light * fold), big(gloss), big(fire), big(.17 * height + .05 * gy * height) * H


def cloth(f, state):
    """A zászló: melyik sáv ég már, és mennyire van sötét."""
    light, gloss, fire, shift = state
    y = YY + shift
    cover = [np.clip(STRIPES[0] - y + .5, 0, 1), None, np.clip(y - STRIPES[1] + .5, 0, 1)]
    cover[1] = 1 - cover[0] - cover[2]
    dark = ramp(*OFF, f)
    cold = (4 + 40 * light ** 1.6 + 46 * gloss)[..., None] * np.array([.62, .80, 1], np.float32)
    canvas, hidden = np.zeros((H, W, 3), np.float32), 0
    for i, color in enumerate(COLORS):
        lit = color * ((.26, .40, .28)[i] + (.70, .55, .68)[i] * light)[..., None] + (gloss * (50, 22, 44)[i])[..., None]
        gone = np.full((H, W), dark, np.float32)
        since = f - SHOTS[i]
        if since >= 0:                              # a lövés balról jobbra gyújtja fel a sávot
            q = min(1, (since + .4) / 6)
            edge = AIM[0] - 520 + 1500 * (1 - (1 - q) ** 1.7) - XX + .5 * (YY - 320)
            gone = np.clip(.5 - edge / 90, 0, 1)
            blaze = np.exp(-(np.clip(edge, 0, None) / 210) ** 2) * (edge > -40) * (1 - q)
            lit = lit * (1 + 1.1 * blaze)[..., None] + (blaze * (.4 + .6 * light) * 70)[..., None] * WARM / 255
        canvas += cover[i][..., None] * (lit * (1 - gone)[..., None] + cold * gone[..., None])
        hidden = hidden + cover[i] * gone
    since = next((f - s for s in reversed(SHOTS) if f >= s), 99)
    flash = math.exp(-.75 * since) if since < 9 else 0
    if flash:
        tint = .45 * canvas / np.maximum(canvas.max(-1, keepdims=True), 1) + .55
        canvas = canvas + (fire * flash * (70 + 330 * hidden))[..., None] * tint * WARM / 255
    return canvas, hidden


# --- A jelenet ---------------------------------------------------------------------------------------------------------------

def shadow(canvas, cut, cover, dx, dy, blur, power):
    """Puha árnyék: a (kivágás, fedés) réteg elmosva és eltolva."""
    small = np.zeros((H // 4 + 1, W // 4 + 1), np.float32)
    y0, x0 = cut[0].start // 4, cut[1].start // 4
    piece = cover[::4, ::4]
    small[y0:y0 + piece.shape[0], x0:x0 + piece.shape[1]] = piece[:small.shape[0] - y0, :small.shape[1] - x0]
    soft = nd.shift(nd.gaussian_filter(small, blur / 4), (dy / 4, dx / 4), order=1)
    canvas *= 1 - power * nd.zoom(soft, 4, order=1, mode='nearest', grid_mode=True)[:H, :W, None]


def spark_field(canvas, f):
    """A becsapódó betűk alól szétszóródó szikrák, és a lassan felszálló parázs."""
    for i, shot in enumerate(SHOTS):
        since = f - shot - LAND
        if not 0 <= since < 40:
            continue
        rng = np.random.default_rng(20 + i)
        x0, y0, x1, y1 = LETTERS[i]['box']
        for j in range(46):
            ember = j >= 34
            x, y = rng.uniform(x0, x1), rng.choice((y0 + 10, y1 - 10))
            angle, speed, life = rng.uniform(0, 6.283), rng.uniform(9, 34), rng.uniform(5, 12)
            if ember:
                angle, speed, life = rng.uniform(-2.4, -.7), rng.uniform(2, 6), rng.uniform(16, 38)
            if since > life:
                continue
            drag = .97 if ember else .86
            travel = speed * (1 - drag ** since) / (1 - drag)
            vx, vy = math.cos(angle) * speed * drag ** since, math.sin(angle) * speed * drag ** since + (0 if ember else .9 * since)
            x, y = x + math.cos(angle) * travel, y + math.sin(angle) * travel + (0 if ember else .45 * since * since)
            left = 1 - since / life
            size, long = 1 + 1.5 * left, min(16, .55 * math.hypot(vx, vy))
            r = int(long + 3 * size) + 2
            u0, v0 = int(x) - r, int(y) - r
            if u0 < 0 or v0 < 0 or u0 + 2 * r > W or v0 + 2 * r > H:
                continue
            cut = np.s_[v0:v0 + 2 * r, u0:u0 + 2 * r]
            norm = math.hypot(vx, vy) or 1
            dx, dy = XX[cut] - x, YY[cut] - y
            along, across = (dx * vx + dy * vy) / norm, (dx * vy - dy * vx) / norm
            glow = np.exp(-(across / size) ** 2 - (along / (size + long)) ** 2)[..., None] * min(1, 2.2 * left)
            canvas[cut] = canvas[cut] * (1 - glow) + np.array([255, 120 + 110 * left, 30 + 90 * left * left], np.float32) * glow


def scene(f, state):
    since = next((f - s for s in reversed(SHOTS) if f >= s), 99.0)
    flash = math.exp(-.75 * since) if since < 9 else 0
    canvas, hidden = cloth(f, state)
    gloom = float(ramp(*OFF, f) * (1 - ramp(SHOTS[1], SHOTS[2] + 3, f)))
    quake = sum(math.exp(-.45 * t) * math.sin(2.3 * t) for t in (f - s - LAND for s in SHOTS) if 0 <= t < 14)

    # a becsapódás lökéshulláma a selymen
    for i, shot in enumerate(SHOTS):
        t = f - shot - LAND
        if 0 <= t < 12:
            cx, cy = LETTERS[i]['center']
            k = (np.hypot(XX - cx, (YY - cy) * 1.2) - 52 * t - 30) / 52
            canvas *= (1 + .26 * math.exp(-.16 * t) * np.exp(-k * k) * np.sin(1.9 * k))[..., None]

    # a katona: minden lövésnél hátrarúg
    kick = min(1, since * 2 + .5) * math.exp(-.42 * since) if since < 20 else 0
    turn = math.radians(-3.2) * kick
    c, s = math.cos(turn) * CLOSE, math.sin(turn) * CLOSE
    px, py = 470, 640
    bx, by = AIM[0] + CLOSE * (px - MUZZLE[0]) - 20 * kick, AIM[1] + CLOSE * (py - MUZZLE[1]) + 3 * quake
    tx, ty = bx - (c * px - s * py), by - (s * px + c * py)
    cut, body = place(SOLDIER, 'body', CLOSE, tx, ty, turn, (W, H))
    light = place(SOLDIER, 'light', CLOSE, tx, ty, turn, (W, H))[1]
    shadow(canvas, cut, body[..., 3], 16, 20, 13, .62 * (1 - .8 * gloom))
    metal = body[..., :3] * 255
    metal = metal * (1.22 - .45 * gloom) + light[..., 3:4] * (22 + 150 * gloom) * np.array([.86, .95, 1], np.float32) + light[..., 2:3] * gloom * np.array([80, 98, 116], np.float32)
    if flash:
        near = np.exp(-((XX[cut] - AIM[0]) ** 2 + (YY[cut] - AIM[1]) ** 2) / (2 * 210 ** 2))[..., None]
        metal = metal + flash * (.05 * light[..., :1] + .55 * light[..., 1:2] + 1.0 * light[..., 2:3]) * (.25 + .85 * near) * WARM
    canvas[cut] = canvas[cut] * (1 - body[..., 3:]) + metal * body[..., 3:]

    # a torkolattűz és a hüvelyek
    if since < 3:
        sprite = FLAMES[SHOTS.index(int(round(f - since)))][int(since)]
        ex, ey = c * MUZZLE[0] - s * MUZZLE[1] + tx, s * MUZZLE[0] + c * MUZZLE[1] + ty
        halo = np.exp(-(((XX - ex - 90) / 190) ** 2 + ((YY - ey) / 120) ** 2))[..., None] * (.8, .5, .2)[int(since)]
        canvas += (255 - np.minimum(canvas, 255)) * halo * WARM / 255
        put(canvas, sprite, ex - 66, ey - sprite[0].shape[0] / 2)
    for i, shot in enumerate(SHOTS):
        casing(canvas, f - shot, i, FPS, AIM, .55)

    # a felirat: minden lövésre egy szó csapódik be a néző felől, izzó fémként, és a helyén hűl ki
    for i, part in enumerate(LETTERS):
        t = f - SHOTS[i]
        if f < OFF[1]:
            size, seen, heat = 1, 1 - ramp(OFF[0], OFF[1] - 1, f), 0
        elif t >= 0:
            hit = t - LAND
            q = min(1, t / LAND)
            bounce = math.exp(-.5 * hit) * math.sin(1.7 * hit) if hit >= 0 else 0
            size, seen = 1 + 1.5 * (1 - q) ** 1.5 - .045 * bounce, min(1, .45 + t)
            heat = 1 if hit < 3 else max(0, 1 - (hit - 3) / COOL) ** 1.25
        else:
            continue
        if seen <= 0:
            continue
        cx, cy = part['center']
        x, y = cx * (1 - size), cy * (1 - size) + 5 * quake
        cut, body = place(part, 'body', size, x, y, 0, (W, H))
        light = place(part, 'light', size, x, y, 0, (W, H))[1]
        cover, metal = body[..., 3:] * seen, body[..., :3] * 255
        height = size - 1
        shadow(canvas, cut, cover[..., 0], 9 + 40 * height, 13 + 60 * height, 8 + 30 * height, .66 / (1 + 2 * height))
        metal = metal * (1 - .5 * gloom) + light[..., 3:4] * gloom * np.array([150, 176, 200], np.float32)
        if flash:
            metal = metal + light[..., 2:3] * flash * 1.3 * WARM
        if heat:
            h = np.clip(heat * (.55 + .34 * light[..., 0] + .42 * light[..., 1]), 0, 1)
            glow = np.stack([np.interp(h, (0, .2, .45, .78, 1), v) for v in ((0, 140, 226, 255, 255), (0, 12, 48, 116, 228), (0, 4, 6, 12, 150))], -1)
            mix = np.clip(h * 3, 0, 1)[..., None]
            metal = metal * (1 - mix) + (glow * (.95 + .55 * light[..., 1:2]) + metal * .12) * mix
            # az izzás fénye a selymen
            aura = np.zeros((H // 8 + 1, W // 8 + 1), np.float32)
            piece = cover[::8, ::8, 0]
            v0, u0 = cut[0].start // 8, cut[1].start // 8
            aura[v0:v0 + piece.shape[0], u0:u0 + piece.shape[1]] = piece[:aura.shape[0] - v0, :aura.shape[1] - u0]
            aura = nd.zoom(nd.gaussian_filter(aura, 4.2), 8, order=1, mode='nearest', grid_mode=True)[:H, :W, None] * heat
            canvas *= 1 - .55 * aura * np.array([0, .45, .85], np.float32)
            canvas += aura * (30 + 150 * hidden[..., None]) * np.array([1, .42, .12], np.float32)
        canvas[cut] = canvas[cut] * (1 - cover) + metal * cover
    spark_field(canvas, f)

    # a fénycsík: a fémen erős, a selymen halvány
    if SHINE[0] < f < SHINE[1]:
        g = (f - SHINE[0]) / (SHINE[1] - SHINE[0])
        along = XX + .30 * (YY - 370) - (-120 + 1240 * g)
        beam = np.exp(-(along / 58) ** 2) + .6 * np.exp(-((along + 120) / 14) ** 2)
        canvas *= (1 + .07 * beam)[..., None]
        for part in LETTERS:
            cut, light = place(part, 'light', 1, 0, 0, 0, (W, H))
            canvas[cut] += beam[cut][..., None] * (52 * light[..., :1] + 250 * light[..., 1:2])
        cut, light = place(SOLDIER, 'light', CLOSE, tx, ty, turn, (W, H))
        canvas[cut] += beam[cut][..., None] * (22 * light[..., :1] + 190 * light[..., 1:2])
    return canvas * FRAME


def render(frame):
    frame %= FRAMES
    state = silk(frame - frame % 2)                 # a selyem lassú: elég minden második kockán lépnie, így feleakkora a fájl
    shot = any(s <= frame < s + 5 for s in SHOTS)
    steps = 1 if frame == 0 else 16 if any(s <= frame < s + LAND for s in SHOTS) else 8 if shot else 3 if frame < SHOTS[-1] + 14 else 2 if SHINE[0] <= frame < SHINE[1] else 1
    canvas = sum(scene(frame + .8 * j / steps, state) for j in range(steps)) / steps
    grain = np.random.default_rng(1).uniform(-GRAIN, GRAIN, (H, W, 1))     # álló szemcse: 255 színnel is simák az átmenetek
    return Image.fromarray(np.clip(canvas + grain + .5, 0, 255).astype(np.uint8))


def save(job):
    frame, path = job
    render(frame).save(path)


GRAIN = 2.2
# a szélek felé kicsit sötétedik, felül jobban: ott a szerver neve fehér betűkkel áll
FRAME = ((1 - .30 * np.clip(np.hypot((XX - 500) / 640, (YY - 300) / 430) - .55, 0, 1)) * (1 - .22 * np.exp(-(YY / 120) ** 2)))[..., None]

if __name__ == '__main__':
    made = option('betuk-keszul', None)
    if made:
        render_letters(made)
        sys.exit()
    folder = os.path.abspath(option('ki', FOLDER))
    os.makedirs(folder, exist_ok=True)
    only = [int(f) for f in option('csak', '').split(',') if f]
    with tempfile.TemporaryDirectory() as tmp:
        letters = os.path.abspath(option('betuk', os.path.join(tmp, 'betuk')))
        os.makedirs(letters, exist_ok=True)
        if not os.path.exists(os.path.join(letters, 'helyek.txt')):
            subprocess.run([sys.executable, os.path.abspath(__file__), f'--betuk-keszul={letters}'], check=True, stdout=subprocess.DEVNULL)
        LETTERS, SOLDIER = load_letters(letters), cutout(layers(2)[2][1])
        FLAMES = [[flame(n, 5 + 7 * i + j) for j, n in enumerate((290, 220, 110))] for i in range(3)]
        target = folder if only else tmp
        with Pool(os.cpu_count()) as pool:
            pool.map(save, [(f, os.path.join(target, f'{f:03}.png')) for f in only or range(FRAMES)], chunksize=1)
        if not only:
            out = os.path.join(folder, 'banner-mozgo.gif')
            gif([os.path.join(tmp, f'{f:03}.png') for f in range(FRAMES)], out, FPS, 4)
            if shutil.which('gifsicle'):
                subprocess.run(['gifsicle', '-O3', '--lossy=40', '-b', out], check=True, stderr=subprocess.DEVNULL)
            else:
                print('Nincs gifsicle: a GIF tömörítetlen maradt, a Discordnak túl nagy.')
            print(f'{out}  {W}x{H}  {os.path.getsize(out) / 1e6:.2f} MB')
