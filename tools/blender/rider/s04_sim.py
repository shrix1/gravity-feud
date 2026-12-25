"""Stage 4: dress the rider. Carries the pattern from the rest pose into the attack crouch with cloth.c, then
subdivides once and lets the finer cloth settle (small folds).
usage: s04_sim.py pants|jersey key=value... (passed to cloth.c)"""
import os
import subprocess
import sys
import time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
import rig as RG
import topo
from lib import BI, smoothstep

a = L.argv()
name = a[0]
opts = dict(x.split("=") for x in a[1:])
POSE = opts.pop("pose", "drape")
FINE = int(opts.pop("fine", 1))
HEM = float(opts.pop("hem", 0.09))
TAG = opts.pop("tag", "")
NK = 41
rg = RG.Rig.load()
PO = RG.poses(rg)


def blend_pose(t, pose):
    """Interpolate local joint rotations rest -> pose."""
    q0, t0 = rg.local(*PO["rest"])
    q1, t1 = rg.local(*PO[pose])
    s = np.sign((q0 * q1).sum(1, keepdims=True)); s[s == 0] = 1
    q1 = q1 * s
    th = np.arccos(np.clip((q0 * q1).sum(1, keepdims=True), -1, 1))
    k = np.where(th > 1e-5, np.sin(th), 1)
    q = np.where(th > 1e-5, np.sin((1 - t) * th) / k * q0 + np.sin(t * th) / k * q1, q0)
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    tr = t0 + (t1 - t0) * t
    R, P = np.zeros((20, 3, 3)), np.zeros((20, 3))
    for i, b in enumerate(L.BONES):
        p = L.PARENT[b]
        m = RG.quat2mat(q[i])
        if p is None:
            R[i], P[i] = m, tr[i]
        else:
            j = BI[p]
            R[i], P[i] = R[j] @ m, P[j] + R[j] @ tr[i]
    return R, P


KT = [float(smoothstep(0, 1, k / (NK - 1))) for k in range(NK)]
SK = [rg.skin(*blend_pose(t, POSE)) for t in KT]
GROUP = {"torso": 1, "arm_l": 2, "arm_r": 4, "leg_l": 8, "leg_r": 16, "pants": 32}


def tri_groups(W, tri):
    w = W[tri].mean(1)
    g = np.zeros(len(tri), np.int32)
    al, ar = (w[:, [BI["upperarm_" + s], BI["forearm_" + s], BI["hand_" + s]]].sum(1) for s in "lr")
    ll, lr_ = (w[:, [BI["thigh_" + s], BI["shin_" + s], BI["foot_" + s]]].sum(1) for s in "lr")
    g |= np.where(al + ar + ll + lr_ < 0.75, GROUP["torso"], 0).astype(np.int32)
    for x, n in ((al, "arm_l"), (ar, "arm_r"), (ll, "leg_l"), (lr_, "leg_r")):
        g |= np.where(x > 0.25, GROUP[n], 0).astype(np.int32)
    return g


def body_colliders():
    d = np.load(L.WORK + "/padbody.npz")
    v, f, W = d["v"], d["f"], d["W"]
    keep = (W[:, BI["head"]] < 0.7) & (v[:, 1] > 0.045)
    f = f[keep[f].all(1)]
    v, f, idx = L.compact(v, f)
    W = W[idx]
    e = L.edges_of(f)
    Ws = L.smooth_fast(W, e, len(v), 6, 0.5)
    seq = np.array([L.smooth_fast(RG.dqs(v, Ws, A, t), e, len(v), 2, 0.3) for A, t in SK])
    # one smooth subdivision so that the body's facets do not print through the cloth
    f1 = topo.subdivide(seq[0], f)[1]
    seq = np.array([topo.subdivide(x, f)[0] for x in seq])
    _, _, _, (W1,), _ = topo.subdivide(v, f, None, (W,))
    tri = np.concatenate([f1[:, [0, 1, 2]], f1[:, [0, 2, 3]]])
    return seq, tri, tri_groups(W1, tri)


def constraints(f, x):
    """stretch edges, quad diagonals, and bend springs across every edge pair (skip-one vertices)."""
    e = L.edges_of(f)
    dg = np.concatenate([f[:, [0, 2]], f[:, [1, 3]]])
    # skip-one: opposite edges of neighbouring quads sharing an edge
    ed = {}
    fl = f.tolist()
    for q in fl:
        for k in range(4):
            i, j = q[k], q[(k + 1) % 4]
            ed.setdefault((min(i, j), max(i, j)), []).append((q[k - 1], q[(k + 2) % 4]) if i < j else (q[(k + 2) % 4], q[k - 1]))
    b = [(p[0][m], p[1][m]) for p in ed.values() if len(p) == 2 for m in (0, 1)]
    b = np.unique(np.sort(np.array(b), 1), axis=0)
    E = np.concatenate([e, dg, b]).astype(np.int32)
    ty = np.concatenate([np.zeros(len(e)), np.ones(len(dg)), np.full(len(b), 2)]).astype(np.int32)
    r = np.linalg.norm(x[E[:, 0]] - x[E[:, 1]], axis=1).astype(np.float32)
    ok = r > 1e-5
    return E[ok], r[ok], ty[ok]


def cut_scale(b):
    """Extra cloth in the pattern (scale of the rest lengths) as a function of the body position it was cut for."""
    x, y, z = np.abs(b[:, 0]), b[:, 1], b[:, 2]
    if name == "pants":
        s = 1.035 + 0.35 * np.exp(-((x / 0.05) ** 2 + ((y - 0.92) / 0.045) ** 2))               # crotch gusset
        s += 0.16 * np.exp(-(((x) / 0.05) ** 2 + ((y - 1.03) / 0.07) ** 2)) * (z < 0)          # seat yoke
        s += 0.06 * np.exp(-((y - 0.56) / 0.10) ** 2) * (y > 0.4)                               # articulated knee
        return s
    k = np.exp(-((y - 1.37) / 0.14) ** 2) * (z < 0.02) * (x < 0.24)                             # action back
    s = 1.05 + 0.15 * k + 0.05 * np.exp(-((y - 1.33) / 0.06) ** 2) * (x > 0.1) * (x < 0.22)     # armpit
    s += 0.05 * np.exp(-((y - 1.10) / 0.09) ** 2)                                               # waist
    return s


def run(x0, guide, pin, f, restx, vmask, gap, col, kw, bodypos):
    seq, tri, tm = col
    E, r, ty = constraints(f, restx)
    r = (r * cut_scale(bodypos)[E].mean(1)).astype(np.float32)
    ar = np.zeros(len(x0))
    aq = 0.5 * np.linalg.norm(np.cross(restx[f[:, 2]] - restx[f[:, 0]], restx[f[:, 3]] - restx[f[:, 1]]), axis=1)
    np.add.at(ar, f.ravel(), np.repeat(aq / 4, 4))
    m = np.maximum(ar * 0.19, 1e-7)
    m = np.maximum(m, np.median(m) * 0.4)
    fi, fo = L.WORK + f"/{name}_in.bin", L.WORK + f"/{name}_out.bin"
    with open(fi, "wb") as fh:
        np.array([len(x0), len(E), seq.shape[1], len(tri), len(seq)], np.int32).tofile(fh)
        for arr, t in ((x0, np.float32), (guide, np.float32), (pin, np.float32), (m, np.float32), (vmask, np.int32), (E, np.int32),
                       (r, np.float32), (ty, np.int32), (seq, np.float32), (tri, np.int32), (tm, np.int32), (gap, np.float32)):
            np.ascontiguousarray(arr, t).tofile(fh)
    t0 = time.time()
    exe = L.WORK + "/cloth"
    src = L.HERE + "/cloth.c"
    if not os.path.exists(exe) or os.path.getmtime(exe) < os.path.getmtime(src):
        subprocess.check_call(["clang", "-O3", "-march=native", "-o", exe, src])
    out = subprocess.run([exe, fi, fo] + [f"{k}={x}" for k, x in kw.items()], capture_output=True, text=True)
    if out.returncode:
        raise SystemExit(out.stderr)
    X = np.fromfile(fo, np.float32).reshape(-1, len(x0), 3).astype(float)
    os.remove(fi); os.remove(fo)
    e = E[ty == 0]
    q = np.linalg.norm(X[-1][e[:, 0]] - X[-1][e[:, 1]], axis=1) / r[ty == 0]
    print(name, len(x0), "verts", round(time.time() - t0, 1), "s", out.stderr.strip().split("\n")[-1], "stretch p1/50/99/max",
          np.percentile(q, [1, 50, 99, 100]).round(3), flush=True)
    return X


g = np.load(L.WORK + f"/{name}_pattern.npz")
v, f, W, S, sk, bodyrest, uv = g["v"], g["f"], g["W"], g["S"], list(g["skeys"]), g["body"], g["uv"]
e = L.edges_of(f)
gv = v.copy()
pin = np.zeros(len(v))
gap = np.full(len(v), 0.0035)
aw = {s: W[:, [BI["upperarm_" + s], BI["forearm_" + s], BI["hand_" + s]]].sum(1) for s in "lr"}
lw = {s: W[:, [BI["thigh_" + s], BI["shin_" + s], BI["foot_" + s]]].sum(1) for s in "lr"}
if name == "pants":
    pin = np.maximum(pin, smoothstep(1.075, 1.098, bodyrest[:, 1]))
    for k in ("cuff_l", "cuff_r"):
        pin = np.maximum(pin, smoothstep(0.2, 0.9, S[:, sk.index(k)]))
    vm = np.full(len(v), GROUP["torso"])
    vm |= np.where(lw["l"] > 0.02, GROUP["leg_l"], 0) | np.where(lw["r"] > 0.02, GROUP["leg_r"], 0)
    vm = np.where(lw["l"] > 0.8, GROUP["leg_l"] | GROUP["torso"], vm)
    vm = np.where(lw["r"] > 0.8, GROUP["leg_r"] | GROUP["torso"], vm)
else:
    pin = np.maximum(pin, smoothstep(1.553, 1.560, bodyrest[:, 1]) * (np.abs(v[:, 0]) < 0.12))
    for k, s in (("cuff_l", "l"), ("cuff_r", "r")):
        c = smoothstep(0.25, 0.9, S[:, sk.index(k)])
        pin = np.maximum(pin, c)
        # the cuff sits at the wrist although the sleeve is cut longer
        H, E_ = rg.P[BI["hand_" + s]], rg.P[BI["forearm_" + s]]
        ax = L.unit(H - E_)
        m = S[:, sk.index(k)] > 0
        t = (v[m] - H) @ ax
        gv[m] -= np.maximum(t + 0.004, 0)[:, None] * ax
    # the hem clings a little to the hips instead of rolling up to the waist
    pin = np.maximum(pin, HEM * smoothstep(0.0, 0.9, S[:, sk.index("hem")]))
    vm = np.full(len(v), GROUP["torso"] | GROUP["pants"])
    for s in "lr":
        vm |= np.where(aw[s] > 0.02, GROUP["arm_" + s], 0)
        vm = np.where(aw[s] > 0.9, GROUP["arm_" + s] | GROUP["torso"], vm)
    # below the waist the jersey only knows the trousers
    vm = np.where((bodyrest[:, 1] < 1.0) & (aw["l"] + aw["r"] < 0.1), GROUP["pants"], vm)
if name == "jersey":
    gap += 0.003 * smoothstep(1.12, 1.05, bodyrest[:, 1]) * (aw["l"] + aw["r"] < 0.5)
Wg = L.smooth_fast(W, e, len(v), 4, 0.5)
guide = np.array([v + (gv - v) * min(1, t * 1.6) if k == 0 else RG.dqs(v + (gv - v) * min(1, t * 1.6), Wg, A, tr)
                  for k, (t, (A, tr)) in enumerate(zip(KT, SK))])
col = body_colliders()
if name == "jersey":
    p = np.load(L.WORK + "/pants_sim.npz")
    ptri = np.concatenate([p["f0"][:, [0, 1, 2]], p["f0"][:, [0, 2, 3]]])
    ptri = ptri[p["W0"][ptri][:, :, [BI["thigh_l"], BI["thigh_r"], BI["shin_l"], BI["shin_r"]]].sum(2).mean(1) < 0.62]
    col = (np.concatenate([col[0], p["traj"]], 1), np.concatenate([col[1], ptri + col[0].shape[1]]),
           np.concatenate([col[2], np.full(len(ptri), GROUP["pants"], np.int32)]))
kw = dict(move=420, settle=160, sub=8, damp=6)
kw.update(dict(bend=3, wind=6, turb=6, mu=0.20) if name == "pants" else dict(bend=2, wind=10, puff=5, windup=4, turb=12, turbsym=0.75, mu=0.10))
kw.update(opts)
X = run(v, guide, pin, f, v, vm, gap, col, kw, bodyrest)
res = dict(v0=X[-1], f0=f, W0=W, traj=X[:NK], guide=guide[-1], R=PO[POSE][0], P=PO[POSE][1])
res["traj"][-1] = X[-1]
if FINE:
    # one level finer: rest shape is the subdivided pattern, start from the subdivided drape
    x1, f1, uv1, (w1, s1, b1, pin1, vm1, r1), par = topo.subdivide(X[-1], f, uv, (W, S, bodyrest, pin, vm.astype(float), v), smooth=True)
    rx, *_ = topo.subdivide(v, f, None, (), smooth=True)
    n0 = len(v)
    # collider masks: union of the parents'
    es = np.sort(np.stack([f, np.roll(f, -1, 1)], 2).reshape(-1, 2), 1)
    u = np.unique(es, axis=0)
    vi = vm.astype(np.int32)
    vmf = np.concatenate([vi, vi[u[:, 0]] | vi[u[:, 1]], vi[f[:, 0]] | vi[f[:, 1]] | vi[f[:, 2]] | vi[f[:, 3]]])
    gd = np.array([x1, x1])
    col2 = (col[0][-1:].repeat(2, 0), col[1], col[2])
    k2 = dict(kw)
    k2.update(move=1, settle=int(float(opts.get("fsettle", 100))), selfr=0.0034, carry=0, sub=int(opts.get("fsub", 8)), damp=14,
              bend=float(opts.get("fbend", float(kw.get("bend", 4)) * 0.5)), vmax=0.002)
    X1 = run(x1, gd, (pin1 > 0.5).astype(float), f1, rx, vmf, np.concatenate([gap, gap[u].mean(1), gap[f].mean(1)]), col2, k2, b1)
    res.update(v=X1[-1], f=f1, uv=uv1, W=w1 / w1.sum(1, keepdims=True), S=s1, body=b1, isl=g["isl"][par], rest=rx, skeys=g["skeys"])
if not FINE:
    res.update(v=X[-1], f=f, uv=uv, W=W / W.sum(1, keepdims=True), S=S, body=bodyrest, isl=g["isl"], rest=v, skeys=g["skeys"])
np.savez(L.WORK + f"/{name}{TAG}_sim.npz", **res)
