"""Preview: bare body in the test poses."""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B, rig as RG
a = L.argv()
which = a[0].split(",") if a else ["attack"]
views = a[1].split(",") if len(a) > 1 else ["back", "side", "front"]
r = RG.Rig.load()
d = np.load(L.WORK + "/rest.npz"); names = list(d["names"])
f = d["f"][d["g"] == names.index("body")]
v, f, idx = L.compact(d["v"], f); W = d["W"][idx]
PO = RG.poses(r)
for w in which:
    B.clear(); B.setup_render((600, 600), samples=16)
    m = B.flat_mat("s", (0.55, 0.38, 0.3))
    A, t = r.skin(*PO[w])
    B.mesh_obj("body", RG.dqs(v, W, A, t), f, m)
    B.proxy_bike()
    ps = []
    for vn in views:
        ps.append(L.OUT + f"/_p_{w}_{vn}.png"); B.shot(ps[-1], *B.VIEWS[vn])
    B.montage(ps, L.OUT + f"/pose_{w}.png")
    R, P = PO[w]
    for s in "lr":
        def ang(a, b, c):
            u, z = L.unit(P[L.BI[a]] - P[L.BI[b]]), L.unit(P[L.BI[c]] - P[L.BI[b]])
            return np.degrees(np.arccos(np.clip(u @ z, -1, 1)))
        hf = np.degrees(np.arccos(np.clip(R[L.BI["hand_"+s]][:, 1] @ R[L.BI["forearm_"+s]][:, 1], -1, 1)))
        tz = R[L.BI["forearm_"+s]].T @ R[L.BI["hand_"+s]] @ (r.R[L.BI["forearm_"+s]].T @ r.R[L.BI["hand_"+s]]).T
        print(w, s, "elbow flex", (180 - ang("upperarm_"+s, "forearm_"+s, "hand_"+s)).round(), "knee flex", (180 - ang("thigh_"+s, "shin_"+s, "foot_"+s)).round(),
              "wrist bend", hf.round(), "wrist twist", np.degrees(np.arctan2(tz[0, 2], tz[2, 2])).round())
imgs = [L.OUT + f"/pose_{w}.png" for w in which]
if len(imgs) > 1:
    B.montage(imgs, L.OUT + "/poses.png", 1)
