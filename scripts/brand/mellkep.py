"""A bot profilképének jele: ugyanaz a katona, mint a szerverikonon, közelről (mellkép), kör alakú vágásra rajzolva.

Saját rajz (2026-12-22). A bot a csapat rádiósa: fejhallgató mikrofonnal, a szemüvege világít. Egység: a kép 512
képpontja (x jobbra, y lefelé); a Discord a képből a beírt kört mutatja, a jobb alsó sarkában az állapotjelző ponttal.
"""
import shapely
import shapely.affinity
from shapely.geometry import LineString, Point

from katona import box, curve, limb, move, soften, tilt
from tulipan import CENTER_Y, MARK

HEAD = (150, 112, 1.50)     # a fej rajzának helye és nagyítása
NECK = (210, 285)           # e körül billen a fej
PATCH = (142, 352, .30)     # a vállon lévő tulipán közepe és nagyítása


def _head(shape):
    x, y, k = HEAD
    return move(shapely.affinity.scale(shape, k, k, origin=(0, 0)), x, y)


def _line(points, width):
    return LineString([p[:2] for p in points]).buffer(width / 2, 12)


def layers():
    """[(név, alakzat, magasság)], hátulról előre."""
    torso = curve([(206, 262, 1), (160, 276), (112, 292), (78, 330), (60, 392), (48, 460), (38, 580, 1), (252, 580, 1), (250, 470), (258, 410), (262, 350), (252, 300, 1)])
    antenna = shapely.union_all([_line([(84, 330), (70, 176)], 6), box(76, 296, 100, 360, 5)])
    neck = curve([(176, 236, 1), (168, 268), (150, 290, 1), (262, 300, 1), (256, 262, 1), (250, 236, 1)])
    face = _head(curve([(24, 52, 1), (44, 38, 1), (89, 38, 1), (91, 64), (97.5, 74), (92, 79.5), (93.5, 88), (89, 99), (74, 105), (50, 104), (26, 96, 1)]))
    shell = _head(curve([(91, 45.5, 1), (87, 28), (70, 9), (44, 1), (18, 8), (3, 28), (-1, 50), (2, 70, 1), (20, 73, 1), (24, 56), (42, 46), (66, 44)]))
    shroud = _head(tilt(box(80, 14, 93, 34, 2.4), -14, (86, 24)))
    rail = _head(curve([(13, 45, 1), (22, 36), (40, 30.5), (64, 29, 1), (65, 36, 1), (42, 38), (26, 44), (17, 52, 1)]))
    frame = _head(curve([(50, 47, 1), (94, 46, 1), (98.5, 57), (94, 71), (80, 74), (62, 70), (50, 60, 1)]))
    cup = _head(tilt(box(18, 46, 48, 86, 12), -6, (33, 66)))
    boom = _head(shapely.union_all([_line([(40, 84), (52, 94), (68, 98), (80, 96)], 4.4), tilt(box(74, 90, 92, 100.5, 4.6), -8, (83, 95))]))

    stock = curve([(170, 247, 1), (163, 301, 1), (176, 306, 1), (250, 284, 1), (254, 243, 1), (222, 243)])
    receiver = curve([(246, 242, 1), (354, 240, 1), (354, 283, 1), (246, 285, 1)])
    cover = curve([(250, 246, 1), (253, 236), (262, 232.5), (334, 231.5), (341, 236, 1), (341, 249, 1), (250, 251, 1)])
    sight = curve([(332, 240, 1), (338, 224, 1), (356, 224, 1), (364, 240, 1)])
    guard = curve([(352, 249, 1), (412, 250, 1), (423, 255), (423, 277), (412, 282, 1), (352, 285, 1)])
    gas = box(354, 234, 424, 248, 3)
    barrel = shapely.union_all([box(418, 257, 474, 270, 1), box(424, 236, 436, 274, 2)])
    post = curve([(442, 260, 1), (447, 224, 1), (462, 224, 1), (468, 260, 1), (468, 272, 1), (442, 272, 1)])
    brake = curve([(468, 252, 1), (486, 252, 1), (491, 275, 1), (468, 275, 1)])
    mag = curve([(292, 280, 1), (338, 280, 1), (344, 316), (368, 356, 1), (332, 380, 1), (302, 332)])
    grip = curve([(254, 283, 1), (282, 283, 1), (274, 332, 1), (243, 327, 1)])
    guard_ring = shapely.difference(curve([(276, 281, 1), (302, 281, 1), (298, 304), (278, 306, 1)]), curve([(282, 284, 1), (295, 284, 1), (292.5, 298), (281, 299.5, 1)]))

    far_arm = soften(limb((236, 344, 34), (302, 404, 24), (380, 306, 17)), 3)
    far_hand = curve([(360, 276, 1), (416, 276, 1), (421, 288), (412, 300), (398, 312), (378, 324), (360, 312), (354, 294)])
    near_arm = curve([(186, 312), (160, 298), (128, 302), (102, 326), (94, 362), (102, 402), (114, 440), (130, 466), (156, 472), (180, 456), (192, 424), (198, 384),
                      (198, 342)])
    forearm = soften(limb((156, 440, 31), (240, 336, 22)), 2)
    cuff = tilt(box(210, 318, 236, 366, 6), 44, (223, 342))
    near_hand = curve([(236, 306), (250, 294), (272, 291), (284, 299), (283, 318), (272, 334), (252, 345), (234, 344), (226, 326)])
    elbow = tilt(box(122, 402, 180, 466, 19), 24, (152, 434))
    vest = curve([(130, 300, 1), (100, 326), (82, 384), (70, 456), (62, 580, 1), (256, 580, 1), (252, 470), (258, 410), (256, 330, 1), (214, 286, 1)])
    strap = curve([(172, 280, 1), (214, 286, 1), (232, 352), (236, 420, 1), (200, 420, 1), (192, 350)])
    pouches = [box(190, 424, 226, 580, 5), box(230, 430, 262, 580, 5)]
    return [('antenna', antenna, 0), ('hatso kar', far_arm, .2), ('torzs', torso, 1), ('nyak', neck, 1.2), ('arc', face, 1.4), ('melleny', vest, 1.7), ('heveder', strap, 2.2),
            *[('tarzseb', p, 3) for p in pouches],
            ('mikrofon', boom, 3), ('keret', frame, 2.4), ('sisak', shell, 3), ('sin', rail, 4.3), ('rogzito', shroud, 4), ('fulhallgato', cup, 5),
            ('tar', mag, 2), ('markolat', grip, 2), ('sator', guard_ring, 2), ('cso', barrel, 2), ('gazcso', gas, 3), ('celgomb', post, 3), ('csoszajfek', brake, 3),
            ('tus', stock, 3), ('tok', receiver, 3), ('fedel', cover, 4), ('nezoke', sight, 4), ('eloagy', guard, 4), ('elso kez', far_hand, 5),
            ('kar', near_arm, 4.6), ('alkar', forearm, 5.2), ('konyok', elbow, 6), ('mandzsetta', cuff, 5.6), ('hatso kez', near_hand, 6)]


def details():
    """Apró részletek a rétegeken; a körvonalon nem változtatnak."""
    out = []
    add = lambda name, shape, level: out.append((name, shape, level))
    for i in range(6):                                                              # a tokfedél bordái
        add('borda', box(263 + i * 12, 233.5, 268 + i * 12, 246, 1.6), 4.4)
    for i in range(3):                                                              # az előagy vájatai
        add('borda', box(360, 254.5 + i * 7, 414, 258.5 + i * 7, 1.8), 4.4)
    for i in range(4):                                                              # a tár bordái
        x, y = 303 + i * 4.4 + i * i * 1.6, 300 + i * 17
        add('borda', tilt(box(x, y, x + 33, y + 5, 2), -10 - 8 * i, (x + 16, y)), 2.5)
    add('zar', box(296, 253, 338, 262, 2), 3.5)
    add('kar', tilt(box(300, 267, 346, 272, 2), 4, (300, 270)), 3.5)                # tűzváltó
    add('tus', curve([(177, 254, 1), (171.5, 297, 1), (243, 277, 1), (246, 251, 1)]), 3.5)
    ring = lambda s, w: shapely.difference(s, s.buffer(-w))
    cup = _head(tilt(box(18, 46, 48, 86, 12), -6, (33, 66)))
    add('perem', ring(cup.buffer(-7), 3), 5.9)
    add('gomb', _head(Point(33, 66).buffer(4.6)), 5.9)
    for x, y in ((12, 60), (56, 40), (30, 22)):                                      # csavarok a sisakon
        add('csavar', _head(Point(x, y).buffer(1.9)), 4.2)
    for i in range(4):                                                              # ujjak az előagyon
        x = 360 + i * 14
        add('ujj', tilt(box(x, 272, x + 12.6, 301 - i * 2.5, 5.4), 9, (x + 6, 288)), 5.6)
    for i in range(3):                                                              # ujjak a markolaton
        add('ujj', tilt(box(247 - i * 3.5, 296 + i * 14, 288 - i * 5, 308.4 + i * 14, 5.4), -8, (264, 304)), 6.6)
    add('parna', tilt(box(134, 415, 168, 453, 11), 24, (152, 434)), 6.7)              # könyökvédő
    fold = lambda *p: curve([(*p[0], 1), *p[1:-1], (*p[-1], 1)])
    for shape in (fold((104, 372), (128, 384), (160, 386), (190, 378), (160, 391), (126, 390)),   # ráncok az ujján
                  fold((112, 392), (128, 400), (150, 401), (126, 405)),
                  fold((104, 332), (112, 350), (113, 372), (107, 352))):
        add('redo', shape, 5.5)
    for shape in (fold((196, 420), (208, 404), (214, 384), (213, 408)), fold((186, 438), (200, 428), (212, 412), (204, 434))):
        add('redo', shape, 6.0)
    for i in range(3):                                                              # MOLLE-sorok a mellény hátán
        add('sor', box(72 - i * 2, 446 + i * 24, 186, 455 + i * 24, 2.5), 2.5)
    for i in range(3):                                                              # MOLLE-sorok a hevederen
        add('sor', tilt(box(196 + i * 6, 316 + i * 26, 228 + i * 5, 322 + i * 26, 2), 4, (210, 330)), 3.0)
    add('fedel', box(188, 424, 228, 448, 5), 3.8)
    add('fedel', box(228, 430, 262, 452, 5), 3.8)
    return out


def lens():
    """A szemüveg világító lencséje."""
    return _head(curve([(56, 50.5, 1), (91.5, 49.8, 1), (94.4, 57.5), (90.6, 67.4), (79.6, 70), (65, 66.4), (56, 58.6, 1)]))


def patch():
    """A tulipán a vállon."""
    x, y, k = PATCH
    return {name: [[(x + px * k, y + (py - CENTER_Y) * k) for px, py in loop] for loop in loops] for name, loops in MARK.items()}
