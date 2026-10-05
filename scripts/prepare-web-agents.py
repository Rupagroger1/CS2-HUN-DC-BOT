# A weboldal hero-képének forrásai a hivatalos CS2 Steam-képernyőképekből (fejlesztői gépen, egyszer futtatandó):
#   python scripts/prepare-web-agents.py <steam-képek mappája>
# A mappában kell: ss0.jpg (T-csapat), ss1.jpg (CT-csapat), ss5.jpg (Inferno-fal), ss6.jpg (robbanás).
# Kimenet: assets/branding/cs2/web/ – kivágott ügynökök (rembg, isnet-general-use), a fal és a tűz kivágata.
# Ezekből a scripts/render-web-art.js rakja össze a weboldal képeit.
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from rembg import new_session, remove

sys.stdout.reconfigure(encoding='utf-8')
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('.')
OUT = Path(__file__).resolve().parent.parent / 'assets' / 'branding' / 'cs2' / 'web'
OUT.mkdir(parents=True, exist_ok=True)

session = new_session('isnet-general-use')


def cut(source, box):
    image = Image.open(SRC / source).convert('RGB').crop(box)
    return np.array(remove(image, session=session))


def clean_alpha(rgba):
    alpha = rgba[..., 3]
    alpha[alpha < 40] = 0  # halvány háttér-derengés
    return rgba


def erase(rgba, x0, x1, y0, y1, condition=None):
    region = rgba[y0:y1, x0:x1]
    mask = np.ones(region.shape[:2], bool) if condition is None else condition(region)
    region[..., 3][mask] = 0


def finish(rgba, crop_bottom, name):
    # Combmagasságban vágjuk (alatta vízjel és szomszédos ügynökök vannak), majd 2× Lanczos + enyhe élesítés.
    image = Image.fromarray(rgba[:crop_bottom])
    image = image.resize((image.width * 2, image.height * 2), Image.LANCZOS)
    rgb = image.convert('RGB').filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))
    rgb.putalpha(image.getchannel('A'))
    rgb.save(OUT / name, optimize=True)
    print('kész', name, rgb.size)


# T: a piros fejkendős mesterlövész (ss0 jobb szélén). A törzse melletti félig átlátszó folt törlése.
t = clean_alpha(cut('ss0.jpg', (1300, 170, 1730, 1080)))
erase(t, 255, 330, 330, 450, lambda r: r[..., 3] < 200)
finish(t, 720, 'ugynok-t.png')

# CT: az FBI-os ügynök (ss1 bal szélén). A feje mögötti piros „A” tábla foszlánya és a jobb oldali szomszéd
# (sál, antenna) maradványai törlődnek.
ct = clean_alpha(cut('ss1.jpg', (225, 215, 610, 1040)))
erase(ct, 160, 197, 55, 118, lambda r: (r[..., 0].astype(int) - r[..., 2].astype(int) > 20) & (r[..., 0] > 85))
erase(ct, 364, 385, 0, 215)
erase(ct, 372, 385, 215, 340)
erase(ct, 330, 385, 340, 700, lambda r: r[..., 3] < 230)
finish(ct, 600, 'ugynok-ct.png')

# Háttér: az Inferno vakolt fala a rácsos ablakkal (az ereszcső és a hordók nélkül).
Image.open(SRC / 'ss5.jpg').convert('RGB').crop((0, 0, 560, 500)).save(OUT / 'inferno-fal.jpg', quality=92)
# Tűz: a robbanás lángcsóvája (kék ég előtt, így színkulccsal tisztán kiemelhető).
Image.open(SRC / 'ss6.jpg').convert('RGB').crop((620, 0, 1620, 980)).save(OUT / 'robbanas-tuz.jpg', quality=92)
print('kész: fal, tűz')
