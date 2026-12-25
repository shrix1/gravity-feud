"""Stage 9: atlas fields. Tangent-space normals from the high meshes, ambient occlusion in the draped pose, and every
coordinate the painting stage needs (garment coordinates, part ids, distances to seams). usage: s09_bake.py [res] [rays]"""
import os
import subprocess
import sys
import time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
import rig as RG
from lib import BI, unit
from s07_uv import RIGID

a = L.argv()
RES = int(a[0]) if a else 2048
RAYS = int(a[1]) if len(a) > 1 else 40
EXE = L.WORK + "/bake"
PARTS = ["jersey", "pants"] + list(RIGID)
MAXD = {"helmet": 0.009, "visor": 0.006, "goggle_lens": 0.004, "goggle_frame": 0.006, "strap": 0.006, "pads": 0.012, "gloves_l": 0.006, "gloves_r": 0.006,
        "shoes_l": 0.010, "shoes_r": 0.010, "skin": 0.01, "sock_l": 0.01, "sock_r": 0.01}


def call(mode, arrays):
    if not os.path.exists(EXE) or os.path.getmtime(EXE) < os.path.getmtime(L.HERE + "/bake.c"):
        subprocess.check_call(["clang", "-O3", "-march=native", "-o", EXE, L.HERE + "/bake.c", "-lpthread"])
    fi, fo = L.WORK + "/bk_in.bin", L.WORK + "/bk_out.bin"
    with open(fi, "wb") as fh:
        for x in arrays:
            np.ascontiguousarray(x).tofile(fh)
    subprocess.check_call([EXE, mode, fi, fo])
    raw = open(fo, "rb").read()
    os.remove(fi); os.remove(fo)
    return raw


def raster(uvt, res):
    raw = call("raster", [np.array([len(uvt), res], np.int32), uvt.astype(np.float32)])
    n = res * res
    tri = np.frombuffer(raw, np.int32, n)
    b = np.frombuffer(raw, np.float32, 2 * n, 4 * n).reshape(-1, 2)
    ins = np.frombuffer(raw, np.uint8, n, 12 * n).astype(bool)
    return tri, np.stack([1 - b.sum(1), b[:, 0], b[:, 1]], 1), ins


def edt(mask):
    return np.frombuffer(call("edt", [np.array([mask.shape[0]], np.int32), mask.astype(np.uint8)]), np.float32).reshape(mask.shape)


def fill(img, have, it):
    """Grow values into empty texels (8-neighbour average), it steps. img (h, w, c), have (h, w) bool."""
    img, have = img.copy(), have.copy()
    for _ in range(it):
        s = np.zeros_like(img); c = np.zeros(have.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            h = np.roll(have, (dy, dx), (0, 1))
            s += np.roll(img, (dy, dx), (0, 1)) * h[..., None]
            c += h
        new = ~have & (c > 0)
        img[new] = s[new] / c[new][:, None]
        have |= new
    return img


def main():
    t0 = time.time()
    P = np.load(L.WORK + "/parts.npz")
    rg = RG.Rig.load()
    A, T = rg.skin(*RG.poses(rg)["drape"])
    n = RES * RES
    # ---- light mesh
    F, UV, base, off, tparts = [], [], {}, 0, []
    cat = {k: [] for k in ("rest", "drape", "n", "t", "rn", "rt")}
    for i, p in enumerate(PARTS):
        f = P[f"0/{p}/f"]
        F.append(f + off); UV.append(P[f"0/{p}/uv"][f]); tparts.append(np.full(len(f), i))
        for k in cat:
            cat[k].append(P[f"0/{p}/{k}"].astype(np.float64))
        off += len(P[f"0/{p}/uv"])
    F, UV, tparts = np.concatenate(F), np.concatenate(UV), np.concatenate(tparts)
    cat = {k: np.concatenate(v) for k, v in cat.items()}
    tri, b, ins = raster(UV, RES)
    q = np.where(tri >= 0)[0]
    part = np.full(n, -1, np.int8)
    part[q] = tparts[tri[q]]
    mix = lambda arr, idx: np.einsum("nk,nkc->nc", b[idx], arr[F[tri[idx]]])
    print("raster", round(time.time() - t0, 1), "covered", round(ins.mean() * 100, 1), "%", flush=True)
    N = np.zeros((n, 3), np.float32); N[:, 2] = 1
    pos = np.zeros((n, 3), np.float32)                    # rest position (rigid) / body coordinate (garments)
    aop, aon = np.zeros((n, 3), np.float32), np.zeros((n, 3), np.float32)
    hitf = np.full(n, -1, np.int32)

    def to_tangent(nh, nn, tt):
        nn = unit(nn)
        t = unit(tt[:, :3])
        bt = np.cross(nn, t) * np.sign(tt[:, 3:4])
        return np.stack([(nh * t).sum(1), (nh * bt).sum(1), (nh * nn).sum(1)], 1)
    # ---- garments: exact correspondence through the shared UVs
    FF, FU, off = [], [], 0
    G = {k: [] for k in ("drape", "nfine", "body")}
    FI = []
    for p in ("jersey", "pants"):
        f = P[f"fine/{p}/f"]
        FI.append(P[f"fine/{p}/isl"])
        FF.append(f + off); FU.append(P[f"fine/{p}/uv"][f]); off += len(P[f"fine/{p}/uv"])
        for k in G:
            G[k].append(P[f"fine/{p}/{k}"])
    FF, FU = np.concatenate(FF), np.concatenate(FU)
    G = {k: np.concatenate(v) for k, v in G.items()}
    tri2, b2, ins2 = raster(FU, RES)
    have = tri2 >= 0
    fields = np.zeros((n, 9), np.float32)
    idx = np.where(have)[0]
    for j, k in enumerate(("drape", "nfine", "body")):
        fields[idx, 3 * j:3 * j + 3] = np.einsum("nk,nkc->nc", b2[idx], G[k][FF[tri2[idx]]])
    isl = np.full(n, -1, np.float32)
    isl[idx] = np.concatenate(FI)[tri2[idx]]
    hv = have.reshape(RES, RES).copy()
    I_ = isl.reshape(RES, RES).copy()
    for _ in range(6):                                    # nearest label into the border texels
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            r_, i_ = np.roll(hv, (dy, dx), (0, 1)), np.roll(I_, (dy, dx), (0, 1))
            m_ = ~hv & r_
            I_[m_] = i_[m_]; hv |= m_
    isl = I_.ravel()
    fields = fill(fields.reshape(RES, RES, 9), have.reshape(RES, RES), 6).reshape(n, 9)
    g = q[part[q] < 2]
    nh = unit(fields[g, 3:6])
    N[g] = to_tangent(nh, mix(cat["n"], g), mix(cat["t"], g))
    pos[g] = fields[g, 6:9]
    aop[g], aon[g] = fields[g, 0:3], nh
    print("garments", round(time.time() - t0, 1), flush=True)
    # ---- rigid parts: rays to their own high mesh in the rest pose
    occ_v, occ_t, oo = [G["drape"]], [FF], len(G["drape"])
    for i, p in enumerate(PARTS[2:], 2):
        hp = np.load(L.WORK + f"/hp_{p}.npz")
        g = q[part[q] == i]
        pr, nr = mix(cat["rest"], g), unit(mix(cat["rn"], g))
        raw = call("ray", [np.array([len(hp["v"]), len(hp["f"]), len(g)], np.int32), hp["v"], hp["n"], hp["f"], pr.astype(np.float32), nr.astype(np.float32),
                           np.array([MAXD[p]], np.float32)])
        m = len(g)
        d = np.frombuffer(raw, np.float32, m)
        nh = np.frombuffer(raw, np.float32, 3 * m, 4 * m).reshape(-1, 3).astype(float)
        ti = np.frombuffer(raw, np.int32, m, 16 * m)
        ok = np.abs(d) < 1
        nh = np.where(ok[:, None], nh, nr)
        N[g] = to_tangent(nh, nr, mix(cat["rt"], g))
        hpos = pr + nr * np.where(ok, d, 0)[:, None]
        pos[g] = hpos
        hitf[g] = ti
        W = np.zeros((1, 20))
        bone = "head" if p in ("helmet", "visor", "goggle_lens", "goggle_frame", "strap", "pads") else {"g": "hand", "s": "foot"}[p[0]] + p[-2:] if p != "skin" else "neck"
        if p.startswith("sock"):
            bone = "shin" + p[-2:]
        A1, T1 = A[BI[bone]], T[BI[bone]]
        aop[g], aon[g] = hpos @ A1.T + T1, nh @ A1.T
        # occluder: the light mesh of the part is enough outside, its own high mesh for its own cavities
        occ_v.append(hp["v"].astype(float) @ A1.T + T1); occ_t.append(hp["f"] + oo); oo += len(hp["v"])
        print(p, "missed", round(100 * (1 - ok.mean()), 2), "%", flush=True)
    print("rays", round(time.time() - t0, 1), flush=True)
    ov, ot = np.concatenate(occ_v), np.concatenate(occ_t)
    raw = call("ao", [np.array([len(ov), len(ot), len(q), RAYS], np.int32), ov.astype(np.float32), ot.astype(np.int32), aop[q], aon[q], np.array([0.11], np.float32)])
    ao = np.ones(n, np.float32)
    ao[q] = np.frombuffer(raw, np.float32)
    print("ao", round(time.time() - t0, 1), "mean", ao[q].mean().round(3), flush=True)
    dist = edt(ins.reshape(RES, RES))
    # face id per rigid high mesh is only needed for painting: resolve the attributes now
    at = np.zeros((n, 4), np.float32)
    for p in ("gloves_l", "gloves_r", "shoes_l", "shoes_r"):
        hp = np.load(L.WORK + f"/hp_{p}.npz")
        i = PARTS.index(p)
        g = q[(part[q] == i) & (hitf[q] >= 0)]
        v = hp["f"][hitf[g]][:, 0]
        if p[0] == "g":
            at[g, 0], at[g, 1], at[g, 2], at[g, 3] = hp["dorsal"][v], hp["finger"][v].max(1), hp["t"][v], hp["seg"][v, 0]
        else:
            at[g, 0] = hp["pid"][v]
    np.savez(L.WORK + "/fields.npz", res=RES, part=part, inside=ins, N=N, pos=pos, ao=ao, dist=dist, at=at, isl=isl, parts=np.array(PARTS))
    print("done", round(time.time() - t0, 1))


if __name__ == "__main__":
    main()
