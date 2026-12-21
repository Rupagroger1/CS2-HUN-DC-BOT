"""Villanógránát 3D-ben, saját modell: lyuggatott acélcső hatszögletű végekkel, biztosítókarral és gyűrűvel.

A zászlós ikon animációjában ez repül be (scripts/render-zaszlos-ikon.py). A hossza kb. 1 egység, a tengelye z.
"""
import math

import bpy

from blender3d import add, lathe, material
from dombormu import metal


def _part(name, mesh, parent):
    obj = add(name, mesh)
    obj.parent = parent
    return obj


def _drill(tube, radius, rows, holes, size):
    """Lyuksorok a csövön, soronként fél osztással eltolva."""
    cutters = []
    for r, z in enumerate(rows):
        for i in range(holes):
            a = 2 * math.pi * (i + .5 * (r % 2)) / holes
            bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=size, depth=.16, location=(radius * math.cos(a), radius * math.sin(a), z),
                                                rotation=(0, math.pi / 2, a))
            cutters.append(bpy.context.object)
    bpy.ops.object.select_all(action='DESELECT')
    for c in cutters:
        c.select_set(True)
    bpy.context.view_layer.objects.active = cutters[0]
    bpy.ops.object.join()
    cutter = bpy.context.object
    cutter.hide_render = True
    cut = tube.modifiers.new('lyukak', 'BOOLEAN')
    cut.object, cut.operation, cut.solver = cutter, 'DIFFERENCE', 'EXACT'
    cutter.parent = tube.parent


def grenade():
    """Vissza: az üres test, amihez minden rész tartozik; ezt kell mozgatni."""
    root = add('villanogranat', None)
    body = metal('cso', (.115, .135, .10), .42, .35, .15, spread=.05)
    dark = metal('mag', (.02, .022, .024), .5, .6)
    steel = metal('veg', (.13, .135, .145), .36, .9, spread=.04)
    band = material('gyuru', (.55, .012, .02), .3, .4)

    tube = _part('cso', lathe('cso', [(.118, -.30, 0), (.150, -.30, 0), (.150, .24, 0), (.118, .24, 0), (.118, -.30, 0)], 0, [body], segments=96), root)
    _drill(tube, .15, (-.20, -.075, .05, .165), 8, .036)
    _part('mag', lathe('mag', [(0, -.3, 0), (.098, -.3, 0), (.098, .24, 0), (0, .24, 0)], 0, [dark], segments=48), root)
    for z0, z1 in ((-.40, -.29), (.23, .33)):  # hatszögletű végek letört éllel
        cap = [(0, z0, 0), (.150, z0, 0), (.176, z0 + .022, 0), (.176, z1 - .022, 0), (.150, z1, 0), (0, z1, 0)]
        _part('veg', lathe('veg', cap, 0, [steel], segments=6), root)
    _part('csik', lathe('csik', [(.149, -.285, 0), (.154, -.283, 0), (.154, -.252, 0), (.149, -.25, 0)], 0, [band], segments=96), root)
    _part('nyak', lathe('nyak', [(0, .32, 0), (.085, .32, 0), (.085, .40, 0), (.062, .42, 0), (.062, .47, 0), (.045, .49, 0), (0, .49, 0)], 0, [steel],
                        segments=40), root)

    # biztosítókar: hajlított lemez a nyaktól végig a cső mellett
    path = [(-.05, .495), (.07, .495), (.135, .47), (.190, .40), (.205, .30), (.205, -.10), (.215, -.20), (.245, -.26)]
    verts, faces, w, t = [], [], .042, .012
    for i, (x, z) in enumerate(path):
        (x0, z0), (x1, z1) = path[max(0, i - 1)], path[min(len(path) - 1, i + 1)]
        k = t / math.hypot(x1 - x0, z1 - z0)
        nx, nz = (z0 - z1) * -k, (x0 - x1) * k
        verts += [(x, -w, z), (x, w, z), (x + nx, w, z + nz), (x + nx, -w, z + nz)]
    for i in range(len(path) - 1):
        faces += [(4 * i + j, 4 * i + (j + 1) % 4, 4 * i + 4 + (j + 1) % 4, 4 * i + 4 + j) for j in range(4)]
    faces += [(0, 1, 2, 3), tuple(4 * (len(path) - 1) + j for j in (3, 2, 1, 0))]
    mesh = bpy.data.meshes.new('kar')
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(steel)
    lever = _part('kar', mesh, root)
    round_edges = lever.modifiers.new('el', 'BEVEL')
    round_edges.width, round_edges.segments = .004, 2
    bpy.ops.mesh.primitive_torus_add(major_radius=.075, minor_radius=.009, major_segments=48, minor_segments=12, location=(-.135, 0, .43),
                                     rotation=(math.pi / 2, 0, 0))
    ring = bpy.context.object
    ring.data.materials.append(steel)
    for p in ring.data.polygons:
        p.use_smooth = True
    ring.parent = root
    return root
