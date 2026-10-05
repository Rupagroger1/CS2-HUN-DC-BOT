"""Budapest-sziluett SVG-t generál (Mátyás-templom, Lánchíd, Országház, Szent István-bazilika, pesti háztömbök).
Kimenet: website/public/img/budapest.svg  (viewBox 2000 x 520, a talaj y = 520)"""
import math
import os
import random

OUT = r'E:\CS2 HUN DC BOT\website\public\img\budapest.svg'
W, H = 2000, 520
G = H  # talajvonal
rnd = random.Random(7)

parts_far = []
parts_mid = []
parts_near = []
lights = {'a': [], 'b': [], 'c': []}


def f(v):
    return ('%.1f' % v).rstrip('0').rstrip('.')


def poly(points, close=True):
    d = 'M' + ' L'.join(f'{f(x)} {f(y)}' for x, y in points)
    return d + (' Z' if close else '')


def rect(x, y, w, h):
    return poly([(x, y), (x + w, y), (x + w, y + h), (x, y + h)])


def spire(cx, base, width, height, step=0.0):
    """Hegyes torony/csúcs; step: finom, kétszeres csúcs."""
    pts = [(cx - width / 2, base), (cx - width * 0.12, base - height * 0.55 - step), (cx, base - height),
           (cx + width * 0.12, base - height * 0.55 - step), (cx + width / 2, base)]
    return poly(pts)


def cone(cx, base, width, height):
    return poly([(cx - width / 2, base), (cx, base - height), (cx + width / 2, base)])


def windows(parts_key, x0, x1, y0, y1, dx, dy, w=3.2, h=7, density=0.55):
    y = y0
    while y < y1:
        x = x0
        while x < x1:
            if rnd.random() < density:
                lights[rnd.choice('abc')].append(rect(x, y, w, h))
            x += dx
        y += dy


# --- Távoli háttér: pesti háztömbök (halvány) ------------------------------------------------------------------
x = 0
while x < W:
    bw = rnd.randint(34, 90)
    bh = rnd.randint(40, 120)
    parts_far.append(rect(x, G - bh, bw, bh))
    if rnd.random() < 0.35:
        parts_far.append(cone(x + bw / 2, G - bh, bw * 0.5, rnd.randint(14, 30)))
    x += bw + rnd.randint(-6, 4)

# --- Buda: Várhegy, palota, Mátyás-templom -------------------------------------------------------------------------
hill = [(0, G), (0, G - 150)]
for i in range(0, 441, 20):
    t = i / 440
    hill.append((i, G - 150 - 150 * math.sin(t * math.pi * 0.62) ** 0.9))
hill += [(440, G - 170), (470, G - 120), (520, G - 80), (560, G - 40), (600, G)]
parts_mid.append(poly(hill))

# Királyi palota: hosszú épület és a kupola
parts_mid.append(rect(150, G - 330, 260, 60))
parts_mid.append(rect(236, G - 372, 88, 42))
parts_mid.append(poly([(236, G - 372)] + [(236 + 88 * (0.5 - 0.5 * math.cos(a)), G - 372 - 44 * math.sin(a)) for a in [i * math.pi / 18 for i in range(0, 19)]]))
parts_mid.append(rect(277, G - 440, 6, 24))
parts_mid.append(cone(280, G - 436, 10, 34))
for px in (160, 190, 360, 390):
    parts_mid.append(cone(px, G - 330, 12, 26))
windows('a', 160, 400, G - 318, G - 276, 12, 14, density=0.5)

# Mátyás-templom: magas torony hegyes sisakkal, főhajó és mellékhomlokzatok
parts_mid.append(rect(470, G - 300, 160, 80))
parts_mid.append(poly([(462, G - 300), (550, G - 372), (638, G - 300)]))
parts_mid.append(rect(448, G - 340, 46, 150))
parts_mid.append(spire(471, G - 340, 46, 150, 6))
parts_mid.append(rect(592, G - 322, 30, 110))
parts_mid.append(cone(607, G - 322, 34, 86))
for px in (498, 518, 576):
    parts_mid.append(cone(px, G - 300, 10, 24))
windows('a', 474, 624, G - 290, G - 232, 14, 16, w=3, h=9, density=0.42)

# --- Lánchíd (Buda–Pest), két kőkapuval és lecsüngő kábelekkel -------------------------------------------------------------
BX0, BX1 = 560, 1010
deck = G - 52
towers = (700, 880)
parts_near.append(rect(BX0, deck, BX1 - BX0, 7))
for tx in towers:
    pw = 46
    body = poly([(tx - pw / 2, G - 8), (tx - pw / 2, G - 214), (tx - pw / 2 - 4, G - 214), (tx - pw / 2 - 4, G - 226),
                 (tx + pw / 2 + 4, G - 226), (tx + pw / 2 + 4, G - 214), (tx + pw / 2, G - 214), (tx + pw / 2, G - 8)])
    parts_near.append(body)
    parts_near.append(cone(tx, G - 226, 22, 34))
    parts_near.append(rect(tx - pw / 2 - 6, G - 120, pw + 12, 6))
# kapu (boltív) a pilonokban – világos foltként a fények között
for tx in towers:
    lights['c'].append(poly([(tx - 9, deck), (tx - 9, deck - 26), (tx - 5, deck - 36), (tx + 5, deck - 36), (tx + 9, deck - 26), (tx + 9, deck)]))

def cable(x0, y0, x1, y1, sag):
    mx = (x0 + x1) / 2
    return f'M{f(x0)} {f(y0)} Q{f(mx)} {f(max(y0, y1) + sag)} {f(x1)} {f(y1)}'

top = G - 224
cables = [cable(BX0, deck - 4, towers[0], top, 40), cable(towers[0], top, towers[1], top, 118), cable(towers[1], top, BX1, deck - 4, 40)]
hangers = []
def q(t, p0, p1, p2):
    return (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2
spans = [(BX0, deck - 4, towers[0], top, 40), (towers[0], top, towers[1], top, 118), (towers[1], top, BX1, deck - 4, 40)]
for (x0, y0, x1, y1, sag) in spans:
    n = max(4, int((x1 - x0) / 15))
    cy = max(y0, y1) + sag
    for i in range(1, n):
        t = i / n
        px = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * ((x0 + x1) / 2) + t * t * x1
        py = q(t, y0, cy, y1)
        hangers.append(f'M{f(px)} {f(py)} L{f(px)} {f(deck)}')
# lámpák a hídpályán
for i in range(0, 19):
    lx = BX0 + 14 + i * ((BX1 - BX0 - 28) / 18)
    lights['b'].append(rect(lx, deck - 6, 3, 6))

# --- Országház: neogótikus homlokzat, tornyok és a kupola ----------------------------------------------------------------
PX0, PX1 = 1010, 1560
parts_near.append(rect(PX0, G - 118, PX1 - PX0, 118))
parts_near.append(rect(PX0 + 10, G - 134, PX1 - PX0 - 20, 18))
for i in range(0, int((PX1 - PX0 - 20) / 15)):
    px = PX0 + 17 + i * 15
    parts_near.append(spire(px, G - 134, 9, 26))
# oldalszárnyak tornyai
for tx in (PX0 + 38, PX0 + 150, PX1 - 150, PX1 - 38):
    parts_near.append(rect(tx - 15, G - 190, 30, 60))
    parts_near.append(spire(tx, G - 190, 34, 82, 4))
    for d in (-17, 17):
        parts_near.append(cone(tx + d, G - 190, 7, 22))
# központi tambur és kupola
cx = (PX0 + PX1) / 2
parts_near.append(rect(cx - 62, G - 232, 124, 112))
parts_near.append(rect(cx - 70, G - 248, 140, 18))
for d in (-70, -35, 0, 35, 70):
    parts_near.append(cone(cx + d, G - 248, 12, 34))
for d in (-58, 58):
    parts_near.append(spire(cx + d, G - 232, 18, 78))
dome = [(cx - 52, G - 248)]
for i in range(0, 25):
    a = i * math.pi / 24
    dome.append((cx - 52 + 104 * (0.5 - 0.5 * math.cos(a)), G - 248 - 84 * math.sin(a) ** 0.85))
parts_near.append(poly(dome))
parts_near.append(rect(cx - 9, G - 346, 18, 30))
parts_near.append(spire(cx, G - 340, 14, 96))
flag_x, flag_y = cx, G - 440
# kupola bordázata és ablakok
ribs = []
for i in range(1, 8):
    a = i * math.pi / 8
    rx = cx - 52 + 104 * (0.5 - 0.5 * math.cos(a))
    ribs.append(f'M{f(rx)} {f(G - 250)} Q{f(rx + (rx - cx) * 0.02)} {f(G - 300)} {f(cx + (rx - cx) * 0.2)} {f(G - 332)}')
windows('a', PX0 + 22, PX1 - 22, G - 108, G - 12, 16, 17, w=3.4, h=9, density=0.6)
windows('b', cx - 50, cx + 50, G - 226, G - 130, 14, 15, w=3.2, h=9, density=0.7)

# --- Szent István-bazilika (kupola, két homlokzati torony) és a pesti háztömbök --------------------------------------------------
BX = 1760
parts_near.append(rect(BX - 90, G - 128, 180, 128))
for tx in (BX - 70, BX + 70):
    parts_near.append(rect(tx - 18, G - 190, 36, 64))
    parts_near.append(poly([(tx - 20, G - 190), (tx, G - 238), (tx + 20, G - 190)]))
parts_near.append(rect(BX - 46, G - 196, 92, 70))
bd = [(BX - 44, G - 196)]
for i in range(0, 25):
    a = i * math.pi / 24
    bd.append((BX - 44 + 88 * (0.5 - 0.5 * math.cos(a)), G - 196 - 78 * math.sin(a) ** 0.9))
parts_near.append(poly(bd))
parts_near.append(rect(BX - 7, G - 302, 14, 28))
parts_near.append(rect(BX - 1.5, G - 332, 3, 36))
parts_near.append(rect(BX - 10, G - 322, 20, 3))
windows('b', BX - 80, BX + 80, G - 118, G - 12, 16, 17, w=3.4, h=9, density=0.55)

x = 1865
while x < W + 30:
    bw = rnd.randint(40, 70)
    bh = rnd.randint(70, 150)
    parts_near.append(rect(x, G - bh, bw, bh))
    windows('c', x + 6, x + bw - 6, G - bh + 8, G - 10, 14, 16, w=3, h=7, density=0.5)
    x += bw + 2
x = 1560
while x < 1700:
    bw = rnd.randint(30, 50)
    bh = rnd.randint(50, 100)
    parts_near.append(rect(x, G - bh, bw, bh))
    windows('c', x + 5, x + bw - 5, G - bh + 8, G - 10, 13, 15, w=3, h=7, density=0.5)
    x += bw + 2

# --- SVG összeállítása -----------------------------------------------------------------------------------------------------------
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" preserveAspectRatio="xMidYMax slice">
  <defs>
    <linearGradient id="far" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3a2a63" stop-opacity=".55"/>
      <stop offset="1" stop-color="#1a1236" stop-opacity=".9"/>
    </linearGradient>
    <linearGradient id="mid" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#241a46"/>
      <stop offset="1" stop-color="#0f0a22"/>
    </linearGradient>
    <linearGradient id="near" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1a1236"/>
      <stop offset="1" stop-color="#080515"/>
    </linearGradient>
    <linearGradient id="river" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffb35a" stop-opacity=".22"/>
      <stop offset="1" stop-color="#ffb35a" stop-opacity="0"/>
    </linearGradient>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2"/></filter>
  </defs>
  <style>
    .a {{ animation: tw 5.3s ease-in-out infinite; }}
    .b {{ animation: tw 7.1s ease-in-out -2s infinite; }}
    .c {{ animation: tw 9.7s ease-in-out -4.5s infinite; }}
    @keyframes tw {{ 0%, 100% {{ opacity: .95; }} 50% {{ opacity: .35; }} }}
    .flag {{ transform-origin: {f(flag_x)}px {f(flag_y)}px; animation: wave 2.6s ease-in-out infinite; }}
    @keyframes wave {{ 0%, 100% {{ transform: skewY(-6deg) scaleX(1); }} 50% {{ transform: skewY(5deg) scaleX(.9); }} }}
  </style>
  <path d="{' '.join(parts_far)}" fill="url(#far)"/>
  <path d="{' '.join(parts_mid)}" fill="url(#mid)"/>
  <path d="{' '.join(cables)}" fill="none" stroke="#0b0720" stroke-width="3"/>
  <path d="{' '.join(hangers)}" fill="none" stroke="#0b0720" stroke-width="1.2"/>
  <path d="{' '.join(parts_near)}" fill="url(#near)"/>
  <g fill="#ffc977" filter="url(#glow)" opacity=".7"><path class="a" d="{' '.join(lights['a'])}"/><path class="b" d="{' '.join(lights['b'])}"/><path class="c" d="{' '.join(lights['c'])}"/></g>
  <g fill="#ffd78f"><path class="a" d="{' '.join(lights['a'])}"/><path class="b" d="{' '.join(lights['b'])}"/><path class="c" d="{' '.join(lights['c'])}"/></g>
  <g class="flag"><rect x="{f(flag_x)}" y="{f(flag_y)}" width="26" height="5" fill="#ef3340"/><rect x="{f(flag_x)}" y="{f(flag_y + 5)}" width="26" height="5" fill="#ffffff"/><rect x="{f(flag_x)}" y="{f(flag_y + 10)}" width="26" height="5" fill="#2bb673"/></g>
  <rect x="{f(flag_x - 1)}" y="{f(flag_y)}" width="2" height="104" fill="#0b0720"/>
  <rect x="0" y="{G - 6}" width="{W}" height="6" fill="url(#river)"/>
</svg>
'''
with open(OUT, 'w', encoding='utf8') as fh:
    fh.write(svg)
print('ok', round(len(svg) / 1024), 'KB', OUT)
