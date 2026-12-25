"""Preview the helmet. args: hp|lp [views]"""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B, helmet_sdf as H
a = L.argv(); kind = a[0] if a else "hp"
B.clear(); B.setup_render((760, 760), samples=48, ground=False)
M = {"helmet": B.flat_mat("h", (0.62, 0.10, 0.03), 0.28, **{"Coat Weight": 0.6, "Coat Roughness": 0.08}), "visor": B.flat_mat("v", (0.03, 0.03, 0.035), 0.35),
     "goggle_lens": B.flat_mat("l", (0.9, 0.35, 0.08), 0.06, 1.0), "goggle_frame": B.flat_mat("f", (0.8, 0.8, 0.78), 0.4),
     "strap": B.flat_mat("s", (0.08, 0.10, 0.14), 0.85), "pads": B.flat_mat("p", (0.02, 0.02, 0.022), 0.95)}
for k in H.PARTS:
    p = L.WORK + f"/{kind}_{k}.npz"
    if not os.path.exists(p): continue
    d = np.load(p)
    o = B.mesh_obj(k, d["v"], d["f"], M[k])
    if kind == "hp":
        o.data.normals_split_custom_set_from_vertices(L.g2b(d["n"]).tolist())
c = np.array([0, 1.715, 0.07])
V = [((-0.55, 1.90, -1.15), c, 21), ((0, 1.95, -1.25), c, 21), ((1.25, 1.78, 0.10), c + [0, 0, .03], 21), ((0.75, 1.78, 1.05), c + [0, 0, .03], 21), ((0.0, 1.66, 1.3), c, 21), ((0.5, 1.25, -0.9), c, 21)]
ps = []
for i, (p, l, fov) in enumerate(V):
    ps.append(L.OUT + f"/_h{i}.png"); B.shot(ps[-1], p, l, fov)
B.montage(ps, L.OUT + f"/helmet_{kind}.png", 3)
