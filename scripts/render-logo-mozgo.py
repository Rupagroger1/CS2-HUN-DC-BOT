"""A logó mozgó változata a Discord-szerverikonnak (2026-12-25): három lövésből áll össze a logó.

A szerverlistában az ikon 48 képpontos, ezért minden mozdulat az egész képet kitölti: a kamera ráközelít a katonára, elsötétül
mögötte a kép, minden lövése bevág egy sávot a zászlóból (piros, fehér, zöld), végül a C és az S becsapódik a helyére. A kész
logóból (assets/branding/logo/) dolgozik, az első kocka maga a logó. Leírás: docs/arculat.md.

Futtatás (Python: numpy, scipy, Pillow), kb. egy perc:

    python scripts/render-logo-mozgo.py [--ki=mappa] [--csak=0,20,58]

    --ki=mappa     ide írjon az assets/branding/logo helyett
    --csak=0,20    csak ezek a kockák, PNG-ben, GIF nélkül (próbához)
"""
import io
import math
import os
import struct
import sys
import tempfile
from multiprocessing import Pool

import numpy as np
from PIL import Image
from scipy import ndimage as nd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FOLDER = os.path.join(ROOT, 'assets', 'branding', 'logo')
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
WARM = np.array([255, 150, 58], np.float32)


def ramp(a, b, x):
    x = min(1.0, max(0.0, (x - a) / (b - a)))
    return x * x * (3 - 2 * x)


def layers(k):
    """A logó részei k-szoros (1024·k) méretben: a zászló, és a három tárgy (C, katona, S) az árnyékával és a fények maszkjaival."""
    source = Image.open(os.path.join(FOLDER, 'logo-nagy.jpg' if k > 1 else 'logo.png')).convert('RGB')
    logo = np.asarray(source).astype(np.float32)
    dark = logo.mean(-1) < 128                      # a ferde élek is beletartoznak, az árnyék már nem
    dark[:306 * k] = dark[716 * k:] = False
    label, count = nd.label(nd.binary_closing(dark, iterations=2 * k))
    area = nd.sum(dark, label, range(1, count + 1))
    boxes = nd.find_objects(label)
    ids = sorted(sorted(range(count), key=lambda i: -area[i])[:3], key=lambda i: boxes[i][1].start)
    top, low = 308 * k, 714 * k
    far = np.stack([nd.distance_transform_edt(label[top:low] != i + 1) for i in ids]).astype(np.float32) / k
    owner, near, band = far.argmin(0), far.min(0), logo[top:low]
    # az üres fehér sáv: negyed méretben, a tárgyaktól távoli képpontokból simítva
    q = 4 * k
    free = (near[::q, ::q] > 30).astype(np.float32)
    weight = np.maximum(nd.gaussian_filter(free, 10), 1e-6)
    rows, cols = np.arange(band.shape[0]) / q, np.arange(band.shape[1]) / q
    grid = np.meshgrid(rows, cols, indexing='ij')
    empty = np.stack([nd.map_coordinates(nd.gaussian_filter(band[::q, ::q, c] * free, 10) / weight, grid, order=1, mode='nearest') for c in range(3)], -1)
    edge = np.minimum(np.arange(band.shape[0]), np.arange(band.shape[0])[::-1]) / k
    keep = np.maximum(np.clip((near - 30) / 30, 0, 1), np.clip(1 - edge / 8, 0, 1)[:, None])[..., None]
    flag = logo.copy()
    flag[top:low] = band * keep + empty * (1 - keep)
    # a sáv alsó szélén a bakancsok és a betűk árnyéka: a tiszta oszlopokból áthidalva
    clean = np.nonzero(near[-1] > 45)[0]
    for y in range(low - 10 * k, 724 * k):
        for c in range(3):
            flag[y, :, c] = np.where(near[-1] > 45, flag[y, :, c], np.interp(np.arange(flag.shape[1]), clean, nd.uniform_filter1d(logo[y, clean, c], 25 * k)))

    alpha = np.clip(1 - (near - 1) / 2, 0, 1)
    shade = np.clip(1 - band.mean(-1) / np.maximum(flag[top:low].mean(-1), 1), 0, 1)
    nearest = nd.distance_transform_edt(alpha > 0, return_distances=False, return_indices=True)
    shade = np.where(alpha > 0, nd.gaussian_filter(shade[nearest[0], nearest[1]], 3 * k), shade)
    parts = []
    for i in range(3):
        mine = np.where(owner == i, alpha, 0)
        ys, xs = np.nonzero(mine)
        y0, y1, x0, x1 = max(0, ys.min() - 30 * k), ys.max() + 30 * k, max(0, xs.min() - 30 * k), xs.max() + 30 * k
        cut = np.s_[y0:y1, x0:x1]
        a, own, body = mine[cut], (owner == i)[cut], band[cut]
        solid = nd.binary_closing(a > .9, iterations=2 * k)
        solid[:-4 * k] &= solid[4 * k:]             # az alsó perem alatti árnyék ne csillanjon
        depth = nd.distance_transform_edt(solid) / k
        core = nd.gaussian_filter(np.clip((depth - 1.5) / 3, 0, 1), .8 * k)
        gleam = core * np.minimum(nd.gaussian_filter(body.mean(-1), .7 * k) / 255, .5) * 2
        soft = nd.gaussian_filter(a, 3.2 * k)
        gy, gx = np.gradient(soft)
        rim = lambda dx, dy: np.clip((-(gx * dx + gy * dy)) * 9 * k, 0, 1) * a
        parts.append({
            'at': (x0 / k, (y0 + top) / k), 'k': k,
            'body': Image.fromarray(np.dstack([body, a * 255]).clip(0, 255).astype(np.uint8), 'RGBA'),
            'shade': Image.fromarray((shade[cut] * own * 255).clip(0, 255).astype(np.uint8), 'L'),
            'light': Image.fromarray((np.dstack([core, gleam, rim(.95, -.3), rim(-.75, -.66)]) * 255).clip(0, 255).astype(np.uint8), 'RGBX'),
        })
    return logo, flag, parts


def place(part, name, scale, tx, ty, turn=0.0):
    """A réteg kirajzolva: kép = scale · forgatás(turn) · logó + (tx, ty). Visszaad: (a kép érintett része, a réteg ott)."""
    layer, k, (ox, oy) = part[name], part['k'], part['at']
    c, s = math.cos(turn) * scale, math.sin(turn) * scale
    w, h = layer.width / k, layer.height / k
    corners = [(c * x - s * y + tx, s * x + c * y + ty) for x in (ox, ox + w) for y in (oy, oy + h)]
    x0, x1 = (min(SIZE, max(0, f(p[0] for p in corners))) for f in (lambda v: math.floor(min(v)), lambda v: math.ceil(max(v))))
    y0, y1 = (min(SIZE, max(0, f(p[1] for p in corners))) for f in (lambda v: math.floor(min(v)), lambda v: math.ceil(max(v))))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    d = scale * scale
    a, b, e, f = c / d, s / d, -s / d, c / d        # az inverz
    px, py = x0 - tx + .5, y0 - ty + .5
    data = (a * k, b * k, (a * px + b * py - ox) * k - .5 * (a + b) * k, e * k, f * k, (e * px + f * py - oy) * k - .5 * (e + f) * k)
    method = Image.Resampling.BICUBIC if scale / k > .6 else Image.Resampling.BILINEAR
    image = layer.transform((x1 - x0, y1 - y0), Image.Transform.AFFINE, data, method)
    return np.s_[y0:y1, x0:x1], np.asarray(image).astype(np.float32) / 255


def flame(length, seed):
    """Torkolattűz: fehéren izzó mag, jobbra kilövellő kúp és hegyes oldalsugarak; a cső vége a kép bal szélétől 60 képpontra van."""
    wide, high = int(length * 1.15) + 60, int(length * 1.1)
    y, x = np.mgrid[0:high, 0:wide].astype(np.float32)
    u, v = x - 60, y - high / 2
    rough = nd.gaussian_filter(np.random.default_rng(seed).normal(0, 1, (high, wide)).astype(np.float32), length / 34)
    rough /= float(np.abs(rough).max())
    heat = np.zeros((high, wide), np.float32)
    # (irány, hossz, félszélesség): a középső kúp, mellette két lapos sugár, fel és le a lángrejtő rövid tűi
    for angle, long, thick in ((0, 1, .15), (-.20, .74, .085), (.17, .70, .085), (-.62, .52, .10), (.58, .48, .10), (-1.2, .36, .11), (1.15, .34, .11)):
        c, s = math.cos(angle), math.sin(angle)
        along, across = (c * u + s * v) / (length * long), np.abs(-s * u + c * v) / (length * long * thick)
        edge = np.clip(along * 7, 0, 1) ** .6 * np.clip(1 - along, 0, 1) ** .8 * (1 + .5 * rough)
        heat = np.maximum(heat, np.clip(1 - across / np.maximum(edge, .02), 0, 1) ** .7 * np.clip(1.25 - .8 * along, 0, 1) * (along > 0) * (along < 1))
    ball = np.exp(-(((u - length * .10) / 1.5) ** 2 + v ** 2) / (2 * (length * .075) ** 2)) * 1.25
    heat = np.clip(nd.gaussian_filter(np.maximum(heat, ball), length / 130) * 1.1, 0, 1)
    stops = np.array([0, .16, .36, .6, .85])
    color = np.stack([np.interp(heat, stops, r) for r in ((226, 243, 255, 255, 255), (74, 122, 186, 236, 254), (12, 16, 40, 140, 240))], -1)
    return color.astype(np.float32), np.clip(heat * 3.2, 0, 1)[..., None].astype(np.float32)


def put(canvas, sprite, x, y):
    """A (szín, fedés) képet a vászonra teszi; x, y a bal felső sarok."""
    color, cover = sprite
    x, y = round(x), round(y)
    x0, y0, x1, y1 = max(0, x), max(0, y), min(SIZE, x + color.shape[1]), min(SIZE, y + color.shape[0])
    if x1 <= x0 or y1 <= y0:
        return
    c, a = color[y0 - y:y1 - y, x0 - x:x1 - x], cover[y0 - y:y1 - y, x0 - x:x1 - x]
    canvas[y0:y1, x0:x1] = canvas[y0:y1, x0:x1] * (1 - a) + c * a


def casing(canvas, since, shot):
    """A kirepülő sárgaréz hüvely (since: kocka a lövés óta)."""
    s = since / FPS
    if not 0 < s < (.5, .5, .3)[shot]:              # az utolsó felül repül ki a képből
        return
    # a részképek között is mozog: öt közbenső helyzet átlaga, hogy az elmosódása sima legyen
    path = [(AIM[0] - 372 + (190 + 90 * shot) * t, AIM[1] - (1900, 2000, 2900)[shot] * t + 6300 * t * t, .4 + (15 + 2 * shot) * t)
            for t in (s + .15 * i / 5 / FPS for i in range(5))]
    half = 66
    v0, v1 = (min(SIZE, max(0, int(g(p[1] for p in path)) + d)) for g, d in ((min, -half), (max, half)))
    u0, u1 = (min(SIZE, max(0, int(g(p[0] for p in path)) + d)) for g, d in ((min, -half), (max, half)))
    if v1 <= v0 or u1 <= u0:
        return
    total, metal = 0, 0
    for x, y, turn in path:
        c, n = math.cos(turn), math.sin(turn)
        dx, dy = XX[v0:v1, u0:u1] - x, YY[v0:v1, u0:u1] - y
        u, v = c * dx + n * dy, -n * dx + c * dy
        cover = np.clip(np.minimum(46 - np.abs(u), np.where(u > 24, 13, 17) - np.abs(v)) + .5, 0, 1)[..., None]
        shine = np.clip(1 - np.abs(v / 17 + .3) * 1.5, 0, 1)
        color = np.stack([150 + 105 * shine, 98 + 118 * shine, 34 + 112 * shine], -1)
        color[u < -35] *= .72
        total, metal = total + cover / len(path), metal + color * cover / len(path)
    canvas[v0:v1, u0:u1] = canvas[v0:v1, u0:u1] * (1 - total) + metal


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
        casing(canvas, f - shot, i)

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


def gif(frames, out):
    """Összefűzés: minden kocka saját palettát kap, és csak a tényleg változó képpontokat tárolja, a többi átlátszó. Ettől kisebb a
    fájl, és szebbek az átmenetek, mint egy közös palettával."""
    shown, blocks = None, []
    for frame in range(FRAMES):
        image = np.asarray(Image.open(os.path.join(frames, f'{frame:03}.png')))
        changed = np.ones(image.shape[:2], bool) if shown is None else np.abs(image.astype(int) - shown).max(-1) > 3
        ys, xs = np.nonzero(changed)
        if not len(ys):
            ys, xs = np.zeros(1, int), np.zeros(1, int)
        area = np.s_[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        strip = Image.fromarray(image[changed].reshape(1, -1, 3) if len(ys) > 1 else image[:1, :1])
        small = strip.quantize(255, method=Image.Quantize.MEDIANCUT, kmeans=2, dither=Image.Dither.NONE)
        colors = np.zeros((256, 3), np.uint8)
        found = np.array(small.getpalette()[:765], np.uint8).reshape(-1, 3)
        colors[:len(found)] = found
        index = np.full(image.shape[:2], 255, np.uint8)
        index[changed if len(ys) > 1 else np.s_[:1, :1]] = np.asarray(small).reshape(-1) if len(ys) > 1 else 0
        shown = np.where((index < 255)[..., None], colors[index], 0 if shown is None else shown).astype(int)
        piece = Image.fromarray(index[area], 'P')
        piece.putpalette(colors.tobytes())
        blocks.append(gif_block(piece, xs.min(), ys.min(), colors))
    with open(out, 'wb') as file:
        file.write(b'GIF89a' + struct.pack('<HHBBB', OUT_SIZE, OUT_SIZE, 0x70, 0, 0) + b'\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00')
        file.write(b''.join(blocks) + b'\x3b')


def gif_block(piece, x, y, colors):
    """Egy kocka a GIF-ben: az LZW-tömörítést a Pillow végzi, innen csak a képadat kell."""
    buffer = io.BytesIO()
    piece.save(buffer, 'GIF', optimize=False, interlace=False)
    data = buffer.getvalue()
    at = 13 + (3 << (data[10] & 7) + 1 if data[10] & 0x80 else 0)
    while data[at] == 0x21:                         # a kiegészítő blokkok kimaradnak
        at += 2
        while data[at]:
            at += data[at] + 1
        at += 1
    local = data[at + 9]
    start = at + 10 + (3 << (local & 7) + 1 if local & 0x80 else 0)
    control = b'\x21\xf9\x04' + struct.pack('<BHB', 0x05, 100 // FPS, 255) + b'\x00'
    return control + b'\x2c' + struct.pack('<HHHHB', x, y, *piece.size, 0x87) + colors.tobytes() + data[start:data.rindex(b'\x3b')]


def cutout(part):
    """A közeli katona a sötét háttérhez: a peremében lévő fehéret a fém színe váltja fel, a körvonala sima."""
    pixels = np.asarray(part['body']).astype(np.float32)
    grey = pixels[..., :3].mean(-1)
    inside = pixels[..., 3] > 0
    sure = nd.binary_opening((grey < 88) & inside, iterations=1)
    # a világosabb szürke lehet csillogó fém és vetett árnyék is. Az árnyék jobbra lefelé esik: ha arra haladva előbb jön a fehér
    # lap, mint újabb sötét fém, akkor árnyék
    metal, open_ = sure.copy(), (grey < 226) & inside & ~sure
    for step in range(1, 170):
        dy, dx = round(.8 * step), round(.6 * step)
        there, white = np.zeros_like(sure), np.ones_like(sure)
        there[:-dy, :-dx or None], white[:-dy, :-dx or None] = sure[dy:, dx:], grey[dy:, dx:] >= 226
        metal |= open_ & there
        open_ &= ~(there | white)
    solid = sure | (metal & (grey < 150))
    # a sisak és a hát fénylő teteje: ide nem esik árnyék, itt a bővebb határ a jó
    x, y = np.meshgrid(np.arange(grey.shape[1]) / part['k'] + part['at'][0], np.arange(grey.shape[0]) / part['k'] + part['at'][1])
    bright = ((y < 374) & (x < 571)) | ((y < 445) & (x < 505))
    metal |= bright & inside & (grey < 215)
    solid |= bright & inside & (grey < 135)
    label, count = nd.label(solid)
    solid = label == 1 + int(np.argmax(nd.sum(solid, label, range(1, count + 1))))
    holes, count = nd.label(~solid)                 # a fényes foltok a fémhez tartoznak, a rések nem
    size, share = (nd.sum(np.ones_like(grey), holes, range(1, count + 1)), nd.mean(metal, holes, range(1, count + 1)))
    solid |= np.isin(holes, 1 + np.nonzero((size < 90) | (share > .7))[0])
    solid = nd.gaussian_filter(solid.astype(np.float32), 1.6) > .55
    inner = nd.distance_transform_edt(solid) > 4
    nearest = nd.distance_transform_edt(~inner, return_distances=False, return_indices=True)
    color = np.where(inner[..., None], pixels[..., :3], np.minimum(pixels[nearest[0], nearest[1], :3], 90))
    alpha = np.clip((nd.gaussian_filter(solid.astype(np.float32), 1.3) - .45) * 2.4, 0, 1)
    gy, gx = np.gradient(nd.gaussian_filter(alpha, 7))
    rim = lambda dx, dy: np.clip(-(gx * dx + gy * dy) * 26, 0, 1) * alpha
    light = np.asarray(part['light']).copy()
    light[..., 2], light[..., 3] = rim(.95, -.3) * 255, rim(-.75, -.66) * 255
    return dict(part, body=Image.fromarray(np.dstack([color, alpha * 255]).clip(0, 255).astype(np.uint8), 'RGBA'), light=Image.fromarray(light, 'RGBX'))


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
            gif(tmp, out)
            print(f'{out}  {OUT_SIZE}x{OUT_SIZE}  {os.path.getsize(out) / 1e6:.2f} MB')
