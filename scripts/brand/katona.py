"""A zászlós ikon álló katonája, rétegekben: saját rajz (2026-12-21).

A hivatalos CS-logó katonáját (a Valve védjegye) szándékosan nem vettük át és nem is rajzoltuk körbe: ennek más a fegyvere
(AK, ívelt tárral), a sisakja (magasan vágott, fülhallgatóval), a felszerelése és a lépése.

Egység: a sisak teteje kb. 0, a talp 190; y lefelé nő, a katona jobbra céloz. A rétegek hátulról előre sorakoznak; a
3D-s képen mindegyik a maga magasságában áll, így a sziluetten belül is látszik, mi van elöl.
"""
import math

import shapely
import shapely.affinity
from shapely.geometry import Point, Polygon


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


# --- Rétegek hátulról előre -------------------------------------------------------------------------------------------------------

def lean(shape, k=.17, y=104):
    """Előredőlés: a csípő fölötti részek a magasságukkal arányosan jobbra tolódnak."""
    return shapely.affinity.affine_transform(shape, [1, -k, 0, 1, k * y, 0])


def move(shape, dx, dy):
    return shapely.affinity.translate(shape, dx, dy)


def layers():
    """[(név, alakzat, magasság)]; a magasság a rétegek sorrendje a 3D-s képen."""
    # lábak: a nadrág a bakancs szára fölött kicsit kibuggyan, a hátsó sarok elemelkedik
    far_leg = curve([(4, 98, 1), (13, 105), (24, 116), (35, 129), (39, 138), (36.5, 148), (33.5, 160), (32.5, 171), (24, 174.5), (15, 172.5), (13.5, 161),
                     (14.5, 149), (12, 139), (2, 128), (-10, 116, 1)])
    far_boot = curve([(16, 168, 1), (15.4, 180), (14.4, 190, 1), (45, 190, 1), (45.6, 186), (41, 182.4), (34, 179), (31, 174), (31, 167, 1)])
    near_leg = curve([(-28, 98, 1), (-31, 110), (-34.5, 125), (-42, 139), (-50.5, 152), (-56, 165), (-50, 172.5), (-41, 175), (-34, 170), (-27, 160), (-16.5, 148),
                      (-9.5, 136), (-1, 121), (3, 104, 1)])
    near_boot = tilt(curve([(-55, 164, 1), (-57, 176), (-58.6, 187.5, 1), (-28.5, 189.5, 1), (-27.6, 185), (-32.5, 181), (-38.5, 177), (-40.5, 166, 1)]),
                     7, (-29, 189))
    # törzs, hátizsák, öv
    pack = lean(curve([(-20, 43, 1), (-28.5, 45, 1), (-32, 49), (-32.5, 60), (-32.5, 72), (-30, 76.5, 1), (-20, 78, 1)]))
    torso = lean(curve([(-8, 33.5), (-18, 38.5), (-25, 48), (-25.5, 64), (-24, 82), (-26.5, 97), (-28, 107, 1), (6, 107, 1), (8, 95), (11.5, 79),
                        (15, 63), (14.5, 47), (7, 38), (0, 34.5)]))
    belt = lean(curve([(-27, 91.5, 1), (9.6, 89.5, 1), (9, 97.6, 1), (-28, 99.6, 1)]))
    pouch = lean(tilt(box(-1.5, 75.5, 13.5, 91.5, 2.4), 3, (4, 84)))
    holster = tilt(box(-29, 103, -15.5, 129, 3), 17, (-20, 103))
    knee_near = tilt(box(-30.5, 138, -13.5, 154, 5), 36, (-20, 146))
    knee_far = tilt(box(22, 129.5, 39.2, 146, 5), -12, (30, 138))
    # fej: az arca a tusán, a szeme az irányzék vonalában
    head = curve([(-9, 14, 1), (-9.5, 25), (-13, 36, 1), (5, 40, 1), (6, 34), (11, 32), (13.2, 28), (13, 25.2), (15.2, 22.6), (15.4, 17), (14, 11, 1)])
    helmet = shapely.union_all([
        curve([(16.8, 13, 1), (15, 6.8), (9.5, 1.2), (.5, -.8), (-8.6, 1.8), (-14, 8.2), (-15.8, 16.5), (-15.4, 24, 1), (-9.6, 24, 1), (-7.4, 17.2),
               (-1.6, 14.8), (8, 14.2)]),
        tilt(box(12, 2.6, 18.4, 9.4, .9), 14, (15, 6))])
    cup = tilt(box(-8.2, 16.4, 1.8, 28.4, 4), -6, (-3, 22))
    head, helmet, cup = (move(tilt(s, 5, (0, 30)), 13, 3.4) for s in (head, helmet, cup))
    # fegyver és karok
    rifle = shapely.union_all([
        curve([(-5, 30.5, 1), (-5.5, 42.8, 1), (-2, 43.3, 1), (18, 38, 1), (19, 31, 1), (8, 31)]),      # tus
        curve([(17, 30, 1), (19, 28, 1), (43, 27.6, 1), (46, 25.6, 1), (50, 25.6, 1), (51, 28.4, 1), (51, 37.4, 1), (17, 38, 1)]),  # tok
        curve([(50, 28.4, 1), (68, 29, 1), (68, 36.4, 1), (60, 38), (50, 37.4, 1)]),                    # előagy
        box(67, 30.5, 87, 34.1, .3), box(85.5, 29.6, 93, 35, .6),                                        # cső, csőszájfék
        Polygon([(76, 32), (78, 23.6), (81.4, 23.6), (83, 32)]),                                         # célgömb
        curve([(33, 36, 1), (43.6, 36, 1), (45.8, 49), (52, 61, 1), (43.6, 66.8, 1), (36.4, 54)]),       # tár
        curve([(20.5, 37, 1), (27, 37, 1), (24, 50, 1), (17, 49, 1)]),                                   # markolat
    ])
    far_arm = soften(shapely.union_all([limb((6, 52, 9), (26, 65, 7), (55, 39, 4.8)), box(49, 32, 62.5, 42, 3.6)]), 1.2)
    near_arm = soften(shapely.union_all([limb((-8, 47, 10.6), (-3.5, 70.5, 7.8), (20, 47, 5.2)), box(16.5, 39.5, 28, 50, 4)]), 2)
    elbow = tilt(box(-13, 62.5, 2.6, 78.5, 5), 32, (-4, 70))
    rifle, far_arm, near_arm, elbow = (move(s, 8, 3.5) for s in (rifle, far_arm, near_arm, elbow))
    return [('hatso kar', far_arm, 0), ('elso bakancs', far_boot, 0), ('elso lab', far_leg, 1), ('hatizsak', pack, 0), ('fej', head, 0),
            ('elso terd', knee_far, 2), ('torzs', torso, 1), ('hatso bakancs', near_boot, 1), ('hatso lab', near_leg, 2), ('ov', belt, 3), ('taska', pouch, 3),
            ('tok', holster, 3), ('hatso terd', knee_near, 3), ('sisak', helmet, 2), ('fulhallgato', cup, 3), ('fegyver', rifle, 3), ('kar', near_arm, 4),
            ('konyok', elbow, 5)]


def silhouette():
    return shapely.union_all([s for _, s, _ in layers()])


# --- Az ikon jele: C, katona, S -----------------------------------------------------------------------------------------------------

SLANT = 14                    # a betűk dőlése: ugyanannyi, amennyit a katona előredől
LETTER, TOP = 1.28, 51        # a betűk nagyítása a feliratéhoz képest, és hogy hol van a tetejük (a fehér sáv közepére esnek)
GAP_C, GAP_S = 14, 12         # ekkora hely marad a katona és a betűk közt; a C-nél több, mert az árnyéka is a résbe esik
CENTER = (6.3, 97)            # ez kerül az ikon közepére


def letters():
    """A CS2 HUN felirat C és S betűje megdöntve, a katonától pontosan a megadott távolságra; ugyanabban az egységben."""
    from tulipan import CAP, _c, _s
    k = math.tan(math.radians(SLANT))
    soldier = silhouette()
    out = {}
    for name, make, side, gap in (('C', _c, -1, GAP_C), ('S', _s, 1, GAP_S)):
        shape = Polygon([(LETTER * (x + (CAP - y) * k), TOP + LETTER * y) for x, y in make()[0][0]])
        near, far = 0, 400
        for _ in range(40):  # felezéssel: a legkisebb eltolás, aminél már megvan a rés
            middle = (near + far) / 2
            if move(shape, side * middle, 0).distance(soldier) < gap:
                near = middle
            else:
                far = middle
        out[name] = move(shape, side * far, 0)
    return out


def loops(shape):
    """Körvonalak a 3D-s testekhez: részenként a külső, aztán a lyukak."""
    return [[list(r.coords)[:-1] for r in (p.exterior, *p.interiors)] for p in getattr(shape, 'geoms', [shape]) if p.area > .5]
