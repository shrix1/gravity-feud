import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L, topo
d = np.load(L.WORK + "/rest.npz"); names = list(d["names"])
f = d["f"][d["g"] == names.index("helper-tights")]
v, f, idx = L.compact(d["v"], f)
t = topo.Topo(v, f)
val = np.array([len(t.ve[i]) for i in range(len(v))])
print("tris", (f[:, 2] == f[:, 3]).sum(), "poles", (val != 4).sum())
for l in t.boundary_loops():
    p = v[l]; print("BOUND", len(l), p.mean(0).round(3), "y", p[:, 1].min().round(3), p[:, 1].max().round(3))
rs = t.rings()
for r in rs:
    p = v[r]; c = p.mean(0)
    if c[0] < -0.02: continue
    n = np.linalg.svd(p - c)[2][2]
    per = np.linalg.norm(p - np.roll(p, 1, 0), axis=1).sum()
    print(len(r), "c", c.round(3), "n", n.round(2), "per", per.round(2), "y", p[:, 1].min().round(3), p[:, 1].max().round(3), "x", p[:,0].min().round(3), p[:,0].max().round(3))
