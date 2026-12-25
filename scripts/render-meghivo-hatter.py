"""A Discord meghívó háttere (1920x1080, állókép), az animált szerverbanner párja: ugyanaz a selyemzászló, felirat nélkül.

A tulajdonos kérése (2026-12-25): „sima zászló legyen, cs2 hun nem kell”. A selymet a scripts/render-banner-mozgo.py számolja, ebben
a méretben. A Discord a meghívó kártyáját a kép közepére teszi. Leírás: docs/arculat.md.

    python scripts/render-meghivo-hatter.py [--ki=mappa] [--kocka=30]

    --kocka=30      a selyem hullámzásának melyik pillanata (0-99)
"""
import importlib.util
import os

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('banner', os.path.join(HERE, 'render-banner-mozgo.py'))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)

W, H = 1920, 1080


def main():
    b.W, b.H, b.STRIPES = W, H, (360, 720)
    b.YY, b.XX = np.mgrid[0:H, 0:W].astype(np.float32)
    b.GY, b.GX = np.mgrid[0:H // 2, 0:W // 2].astype(np.float32) * 2 / H
    canvas, _ = b.cloth(0, b.silk(int(b.option('kocka', 30)), (W / 2, H / 2)))
    far = np.hypot((b.XX - W / 2) / 1250, (b.YY - H / 2) / 800)
    canvas *= (1 - .42 * np.clip(far - .5, 0, 1))[..., None]
    canvas += np.random.default_rng(1).uniform(-1.5, 1.5, (H, W, 1))
    out = os.path.join(os.path.abspath(b.option('ki', b.FOLDER)), 'meghivo-hatter.png')
    Image.fromarray(np.clip(canvas + .5, 0, 255).astype(np.uint8)).save(out, optimize=True)
    print(f'{out}  {W}x{H}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
