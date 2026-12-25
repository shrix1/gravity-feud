"""Stage 7: one atlas for everything. Unwraps the light rigid parts, sets the texel density per part, packs all islands.
The back panel of the jersey keeps its upright rotation and its undistorted metric UVs for the number print."""
import heapq
import json
import os
import sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import bmesh
import helmet_sdf as H
import lib as L
import blib as B

# part: (material, relative texel density)
RIGID = {"helmet": ("helmet", 1.50), "visor": ("visor", 1.25), "goggle_lens": ("goggle_lens", 0.80), "goggle_frame": ("goggle_frame", 1.25),
         "strap": ("goggle_frame", 1.35), "pads": ("pads", 0.55), "gloves_l": ("gloves", 1.05), "gloves_r": ("gloves", 1.05),
         "shoes_l": ("shoes", 0.95), "shoes_r": ("shoes", 0.95), "skin": ("skin", 0.45), "sock_l": ("pads", 0.35), "sock_r": ("pads", 0.35)}
DENS = {"jersey": 1.0, "pants": 0.93}
MARGIN = 5 / 2048


def clusters(v, f, k, spread=0.6, it=7, fixed=None):
    """Compact charts of similar normals (Lloyd iterations on face proxies)."""
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    area = np.linalg.norm(n, axis=1) / 2 + 1e-12
    n = L.unit(n)
    c = v[f].mean(1)
    ed = {}
    for i, t in enumerate(f.tolist()):
        for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            ed.setdefault((min(a, b), max(a, b)), []).append(i)
    nb = [[] for _ in f]
    for q in ed.values():
        if len(q) == 2 and (fixed is None or fixed[q[0]] == fixed[q[1]]):
            nb[q[0]].append(q[1]); nb[q[1]].append(q[0])
    # connected pieces each get at least one seed
    comp = -np.ones(len(f), int)
    nc = 0
    for i in range(len(f)):
        if comp[i] < 0:
            st = [i]; comp[i] = nc
            while st:
                j = st.pop()
                for m in nb[j]:
                    if comp[m] < 0:
                        comp[m] = nc; st.append(m)
            nc += 1
    seeds = [int(np.where(comp == j)[0][np.argmax(area[comp == j])]) for j in range(nc)]
    size = np.linalg.norm(c.max(0) - c.min(0))
    lab = None
    for r in range(it + max(0, k - len(seeds))):
        N_, C_ = n[seeds], c[seeds]
        if lab is not None:
            for j in range(len(seeds)):
                m = lab == j
                if m.any():
                    N_[j] = L.unit((n[m] * area[m, None]).sum(0)); C_[j] = (c[m] * area[m, None]).sum(0) / area[m].sum()
        lab = -np.ones(len(f), int)
        err = np.zeros(len(f))
        h = [(0.0, s_, j) for j, s_ in enumerate(seeds)]
        heapq.heapify(h)
        while h:
            e, i, j = heapq.heappop(h)
            if lab[i] >= 0:
                continue
            lab[i], err[i] = j, e
            for m in nb[i]:
                if lab[m] < 0:
                    heapq.heappush(h, ((1 - n[m] @ N_[j]) + spread * np.linalg.norm(c[m] - C_[j]) / size, m, j))
        # reseed at the best face of every chart, add a chart at the worst spot while below k
        new = []
        for j in range(len(seeds)):
            m = np.where(lab == j)[0]
            new.append(int(m[np.argmin(err[m])]) if len(m) else seeds[j])
        if len(new) < k and r < it + k:
            new.append(int(np.argmax(err * np.sqrt(area))))
            if len(set(new)) < len(new):
                new = new[:-1]
        seeds = new
    return np.unique(lab, return_inverse=True)[1]


def helmet_groups(v, f):
    """Hand-planned shell charts: chin bar, lower band round the back, crown left/right/spine, and the hidden insides."""
    c = v[f].mean(1)
    x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]
    S = H.base(x, y, z)
    g = np.zeros(len(f), int)
    g[(y > 1.7355)] = np.where(c[y > 1.7355][:, 0] > 0, 1, 2)
    hw = H.interp(np.clip(z, -0.10, 0.19), [-0.10, 0.0, 0.19], [0.034, 0.021, 0.015])
    g[(y > 1.7355) & (x < hw + 0.001)] = 3
    g[(y < 1.7355) & (z > 0.090)] = 4
    g[(S < -0.0190) & (H.bottom(x, y, z) > -0.060) & (y < 1.660)] = 5
    g[(S < -0.0050) & (H.port(x, y, z) < 0.0040) & (z > 0.05)] = 6
    return g


def components(f, lab):
    """Split labels into edge-connected pieces."""
    ed = {}
    for i, t in enumerate(f.tolist()):
        for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            ed.setdefault((min(a, b), max(a, b)), []).append(i)
    par = list(range(len(f)))

    def find(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i
    for q in ed.values():
        for j in q[1:]:
            if lab[q[0]] == lab[j]:
                par[find(j)] = find(q[0])
    return np.unique([find(i) for i in range(len(f))], return_inverse=True)[1]


def euler(f):
    e = np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0)
    return len(np.unique(f)) - len(e) + len(f)


def make_disks(v, f, lab):
    """Cut every chart that is not a topological disk in half until all are."""
    c = v[f].mean(1)
    lab = components(f, lab)
    for _ in range(9):
        bad = [k for k in range(lab.max() + 1) if (lab == k).sum() > 3 and euler(f[lab == k]) != 1]
        if not bad:
            break
        for k in bad:
            m = np.where(lab == k)[0]
            q = c[m] - c[m].mean(0)
            ax = np.linalg.svd(q, full_matrices=False)[2][0]
            t = q @ ax
            lab[m[t > np.median(t)]] = lab.max() + 1
        lab = components(f, lab)
    return lab


CHARTS = {"visor": 8, "goggle_lens": 1, "goggle_frame": 9, "strap": 6, "pads": 5, "gloves_l": 13, "gloves_r": 13, "shoes_l": 9, "shoes_r": 9}


def unwrap(ob, name, v, f):
    if name == "helmet":
        lab = clusters(v, f, 9, 0.15, 4, fixed=helmet_groups(v, f))
    elif name.startswith(("skin", "sock")):
        lab = None
    else:
        lab = clusters(v, f, CHARTS[name], 0.45 if name.startswith("gloves") else 0.25)
    if lab is not None:
        lab = make_disks(v, f, lab)
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    if lab is None:                                       # vertical cut at the front of the tube
        c = v.mean(0)
        k = np.arctan2(v[:, 0] - c[0], v[:, 2] - c[2])
        cut = np.argsort(np.abs(k))[:0]
        for e in bm.edges:
            a, b = (q.index for q in e.verts)
            if abs(k[a]) < 0.30 and abs(k[b]) < 0.30 and abs(v[a][1] - v[b][1]) > 0.006 and abs(k[a] - k[b]) < 0.12:
                e.seam = True
    else:
        for e in bm.edges:
            q = [w.index for w in e.link_faces]
            e.seam = bool(len(q) == 2 and lab[q[0]] != lab[q[1]])
    bm.to_mesh(me)
    bm.free()
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    me.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="MINIMUM_STRETCH", fill_holes=True, iterations=40, margin=0.002)
    bpy.ops.object.mode_set(mode="OBJECT")
    if lab is not None:                                   # planar fallback where the solver gave up
        uv = loops_uv(me).reshape(-1, 3, 2)
        for k in range(lab.max() + 1):
            m = lab == k
            e1, e2 = uv[m][:, 1] - uv[m][:, 0], uv[m][:, 2] - uv[m][:, 0]
            d = e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]
            P = v[f[m]]
            n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
            if np.abs(d).sum() < 1e-7 or min((d > 0).sum(), (d < 0).sum()) > 0.15 * m.sum():
                nn = L.unit(n.sum(0))
                a = L.unit(np.cross(nn, [0, 0, 1.0] if abs(nn[2]) < 0.9 else [0, 1.0, 0]))
                b = np.cross(nn, a)
                uv[m] = np.stack([P @ a, P @ b], -1)
                print("  planar fallback", name, "chart", k, "faces", m.sum())
        me.uv_layers.active.data.foreach_set("uv", uv.astype(np.float32).ravel())
    return lab


def loops_uv(me):
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers.active.data.foreach_get("uv", uv)
    return uv.reshape(-1, 2).astype(float)


def islands(f, uv):
    """f: (n,k) vertex ids, uv: (n,k,2). Returns island id per face."""
    key, par = {}, list(range(len(f)))

    def find(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i
    r = np.round(uv, 5)
    for i in range(len(f)):
        for k in range(f.shape[1]):
            kk = (int(f[i, k]), r[i, k, 0], r[i, k, 1])
            if kk in key:
                par[find(i)] = find(key[kk])
            else:
                key[kk] = i
    return np.unique([find(i) for i in range(len(f))], return_inverse=True)[1]


def analytic(name, v, f):
    """Metric UVs from the part's own coordinates: lens = arc length x height, tubes = girth x height."""
    if name == "goggle_lens":
        a = np.arctan2(v[:, 0], np.maximum(v[:, 2] - H.LZ, 1e-4)) * H.LR
        q = np.stack([a, v[:, 1]], 1)
        return q[f] * [1, 1]
    c = v.mean(0)
    k = np.arctan2(v[:, 0] - c[0], v[:, 2] - c[2])
    r = np.hypot(v[:, 0] - c[0], v[:, 2] - c[2]).mean()
    kf = k[f]
    kf = kf[:, :1] + np.angle(np.exp(1j * (kf - kf[:, :1])))
    lo = kf.min(1, keepdims=True) < -np.pi + 1e-3        # faces that cross the back seam go to one side
    kf = np.where((kf.max(1, keepdims=True) > np.pi + 1e-6), kf - 2 * np.pi, kf)
    return np.stack([kf * r, v[:, 1][f]], -1)


def main():
    B.clear()
    obs, meta = [], {}
    for name, (mat, dens) in RIGID.items():
        d = np.load(L.WORK + f"/lp_{name}.npz")
        ob = B.mesh_obj(name, d["v"], d["f"])
        f = d["f"]
        if name == "goggle_lens" or name.startswith(("skin", "sock")):
            uv = analytic(name, d["v"], f)
            isl = np.zeros(len(f), int)
            ob.data.uv_layers.new(name="UVMap")
        else:
            unwrap(ob, name, d["v"], f)
            uv = loops_uv(ob.data).reshape(-1, 3, 2)
            isl = islands(f, uv)
        # every island at its true metric scale times the density
        P = d["v"][f]
        for k in range(isl.max() + 1):
            m = isl == k
            a3 = 0.5 * np.linalg.norm(np.cross(P[m][:, 1] - P[m][:, 0], P[m][:, 2] - P[m][:, 0]), axis=1).sum()
            e1, e2 = uv[m][:, 1] - uv[m][:, 0], uv[m][:, 2] - uv[m][:, 0]
            a2 = 0.5 * np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum()
            k_ = 1.0
            if name == "helmet":                          # hidden pockets get few texels
                cc = P[m].mean(1)
                k_ = 0.45 if np.median(H.base(np.abs(cc[:, 0]), cc[:, 1], cc[:, 2])) < -0.0150 else 1.0
            uv[m] *= np.sqrt(a3 / max(a2, 1e-12)) * dens * k_
        ob.data.uv_layers.active.data.foreach_set("uv", uv.astype(np.float32).ravel())
        meta[name] = dict(isl=isl, uv0=uv.copy(), f=f)
        obs.append(ob)
        # stretch check: singular values of the metric map
        T1, T2 = P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]
        u1, u2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        det = u1[:, 0] * u2[:, 1] - u1[:, 1] * u2[:, 0]
        ar = 0.5 * np.linalg.norm(np.cross(T1, T2), axis=1)
        rr = 0.5 * np.abs(det) / dens**2 / np.maximum(ar, 1e-12)
        print(name, "islands", isl.max() + 1, "flipped", int(min((det < 0).sum(), (det > 0).sum())), "area ratio p5/50/95", np.percentile(rr, [5, 50, 95]).round(2), flush=True)
    for name in ("jersey", "pants"):
        g = np.load(L.WORK + f"/{name}_pattern.npz")
        uv = g["cuv"] * DENS[name]
        ob = B.mesh_obj(name, g["cv"], g["cf"], None, uv.reshape(-1, 2))
        isl = g["cisl"]
        c = [g["cv"][g["cf"][isl == k]].reshape(-1, 3).mean(0) for k in range(isl.max() + 1)]
        meta[name] = dict(isl=isl, uv0=uv.copy(), f=g["cf"], centres=c)
        obs.append(ob)
    jc = meta["jersey"]["centres"]
    back = int(np.argmin([x[2] + 9 * (abs(x[0]) > 0.1) + 9 * (x[1] > 1.5) for x in jc]))
    print("back panel island", back, jc[back].round(2))
    # pack in one go
    bpy.ops.object.select_all(action="DESELECT")
    for ob in obs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = obs[-1]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.context.scene.tool_settings.use_uv_select_sync = False
    bpy.ops.uv.select_all(action="SELECT")
    # pin the back panel's rotation
    bpy.ops.object.mode_set(mode="OBJECT")
    J = next(o for o in obs if o.name == "jersey")
    pin = np.repeat(meta["jersey"]["isl"] == back, 4)
    lay = J.data.uv_layers.active
    for i in np.where(pin)[0]:
        lay.data[int(i)].pin_uv = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.pack_islands(udim_source="CLOSEST_UDIM", rotate=True, rotate_method="ANY", scale=True, merge_overlap=False, margin_method="FRACTION",
                            margin=MARGIN, pin=True, pin_method="ROTATION", shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    area = 0
    out = {}
    for ob in obs:
        n = ob.name
        k = meta[n]["f"].shape[1]
        uv = loops_uv(ob.data).reshape(-1, k, 2)
        out[n] = uv
        e1, e2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        a = 0.5 * np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum()
        if k == 4:
            e1, e2 = uv[:, 2] - uv[:, 0], uv[:, 3] - uv[:, 0]
            a += 0.5 * np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum()
        area += a
        print(f"{n:13s} atlas share {a*100:5.1f}%  uv {uv.reshape(-1,2).min(0).round(3)} {uv.reshape(-1,2).max(0).round(3)}")
    print("coverage", round(area * 100, 1), "%")
    # garments: similarity transform per island -> apply to the fine uv
    info = {"back_island": back}
    for n in ("jersey", "pants"):
        g = np.load(L.WORK + f"/{n}_pattern.npz")
        isl, a, b = meta[n]["isl"], g["cuv"], out[n]
        S = []
        for k in range(isl.max() + 1):
            p, q = a[isl == k].reshape(-1, 2), b[isl == k].reshape(-1, 2)
            pc, qc = p.mean(0), q.mean(0)
            z, w = (p - pc) @ [1, 1j], (q - qc) @ [1, 1j]
            c = (np.conj(z) @ w) / (np.conj(z) @ z)
            r = np.abs(z * c - w).max()
            S.append([c.real, c.imag, *pc, *qc])
            print(n, "island", k, "scale", abs(c).round(4), "rot", np.degrees(np.angle(c)).round(2), "residual", r.round(6))
        np.save(L.WORK + f"/{n}_uvxf.npy", np.array(S))
        info[n + "_texels_per_m"] = float(np.abs(S[back][0] + 1j * S[back][1]) * 2048) if n == "jersey" else None
    print("jersey back density px/m", info["jersey_texels_per_m"])
    for n in RIGID:
        np.save(L.WORK + f"/uv_{n}.npy", out[n])
    json.dump(info, open(L.WORK + "/uvinfo.json", "w"))


if __name__ == "__main__":
    main()
