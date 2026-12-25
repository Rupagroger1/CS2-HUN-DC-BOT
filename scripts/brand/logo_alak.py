"""A logó alakzatai (C, katona, S, 2, H, U, N) SVG-útvonalként: scripts/brand/logo-alak.json (2026-12-25).

A C, a katona és az S ugyanaz a saját rajz, ami a szerverikonon van (katona.py); a 2, a H, az U és a N hozzájuk készült:
ugyanaz a magasság, dőlés, vastagság és lekerekítés. Futtatás (Python + shapely), csak ha egy alakzat változik:

    python scripts/brand/logo_alak.py

A képeket ezután a `node scripts/render-brand.js web logo` készíti (scripts/brand/logo.js).
Egység: a szerverikon 512 képpontja; a betűk teteje 211, a talpvonaluk 327. A 2, H, U, N bal alsó sarka x = 0.
"""
import json
import math
import os

from shapely.geometry import Polygon

from katona import LETTERS, SLANT, letters, silhouette
from tulipan import trace

STEM, BAR = 21, 20                       # a szárak és a vízszintes részek vastagsága, 80 magas betűn (mint a katona.py C-je)
WIDTHS = {'2': 78, 'H': 80, 'U': 80, 'N': 82}


def _two(w=WIDTHS['2']):
    return trace((0, 0), (w - 25, 0), (w - 8, 0, w, 9, w, 24), (w, 40, w - 9, 49.5, w - 25, 49.5), (29, 49.5), (22.5, 49.5, 20.5, 51.5, 20.5, 54.8),
                 (20.5, 58.2, 22.5, 80 - BAR, 29, 80 - BAR), (w, 80 - BAR), (w - 8, 80), (0, 80), (0, 53), (0, 38, 8.5, 30.5, 24, 30.5),
                 (w - 30, 30.5), (w - 23.5, 30.5, w - 20.5, 29, w - 20.5, 25.2), (w - 20.5, 21.8, w - 23, BAR, w - 29, BAR), (24, BAR), (12, BAR, 6, 12, 0, 0))


def _h(w=WIDTHS['H']):
    return [(0, 0), (STEM, 0), (STEM, 30), (w - STEM, 30), (w - STEM, 0), (w, 0), (w, 80), (w - STEM, 80), (w - STEM, 50), (STEM, 50), (STEM, 80), (0, 80)]


def _u(w=WIDTHS['U']):
    return trace((0, 0), (STEM, 0), (STEM, 47), (STEM, 56, 25, 80 - BAR, 33, 80 - BAR), (w - 33, 80 - BAR), (w - 25, 80 - BAR, w - STEM, 56, w - STEM, 47),
                 (w - STEM, 0), (w, 0), (w, 51), (w, 70, w - 9, 80, w - 29, 80), (29, 80), (9, 80, 0, 70, 0, 51))


def _n(w=WIDTHS['N']):
    return [(0, 0), (24, 0), (w - STEM, 47), (w - STEM, 0), (w, 0), (w, 80), (w - 24, 80), (STEM, 33), (STEM, 80), (0, 80)]


def place(loop):
    """80 magas betű a szerverikon betűinek magasságában és dőlésével."""
    top, bottom = LETTERS
    k, lean = (bottom - top) / 80, math.tan(math.radians(SLANT))
    return Polygon([(k * (x + (80 - y) * lean), top + k * y) for x, y in loop]).buffer(0)


def path(shape, tolerance):
    shape = shape.simplify(tolerance)
    return ''.join('M' + 'L'.join(f'{x:.2f} {y:.2f}' for x, y in list(ring.coords)[:-1]) + 'Z'
                   for part in getattr(shape, 'geoms', [shape]) for ring in (part.exterior, *part.interiors))


def main():
    shapes = {'katona': silhouette(), **letters(), '2': place(_two()), 'H': place(_h()), 'U': place(_u()), 'N': place(_n())}
    k = (LETTERS[1] - LETTERS[0]) / 80
    data = {
        'betuk': {'felso': LETTERS[0], 'also': LETTERS[1], 'doles': round(math.tan(math.radians(SLANT)), 5)},
        'szelesseg': {ch: round(w * k, 2) for ch, w in WIDTHS.items()},      # a talpvonalon
        'keret': {name: [round(v, 1) for v in shape.bounds] for name, shape in shapes.items()},
        'utvonal': {name: path(shape, .015) for name, shape in shapes.items()},
        # A weboldal pontokból rajzolt logójához (website/public/dots.js) elég a durvább körvonal.
        'pontokhoz': {name: path(shapes[name], .7) for name in ('C', 'katona', 'S')},
    }
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'logo-alak.json')
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('Kész:', out, os.path.getsize(out), 'bájt')


if __name__ == '__main__':
    main()
