"""Stage 8: final skin weights, inverse skinning of the draped cloth into the rest pose, LODs, normals and tangents.
Writes parts.npz (everything the bake and the export need)."""
import json
import os
import shutil
import subprocess
import sys
import numpy as np
from mathutils.bvhtree import BVHTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
import rig as RG
import helmet_sdf as H
from s07_uv import RIGID
from lib import BI, smoothstep, unit

NODE = os.environ.get("NODE") or shutil.which("node") or "node"
BUDGET = {  # LOD0, LOD1, LOD2 triangles
    "jersey": (7750, 2570, 600), "pants": (7000, 2350, 520), "helmet": (None, 1740, 350), "visor": (None, 380, 104), "goggle_lens": (None, 96, 24),
    "goggle_frame": (None, 230, 40), "strap": (None, 210, 56), "pads": (None, 110, 16), "gloves_l": (None, 330, 74), "gloves_r": (None, 330, 74),
    "shoes_l": (None, 250, 64), "shoes_r": (None, 250, 64), "skin": (None, 60, 0), "sock_l": (None, 36, 0), "sock_r": (None, 36, 0)}
MAT = {**{k: v[0] for k, v in RIGID.items()}, "jersey": "jersey", "pants": "pants"}

rg = RG.Rig.load()
PO = RG.poses(rg)
A, T = rg.skin(*PO["drape"])


def prune4(W):
    i = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, i, 1)
    w[w < 0.004] = 0
    w /= w.sum(1, keepdims=True)
    out = np.zeros_like(W)
    np.put_along_axis(out, i, w, 1)
    return out


def split_uv(v_idx, uv):
    """Unique (vertex, uv) corners. v_idx (n,3), uv (n,3,2) -> vert index per new vertex, uv per new vertex, faces."""
    k = np.concatenate([v_idx.reshape(-1, 1).astype(float), np.round(uv.reshape(-1, 2) * 65536)], 1)
    u, first, inv = np.unique(k, axis=0, return_index=True, return_inverse=True)
    return v_idx.reshape(-1)[first], uv.reshape(-1, 2)[first], inv.reshape(-1, 3)


def smooth_normals(pos, f, weld):
    """Angle-weighted normals, welded across UV seams (weld = original vertex id)."""
    p = pos[f]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    n = unit(n)
    acc = np.zeros((weld.max() + 1, 3))
    for k in range(3):
        a, b = unit(p[:, (k + 1) % 3] - p[:, k]), unit(p[:, (k + 2) % 3] - p[:, k])
        ang = np.arccos(np.clip((a * b).sum(1), -1, 1))
        np.add.at(acc, weld[f[:, k]], n * ang[:, None])
    return unit(acc)[weld]


def garment(name):
    s = np.load(L.WORK + f"/{name}_sim.npz")
    assert np.abs(s["R"] - PO["drape"][0]).max() < 1e-9 and np.abs(s["P"] - PO["drape"][1]).max() < 1e-9, "the drape pose changed: re-run s04_sim"
    v, f, uv, W, body, isl = s["v"], s["f"], s["uv"], s["W"], s["body"], s["isl"]
    xf = np.load(L.WORK + f"/{name}_uvxf.npy")[isl]
    z = (uv - xf[:, None, 2:4])
    uv = np.stack([z[..., 0] * xf[:, None, 0] - z[..., 1] * xf[:, None, 1] + xf[:, None, 4],
                   z[..., 0] * xf[:, None, 1] + z[..., 1] * xf[:, None, 0] + xf[:, None, 5]], -1)
    e = L.edges_of(f)
    n = len(v)
    # wide, soft joints: smooth the weights over the cloth, more where the body bends most
    W = L.smooth_fast(W, e, n, 40, 0.5)
    if name == "jersey":
        # cloth over the shoulder follows the arm late: this stops the shoulder from pinching
        pass
    W = prune4(W)
    if name == "pants":
        # what the jersey covers goes a little inwards: no cloth poking through in extreme poses
        nn = L.vertex_normals(v, f)
        v = v - nn * (0.0045 * smoothstep(0.985, 1.03, body[:, 1]))[:, None]
    # shave off solver spikes: anything sharper than the cloth can really bend
    bd = np.unique(L.boundary_edges(f))
    for r in range(3):
        s4 = L.smooth_fast(v, e, n, 4, 0.5, fixed=bd)
        d = np.linalg.norm(v - s4, axis=1)
        lo = 0.0006 + 0.0006 * (W[:, [BI["forearm_l"], BI["forearm_r"]]].sum(1) < 0.15)      # stricter round the elbows
        k = smoothstep(lo, lo * 2.6, L.smooth_fast(d, e, n, 3, 0.5))
        v = v + (L.smooth_fast(v, e, n, 9, 0.5, fixed=bd) - v) * (0.9 * k)[:, None]
    rest = RG.lbs_inv(v, W, A, T)
    pat = s["rest"]
    torso = 1 - smoothstep(0.02, 0.15, W[:, [BI[b + x] for b in ("upperarm", "forearm", "hand") for x in ("_l", "_r")]].sum(1))
    if name == "jersey":
        # the front hem is trapped between belly and thighs in the crouch (never seen there): use the clean cut instead
        m = smoothstep(-0.045, 0.045, body[:, 2]) * smoothstep(1.24, 1.10, body[:, 1]) * torso
        m = L.smooth_fast(np.maximum(m, 0), e, n, 25, 0.5)
        near = body + L.vertex_normals(body, f) * 0.0165      # close to the hips instead of flaring
        kn = 0.85 * smoothstep(1.16, 1.06, body[:, 1])
        pat0, pat = pat, pat + (near - pat) * kn[:, None]
        cut = pat.copy()                                  # and shorter, level with where the draped hem sits at the sides
        sq = 0.34 - 0.24 * smoothstep(0.05, 0.12, np.abs(body[:, 0]))
        cut[:, 1] = np.where(pat[:, 1] < 1.065, 1.065 - (1.065 - pat[:, 1]) * sq, pat[:, 1])
        rest = rest * (1 - m[:, None]) + cut * m[:, None]
        pat = pat0
    else:
        # same for the deep fold in the groin
        m = smoothstep(-0.005, 0.060, body[:, 2]) * smoothstep(0.83, 0.93, body[:, 1])
        m = L.smooth_fast(m, e, n, 25, 0.5)
        rest = rest * (1 - m[:, None]) + pat * m[:, None]
    # ease out cloth that would tear open when the body straightens: where the rest shape is badly distorted, relax it
    l0 = np.linalg.norm(pat[e[:, 0]] - pat[e[:, 1]], axis=1)
    for r in range(3):
        l1 = np.linalg.norm(rest[e[:, 0]] - rest[e[:, 1]], axis=1)
        q = np.abs(np.log(np.maximum(l1, 1e-6) / np.maximum(l0, 1e-6)))
        q = np.where(l0 > 0.0012, q, 0)
        dv = np.zeros(n)
        np.maximum.at(dv, e[:, 0], q); np.maximum.at(dv, e[:, 1], q)
        k = smoothstep(0.45, 1.0, L.smooth_fast(dv, e, n, 10, 0.5))
        k[np.unique(L.boundary_edges(f))] *= 0.3
        sm = L.smooth_fast(rest, e, n, 14, 0.5, fixed=np.unique(L.boundary_edges(f)))
        rest = rest + (sm - rest) * k[:, None]
    print(name, "relaxed vertices", int((k > 0.3).sum()), "of", n)
    v = RG.lbs(rest, W, A, T)
    if name == "jersey":
        # the hem hugs the trousers at the sides and the front instead of sticking out as flaps
        q = garment.pants
        bvh = BVHTree.FromPolygons(q[0].tolist(), q[1].tolist())
        low = smoothstep(1.115, 1.080, body[:, 1]) * smoothstep(-0.085, -0.045, body[:, 2]) * torso
        low = L.smooth_fast(low, e, n, 12, 0.5) * torso
        want = v.copy()
        tuck = smoothstep(-0.040, 0.000, body[:, 2])      # front half is tucked in, the back hangs free
        tuck = L.smooth_fast(tuck, e, n, 6, 0.5)
        lo_, hi_ = 0.0040 * (1 - tuck) - 0.0110 * tuck, 0.0085 * (1 - tuck) - 0.0065 * tuck
        for i in np.where(low > 0.02)[0]:
            co, no, _, dd = bvh.find_nearest(v[i])
            co, no = np.array(co), np.array(no)
            sd = (v[i] - co) @ no
            sd = np.sign(sd) * dd
            want[i] = co + no * np.clip(sd, lo_[i], hi_[i])
        d = L.smooth_fast((want - v) * low[:, None], e, n, 3, 0.5)
        v = v + d
        rest = RG.lbs_inv(v, W, A, T)
    if name == "pants":
        garment.pants = (v, f)
    t = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    tuv = np.concatenate([uv[:, [0, 1, 2]], uv[:, [0, 2, 3]]])
    nr = len(t)
    if name == "pants":
        # close the waist with a dark lid, so that the trousers never look hollow when the jersey lifts
        be = L.boundary_edges(f)
        be = be[body[be].mean(1)[:, 1] > 1.0]
        ring = np.unique(be)
        c = len(v)
        add = lambda a, x: np.concatenate([a, x[None]])
        lid = v[ring].mean(0) - 0.012 * unit(np.cross(v[be[0, 1]] - v[be[0, 0]], v[ring].mean(0) - v[be[0, 0]])) * 0
        w = W[ring].mean(0)[None]
        W = np.concatenate([W, prune4(w)])
        v = add(v, lid)
        rest = np.concatenate([rest, RG.lbs_inv(v[-1:], W[-1:], A, T)])
        body = add(body, body[ring].mean(0))
        s = dict(s); s["S"] = add(s["S"], np.zeros(s["S"].shape[1]))
        # winding: same direction as the free edge seen from outside
        ed = {(a, b) for q_ in t.tolist() for a, b in ((q_[0], q_[1]), (q_[1], q_[2]), (q_[2], q_[0]))}
        fan = np.array([[b, a, c] if (a, b) in ed else [a, b, c] for a, b in be.tolist()])
        k = np.where((t == ring[0]).any(1))[0][0]
        spot = tuv[k].mean(0)
        t = np.concatenate([t, fan])
        tuv = np.concatenate([tuv, np.tile(spot, (len(fan), 3, 1))])
        f = np.concatenate([f, np.stack([fan[:, 0], fan[:, 1], fan[:, 2], fan[:, 2]], 1)])
    vi, u, tf = split_uv(t, tuv)
    print(name, "fine", len(v), "split", len(vi), "det min", np.linalg.det(np.einsum("nb,bij->nij", W, A)).min().round(3))
    nf = smooth_normals(v[vi], tf, np.where(np.isin(np.arange(len(vi)), np.unique(tf[nr:])), len(v) + 1 + vi, vi) if nr < len(tf) else vi)
    return dict(vi=vi, uv=u, f=tf, drape=v[vi], rest=rest[vi], W=W[vi], body=body[vi], S=s["S"][vi], skeys=s["skeys"], nfine=nf, isl=isl, nr=nr)


def rigid(name):
    d = np.load(L.WORK + f"/lp_{name}.npz")
    uv = np.load(L.WORK + f"/uv_{name}.npy")
    vi, u, f = split_uv(d["f"], uv)
    W = prune4(d["W"])[vi]
    rest = d["v"][vi]
    return dict(vi=vi, uv=u, f=f, rest=rest, W=W, drape=RG.lbs(rest, W, A, T))


class Bin:
    def __init__(self):
        self.b, self.o = [], 0

    def put(self, a):
        x = np.ascontiguousarray(a).tobytes()
        x += b"\0" * (-len(x) % 4)
        o = self.o
        self.b.append(x)
        self.o += len(x)
        return o


def node(jobs, b):
    json.dump(jobs, open(L.WORK + "/lod_in.json", "w"))
    open(L.WORK + "/lod_in.bin", "wb").write(b"".join(b.b))
    r = subprocess.run([NODE, L.HERE + "/lod.mjs", L.WORK], capture_output=True, text=True)
    print(r.stdout, end="")
    if r.returncode:
        raise SystemExit(r.stderr)
    return json.load(open(L.WORK + "/lod_out.json")), open(L.WORK + "/lod_out.bin", "rb").read()


def simplify(todo):
    """todo: list of (name, part, faces, normals, target, lock). Returns name -> faces."""
    b, jobs = Bin(), []
    for name, p, f, n, target, wn in todo:
        w = p["W"]
        use = np.argsort(-w.sum(0))[:8]
        attr = np.concatenate([n, p["uv"], w[:, use]], 1).astype(np.float32)
        jobs.append(dict(op="simplify", name=name, nv=len(p["uv"]), ni=int(f.size), na=attr.shape[1], pos=b.put(p["drape"].astype(np.float32)),
                         idx=b.put(f.astype(np.uint32)), attr=b.put(attr), weights=[wn] * 3 + [0.0] * 2 + [0.06] * len(use), target=target))
    o, raw = node(jobs, b)
    return {j["name"]: np.frombuffer(raw, np.uint32, j["ni"], j["idx"]).reshape(-1, 3).astype(int) for j in o}


def reduce_part(p, f):
    u = np.unique(f)
    m = -np.ones(len(p["uv"]), int)
    m[u] = np.arange(len(u))
    q = {k: (x[u] if isinstance(x, np.ndarray) and len(x) == len(p["uv"]) and k not in ("f", "isl") else x) for k, x in p.items()}
    q["f"] = m[f]
    return q


def main():
    parts = {n: garment(n) for n in ("pants", "jersey")}
    parts.update({n: rigid(n) for n in RIGID})
    fine = {n: parts[n] for n in ("jersey", "pants")}
    r = simplify([(n, fine[n], fine[n]["f"], fine[n]["nfine"], BUDGET[n][0], 0.022) for n in fine])
    lod = [{}, {}, {}]
    for n, p in parts.items():
        lod[0][n] = reduce_part(p, r[n]) if n in r else p
    # normals and tangents of LOD0 in the draped pose
    b, jobs = Bin(), []
    for n, p in lod[0].items():
        w = np.unique(p["vi"], return_inverse=True)[1]
        if n == "pants":                                   # the lid keeps a hard edge against the waist band
            d_ = np.abs(p["uv"][p["f"]] - p["uv"][p["f"]][:, :1]).max((1, 2)) < 1e-6
            lv = np.unique(p["f"][d_])
            print("waist lid", int(d_.sum()), "triangles")
            w[lv] += w.max() + 1
            w = np.unique(w, return_inverse=True)[1]
        p["n"] = smooth_normals(p["drape"], p["f"], w)
        jobs.append(dict(op="tangents", name=n, nv=len(p["uv"]), ni=int(p["f"].size), pos=b.put(p["drape"].astype(np.float32)), nrm=b.put(p["n"].astype(np.float32)),
                         uv=b.put(p["uv"].astype(np.float32)), idx=b.put(p["f"].astype(np.uint32))))
    o, raw = node(jobs, b)
    for j in o:
        p = lod[0][j["name"]]
        tc = np.frombuffer(raw, np.float32, j["n"], j["tan"]).reshape(-1, 4)
        c = p["f"].ravel()
        # corner tangents -> per vertex, splitting vertices with opposite handedness
        s = np.where(tc[:, 3] < 0, -1, 1)
        key = c * 2 + (s < 0)
        uk, inv = np.unique(key, return_inverse=True)
        tv = np.zeros((len(uk), 3))
        np.add.at(tv, inv, tc[:, :3])
        old = uk // 2
        for k in list(p):
            if isinstance(p[k], np.ndarray) and len(p[k]) == len(p["uv"]) and k not in ("f", "isl", "uv"):
                p[k] = p[k][old]
        p["uv"] = p["uv"][old]
        p["f"] = inv.reshape(-1, 3)
        t = tv - p["n"] * (tv * p["n"]).sum(1, keepdims=True)
        bad = np.linalg.norm(t, axis=1) < 1e-4
        alt = np.cross(p["n"], np.where(np.abs(p["n"][:, :1]) < 0.9, [[1.0, 0, 0]], [[0, 1.0, 0]]))
        t = unit(np.where(bad[:, None], alt, t))
        p["t"] = np.concatenate([t, np.where(uk % 2 == 1, -1.0, 1.0)[:, None]], 1)
        # rest-pose normals/tangents such that three's skinning gives exactly the draped ones
        M = np.linalg.inv(np.einsum("nb,bij->nij", p["W"], A))
        p["rn"] = unit(np.einsum("nij,nj->ni", M, p["n"]))
        rt = np.einsum("nij,nj->ni", M, p["t"][:, :3])
        p["rt"] = np.concatenate([unit(rt - p["rn"] * (rt * p["rn"]).sum(1, keepdims=True)), p["t"][:, 3:]], 1)
    for l in (1, 2):
        r = simplify([(n, lod[0][n], lod[0][n]["f"], lod[0][n]["n"], BUDGET[n][l], 0.03) for n in parts if BUDGET[n][l]])
        for n in r:
            lod[l][n] = reduce_part(lod[0][n], r[n])
    for l in range(3):
        print("LOD", l, "triangles", sum(len(p["f"]) for p in lod[l].values()), {n: len(p["f"]) for n, p in lod[l].items()})
    out = {}
    for l in range(3):
        for n, p in lod[l].items():
            for k in ("f", "uv", "rest", "drape", "W", "n", "t", "rn", "rt"):
                out[f"{l}/{n}/{k}"] = p[k].astype(np.int32 if k == "f" else np.float32)
    for n in fine:
        nr = fine[n]["nr"]
        fine[n]["f"] = fine[n]["f"][:nr]
        out[f"fine/{n}/isl"] = np.concatenate([fine[n]["isl"]] * 2)
        for k in ("f", "uv", "drape", "nfine", "body", "S", "skeys", "W", "vi"):
            out[f"fine/{n}/{k}"] = fine[n][k]
    np.savez(L.WORK + "/parts.npz", **out)


if __name__ == "__main__":
    main()
