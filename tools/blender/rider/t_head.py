import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
d = np.load(L.WORK + "/rest.npz"); names = list(d["names"])
v, f, i = L.compact(d["v"], d["f"][d["g"] == names.index("body")])
h = v[(v[:, 1] > 1.56)]
for y in np.arange(1.56, 1.82, 0.02):
    s = h[np.abs(h[:, 1] - y) < 0.01]
    if len(s): print(round(y, 2), "x", s[:, 0].max().round(3), "z", s[:, 2].min().round(3), s[:, 2].max().round(3))
