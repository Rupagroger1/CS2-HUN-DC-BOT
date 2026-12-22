"""A szerverikon jele: C, álló katona, S, saját rajz (2026-12-21, végleges változat: 2026-12-22).

A hivatalos CS-logó katonáját (a Valve védjegye) szándékosan nem vettük át és nem is rajzoltuk körbe: ennek más a fegyvere
(AK, ívelt tárral), a sisakja (magasan vágott, fülhallgatóval), a felszerelése és a lépése. A betűk a CS2 HUN felirat
betűinek (tulipan.py) széles, megdöntött változatai.

Egység: az ikon 512 képpontja (x jobbra, y lefelé). Az arányok a régi szerverikonéi, mert azok a szerverlista 40
képpontos méretében is működnek: a fehér sáv 150–362, a katona és a betűk teljes egészükben ezen belül vannak.
"""
import math

import shapely
import shapely.affinity
from shapely.geometry import Point, Polygon

from tulipan import trace, turn

BANDS = (150, 362)      # a fehér sáv teteje és alja
LETTERS = (211, 327)    # a betűk teteje és alja
SLANT = 19              # a betűk dőlése (fok)
FEET = (240, 159)       # a katona rajzának (0, 0) pontja az ikonon
MUZZLE = (341, 193)     # a fegyver csövének vége


def curve(points, n=14):
    """Zárt, sima görbe a pontokon át (Catmull–Rom); a harmadik elemmel jelölt pont sarok marad: (x, y, 1)."""
    k = len(points)
    out = []
    for i in range(k):
        p0, p1, p2, p3 = (points[(i + j) % k] for j in (-1, 0, 1, 2))
        a, d = p1[:2], p2[:2]
        size = math.dist(a, d) / 3

        def handle(before, at, after, sign):
            if len(at) > 2:  # sarok: egyenesen a szomszéd felé indul
                other = d if sign > 0 else a
                return at[0] + (other[0] - at[0]) / 3, at[1] + (other[1] - at[1]) / 3
            tx, ty = after[0] - before[0], after[1] - before[1]
            length = math.hypot(tx, ty) or 1
            return at[0] + sign * tx / length * size, at[1] + sign * ty / length * size
        b, c = handle(p0, p1, p2, 1), handle(p1, p2, p3, -1)
        for t in (j / n for j in range(n)):
            u = 1 - t
            out.append(tuple(u ** 3 * a[j] + 3 * u * u * t * b[j] + 3 * u * t * t * c[j] + t ** 3 * d[j] for j in (0, 1)))
    return Polygon(out).buffer(0)


def limb(*joints):
    """Végtag: (x, y, sugár) ízületek között elvékonyodó test."""
    parts = []
    for (x0, y0, r0), (x1, y1, r1) in zip(joints, joints[1:]):
        parts.append(shapely.convex_hull(shapely.union_all([Point(x0, y0).buffer(r0, 32), Point(x1, y1).buffer(r1, 32)])))
    return shapely.union_all(parts)


def soften(shape, r):
    """A belső szögletek és a hegyek lekerekítése, hogy a részek egymásba simuljanak."""
    return shape.buffer(r, 24).buffer(-2 * r, 24).buffer(r, 24)


def box(x0, y0, x1, y1, r=1.2):
    return shapely.box(x0 + r, y0 + r, x1 - r, y1 - r).buffer(r, 12)


def tilt(shape, degrees, origin):
    return shapely.affinity.rotate(shape, degrees, origin)


def move(shape, dx, dy):
    return shapely.affinity.translate(shape, dx, dy)


# --- A katona rétegei, hátulról előre ------------------------------------------------------------------------------------------------

def layers():
    """[(név, alakzat, magasság)]; a magasság a rétegek sorrendje a 3D-s képen. A katona 190 magas, a talpa y = 190."""
    far_leg = curve([(-3, 97, 1), (9, 101), (19, 113), (29, 126), (33.5, 135), (31.5, 146), (28.5, 158), (27.5, 170), (20, 173.5), (12.5, 171.5), (11.5, 160),
                     (13, 148), (10.5, 138), (1, 127), (-12, 113, 1)])
    far_boot = curve([(13.5, 167, 1), (12.8, 180), (11.8, 190, 1), (39.5, 190, 1), (40, 186), (35, 182), (28.5, 178), (26, 173), (26.2, 166, 1)])
    near_leg = curve([(-31, 96, 1), (-32.5, 108), (-35, 122), (-41, 136), (-48.5, 149), (-54.5, 164), (-49.5, 170.5), (-42.5, 172.5), (-37, 168), (-29.5, 156),
                      (-20, 143), (-14.5, 131), (-6.5, 117), (-1, 100, 1)])
    near_boot = tilt(curve([(-54, 162, 1), (-56.5, 176), (-58.5, 188.5, 1), (-31.5, 190, 1), (-30.8, 186), (-35.5, 181.5), (-40.5, 177), (-42.4, 165, 1)]), 6,
                     (-31, 190))
    torso = curve([(3, 35), (-7, 39), (-15, 48), (-19.5, 62), (-24, 78), (-30, 92), (-31.5, 103, 1), (-1, 104, 1), (3.5, 91), (10, 77), (17, 61), (20.5, 47),
                   (17, 39), (10, 36)])
    belt = curve([(-29.5, 88.5, 1), (5, 88, 1), (2.6, 96, 1), (-32, 97.5, 1)])
    pouch = tilt(box(-1.5, 73, 11.5, 88.5, 2.2), 17, (4, 80))
    holster = tilt(box(-33, 100, -21.5, 123, 2.6), 13, (-25, 100))
    knee_near = tilt(box(-36, 134, -20.5, 149, 4.6), 32, (-28, 141))
    knee_far = tilt(box(18.6, 126.5, 33.8, 141.5, 4.6), -14, (26, 134))
    head = move(curve([(-8, 14, 1), (-8, 25), (-10.5, 34, 1), (4, 37, 1), (5.4, 32.4), (10, 30.4), (12.2, 26.6), (12, 24.2), (14, 21.6), (14.2, 16), (13, 11, 1)]), 14, 3)
    helmet = move(shapely.union_all([
        curve([(15.6, 13, 1), (13.8, 7), (8.8, 1.8), (.5, 0), (-7.8, 2.2), (-12.8, 8.2), (-14.4, 16), (-14, 22.6, 1), (-8.8, 22.6, 1), (-6.8, 16.6),
               (-1.6, 14.4), (7.4, 13.9)]),
        tilt(box(11, 3, 17, 9.4, .9), 14, (14, 6))]), 14, 3)
    cup = move(tilt(box(-7.4, 15.8, 1.6, 26.8, 3.6), -6, (-3, 21)), 14, 3)
    rifle = move(shapely.union_all([
        curve([(-4, 30, 1), (-4.6, 43.5, 1), (-1, 44, 1), (18, 38.6, 1), (19, 30.4, 1), (8, 30.6)]),       # tus
        curve([(17, 29.4, 1), (19, 27, 1), (43, 26.6, 1), (46, 24.4, 1), (50, 24.4, 1), (51, 27.4, 1), (51, 38, 1), (17, 38.6, 1)]),  # tok
        curve([(50, 27.4, 1), (67, 28, 1), (67, 37.4, 1), (59, 38.8), (50, 38, 1)]),                       # előagy
        box(66, 29.8, 86, 34.8, .4), box(84.6, 28.6, 92.5, 36, .8),                                         # cső, csőszájfék
        Polygon([(75.6, 31), (77.6, 22.6), (81.4, 22.6), (83, 31)]),                                        # célgömb
        curve([(33, 37, 1), (43.6, 37, 1), (45.6, 49), (51.4, 60, 1), (43, 65.6, 1), (36.2, 54)]),          # tár
        curve([(20.5, 38, 1), (27, 38, 1), (24.4, 50.5, 1), (17.4, 49.5, 1)]),                              # markolat
    ]), 8.5, 2.5)
    far_arm = move(soften(shapely.union_all([limb((9, 50, 7.6), (27, 64, 5.8), (54, 40, 4.6)), box(48.5, 33, 61.5, 43, 3.6)]), 1.2), 8.5, 2.5)
    near_arm = move(soften(shapely.union_all([limb((-4, 47.5, 9.2), (-1.5, 69, 6.6), (20.5, 47, 4.8)), box(17, 40, 28, 50.5, 4)]), 2), 8.5, 2.5)
    elbow = move(tilt(box(-9, 62, 4.6, 76, 4.4), 32, (-2, 69)), 8.5, 2.5)
    return [('hatso kar', far_arm, 0), ('elso bakancs', far_boot, 0), ('elso lab', far_leg, 1), ('fej', head, 0),
            ('elso terd', knee_far, 2), ('torzs', torso, 1), ('hatso bakancs', near_boot, 1), ('hatso lab', near_leg, 2), ('ov', belt, 3), ('taska', pouch, 3),
            ('tok', holster, 3), ('hatso terd', knee_near, 3), ('sisak', helmet, 2), ('fulhallgato', cup, 3), ('fegyver', rifle, 3), ('kar', near_arm, 4),
            ('konyok', elbow, 5)]


def details():
    """Apró, alig kiemelkedő részletek a rétegeken: [(név, alakzat, magasság)]. A körvonalon nem változtatnak."""
    gun = lambda shape: move(shape, 8.5, 2.5)
    out = [('gazcso', gun(box(51.5, 28.4, 65.5, 31, .5)), 3.5),                                    # gázcső az előagy fölött
           ('elozar', gun(box(29, 29.2, 41, 32, .5)), 3.5),                                         # zár
           ('tus', gun(curve([(-2.6, 32.2, 1), (-3, 41.6, 1), (13, 37.4, 1), (13.4, 32.2, 1)])), 3.5)]
    for i in range(3):                                                                               # a tár bordái
        x, y = 37.6 + i * 1.9 + i * i * .35, 43.5 + i * 5.8
        out.append(('borda', gun(tilt(box(x, y, x + 6.6, y + 1.7, .6), -14 - 9 * i, (x + 3.3, y))), 3.4))
    out += [('talp', tilt(box(-57.4, 185.6, -33, 188.4, .8), 6, (-31, 190)), 1.4),
            ('talp', box(13.4, 185.8, 37.4, 188.4, .8), .4),
            ('fedel', tilt(box(-31.8, 101.4, -22.7, 106.6, 1.6), 13, (-25, 100)), 3.5),
            ('fedel', tilt(box(-.2, 74.4, 10.2, 79.4, 1.4), 17, (4, 80)), 3.5),
            ('csat', tilt(box(-13.5, 89.6, -7, 95, 1.2), -3, (-10, 92)), 3.5),
            ('sin', move(tilt(box(-9.6, 9.6, 5.2, 12.2, .8), -3, (0, 11)), 14, 3), 2.5)]
    return out


def soldier():
    """A rétegek az ikonon elfoglalt helyükön."""
    return [(name, move(shape, *FEET), level) for name, shape, level in layers()]


def soldier_details():
    return [(name, move(shape, *FEET), level) for name, shape, level in details()]


def silhouette():
    return shapely.union_all([s for _, s, _ in soldier()])


# --- A betűk ------------------------------------------------------------------------------------------------------------------------

def _c(w=80, stem=21, bar=20):
    """A felirat C-je szélesebben: pengehegyben kifutó végek. 80 magas."""
    top = trace((w, 0), (29, 0), (9, 0, 0, 10, 0, 29), (0, 40))
    under = trace((stem, 40), (stem, 32), (stem, 23, 24, bar, 32, bar), (w - 24, bar), (w - 12, bar, w - 6, 12, w, 0))
    flip = lambda p: [(x, 80 - y) for x, y in p[::-1]]
    return top + flip(top)[1:] + flip(under)[1:] + under[1:-1]


def _s(w=81, bar=20):
    """A felirat S-e szélesebben: a két fele egymás 180 fokos elforgatottja."""
    side = trace((w, 0), (25, 0), (8, 0, 0, 9, 0, 24), (0, 40, 9, 49.5, 25, 49.5), (w - 29, 49.5), (w - 22.5, 49.5, w - 20.5, 51.5, w - 20.5, 54.8),
                 (w - 20.5, 58.2, w - 22.5, 80 - bar, w - 29, 80 - bar), (24, 80 - bar), (12, 80 - bar, 6, 68, 0, 80))
    return side + turn(side, w / 2, 40)[1:-1]


C_X, S_X = 50.5, 287  # a betűk bal széle a talpvonalukon; így mindkettő 16 egységre van a katonától


def letters():
    """A két betű az ikonon: {'C': alakzat, 'S': alakzat}."""
    top, bottom = LETTERS
    k, lean = (bottom - top) / 80, math.tan(math.radians(SLANT))
    place = lambda loop, x0: Polygon([(x0 + k * (x + (80 - y) * lean), top + k * y) for x, y in loop]).buffer(0)
    return {'C': place(_c(), C_X), 'S': place(_s(), S_X)}


def loops(shape):
    """Körvonalak a 3D-s testekhez: részenként a külső, aztán a lyukak."""
    return [[list(r.coords)[:-1] for r in (p.exterior, *p.interiors)] for p in getattr(shape, 'geoms', [shape]) if p.area > .5]
