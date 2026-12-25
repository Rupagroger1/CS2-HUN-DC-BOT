"""A Discord meghívó háttere (1920x1080, állókép), az animált szerverbanner párja: selyemzászló, két oldalán fémből a CS2 és a HUN.

A Discord a meghívó kártyáját a kép közepére teszi. Megmérve (2026-12-25, discord.com/invite): 480x589 képpont, 1920x1080-as
ablakban a 720-1200. oszlop, 1366x768-asban (ott kisebb a kép) a 623-1297. oszlop van alatta; mobilon a kártya mindent kitakar.
Ezért a két szó a két szélen, a kártyán kívül áll, a közepén csak a selyem van. A betűk és a selyem a scripts/render-banner-mozgo.py
részei, ebben a méretben számolva. Leírás: docs/arculat.md.

    python scripts/render-meghivo-hatter.py [--ki=mappa] [--betuk=mappa] [--kocka=30]

    --kocka=30      a selyem hullámzásának melyik pillanata (0-99)
"""
import importlib.util
import os
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, 'render-banner-mozgo.py')
spec = importlib.util.spec_from_file_location('banner', SOURCE)
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)

W, H = 1920, 1080
SCALE = 1.48                    # a banner betűihez képest; azok képe kétszeres, tehát itt sem kell nagyítani
CENTERS = (330, 1590)           # a két szó közepe
MIDDLE = 540


def main():
    b.W, b.H, b.STRIPES = W, H, (360, 720)
    b.YY, b.XX = np.mgrid[0:H, 0:W].astype(np.float32)
    b.GY, b.GX = np.mgrid[0:H // 2, 0:W // 2].astype(np.float32) * 2 / H
    folder = os.path.abspath(b.option('ki', b.FOLDER))
    with tempfile.TemporaryDirectory() as tmp:
        letters = os.path.abspath(b.option('betuk', tmp))
        if not os.path.exists(os.path.join(letters, 'helyek.txt')):
            subprocess.run([sys.executable, SOURCE, f'--betuk-keszul={letters}'], check=True, stdout=subprocess.DEVNULL)
        parts = b.load_letters(letters)[:2]
    canvas, _ = b.cloth(0, b.silk(int(b.option('kocka', 30)), (W / 2, H / 2)))
    for part, cx in zip(parts, CENTERS):
        x, y = cx - SCALE * part['center'][0], MIDDLE - SCALE * part['center'][1]
        cut, body = b.place(part, 'body', SCALE, x, y, 0, (W, H))
        b.shadow(canvas, cut, body[..., 3], 16, 24, 15, .66)
        canvas[cut] = canvas[cut] * (1 - body[..., 3:]) + body[..., :3] * 255 * body[..., 3:]
    far = np.hypot((b.XX - W / 2) / 1250, (b.YY - H / 2) / 800)
    canvas *= (1 - .42 * np.clip(far - .5, 0, 1))[..., None]
    canvas += np.random.default_rng(1).uniform(-1.5, 1.5, (H, W, 1))
    out = os.path.join(folder, 'meghivo-hatter.png')
    Image.fromarray(np.clip(canvas + .5, 0, 255).astype(np.uint8)).save(out, optimize=True)
    print(f'{out}  {W}x{H}  {os.path.getsize(out) / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
