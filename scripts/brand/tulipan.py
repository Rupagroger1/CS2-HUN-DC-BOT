"""A tulipánkés: a CS2 HUN jele és a hozzá rajzolt felirat, tiszta vektorban (2026-12-21).

A jel egy félig nyitott pillangókés, ami egyben magyar tulipán: a penge a középső szirom, a két markolat a két szélső.
A feliratban ez a HUN „U” betűje; a többi betű ugyanabból a formából van: egyenletes vastagság, pengehegyben kifutó
végek, és a csatornák, amik a markolatokat a pengétől is elválasztják.

Egység: a nagybetű 80 magas; y lefelé nő, a betűk teteje 0, az aljuk 80. Minden forma körvonalak listája: az első a külső,
a többi lyuk. A Bézier-ívek sűrű pontsorrá vannak bontva, így a vektoros, a síkbeli és a 3D-s kép pontosan egyforma.
"""
import math

RED, WHITE, GREEN = '#d91f3b', '#f3f5f8', '#0f9a54'
INK = '#101216'      # a fehér részek színe világos háttéren
CAP = 80             # a nagybetű magassága
STEM, GAP = 19.5, 3  # a betűk szárvastagsága és a csatorna szélessége
CENTER_Y = 34        # a jel köré írt kör középpontja (a két szirom hegye, a penge hegye és az alja közt)
RADIUS = 56.5        # ennek a körnek a sugara


def bezier(p0, p1, p2, p3, n=40):
    return [tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d
                  for a, b, c, d in zip(p0, p1, p2, p3)) for t in (i / n for i in range(1, n + 1))]


def trace(start, *steps):
    """Körvonal: (x, y) egyenes oda; hat szám Bézier-ív (két vezérlőpont és a vége)."""
    pts = [start]
    for s in steps:
        pts += [s] if len(s) == 2 else bezier(pts[-1], s[0:2], s[2:4], s[4:6])
    return pts


def mirror(loop, axis=0):
    return [(2 * axis - x, y) for x, y in loop][::-1]


def turn(loop, cx, cy):
    """180 fokos elforgatás."""
    return [(2 * cx - x, 2 * cy - y) for x, y in loop]


def shift(loop, dx):
    return [(x + dx, y) for x, y in loop]


def circle(x, y, r, n=64):
    return [(x + r * math.cos(2 * math.pi * i / n), y + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


# --- A jel (a tengelye x = 0) -----------------------------------------------------------------------------------------------

PIVOT = (12.2, 69.8)  # a jobb markolat csapja; a balé a tükörképe
PIVOT_HOLE = 3.1

_half = trace((0, -17), (7.6, -4, 12.4, 12, 12.4, 29), (12.4, 43, 9, 52, 4.4, 60), (2.6, 63.5, 1.5, 68, 0, 85))
BLADE = _half + mirror(_half)[1:-1]
# a markolat belső éle lent egyenletes csatornát hagy a penge mellett, följebb szirommá nyílik
_inner = [(3.2, 80)] + bezier((3.2, 80), (3.6, 72), (4.6, 66.5), (7, 62.3), 30)
_inner += bezier(_inner[-1], (11.6, 54.6), (14.2, 47), (16.2, 36)) + bezier((16.2, 36), (18.8, 19), (28, 6), (45, 0), 60)
_outer = [(3.2, 80)] + bezier((3.2, 80), (17, 80), (29, 73), (34.4, 60), 50) + bezier((34.4, 60), (42.4, 41), (37, 18.5), (45, 0), 80)


def _even(points, n):
    """n+1 pont egyenlő közökkel a vonal mentén."""
    length = [0]
    for a, b in zip(points, points[1:]):
        length.append(length[-1] + math.dist(a, b))
    out, j = [], 0
    for i in range(n + 1):
        d = length[-1] * i / n
        while j < len(length) - 2 and length[j + 1] < d:
            j += 1
        t = (d - length[j]) / max(1e-9, length[j + 1] - length[j])
        a, b = points[j], points[j + 1]
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def _slot(start, end, half_width, n=400):
    """Hosszúkás könnyítőfurat a markolat ívén; start, end: 0 a csapnál, 1 a hegynél."""
    middle = [((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(_even(_inner, n), _even(_outer, n))]
    middle = middle[round(start * n):round(end * n) + 1]
    left, right = [], []
    for i, (x, y) in enumerate(middle):
        a, b = middle[max(0, i - 2)], middle[min(len(middle) - 1, i + 2)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        k = half_width / math.hypot(dx, dy)
        left.append((x - dy * k, y + dx * k))
        right.append((x + dy * k, y - dx * k))

    def cap(center, begin):
        a0 = math.atan2(begin[1] - center[1], begin[0] - center[0])
        return [(center[0] + half_width * math.cos(a0 - math.pi * i / 14), center[1] + half_width * math.sin(a0 - math.pi * i / 14))
                for i in range(1, 14)]
    return left + cap(middle[-1], left[-1]) + right[::-1] + cap(middle[0], right[0])


_right = [_outer + _inner[::-1][1:-1], _slot(.375, .53, 2.7), _slot(.605, .745, 2.5), circle(*PIVOT, PIVOT_HOLE)]
MARK = {'left': [mirror(p) for p in _right], 'blade': [BLADE], 'right': _right}

# --- A betűk: (a darabjaik, szélesség) ----------------------------------------------------------------------------------------


def _c():
    w = 57
    top = trace((w, 0), (27, 0), (9, 0, 0, 11, 0, 29), (0, 40))
    under = trace((STEM, 40), (STEM, 30), (STEM, 21, 22.5, 18, 30, 18), (36, 18), (46, 18, 52, 12, w, 0))
    flip = lambda p: [(x, CAP - y) for x, y in p[::-1]]
    return [top + flip(top)[1:] + flip(under)[1:] + under[1:-1]], w


def _s():
    w = 56
    side = trace((w, 0), (23, 0), (8, 0, 0, 9, 0, 23), (0, 36, 8, 41.5, 18, 45), (29.5, 48.9), (35, 50.8, 36.5, 52.6, 36.5, 55.6),
                 (36.5, 60, 33.5, 62, 28.5, 62), (20, 62), (10, 62, 4.5, 68, 0, 80))
    return [side + turn(side, w / 2, 40)[1:-1]], w


def _two():
    w = 56
    return [trace((0, 0), (33, 0), (48, 0, w, 9, w, 22.5), (w, 32.5, 51.5, 39, 44.5, 45), (25, 62), (36, 62), (46, 62, 51.5, 68, w, 80),
                  (0, 80), (0, 69), (29.5, 41.6), (34.6, 36.9, 36.5, 32.5, 36.5, 26), (36.5, 20, 33.5, 18, 28, 18), (20, 18),
                  (10, 18, 4.5, 12, 0, 0))[:-1]], w


def _h():
    w = 62
    stem = trace((0, 0), (11, 4.5, STEM, 13, STEM, 27), (STEM, 53), (STEM, 67, 11, 75.5, 0, 80))
    a, b = STEM + GAP, w - STEM - GAP
    return [stem, mirror(stem, w / 2), [(a, 31.5), (b, 31.5), (b, 48.5), (a, 48.5)]], w


def _n():
    w = 63
    diagonal = trace((0, 0), (12, 3, 20, 8, 26, 17.2), (w, 72), (w, 80), (51, 77, 43, 72, 37, 62.8), (0, 8))
    stem = trace((0, 14.6), (STEM, 43.5), (STEM, 67), (STEM, 72, 11, 76.5, 0, 80))
    return [diagonal, stem, turn(stem, w / 2, 40)], w


def word(spacing=7.5, space=24):
    """A CS2 HUN felirat: [(betű, darabok)] és a teljes szélesség. Az U darabjai a MARK szerint: left, blade, right."""
    out, x = [], 0
    glyphs = {'C': _c, 'S': _s, '2': _two, 'H': _h, 'N': _n}
    for ch in 'CS2 HUN':
        if ch == ' ':
            x += space - spacing
        elif ch == 'U':
            x += 1.5
            out.append((ch, {k: [shift(p, x + 45) for p in loops] for k, loops in MARK.items()}))
            x += 90 + spacing + 1.5
        else:
            loops, width = glyphs[ch]()
            out.append((ch, [[shift(p, x)] for p in loops]))
            x += width + spacing
    return out, x - spacing


def shapes(kind='jel', left=RED, blade=WHITE, right=GREEN, ink=WHITE):
    """Síkbeli rajz: [(körvonalak, szín)] és a befoglaló téglalap (x0, y0, x1, y1). kind: jel vagy felirat."""
    mark = lambda m: [(m['left'], left), (m['blade'], blade), (m['right'], right)]
    if kind == 'jel':
        return mark(MARK), (-RADIUS, CENTER_Y - RADIUS, RADIUS, CENTER_Y + RADIUS)
    out, width = word()
    drawn = []
    for ch, parts in out:
        drawn += mark(parts) if ch == 'U' else [(p, ink) for p in parts]
    return drawn, (-4, -21, width + 4, 89)


def svg(drawn, box):
    x0, y0, x1, y1 = box
    paths = ''.join('<path fill="{}" fill-rule="evenodd" d="{}"/>'.format(
        color, ''.join('M' + 'L'.join(f'{x:.2f} {y:.2f}' for x, y in loop) + 'Z' for loop in loops)) for loops, color in drawn)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.2f} {y0:.2f} {x1 - x0:.2f} {y1 - y0:.2f}">{paths}</svg>\n')


def png(drawn, box, height, oversample=4):
    """Átlátszó hátterű PIL-kép a síkbeli rajzról."""
    from PIL import Image, ImageDraw
    x0, y0, x1, y1 = box
    k = height * oversample / (y1 - y0)
    size = (round((x1 - x0) * height / (y1 - y0)), height)
    out = Image.new('RGBA', size, (0, 0, 0, 0))
    for loops, color in drawn:
        mask = Image.new('L', (size[0] * oversample, size[1] * oversample), 0)
        d = ImageDraw.Draw(mask)
        for i, loop in enumerate(loops):
            d.polygon([((x - x0) * k, (y - y0) * k) for x, y in loop], fill=0 if i else 255)
        layer = Image.new('RGBA', size, color)
        layer.putalpha(mask.resize(size, Image.LANCZOS))
        out = Image.alpha_composite(out, layer)
    return out
