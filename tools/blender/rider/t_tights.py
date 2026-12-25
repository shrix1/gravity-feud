import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B
d = np.load(L.WORK + "/rest.npz"); names = list(d["names"])
b = np.load(L.WORK + "/body.npz")
f = d["f"][d["g"] == names.index("helper-tights")]
v, f, idx = L.compact(d["v"], f); W = d["W"][idx]
print("tights W sum", b["W"][idx].sum(1).min(), W.sum(1).min(), "v", len(v), "boundary", len(L.boundary_edges(f)))
B.clear(); B.setup_render((900, 1100), samples=16)
m = B.flat_mat("s", (0.4, 0.5, 0.6)); k = B.flat_mat("k", (0.0, 0.0, 0.0))
o = B.mesh_obj("t", v, f, m); o.data.materials.append(k)
w = o.modifiers.new("w", "WIREFRAME"); w.thickness = 0.0022; w.use_replace = False; w.material_offset = 1
ps = []
for i, (p, l, fov) in enumerate([((0, 1.2, 4.5), (0, 1.15, 0), 14), ((0, 1.2, -4.5), (0, 1.15, 0), 14), ((4.5, 1.2, 0.0), (0, 1.15, 0), 14)]):
    ps.append(L.OUT + f"/_t{i}.png"); B.shot(ps[-1], p, l, fov)
B.montage(ps, L.OUT + "/tights.png")
