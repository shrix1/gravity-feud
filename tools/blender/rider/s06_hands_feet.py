"""Stage 6: gloves, flat-pedal shoes, neck and socks. High versions for baking, light versions for the game (rest pose)."""
import os
import sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import openvdb
import bpy
from mathutils.bvhtree import BVHTree
import lib as L
import blib as B
import rig as RG
import helmet_sdf as H
from lib import BI, smoothstep, unit
from s05_helmet import sample, grad

rg = RG.Rig.load()
d = np.load(L.WORK + "/rest.npz")
names = list(d["names"])
V, F, G, W, V0 = d["v"], d["f"], d["g"], d["W"], d["v0"]
MX = np.array([-1.0, 1, 1])


def cap(v, f):
    """Close every boundary loop with a fan; f is quads, returns triangles."""
    import topo
    t = topo.Topo(v, f)
    tri = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
    for l in t.boundary_loops():
        c = len(v)
        v = np.concatenate([v, v[l].mean(0)[None]])
        tri = np.concatenate([tri, [[l[i], l[(i + 1) % len(l)], c] for i in range(len(l))]])
    return v, tri


def levelset(v, tri, lo, hi, h, band):
    g = openvdb.FloatGrid.createLevelSetFromPolygons((np.asarray((v - lo) / h, np.float64)), triangles=tri.astype(np.uint32),
                                                     transform=openvdb.createLinearTransform(1.0), halfWidth=float(band))
    n = np.ceil((np.array(hi) - lo) / h).astype(int) + 1
    a = np.empty(tuple(n), np.float32)
    g.copyToArray(a, ijk=(0, 0, 0))
    return a * h


def blur(a, s):
    r = int(np.ceil(2.5 * s))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2)
    k /= k.sum()
    for ax in range(3):
        p = np.pad(a, [(r, r) if i == ax else (0, 0) for i in range(3)], mode="edge")
        p = np.moveaxis(p, ax, 0)
        out = sum(k[i] * p[i:i + a.shape[ax]] for i in range(2 * r + 1))
        a = np.moveaxis(out, 0, ax)
    return a


def to_mesh(a, org, h):
    b = np.clip(a, -5 * h, 5 * h).astype(np.float32)
    for ax in range(3):
        s = [slice(None)] * 3
        s[ax] = [0, -1]
        b[tuple(s)] = np.maximum(b[tuple(s)], h)
    g = openvdb.FloatGrid(5 * h)
    g.copyFromArray(b)
    p, q = g.convertToQuads(isovalue=0.0)
    p = p.astype(float) * h + org
    q = q.astype(int)
    for _ in range(2):
        n = grad(b, org, h, p)
        p -= np.clip(sample(b, org, h, p) / np.maximum((n * n).sum(1), .1), -h, h)[:, None] * n * 0.8
    n = unit(grad(b, org, h, p, 1.0))
    fn = np.cross(p[q[:, 1]] - p[q[:, 0]], p[q[:, 2]] - p[q[:, 0]])
    if (fn * n[q[:, 0]]).sum() < 0:
        q = q[:, ::-1]
    return p, q, n


def save(name, p, q, n, target, w, extra=None, mirror=True, plain=None):
    """Save hi and low versions for the left side and mirrored for the right side.
    plain: (p, q) of a version without fine relief to build the light mesh from."""
    t = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    ob = B.mesh_obj(name, *(plain or (p, q)))
    m = ob.modifiers.new("d", "DECIMATE")
    m.ratio = target / (2 * len(ob.data.polygons))
    lv, lf = B.get_mesh(ob, evaluated=True)
    lf = L.drop_crumbs(lf)
    lv, lf, _ = L.compact(lv, lf)
    if name == "shoes":
        lv[:, 1] = np.maximum(lv[:, 1], 0)                # soles exactly on the ground
    bpy.data.objects.remove(ob)
    for s in ("l", "r") if mirror else ("",):
        mm = MX if s == "r" else np.ones(3)
        flip = (lambda f: f[:, ::-1]) if s == "r" else (lambda f: f)
        x = {} if extra is None else extra
        np.savez(L.WORK + f"/hp_{name}{'_' + s if s else ''}.npz", v=(p * mm).astype(np.float32), f=flip(t).astype(np.int32), n=(n * mm).astype(np.float32), **x)
        lw = w(lv)
        if s == "r":
            sw = [BI[b[:-2] + ("_r" if b.endswith("_l") else "_l")] if b.endswith(("_l", "_r")) else BI[b] for b in L.BONES]
            lw = lw[:, sw]
        np.savez(L.WORK + f"/lp_{name}{'_' + s if s else ''}.npz", v=lv * mm, f=flip(lf), W=lw)
    print(name, "hi", len(t), "low", len(lf), flush=True)


def one(b):
    a = np.zeros(20)
    a[BI[b]] = 1
    return a


# ------------------------------------------------------------------------------------------------ glove
def glove():
    wr, el = rg.P[BI["hand_l"]], rg.P[BI["forearm_l"]]
    ax = unit(wr - el)
    f = F[G == names.index("body")]
    c = V[f].mean(1)
    keep = (c[:, 0] > 0) & (((c - el) @ ax) > 0.10) & (W[f][:, :, [BI["forearm_l"], BI["hand_l"]]].sum(2).mean(1) > 0.9)
    v, f, idx = L.compact(V, f[keep])
    n0 = L.vertex_normals(V0, F[G == names.index("body")])[idx]           # normals of the open hand
    # palm normal of the open hand: from the hold frame carried back is messy; use the flat-hand vertices directly
    hv = V0[idx][W[idx][:, BI["hand_l"]] > 0.9]
    u_, s_, vt = np.linalg.svd(hv - hv.mean(0), full_matrices=False)
    pn = vt[2]
    b = np.load(L.WORK + "/body.npz")
    bn = list(b["bones"])
    tip = b["tails"][bn.index("finger3-3.L")] - b["heads"][bn.index("finger3-1.L")]
    if pn @ tip < 0:                                                        # relaxed fingers bend towards the palm
        pn = -pn
    dorsal = -(n0 @ pn)
    WB = b["W"][idx]
    fing = np.stack([sum(WB[:, bn.index(f"finger{k}-{j}.L")] for j in (1, 2, 3)) for k in range(1, 6)], 1)
    seg = np.stack([sum(WB[:, bn.index(f"finger{k}-{j}.L")] for k in range(1, 6)) for j in (1, 2, 3)], 1)
    e = L.edges_of(f)
    dorsal = L.smooth_fast(dorsal, e, len(v), 4, 0.5)
    vs = L.smooth_fast(v, e, len(v), 2, 0.35, fixed=np.unique(L.boundary_edges(f)))    # soften nails and knuckle wrinkles
    vc, tri = cap(vs, f)
    h = 0.0011
    lo, hi = vs.min(0) - 0.012, vs.max(0) + 0.012
    a = levelset(vc, tri, lo, hi, h, 9)
    a = blur(a, 0.8) - 0.0019
    X, Y, Z = np.meshgrid(*[lo[i] + np.arange(a.shape[i]) * h for i in range(3)], indexing="ij")
    t = (X - wr[0]) * ax[0] + (Y - wr[1]) * ax[1] + (Z - wr[2]) * ax[2]
    # cuff: elastic band with a pull tab, open end hidden in the sleeve
    a = a - 0.0012 * smoothstep(-0.0105, -0.0125, t) * smoothstep(-0.030, -0.022, t)
    a = a + 0.0032 * smoothstep(-0.018, -0.034, t)
    a = a + 0.0010 * np.exp(-((t + 0.0245) / 0.0012) ** 2) * (t < 0)
    a = H.smax(a, -(t + 0.050), 0.002)
    # the bar must fit: carve the grip radius out of the palm side
    c0, xh = rg.hold_P[0], rg.hold_R[0][:, 0]
    q = np.stack([X - c0[0], Y - c0[1], Z - c0[2]], -1)
    al = q @ xh
    rad = np.sqrt(np.maximum((q * q).sum(-1) - al * al, 0))
    a = H.smax(a, 0.0157 - rad, 0.0015)
    del X, Y, Z, q
    p, q, n = to_mesh(a, lo, h)
    # surface details as displacement
    bvh = BVHTree.FromPolygons(v.tolist(), f.tolist())
    near = np.array([bvh.find_nearest(x)[2] for x in p])
    cd = V[idx][f[near]]
    wgt = 1 / np.maximum(np.linalg.norm(cd - p[:, None], axis=2), 1e-5) ** 2
    wgt /= wgt.sum(1, keepdims=True)
    A = lambda arr: (arr[f[near]] * (wgt[..., None] if arr.ndim == 2 else wgt)).sum(1)
    qd = np.concatenate([q, ])
    e2 = L.edges_of(q)
    dl, fg, sg = (L.smooth_fast(A(k), e2, len(p), 6, 0.5) for k in (dorsal, fing, seg))
    t = (p - wr) @ ax
    fmax = fg.max(1)
    # knuckle guards: raised soft armour on the back of each finger's first segment and over the knuckles
    kn = np.stack([b["heads"][bn.index(f"finger{k}-1.L")] for k in range(2, 6)])
    A_, T_ = None, None
    disp = np.zeros(len(p))
    s1 = smoothstep(0.62, 0.70, sg[:, 0] * (1 - fg[:, 0])) * smoothstep(0.45, 0.60, dl)
    s2 = smoothstep(0.62, 0.70, sg[:, 1] * (1 - fg[:, 0])) * smoothstep(0.45, 0.60, dl)
    disp += 0.0011 * s1 + 0.0009 * s2
    back = smoothstep(0.55, 0.70, dl) * (1 - smoothstep(0.05, 0.25, fmax)) * smoothstep(0.046, 0.052, t)
    rib = 0.5 + 0.5 * np.cos(2 * np.pi * t / 0.0075)
    disp += back * (0.0010 + 0.0006 * smoothstep(0.35, 0.65, rib))
    # seam between back and palm
    disp -= 0.0007 * np.exp(-((dl - 0.02) / 0.05) ** 2) * (t > -0.01)
    disp = L.smooth_fast(disp, e2, len(p), 1, 0.4)
    p = p + n * disp[:, None]
    n = L.vertex_normals(p, q)

    def w(x):
        tt = (x - wr) @ ax
        k = smoothstep(-0.034, 0.006, tt)[:, None]
        return k * one("hand_l") + (1 - k) * one("forearm_l")
    save("gloves", p, q, n, 1450, w, dict(dorsal=dl.astype(np.float32), finger=fg.astype(np.float32), seg=sg.astype(np.float32), t=t.astype(np.float32)))


# ------------------------------------------------------------------------------------------------ shoe
SX = 0.1965                                             # centre line of the left foot


def sole_outline(x, z):
    """x: outwards from the centre line of the left shoe."""
    pts = [(0.004, 0.2420), (0.030, 0.2340), (0.0475, 0.2020), (0.0535, 0.1600), (0.0480, 0.1050), (0.0385, 0.0500), (0.0380, 0.0050),
           (0.0330, -0.0420), (0.0140, -0.0650), (-0.0140, -0.0650), (-0.0330, -0.0420), (-0.0370, 0.0050), (-0.0370, 0.0500), (-0.0440, 0.1050),
           (-0.0500, 0.1600), (-0.0440, 0.2100), (-0.0230, 0.2420)]
    p = np.array(pts)
    for _ in range(3):                                  # Chaikin: a smooth last instead of a polygon
        p = np.stack([0.75 * p + 0.25 * np.roll(p, -1, 0), 0.25 * p + 0.75 * np.roll(p, -1, 0)], 1).reshape(-1, 2)
    return H.polygon(x, z, p) + 0.0008


def shoe():
    f = F[G == names.index("helper-tights")]
    c = V[f].mean(1)
    f = f[(c[:, 0] > 0) & (c[:, 1] < 0.17)]
    v, f, _ = L.compact(V, f)
    e = L.edges_of(f)
    v = L.smooth_fast(v, e, len(v), 3, 0.4, fixed=np.unique(L.boundary_edges(f)))
    vc, tri = cap(v, f)
    h = 0.0013
    lo, hi = np.array([SX - 0.072, -0.004, -0.086]), np.array([SX + 0.072, 0.165, 0.262])
    a = levelset(vc, tri, lo, hi, h, 11)
    a = blur(a, 2.0) - 0.0062
    X, Y, Z = np.meshgrid(*[lo[i] + np.arange(a.shape[i]) * h for i in range(3)], indexing="ij")
    x = X - SX
    spring = 0.010 * smoothstep(0.165, 0.245, Z) + 0.004 * smoothstep(-0.03, -0.065, Z)
    out = sole_outline(x, Z)
    # upper: foot last plus padding, squared off at the toe by the sole outline
    up = H.smax(a - 0.0015 * smoothstep(0.12, 0.20, Z), out + 0.0022, 0.009)
    toe = 0.0028 * H.plateau(Z - (0.176 + 2.2 * x * x), 0.0016) if hasattr(H, "plateau") else 0
    heel = 0.0024 * H.plateau(-0.008 - 0.35 * (Y - 0.03) - Z, 0.0016) * smoothstep(0.100, 0.094, Y)
    rand = 0.0016 * H.plateau(0.0415 + 0.012 * smoothstep(0.13, 0.20, Z) - Y, 0.0014)
    up = up - toe - np.maximum(heel, rand)
    collar = 0.1120 + 0.16 * np.clip(Z - 0.030, 0, 0.05) + 0.10 * np.clip(-0.02 - Z, 0, 1)
    U0 = up.copy()
    # tongue
    ton = H.smax(np.abs(up + 0.0005) - 0.0032, np.abs(x + 0.002) - 0.0235, 0.004)
    ton = H.smax(ton, 0.048 - Z, 0.003)
    ton = H.smax(ton, Y - (collar + 0.018), 0.004)
    up = H.smax(up, (Y - collar), 0.004)
    up = H.smax(up, -np.maximum(a + 0.0062 - 0.0005, -(Y - collar + 0.030)), 0.003)      # opening
    bead = np.hypot(U0 + 0.0030, Y - collar + 0.004) - 0.0058
    up = H.smin(up, np.where(Z < 0.062, bead, 1), 0.004)
    # eyestay: raised edge either side of the lacing
    zc = Z
    lane = np.abs(x + 0.002) - (0.0165 + 0.03 * np.clip(0.16 - Z, 0, 1))
    top = (Z > 0.055) & (Z < 0.170)
    stay = 0.0016 * H.plateau(lane, 0.0012) * H.plateau(0.0150 - lane, 0.0014) * smoothstep(0.050, 0.060, Z) * smoothstep(0.172, 0.160, Z)
    up = up - stay
    up = H.smin(up, ton, 0.002)
    up_plain = up
    # laces
    for k in range(5):
        zk = 0.086 + 0.0165 * k
        for sgn in (1, -1):
            zz = Z - zk - sgn * 0.16 * (x + 0.002)
            l = np.hypot(zz, U0 + (-0.0030 if sgn > 0 else -0.0036)) - 0.0021
            l = np.maximum(l, np.abs(x + 0.002) - 0.0255)
            up = H.smin(up, np.where(top | True, l, 1), 0.0006)
    # ankle strap with a pull tab
    st = H.smax(np.abs(U0 - 0.0032) - 0.0022, np.abs((Z - 0.066) * 0.80 - (Y - 0.108) * 0.60) - 0.0125, 0.0014)
    st = np.where((Z > 0.02) & (Y > 0.040), st, 1)
    st = H.smax(st, 0.052 - Y, 0.001)
    up = H.smin(up, st, 0.0006)
    up_plain = H.smin(up_plain, st, 0.0006)
    # sole: thick cup sole with a groove and a lugged bottom
    s_top = 0.0265 + spring * 0.9 + 0.0030 * smoothstep(0.19, 0.24, Z)
    yb = spring
    wall = out - 0.0008 * np.cos((Y - 0.014) / 0.014 * np.pi)
    sole = H.smax(H.smax(wall, Y - s_top, 0.003), yb - Y, 0.003)
    pl, ql, _ = to_mesh(H.smin(up_plain, H.smax(H.smax(out, Y - s_top, 0.003), yb - Y, 0.003), 0.0010), lo, h)
    sole = H.smax(sole, -(np.hypot(out - 0.0002, Y - s_top + 0.0085) - 0.0013), 0.0008)
    sole = H.smax(sole, -(np.hypot(out - 0.0002, Y - s_top + 0.0170) - 0.0010), 0.0008)
    gx, gz = x / 0.0150, Z / 0.0130
    row = np.floor(gx)
    lug = np.maximum(np.abs(np.mod(gx, 1) - 0.5) - 0.33, np.abs(np.mod(gz + 0.5 * np.mod(row, 2), 1) - 0.5) - 0.33) * 0.014
    cut = np.maximum(-lug, Y - yb - 0.0042)
    cut = np.maximum(cut, out + 0.0050)
    sole = H.smax(sole, -cut, 0.0012)
    s = H.smin(up, sole, 0.0010)
    p, q, n = to_mesh(s, lo, h)
    # part id for painting: 0 upper, 1 sole, 2 laces, 3 strap, 4 tongue/collar lining, 5 toe/heel/rand
    ix = [np.clip(((p[:, i] - lo[i]) / h).round().astype(int), 0, s.shape[i] - 1) for i in range(3)]
    at = lambda arr: np.asarray(arr)[ix[0], ix[1], ix[2]]
    pid = np.zeros(len(p))
    pid[at(np.maximum(np.maximum(toe, heel), rand)) > 0.0010] = 5
    pid[np.abs(at(ton)) < 0.0016] = 4
    pid[(np.abs(at(np.where(Z < 0.062, bead, 1))) < 0.0016)] = 4
    lc = np.min([np.maximum(np.hypot(Z - (0.086 + 0.0165 * k) - sgn * 0.16 * (x + 0.002), U0 - (0.0030 if sgn > 0 else 0.0036)) - 0.0021, np.abs(x + 0.002) - 0.0255)
                 for k in range(5) for sgn in (1, -1)], axis=0)
    pid[np.abs(at(lc)) < 0.0011] = 2
    pid[np.abs(at(st)) < 0.0012] = 3
    pid[np.abs(at(sole)) < 0.0013] = 1

    def w(x_):
        return np.tile(one("foot_l"), (len(x_), 1))
    save("shoes", p, q, n, 950, w, dict(pid=pid.astype(np.int8)), plain=(pl, ql))


# ------------------------------------------------------------------------------------------------ neck and socks
def tubes():
    import topo
    f = F[G == names.index("helper-tights")]
    v, f, idx = L.compact(V, f)
    w = W[idx]
    t = topo.Topo(v, f)
    rings = t.rings() + t.boundary_loops()

    def tube(sel, n, name, extend=None, off=0.0, drop=2):
        rs = sorted([r for r in rings if len(r) == n and sel(v[r].mean(0))], key=lambda r: v[r].mean(0)[1])
        P, Wt = [], []
        for r in rs:
            c = v[r].mean(0)
            a = np.arctan2(v[r][:, 0] - c[0], v[r][:, 2] - c[2])
            o = np.argsort(a)
            pr = v[np.array(r)[o]]
            P.append(pr + unit((pr - c) * [1, 0, 1]) * off)
            Wt.append(w[np.array(r)[o]])
        if extend is not None:
            P.append(P[-1] + extend); Wt.append(Wt[-1])
        P, Wt = np.array(P), np.array(Wt)
        m, k = len(P), P.shape[1]
        def grid(P_):
            m, k = P_.shape[:2]
            q = np.array([[i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j] for i in range(m - 1) for j in range(k)])
            return P_.reshape(-1, 3), q
        hv, hq = grid(P)
        for _ in range(2):
            hv, hq, *_r = topo.subdivide(hv, hq)
        nn = L.vertex_normals(hv, hq)
        cc = hv.mean(0)
        if (nn * (hv - cc) * [1, 0, 1]).sum() < 0:
            hq, nn = hq[:, ::-1], -nn
        P2, W2 = P[:, ::drop], Wt[:, ::drop]
        lv, lq = grid(P2)
        ln = L.vertex_normals(lv, lq)
        if (ln * (lv - cc) * [1, 0, 1]).sum() < 0:
            lq = lq[:, ::-1]
        tri = lambda q: np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
        np.savez(L.WORK + f"/hp_{name}.npz", v=hv.astype(np.float32), f=tri(hq).astype(np.int32), n=nn.astype(np.float32))
        lw = W2.reshape(-1, 20)
        np.savez(L.WORK + f"/lp_{name}.npz", v=lv, f=tri(lq), W=lw / lw.sum(1, keepdims=True))
        print(name, "low", len(lq) * 2)
    tube(lambda c: abs(c[0]) < 0.02 and 1.53 < c[1] < 1.62, 26, "skin", np.array([0, 0.045, 0.012]), -0.0045, 1)
    tube(lambda c: c[0] > 0.1 and 0.075 < c[1] < 0.165, 18, "sock_l", None, -0.0040)
    tube(lambda c: c[0] < -0.1 and 0.075 < c[1] < 0.165, 18, "sock_r", None, -0.0040)


if __name__ == "__main__":
    B.clear()
    which = L.argv() or ["glove", "shoe", "tubes"]
    for k in which:
        globals()[k]()
