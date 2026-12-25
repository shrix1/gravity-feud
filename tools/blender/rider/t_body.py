"""Preview: bare body in the MakeHuman pose with joints."""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L, blib as B
B.clear()
d = np.load(L.WORK + "/body.npz")
names = list(d["names"])
B.setup_render((700, 900))
m = B.flat_mat("s", (0.55, 0.38, 0.3))
m2 = B.flat_mat("t", (0.1, 0.3, 0.6))
f = d["f"][d["g"] == names.index("body")]
v, f, _ = L.compact(d["v"], f)
B.mesh_obj("body", v, f, m)
f = d["f"][d["g"] == names.index("helper-tights")]
v, f, _ = L.compact(d["v"], f)
B.mesh_obj("tights", v + np.array([1.3, 0, 0]), f, m2)
ps = []
for i, (p, l) in enumerate([((0.6, 1.2, 4.5), (0.6, 0.95, 0)), ((0.6, 1.2, -4.5), (0.6, 0.95, 0)), ((-4.5, 1.2, 0.5), (0, 0.95, 0))]):
    ps.append(L.OUT + f"/_b{i}.png")
    B.shot(ps[-1], p, l, 32)
B.montage(ps, L.OUT + "/body.png")
