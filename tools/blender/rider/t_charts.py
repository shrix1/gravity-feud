import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
import blib as B
import s07_uv as S
for name in (L.argv() or ["helmet", "visor", "pads"]):
    d = np.load(L.WORK + f"/lp_{name}.npz"); v, f = d["v"], d["f"]
    B.clear(); ob = B.mesh_obj(name, v, f)
    lab = S.unwrap(ob, name, v, f)
    uv = S.loops_uv(ob.data).reshape(-1, 3, 2)
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1)
    u, c = np.unique(e, axis=0, return_counts=True)
    ar = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1) / 2
    print(name, "faces", len(f), "nonmanifold", (c > 2).sum(), "border", (c == 1).sum(), "degenerate", (ar < 1e-10).sum())
    for k in range(lab.max() + 1):
        m = lab == k
        ff = f[m]
        ee = np.sort(np.concatenate([ff[:, [0, 1]], ff[:, [1, 2]], ff[:, [2, 0]]]), 1)
        uu, cc = np.unique(ee, axis=0, return_counts=True)
        chi = len(np.unique(ff)) - len(uu) + len(ff)
        e1, e2 = uv[m][:, 1] - uv[m][:, 0], uv[m][:, 2] - uv[m][:, 0]
        a2 = 0.5 * (e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0])
        r = np.abs(a2) / np.maximum(ar[m], 1e-12); r /= max(np.abs(a2).sum() / ar[m].sum(), 1e-12)
        print("  chart", k, "faces", m.sum(), "chi", chi, "area cm2", (ar[m].sum() * 1e4).round(1), "centre", v[ff].mean((0, 1)).round(3), "ratio", np.percentile(r, [5, 50, 95]).round(2), "flips", min((a2 < 0).sum(), (a2 > 0).sum()))
