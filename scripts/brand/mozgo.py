"""A mozgó logó (scripts/render-logo-mozgo.py) és a mozgó banner (scripts/render-banner-mozgo.py) közös része: a logó rétegei,
a torkolattűz, a hüvely és a GIF összefűzése. Python: numpy, scipy, Pillow."""
import io
import math
import os
import struct

import numpy as np
from PIL import Image
from scipy import ndimage as nd

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FOLDER = os.path.join(ROOT, 'assets', 'branding', 'logo')
WARM = np.array([255, 150, 58], np.float32)     # a torkolattűz fénye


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


def place(part, name, scale, tx, ty, turn=0.0, size=(1024, 1024)):
    """A réteg kirajzolva: kép = scale · forgatás(turn) · logó + (tx, ty); size: a kép (szélesség, magasság). Visszaad: (a kép érintett része, a réteg ott)."""
    layer, k, (ox, oy) = part[name], part['k'], part['at']
    c, s = math.cos(turn) * scale, math.sin(turn) * scale
    w, h = layer.width / k, layer.height / k
    corners = [(c * x - s * y + tx, s * x + c * y + ty) for x in (ox, ox + w) for y in (oy, oy + h)]
    x0, x1 = (min(size[0], max(0, f(p[0] for p in corners))) for f in (lambda v: math.floor(min(v)), lambda v: math.ceil(max(v))))
    y0, y1 = (min(size[1], max(0, f(p[1] for p in corners))) for f in (lambda v: math.floor(min(v)), lambda v: math.ceil(max(v))))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    d = scale * scale
    a, b, e, f = c / d, s / d, -s / d, c / d        # az inverz
    px, py = x0 - tx + .5, y0 - ty + .5
    data = (a * k, b * k, (a * px + b * py - ox) * k - .5 * (a + b) * k, e * k, f * k, (e * px + f * py - oy) * k - .5 * (e + f) * k)
    method = Image.Resampling.BICUBIC if scale / k > .6 else Image.Resampling.BILINEAR
    image = layer.transform((x1 - x0, y1 - y0), Image.Transform.AFFINE, data, method)
    return np.s_[y0:y1, x0:x1], np.asarray(image).astype(np.float32) / 255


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
    x0, y0, x1, y1 = max(0, x), max(0, y), min(canvas.shape[1], x + color.shape[1]), min(canvas.shape[0], y + color.shape[0])
    if x1 <= x0 or y1 <= y0:
        return
    c, a = color[y0 - y:y1 - y, x0 - x:x1 - x], cover[y0 - y:y1 - y, x0 - x:x1 - x]
    canvas[y0:y1, x0:x1] = canvas[y0:y1, x0:x1] * (1 - a) + c * a


def casing(canvas, since, shot, fps, at, scale=1.0):
    """A kirepülő sárgaréz hüvely (since: kocka a lövés óta; at: hol van a cső vége)."""
    s = since / fps
    if not 0 < s < (.5, .5, .3)[shot]:              # az utolsó felül repül ki a képből
        return
    # a részképek között is mozog: öt közbenső helyzet átlaga, hogy az elmosódása sima legyen
    path = [(at[0] + scale * (-372 + (190 + 90 * shot) * t), at[1] + scale * (6300 * t * t - (1900, 2000, 2900)[shot] * t), .4 + (15 + 2 * shot) * t)
            for t in (s + .15 * i / 5 / fps for i in range(5))]
    half = round(66 * scale)
    v0, v1 = (min(canvas.shape[0], max(0, int(g(p[1] for p in path)) + d)) for g, d in ((min, -half), (max, half)))
    u0, u1 = (min(canvas.shape[1], max(0, int(g(p[0] for p in path)) + d)) for g, d in ((min, -half), (max, half)))
    if v1 <= v0 or u1 <= u0:
        return
    yy, xx = np.mgrid[v0:v1, u0:u1].astype(np.float32)
    total, metal = 0, 0
    for x, y, turn in path:
        c, n = math.cos(turn), math.sin(turn)
        dx, dy = xx - x, yy - y
        u, v = (c * dx + n * dy) / scale, (-n * dx + c * dy) / scale
        cover = np.clip(np.minimum(46 - np.abs(u), np.where(u > 24, 13, 17) - np.abs(v)) * scale + .5, 0, 1)[..., None]
        shine = np.clip(1 - np.abs(v / 17 + .3) * 1.5, 0, 1)
        color = np.stack([150 + 105 * shine, 98 + 118 * shine, 34 + 112 * shine], -1)
        color[u < -35] *= .72
        total, metal = total + cover / len(path), metal + color * cover / len(path)
    canvas[v0:v1, u0:u1] = canvas[v0:v1, u0:u1] * (1 - total) + metal


def gif(paths, out, fps, step=3):
    """Összefűzés: minden kocka saját palettát kap, és csak a tényleg változó képpontokat tárolja, a többi átlátszó. Ettől kisebb a
    fájl, és szebbek az átmenetek, mint egy közös palettával. step: ennél kisebb eltérés nem számít változásnak."""
    shown, blocks = None, []
    for path in paths:
        image = np.asarray(Image.open(path))
        changed = np.ones(image.shape[:2], bool) if shown is None else np.abs(image.astype(int) - shown).max(-1) > step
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
        blocks.append(gif_block(piece, xs.min(), ys.min(), colors, fps))
    with open(out, 'wb') as file:
        file.write(b'GIF89a' + struct.pack('<HHBBB', image.shape[1], image.shape[0], 0x70, 0, 0) + b'\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00')
        file.write(b''.join(blocks) + b'\x3b')


def gif_block(piece, x, y, colors, fps):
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
    control = b'\x21\xf9\x04' + struct.pack('<BHB', 0x05, 100 // fps, 255) + b'\x00'
    return control + b'\x2c' + struct.pack('<HHHHB', x, y, *piece.size, 0x87) + colors.tobytes() + data[start:data.rindex(b'\x3b')]
