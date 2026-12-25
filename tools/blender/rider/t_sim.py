"""Preview simulated garments in the attack pose. args: garments views"""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B, rig as RG
a = L.argv()
gs = a[0].split(",")
out = a[3] if len(a) > 3 else "sim"
views = a[1].split(",") if len(a) > 1 else ["back", "side", "front"]
B.clear(); B.setup_render((800, 800), samples=32)
cols = dict(jersey=(0.36, 0.10, 0.07), pants=(0.10, 0.12, 0.16))
for g in gs:
    d = np.load(L.WORK + f"/{g}_sim.npz")
    o = B.mesh_obj(g, d["v"], d["f"], B.flat_mat(g, cols[g.split('_')[0]], 0.8))
    pass
for g in gs:                                              # where is the cloth over-stretched?
    d = np.load(L.WORK + f"/{g}_sim.npz")
    e = L.edges_of(d["f"])
    q = np.linalg.norm(d["v"][e[:, 0]] - d["v"][e[:, 1]], axis=1) / np.maximum(np.linalg.norm(d["rest"][e[:, 0]] - d["rest"][e[:, 1]], axis=1), 1e-5)
    b = d["body"][e[q > 1.35].ravel()]
    print(g, "stretched edges", (q > 1.35).sum(), "of", len(q))
    if len(b):
        h, ed = np.histogramdd(np.abs(b) * [1, 1, 0] + b * [0, 0, 1], bins=(6, 8, 4))
        for i in np.argsort(-h.ravel())[:6]:
            j = np.unravel_index(i, h.shape); print("   n", int(h[j]), "near |x|,y,z", [round(float((ed[k][j[k]] + ed[k][j[k] + 1]) / 2), 2) for k in range(3)])
d = np.load(L.WORK + "/padbody.npz"); r = RG.Rig.load()
A, t = r.skin(*RG.poses(r)["drape"])
f = d["f"]; keep = d["v"][f].mean(1)
vis = (keep[:, 1] > 1.56) | (keep[:, 1] < 0.10) | (np.abs(keep[:, 0]) > 0.585)
B.mesh_obj("body", RG.dqs(d["v"], d["W"], A, t), f[vis], B.flat_mat("s", (0.55, 0.38, 0.3)))
B.proxy_bike()
V = dict(B.VIEWS)
V["backc"] = ((0.0, 1.75, -2.4), (0, 1.12, -0.1), 32)
V["legs"] = ((1.6, 0.9, -1.9), (0, 0.72, -0.2), 28)
V["arm"] = ((1.7, 1.6, -0.9), (0.25, 1.25, 0.0), 28)
V['bq'] = ((-1.35, 1.75, -2.0), (0, 1.05, -0.12), 32)
ps = []
for vn in views:
    ps.append(L.OUT + f"/_s_{out}_{vn}.png"); B.shot(ps[-1], *V[vn])
B.montage(ps, L.OUT + f"/{out}.png", int(a[2]) if len(a) > 2 else None)
