"""A logó alakzata, a katona körvonala SVG-útvonalként: scripts/brand/logo-alak.json (2026-12-25).

Ugyanaz a saját rajz, ami a szerverikonon a C és az S közt áll (katona.py). Futtatás (Python + shapely), csak ha a rajz változik:

    python scripts/brand/logo_alak.py

A képeket ezután a `node scripts/render-brand.js web logo` készíti (scripts/brand/logo.js). Egység: a szerverikon 512 képpontja.
"""
import json
import os

from katona import silhouette


def path(shape, tolerance):
    shape = shape.simplify(tolerance)
    return ''.join('M' + 'L'.join(f'{x:.2f} {y:.2f}' for x, y in list(ring.coords)[:-1]) + 'Z'
                   for part in getattr(shape, 'geoms', [shape]) for ring in (part.exterior, *part.interiors))


def main():
    soldier = silhouette()
    data = {
        'keret': [round(v, 1) for v in soldier.bounds],
        'utvonal': path(soldier, .015),
        # A weboldal pontokból rajzolt logójához (website/public/dots.js) elég a durvább körvonal.
        'pontokhoz': path(soldier, .7),
    }
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'logo-alak.json')
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('Kész:', out, os.path.getsize(out), 'bájt')


if __name__ == '__main__':
    main()
