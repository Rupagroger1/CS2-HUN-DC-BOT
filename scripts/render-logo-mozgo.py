"""A logó mozgó változata a Discord-szerverikonnak (2026-12-25): három lövésből áll össze a logó.

A szerverlistában az ikon 48 képpontos, ezért minden mozdulat az egész képet kitölti: a kamera ráközelít a katonára, elsötétül
mögötte a kép, minden lövése bevág egy sávot a zászlóból (piros, fehér, zöld), végül a C és az S becsapódik a helyére. A kész
logóból (assets/branding/logo/) dolgozik, az első kocka maga a logó. Leírás: docs/arculat.md.

Futtatás (Python: numpy, scipy, Pillow), kb. egy perc:

    python scripts/render-logo-mozgo.py [--ki=mappa] [--csak=0,20,58]

    --ki=mappa     ide írjon az assets/branding/logo helyett
    --csak=0,20    csak ezek a kockák, PNG-ben, GIF nélkül (próbához)
"""
import math
import os
import sys
import tempfile
from multiprocessing import Pool

import numpy as np
from PIL import Image
from scipy import ndimage as nd

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'brand'))
from mozgo import FOLDER, WARM, casing, cutout, flame, gif, layers, place, put, ramp  # noqa: E402

option = lambda name, default: next((a[len(name) + 3:] for a in sys.argv[1:] if a.startswith(f'--{name}=')), default)

SIZE, OUT_SIZE = 1024, 512      # duplán rajzol, a végén kicsinyít
FPS, FRAMES = 25, 100           # 4 másodperces kör
OPEN = (2, 11)                  # ráközelítés, a zászló szétnyílik
SHOTS = (16, 25, 34)            # a három lövés: piros, fehér, zöld
BACK = (42, 51)                 # a kamera visszahúzódik
SLAM = 51                       # a C és az S becsapódik
SHINE = (63, 80)                # a fénycsík
REST = 84                       # innen a kész logó áll
BANDS = ((0, 300), (300, 722), (722, 1024))
MUZZLE = (727, 391)             # a cső vége a logón
CLOSE, AIM = 2.9, (770, 408)    # közelről: a nagyítás, és hol van a cső vége a képen
YY, XX = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32)


def sparks(canvas, since):
    """A becsapódó betűk alól szétszóródó szikrák."""
    if not 0 <= since < 9:
        return
    rng = np.random.default_rng(3)
    for i in range(54):
        ox, oy = ((258, 741)[i % 2] + rng.uniform(-150, 150), 537 + rng.choice((-116, 116)))
        speed, angle = rng.uniform(26, 74), rng.uniform(0, 2 * math.pi)
        life = rng.uniform(4, 9)
        if since > life:
            continue
        travel = speed * (1 - .87 ** since) / .13
        x, y = ox + math.cos(angle) * travel, oy + math.sin(angle) * travel + .55 * since * since
        r = 7 * (1 - since / life) + 1.5
        x0, y0 = int(x) - 14, int(y) - 14
        if x0 < 0 or y0 < 0 or x0 + 28 > SIZE or y0 + 28 > SIZE:
            continue
        cut = np.s_[y0:y0 + 28, x0:x0 + 28]
        glow = np.exp(-((XX[cut] - x) ** 2 + (YY[cut] - y) ** 2) / (2 * (r * .62) ** 2))[..., None]
        canvas[cut] = canvas[cut] * (1 - glow) + np.array([255, 150 - 80 * since / life, 26], np.float32) * glow


def scene(f):
    """A jelenet az f. (tört) kockánál."""
    logo, flag, parts, soldier = LAYERS
    since = next((f - s for s in reversed(SHOTS) if f >= s), 99.0)
    hit = f - SLAM
    close = ramp(*OPEN, f) - ramp(*BACK, f)
    jolt = math.exp(-.55 * since) * (1 if since < 90 else 0)
    quake = math.exp(-.28 * hit) * math.sin(2.1 * hit) if hit >= 0 else 0
    sx, sy = -16 * jolt + 5 * quake, 9 * jolt * math.sin(5 * since) + 13 * quake

    # a sötét színpad: a katona mögül jövő, hideg fény
    canvas = STAGE.copy() if f < SHOTS[-1] + 8 else np.zeros((SIZE, SIZE, 3), np.float32)
    xs, ys = np.clip(np.arange(SIZE) - round(sx * .5), 0, SIZE - 1), np.clip(np.arange(SIZE) - round(sy * .5), 0, SIZE - 1)
    for i, (y0, y1) in enumerate(BANDS):
        if f < SHOTS[i]:                            # az elején szétnyílik: a piros felfelé, a zöld lefelé megy, a fehér kialszik
            gone = ramp(OPEN[0], OPEN[1] - 1, f)
            gone = gone ** 1.6
            if gone >= 1:
                continue
            if i == 1:
                between = flag[np.clip(np.arange(SIZE), y0 + 40, y1 - 40)]
                canvas = canvas * gone + between * (1 - gone)
                shift = round(BANDS[0][1] * gone)
                canvas[:max(0, BANDS[0][1] - shift)] = flag[shift:BANDS[0][1]]
            elif i == 2:
                shift = round((y1 - y0) * gone)
                if shift < y1 - y0:
                    canvas[y0 + shift:] = flag[y0:y1 - shift]
            continue
        # a lövés nyomán balról jobbra bevág a sáv, az éle izzik
        p = min(1, (f - SHOTS[i]) / 5)
        edge = -260 + 1720 * (1 - (1 - p) ** 2)
        rows = flag[ys[y0:y1]][:, xs]
        if p >= 1:
            canvas[y0:y1] = rows
            continue
        d = edge - (XX[y0:y1] - .45 * (YY[y0:y1] - (y0 + y1) / 2))
        cover = np.clip(d / 5 + .5, 0, 1)[..., None]
        canvas[y0:y1] = canvas[y0:y1] * (1 - cover) + rows * cover
        glow = (np.where(d > 0, np.exp(-np.maximum(d, 0) / 130), np.exp(-(d / 26) ** 2)) * (1 - p * p))[..., None]
        canvas[y0:y1] += glow * np.array([255, 176, 84], np.float32)

    # a becsapódás lökéshulláma a zászlón
    if 0 <= hit < 16:
        r = np.hypot(XX - 512, (YY - 537) * 1.15)
        k = (r - 88 * hit - 40) / 90
        ring = np.exp(-k * k) * math.exp(-.12 * hit) * np.sin(1.9 * k)
        canvas *= (1 + .20 * ring)[..., None]

    # a torkolattűz fénye: az egész képet megvilágítja
    flash = math.exp(-.75 * since) if since < 12 else 0
    if flash:
        lamp = (FALL * flash)[..., None]
        canvas = 255 - (255 - np.minimum(canvas, 255)) * (1 - .75 * lamp * WARM / 255)
        canvas *= 1 - lamp * np.array([0, .07, .30], np.float32)

    # a katona: a kamerával együtt nő, minden lövésnél hátrarúg
    scale = math.exp(math.log(CLOSE) * close) * (1 + .05 * close * ramp(OPEN[1] - 4, BACK[0], f))
    mx, my = MUZZLE[0] + (AIM[0] - MUZZLE[0]) * close, MUZZLE[1] + (AIM[1] - MUZZLE[1]) * close
    kick = min(1, since * 2 + .5) * math.exp(-.42 * since) if since < 20 else 0
    turn = math.radians(-3.2) * kick
    c, s = math.cos(turn) * scale, math.sin(turn) * scale
    px, py = 470, 640                               # e körül billen
    bx, by = mx + scale * (px - MUZZLE[0]) - 34 * kick + sx, my + scale * (py - MUZZLE[1]) + sy
    tx, ty = bx - (c * px - s * py), by - (s * px + c * py)
    figure = soldier if scale > 1.02 else parts[1]
    drawn = place(figure, 'shade', scale, tx, ty, turn)
    if drawn:
        canvas[drawn[0]] *= 1 - drawn[1][..., None]
    cut, body = place(figure, 'body', scale, tx, ty, turn)
    light = place(figure, 'light', scale, tx, ty, turn)[1]
    metal = body[..., :3] * 255
    gloom = close * (1 - ramp(SHOTS[1], SHOTS[1] + 4, f))
    metal = metal * (1 + .25 * close) + light[..., 3:4] * gloom * np.array([150, 172, 190], np.float32) + light[..., 2:3] * gloom * np.array([90, 104, 116], np.float32)
    if flash:
        metal = metal + flash * (.03 * light[..., :1] + .42 * light[..., 1:2] + .95 * light[..., 2:3]) * (.25 + .75 * FALL[cut][..., None]) * WARM
    canvas[cut] = canvas[cut] * (1 - body[..., 3:]) + metal * body[..., 3:]

    # a torkolattűz és a hüvelyek
    if since < 3:
        length, sprite = FLAMES[SHOTS.index(int(round(f - since)))][int(since)]
        ex, ey = c * MUZZLE[0] - s * MUZZLE[1] + tx, s * MUZZLE[0] + c * MUZZLE[1] + ty
        put(canvas, sprite, ex - 66, ey - sprite[0].shape[0] / 2)
    for i, shot in enumerate(SHOTS):
        casing(canvas, f - shot, i, FPS, AIM)

    # a C és az S: a kamera elől kirepülnek, a végén a néző felől csapódnak be
    for part, cx, side in ((parts[0], 258, -1), (parts[2], 741, 1)):
        if f < OPEN[1]:
            out = ramp(OPEN[0] - 1, OPEN[1] - 2, f) ** 1.5
            size, x, y, seen = 1 + 1.5 * out, cx + side * 900 * out, 537 + 60 * out, 1
        elif f >= SLAM - 8:
            q = min(1, (f - SLAM + 8) / 8) ** 2.3
            bounce = math.exp(-.34 * hit) * math.sin(1.25 * hit) if hit >= 0 else 0
            size = 1 + 2.7 * (1 - q) - .05 * bounce
            x, y, seen = cx + side * 430 * (1 - q) + sx, 537 + 40 * (1 - q) + sy, min(1, (f - SLAM + 8) / 1.4)
        else:
            continue
        height = size - 1
        drawn = place(part, 'shade', size, x - size * cx + 26 * height, y - size * 537 + 46 * height)
        if drawn:
            canvas[drawn[0]] *= 1 - drawn[1][..., None] * seen / (1 + height)
        drawn = place(part, 'body', size, x - size * cx, y - size * 537)
        if drawn:
            cover, metal = drawn[1][..., 3:] * seen, drawn[1][..., :3] * 255
            heat = 0 if f < SLAM - 8 else .8 if hit < 0 else 1 if hit < 2 else max(0, 1 - (hit - 2) / 13) ** 1.3
            if heat:                                # izzó fémként érkezik, és a helyén hűl feketére
                light = place(part, 'light', size, x - size * cx, y - size * 537)[1]
                inside = light[..., 0]
                h = np.clip(heat * (.56 + .34 * inside + .5 * light[..., 1]), 0, 1)
                glow = np.stack([np.interp(h, (0, .2, .45, .78, 1), c) for c in ((0, 140, 226, 255, 255), (0, 12, 48, 108, 224), (0, 4, 6, 10, 140))], -1)
                mix = np.clip(h * 3, 0, 1)[..., None]
                metal = metal * (1 - mix) + (glow * (.94 + .6 * light[..., 1:2]) + metal * .12) * mix
                halo = nd.gaussian_filter(cover[::8, ::8, 0], 1.7, mode='constant')
                halo = np.repeat(np.repeat(halo, 8, 0), 8, 1)[:cover.shape[0], :cover.shape[1], None]
                canvas[drawn[0]] = canvas[drawn[0]] * (1 - .45 * heat * halo * np.array([0, .42, .85], np.float32))
            canvas[drawn[0]] = canvas[drawn[0]] * (1 - cover) + metal * cover
    sparks(canvas, hit)

    # a fénycsík: a fémen erős, a zászlón halvány
    if SHINE[0] < f < SHINE[1]:
        g = (f - SHINE[0]) / (SHINE[1] - SHINE[0])
        along = XX + .42 * (YY - 537) - (-180 + 1420 * g)
        beam = np.exp(-(along / 74) ** 2) + .6 * np.exp(-((along + 150) / 18) ** 2)
        canvas *= (1 + .10 * beam)[..., None]
        for part in parts:
            cut, light = place(part, 'light', 1, 0, 0)
            canvas[cut] += beam[cut][..., None] * (.20 * light[..., :1] + .95 * light[..., 1:2]) * np.array([246, 250, 255], np.float32)
    return canvas


def render(frame):
    logo = LAYERS[0]
    if frame == 0 or frame >= REST:
        canvas = logo
    else:
        # egy kocka több részkép átlaga: minél gyorsabb a mozgás, annál több kell a sima bemozduláshoz
        shot = any(s <= frame < s + 5 for s in SHOTS)
        steps = 20 if OPEN[0] <= frame < OPEN[1] or BACK[0] <= frame < SLAM + 2 else 10 if shot else 6 if frame < SLAM + 10 else 2
        canvas = sum(scene(frame + .8 * j / steps) for j in range(steps)) / steps
        done = ramp(REST - 6, REST, frame)          # a végén pontosan a logóba simul
        canvas = canvas * (1 - done) + logo * done
    image = Image.fromarray(np.clip(canvas + .5, 0, 255).astype(np.uint8))
    image = image.resize((OUT_SIZE, OUT_SIZE), Image.LANCZOS)
    if OPEN[0] + 5 <= frame < BACK[0] + 2:          # finom, álló szemcse: 255 színnel is sima marad a sötét háttér és a tűz fénye
        grain = np.random.default_rng(1).uniform(-3.4, 3.4, (OUT_SIZE, OUT_SIZE, 1))
        image = Image.fromarray(np.clip(np.asarray(image) + grain + .5, 0, 255).astype(np.uint8))
    return image


def save(job):
    frame, path = job
    render(frame).save(path)


def stage():
    """A sötét színpad: halvány, hideg ellenfény a katona mögött, a szélek felé feketébe fut."""
    glow = np.exp(-(((XX - 560) / 400) ** 2 + ((YY - 430) / 420) ** 2))
    beam = np.exp(-((XX - 560 + .55 * (YY - 430)) / 150) ** 2) * np.clip(1.1 - YY / 900, 0, 1)
    level = 13 + 150 * glow + 26 * beam * glow
    return (level[..., None] * np.array([.90, .98, 1.04], np.float32)).astype(np.float32)


def prepare():
    logo, flag, parts = layers(1)
    return logo, flag, parts, cutout(layers(2)[2][1])   # a katona közelről a nagy képből jön


LAYERS, STAGE = prepare(), stage()
FALL = np.exp(-((XX - AIM[0] - 70) ** 2 + (YY - AIM[1]) ** 2) / (2 * 330 ** 2)).astype(np.float32)
FLAMES = [[(n, flame(n, 5 + 7 * i + j)) for j, n in enumerate((430, 330, 150))] for i in range(3)]

if __name__ == '__main__':
    folder = os.path.abspath(option('ki', FOLDER))
    os.makedirs(folder, exist_ok=True)
    only = [int(f) for f in option('csak', '').split(',') if f]
    with tempfile.TemporaryDirectory() as tmp:
        target = folder if only else tmp
        with Pool(os.cpu_count()) as pool:
            pool.map(save, [(f, os.path.join(target, f'{f:03}.png')) for f in only or range(FRAMES)], chunksize=1)
        if not only:
            out = os.path.join(folder, 'logo-mozgo.gif')
            gif([os.path.join(tmp, f'{f:03}.png') for f in range(FRAMES)], out, FPS)
            print(f'{out}  {OUT_SIZE}x{OUT_SIZE}  {os.path.getsize(out) / 1e6:.2f} MB')
