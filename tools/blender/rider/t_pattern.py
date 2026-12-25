import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B
B.clear(); B.setup_render((800, 1000), samples=16)
cols = [(.5,.12,.1),(.1,.35,.5),(.45,.4,.1),(.2,.45,.2),(.4,.2,.5),(.5,.3,.15),(.3,.3,.3)]
for name in ("jersey", "pants"):
    d = np.load(L.WORK + f"/{name}_pattern.npz")
    o = B.mesh_obj(name, d["v"], d["f"], None)
    for c in cols: o.data.materials.append(B.flat_mat("c", c))
    o.data.polygons.foreach_set("material_index", (d["isl"] % len(cols)).astype(np.int32))
d = np.load(L.WORK + "/padbody.npz")
B.mesh_obj("body", d["v"], d["f"], B.flat_mat("s", (0.55, 0.38, 0.3)))
ps = []
for i, (p, l, fov) in enumerate([((0, 1.1, 4.5), (0, 0.85, 0), 22), ((0, 1.1, -4.5), (0, 0.85, 0), 22), ((4.5, 1.1, -0.6), (0, 0.85, 0), 22)]):
    ps.append(L.OUT + f"/_g{i}.png"); B.shot(ps[-1], p, l, fov)
B.montage(ps, L.OUT + "/pattern.png")
