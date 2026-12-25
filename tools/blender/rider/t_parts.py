"""Preview gloves and shoes. args: hp|lp"""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B, rig as RG
a = L.argv(); kind = a[0] if a else "hp"
B.clear(); B.setup_render((700, 700), samples=32, ground=False)
g = B.flat_mat("g", (0.16, 0.17, 0.19), 0.7); s = B.flat_mat("s", (0.3, 0.3, 0.32), 0.7)
for k, m in (("gloves_l", g), ("shoes_l", s), ("sock_l", g)):
    d = np.load(L.WORK + f"/{kind}_{k}.npz")
    o = B.mesh_obj(k, d["v"], d["f"], m)
    if kind == "hp": o.data.normals_split_custom_set_from_vertices(L.g2b(d["n"]).tolist())
    if "pid" in d.files and kind == "hp":
        cols = [(.3,.3,.32),(.6,.55,.45),(.7,.7,.7),(.6,.15,.05),(.05,.05,.05),(.1,.12,.16)]
        o.data.materials.clear()
        for c in cols: o.data.materials.append(B.flat_mat("c", c, 0.7))
        o.data.polygons.foreach_set("material_index", d["pid"][d["f"]].max(1).astype(np.int32))
r = RG.Rig.load(); c = r.hold_P[0]; H = r.hold_R[0]
B.tube(c - H[:, 0] * .11, c + H[:, 0] * .11, 0.016, B.flat_mat("b", (0.05, 0.05, 0.05), 0.4), 32)
V = [(c + L.unit(H[:, 1] + H[:, 2]*.3) * 0.62, c, 20), (c + L.unit(-H[:, 1]) * 0.62, c, 20), (c + L.unit(H[:, 1]*.5 - H[:, 2] + H[:,0]*.6) * 0.62, c, 20)]
f = np.array([0.195, 0.06, 0.09])
V += [(f + np.array([0.8, 0.35, 0.5]), f, 21), (f + np.array([0.5, 0.35, -0.85]), f, 21), (f + np.array([-0.3, 1.0, 0.25]), f, 21), (f + np.array([0.3, -0.9, 0.35]), f, 21)]
ps = []
for i, (p, l, fov) in enumerate(V):
    ps.append(L.OUT + f"/_q{i}.png"); B.shot(ps[-1], p, l, fov)
B.montage(ps, L.OUT + f"/parts_{kind}.png", 4)
