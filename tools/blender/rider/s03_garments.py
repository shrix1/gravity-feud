"""Stage 3: sewing patterns. Jersey and trousers are cut from the MakeHuman 'tights' helper along its own edge
rings, given ease, split into real garment panels (UV islands at metric scale) and subdivided for the cloth solver."""
import os
import sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import bmesh
from mathutils.bvhtree import BVHTree
import lib as L
import blib as B
import rig as RG
import topo
from lib import unit, smoothstep, BI

d = np.load(L.WORK + "/rest.npz")
names = list(d["names"])
rg = RG.Rig.load()
F, G, V, W = d["f"], d["g"], d["v"], d["W"]
tv, tf, tidx = L.compact(V, F[G == names.index("helper-tights")])
tW = W[tidx]
T = topo.Topo(tv, tf)
rings = T.rings()


def ring_near(n, c, side=1):
    """Ring with n vertices whose centre is nearest to c."""
    best = min((r for r in rings if len(r) == n), key=lambda r: np.linalg.norm(tv[r].mean(0) - c))
    return best


def body_bvh(pad=True):
    bv, bf, bi = L.compact(V, F[G == names.index("body")])
    n = L.vertex_normals(bv, bf)
    if pad:
        bv = bv + n * pad_height(bv, n)[:, None]
    return bv, bf, W[bi], L.vertex_normals(bv, bf)


def pad_height(v, n):
    """Protection under the kit: knee pads (hard cap plus soft sleeve) and a slim spine plate."""
    h = np.zeros(len(v))
    for s in "lr":
        k = rg.P[BI["shin_" + s]]
        axis = unit(rg.P[BI["foot_" + s]] - rg.P[BI["thigh_" + s]])
        q = v - k
        t = q @ axis
        rad = q - t[:, None] * axis
        ang = np.degrees(np.arctan2(rad[:, 0], rad[:, 2]))
        near = (np.linalg.norm(rad, axis=1) < 0.12)
        cap = (1 - smoothstep(0.75, 1.0, np.sqrt((np.clip(t - 0.005, -1, 1) / 0.088) ** 2 + (ang / 62) ** 2)))
        sleeve = (1 - smoothstep(0.115, 0.135, np.abs(t - 0.01)))
        h += near * (0.019 * cap + 0.0045 * sleeve)
    u = v[:, 0] / 0.085
    w = (v[:, 1] - 1.27) / 0.165
    back = (n[:, 2] < -0.35) & (np.abs(v[:, 0]) < 0.12)
    h += back * 0.011 * (1 - smoothstep(0.80, 1.0, (np.abs(u) ** 3 + np.abs(w) ** 3) ** (1 / 3)))
    return h


def extrude_rows(v, f, w, loop, targets):
    """Append quad rows below an (ordered) boundary loop; targets: list of (n,3) positions."""
    prev = list(loop)
    nf = [f]
    # orientation: match the winding of the face that owns the first edge
    a, b = loop[0], loop[1]
    q = next(q for q in f.tolist() if a in q and b in q)
    fwd = q[(q.index(a) + 1) % 4] == b                    # the owning face runs a->b
    for tg in targets:
        i0 = len(v)
        v = np.concatenate([v, tg]); w = np.concatenate([w, w[loop]])
        cur = list(range(i0, i0 + len(loop)))
        rows = []
        for i in range(len(loop)):
            j = (i + 1) % len(loop)
            rows.append([prev[j], prev[i], cur[i], cur[j]] if fwd else [prev[i], prev[j], cur[j], cur[i]])
        nf.append(np.array(rows))
        prev = cur
    return v, np.concatenate(nf), w, prev


def push_out(v, bvh, gap, fixed=None):
    """Move vertices to at least gap outside the body."""
    out = v.copy()
    for i, p in enumerate(L.g2b(v)):
        co, no, _, dist = bvh.find_nearest(p)
        sd = (p - np.array(co)) @ np.array(no)
        s = np.sign(sd) * dist
        g = gap[i] if np.ndim(gap) else gap
        if s < g:
            out[i] = L.b2g(np.array(co) + np.array(no) * g)
    return out


bv, bf, bW, bn = body_bvh()
BVH = BVHTree.FromPolygons(L.g2b(bv).tolist(), bf.tolist())
np.savez(L.WORK + "/padbody.npz", v=bv, f=bf, W=bW)

arm_w = lambda w: w[:, [BI["upperarm_l"], BI["forearm_l"], BI["hand_l"], BI["upperarm_r"], BI["forearm_r"], BI["hand_r"]]].sum(1)


def arm_param(v, s):
    """Distance along the arm from the shoulder joint (m)."""
    S, E_, H = (rg.P[BI[b + "_" + s]] for b in ("upperarm", "forearm", "hand"))
    ax = unit(H - S)
    return (v - S) @ ax, ax, np.linalg.norm(H - S)


def envelope(v, axis_c, y_targets, clearance, mask=None):
    """Largest horizontal body radius per angle in a height window -> smooth ring positions."""
    raise NotImplementedError


# ------------------------------------------------------------------------------------------------ jersey
def jersey():
    waist = ring_near(36, np.array([0, 1.032, 0.017]))
    neck = ring_near(26, np.array([0, 1.555, 0.015]))
    seed = int(np.argmin(np.linalg.norm(tv[tf].mean(1) - np.array([0, 1.30, 0.16]), axis=1)))
    keep = T.flood(seed, topo.pairs(waist) + topo.pairs(neck))
    v, f, idx = L.compact(tv, tf[keep])
    w = tW[idx]
    m = {o: i for i, o in enumerate(idx)}
    waist = [m[i] for i in waist]
    neck = [m[i] for i in neck]
    # hem: a straight-hanging tube that clears hips and trousers
    th = np.arctan2(v[waist][:, 0], v[waist][:, 2])
    hp = tv[(tv[:, 1] > 0.80) & (tv[:, 1] < 1.06) & (np.abs(tv[:, 0]) < 0.30)]
    ha = np.arctan2(hp[:, 0], hp[:, 2] - 0.0)
    rows = []
    hem_y = 0.952
    cz = 0.0
    n = 3
    for k in range(1, n + 1):
        t = k / n
        P = []
        for i, a in zip(waist, th):
            dirv = np.array([np.sin(a), 0, np.cos(a)])
            sup = (hp @ dirv).max()                       # support function = convex hull of the hips
            r0 = v[i] @ dirv
            # intersection of the support line family: use support radius damped at the corners
            r = max(r0, 0) * (1 - smoothstep(0, .6, t)) + (sup * 0.93 + 0.002) * smoothstep(0, .6, t)
            back = 0.5 - 0.5 * np.cos(a)
            y = v[i][1] * (1 - t) + (hem_y - 0.016 * back) * t
            P.append([dirv[0] * r, y, dirv[2] * r + cz])
        rows.append(np.array(P))
    v, f, w, hem = extrude_rows(v, f, w, waist, rows)
    # collar: two short rows standing up, following the neck
    nb = v[neck]
    c = nb.mean(0)
    up = np.array([0, 1.0, 0.18])
    rows = [nb + up * 0.010 + unit(nb - c) * -0.002, nb + up * 0.021 + unit(nb - c) * -0.003]
    v, f, w, col = extrude_rows(v, f, w, neck, rows)
    t = topo.Topo(v, f)
    bl = t.boundary_loops()
    cuffs = {}
    for l in bl:
        cc = v[l].mean(0)
        if len(l) == 12:
            cuffs["l" if cc[0] > 0 else "r"] = l
    # ---- ease
    e = L.edges_of(f)
    aw = arm_w(w)
    s = L.smooth_fast(v, e, len(v), 6, 0.5, fixed=np.array(sorted(set(hem) | set(col) | set(cuffs["l"]) | set(cuffs["r"]))))
    nrm = L.vertex_normals(s, f)
    y = v[:, 1]
    ease = 0.030 + 0.004 * smoothstep(1.35, 1.15, y)
    ease = ease * (1 - 0.72 * smoothstep(1.40, 1.50, y))
    ease = np.where(y < 1.04, 0.030, ease)
    for sd in "lr":
        tt, ax, ln = arm_param(v, sd)
        q = tt / ln
        side = (v[:, 0] > 0) if sd == "l" else (v[:, 0] < 0)
        se = np.interp(q, [-.1, 0.05, 0.25, 0.5, 0.75, 0.93, 1.0], [0.012, 0.016, 0.026, 0.031, 0.022, 0.013, 0.010])
        k = smoothstep(0.35, 0.9, aw) * side
        ease = ease * (1 - k) + se * k
    ease[neck] = 0.006
    ease[col] = 0.006
    v2 = s + nrm * ease[:, None]
    v2[:, 1] = np.where(y < 1.04, v[:, 1], v2[:, 1])
    v2[col] = v[col] + nrm[col] * 0.004
    # fill the hollow of the lower back and waist: the cloth spans from the shoulder blades to the hips
    tor = (aw < 0.25) & (y > 0.9) & (y < 1.40)
    c0 = np.array([0, 0, 0.0])
    ang = np.arctan2(v2[:, 0], v2[:, 2])
    rad = np.hypot(v2[:, 0], v2[:, 2])
    for i in np.where(tor)[0]:
        same = tor & (np.abs(np.angle(np.exp(1j * (ang - ang[i])))) < 0.12)
        yi = y[i]
        up_, dn = same & (y >= yi), same & (y <= yi)
        if up_.any() and dn.any():
            ru, rd = rad[up_], rad[dn]
            yu, yd = y[up_], y[dn]
            best = rad[i]
            for a_, ya in zip(ru, yu):                    # upper concave envelope of radius over height
                for b_, yb in zip(rd, yd):
                    if ya - yb > 1e-4:
                        best = max(best, b_ + (a_ - b_) * (yi - yb) / (ya - yb))
            k = 0.80
            r = rad[i] + (best - rad[i]) * k
            v2[i, 0], v2[i, 2] = np.sin(ang[i]) * r, np.cos(ang[i]) * r
    # sleeves a little longer than the arm: this is what makes them gather
    for sd in "lr":
        tt, ax, ln = arm_param(v2, sd)
        side = (v2[:, 0] > 0) if sd == "l" else (v2[:, 0] < 0)
        k = smoothstep(0.03, 0.10, tt) * side
        v2 += (k * np.maximum(tt - 0.03, 0) * 0.06)[:, None] * ax
    v2 = L.smooth_fast(v2, e, len(v2), 2, 0.4, fixed=np.array(sorted(set(hem) | set(col) | set(cuffs["l"]) | set(cuffs["r"]))))
    # ---- panels
    arm = {}
    for sd, sg in (("l", 1), ("r", -1)):
        r12 = [r for r in t.rings() if len(r) == 12]
        arm[sd] = min(r12, key=lambda r: np.linalg.norm(v[r].mean(0) - np.array([sg * 0.245, 1.431, 0.009])))
    seams = {}
    seams["collar"] = topo.pairs(neck)
    for sd, sg in (("l", 1), ("r", -1)):
        ah = arm[sd]
        seams["armhole_" + sd] = topo.pairs(ah)
        top = ah[int(np.argmax(v[ah][:, 1]))]
        bot = ah[int(np.argmin(v[ah][:, 1]))]
        # shoulder seam: neck side point -> top of the armhole, slightly behind the ridge
        nk = min(neck, key=lambda i: abs(v[i][2] - v[neck][:, 2].mean()) + (0 if v[i][0] * sg > 0 else 9))
        seams["shoulder_" + sd] = topo.pairs(t.path(nk, top, lambda a, b: np.linalg.norm(v[a] - v[b]) * (1 + 60 * abs(v[b][2] - 0.012))), False)
        # side seam: walk straight down one column of the mesh from the armpit
        # first inwards along the armpit fold, then down the torso
        walk = [bot, min((i for i in t.ve[bot] if i not in ah), key=lambda i: abs(v[i][0]))]
        while walk[-1] not in hem and len(walk) < 60:
            n_ = t.across(walk[-2], walk[-1])
            if n_ is None or len(t.ve[walk[-1]]) != 4 or n_ in walk:
                n_ = min((i for i in t.ve[walk[-1]] if i not in walk), key=lambda i: v[i][1] + 1.5 * abs(v[i][2] - v[walk[-1]][2]) + 0.5 * abs(v[i][0]))
            walk.append(n_)
        print("side seam", sd, len(walk), "z range", v[walk][:, 2].min().round(3), v[walk][:, 2].max().round(3))
        seams["side_" + sd] = topo.pairs(walk, False)
        cb = min(cuffs[sd], key=lambda i: v[i][1])
        S, H = rg.P[BI["upperarm_" + sd]], rg.P[BI["hand_" + sd]]
        ax = unit(H - S)
        dn_ = unit(np.array([0, -1, 0]) - ax * -ax[1])
        def cu(a, b):
            q = v[b] - S
            q = q - ax * (q @ ax)
            c_ = unit(q) @ dn_
            return np.linalg.norm(v[a] - v[b]) * (1 + 12 * (1 - c_))
        seams["under_" + sd] = topo.pairs(t.path(bot, cb, cu), False)
    return dict(v=v2, f=f, w=w, body=v, seams=seams, hem=hem, collar=col, cuff_l=cuffs["l"], cuff_r=cuffs["r"], neck=neck)


# ------------------------------------------------------------------------------------------------ trousers
def pants():
    waist = ring_near(36, np.array([0, 1.097, 0.033]))
    ank = [ring_near(18, np.array([sg * 0.195, 0.139, 0.015])) for sg in (1, -1)]
    seed = int(np.argmin(np.linalg.norm(tv[tf].mean(1) - np.array([0, 1.0, 0.12]), axis=1)))
    keep = T.flood(seed, topo.pairs(waist) + topo.pairs(ank[0]) + topo.pairs(ank[1]))
    v, f, idx = L.compact(tv, tf[keep])
    w = tW[idx]
    m = {o: i for i, o in enumerate(idx)}
    waist = [m[i] for i in waist]
    ank = [[m[i] for i in a] for a in ank]
    cuffs = []
    for a in ank:
        b = v[a]
        c = b.mean(0)
        r1 = b + (b - c) * np.array([0.05, 0, 0.05]) + np.array([0, -0.020, 0.0])
        r2 = b + (b - c) * np.array([0.10, 0, 0.10]) + np.array([0, -0.036, 0.002])
        for r in (r1, r2):
            r[:, 1] = r[:, 1] * 0.35 + r[:, 1].mean() * 0.65
        v, f, w, cur = extrude_rows(v, f, w, a, [r1, r2])
        cuffs.append(cur)
    t = topo.Topo(v, f)
    e = L.edges_of(f)
    fx = np.array(sorted(set(waist) | set(cuffs[0]) | set(cuffs[1])))
    # keep the cleft and the crotch from being shrink-wrapped
    s = L.smooth_fast(v, e, len(v), 10, 0.5, fixed=fx)
    nrm = L.vertex_normals(s, f)
    y = v[:, 1]
    ease = np.interp(y, [0.10, 0.14, 0.24, 0.34, 0.44, 0.50, 0.56, 0.64, 0.78, 0.92, 1.0, 1.06, 1.12],
                     [0.010, 0.010, 0.015, 0.015, 0.015, 0.014, 0.016, 0.018, 0.020, 0.017, 0.013, 0.008, 0.005])
    # extra room behind the knee and over the calf
    back = np.clip(-nrm[:, 2], 0, 1)
    ease += 0.008 * back * np.interp(y, [0.2, 0.32, 0.48, 0.58, 0.7], [0, 1, 1, 1, 0])
    # inner thighs must not collide
    inner = np.clip(-nrm[:, 0] * np.sign(v[:, 0]), 0, 1) * (np.abs(v[:, 0]) < 0.12)
    ease *= 1 - 0.55 * inner * smoothstep(0.62, 0.86, y)
    v2 = s + nrm * ease[:, None]
    sg = np.sign(v[:, 0])
    legs = (y < 0.885) & (np.abs(v[:, 0]) > 1e-4)
    v2[legs, 0] = np.where(np.abs(v2[legs, 0]) < 0.006, sg[legs] * 0.006, v2[legs, 0])
    # a bit of extra leg length so the cloth stacks behind the knee and above the cuff
    k = smoothstep(0.92, 0.60, y)
    v2[:, 1] -= 0.0 * k
    v2 = L.smooth_fast(v2, e, len(v2), 2, 0.4, fixed=fx)
    # ---- panels: outseam, inseam and the centre seam
    seams = {}
    front = min(waist, key=lambda i: abs(v[i][0]) + (0 if v[i][2] > 0 else 9))
    rear = min(waist, key=lambda i: abs(v[i][0]) + (0 if v[i][2] < 0 else 9))
    cr = int(np.argmin(np.where(np.abs(v[:, 0]) < 0.004, y, 9)))
    cost_c = lambda a, b: np.linalg.norm(v[a] - v[b]) + (0 if abs(v[b][0]) < 1e-4 else 50)
    seams["centre_f"] = topo.pairs(t.path(front, cr, cost_c), False)
    seams["centre_b"] = topo.pairs(t.path(rear, cr, cost_c), False)
    for k, sd in enumerate("lr"):
        g = 1 if sd == "l" else -1
        hip, kn, an = (rg.P[BI[b + "_" + sd]] for b in ("thigh", "shin", "foot"))
        def off(i, inner):
            p = v[i]
            yy = p[1]
            c = np.array([np.interp(yy, [an[1], kn[1], hip[1]], [an[j], kn[j], hip[j]]) for j in (0, 1, 2)])
            q = unit((p - c) * np.array([1, 0, 1]))
            return 1 - q @ np.array([-g if inner else g, 0, 0])
        ci = min(cuffs[k], key=lambda i: off(i, True))
        co = min(cuffs[k], key=lambda i: off(i, False))
        wo = min(waist, key=lambda i: abs(v[i][2] - 0.02) + (0 if v[i][0] * g > 0 else 9))
        seams["in_" + sd] = topo.pairs(t.path(cr, ci, lambda a, b: np.linalg.norm(v[a] - v[b]) * (1 + 10 * off(b, True) + (50 if v[b][0] * g < -0.001 else 0))), False)
        seams["out_" + sd] = topo.pairs(t.path(wo, co, lambda a, b: np.linalg.norm(v[a] - v[b]) * (1 + 10 * off(b, False))), False)
    return dict(v=v2, f=f, w=w, body=v, seams=seams, waist=waist, cuff_l=cuffs[0], cuff_r=cuffs[1], crotch=[cr])


def drop_slivers(g, uv_seams):
    """Remove seam edges round tiny enclosed face groups."""
    t = topo.Topo(g["v"], g["f"])
    cut = {p for k in uv_seams for p in g["seams"][k]}
    left = set(range(len(g["f"])))
    while left:
        c = t.flood(next(iter(left)), cut)
        left -= set(c.tolist())
        if len(c) < 8:
            for i in c:
                q = g["f"][i].tolist()
                for a, b in zip(q, q[1:] + q[:1]):
                    e = (min(a, b), max(a, b))
                    if g["v"][a][0] <= 1e-6 and g["v"][b][0] <= 1e-6:
                        for k in uv_seams:
                            if e in g["seams"][k]:
                                g["seams"][k] = [x for x in g["seams"][k] if x != e]
                                print("dropped sliver seam", k, e)


def unwrap(g, name, uv_seams):
    """Unwrap the coarse pattern with real seams. Returns per-loop uv in metres, islands."""
    ob = B.mesh_obj("uv_" + name, g["v"], g["f"])
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.edges.ensure_lookup_table()
    es = {(min(a.index, b.index), max(a.index, b.index)): e for e in bm.edges for a, b in [e.verts]}
    for k in uv_seams:
        for p in g["seams"][k]:
            es[p].seam = True
    bm.to_mesh(ob.data)
    bm.free()
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    ob.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="MINIMUM_STRETCH", fill_holes=False, iterations=60, margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(ob.data.loops) * 2, np.float32)
    ob.data.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 4, 2).astype(float)
    bpy.data.objects.remove(ob)
    f, v = g["f"], g["v"]
    # islands by shared uv corners
    key = {}
    par = list(range(len(f)))
    def find(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i
    for i in range(len(f)):
        for k in range(4):
            kk = (f[i, k], round(uv[i, k, 0], 5), round(uv[i, k, 1], 5))
            if kk in key:
                par[find(i)] = find(key[kk])
            else:
                key[kk] = i
    isl = np.array([find(i) for i in range(len(f))])
    _, isl = np.unique(isl, return_inverse=True)
    # metric scale and upright orientation (texture +v = garment up) per island
    info = []
    for k in range(isl.max() + 1):
        fi = isl == k
        P, U = v[f[fi]], uv[fi]
        a3 = 0.5 * np.linalg.norm(np.cross(P[:, 2] - P[:, 0], P[:, 3] - P[:, 1]), axis=1).sum()
        a2 = 0.5 * np.abs((U[:, 2, 0] - U[:, 0, 0]) * (U[:, 3, 1] - U[:, 1, 1]) - (U[:, 2, 1] - U[:, 0, 1]) * (U[:, 3, 0] - U[:, 1, 0])).sum()
        s = np.sqrt(a3 / a2)
        x, h = U.reshape(-1, 2) * s, P.reshape(-1, 3)
        up = h[:, 1] - h[:, 1].mean()
        g2 = np.array([(x[:, 0] - x[:, 0].mean()) @ up, (x[:, 1] - x[:, 1].mean()) @ up])
        a = np.arctan2(g2[0], g2[1])
        Rm = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
        x = x @ Rm.T
        x -= x.min(0)
        uv[fi] = x.reshape(-1, 4, 2)
        c = P.reshape(-1, 3).mean(0)
        info.append((c, x.max(0), a3))
        print(name, "island", k, "faces", fi.sum(), "centre", c.round(2), "size m", x.max(0).round(3), "area", a3.round(3))
    return uv, isl


B.clear()
out = {}
J = jersey()
P = pants()
for name, g, us in (("jersey", J, ["collar", "armhole_l", "armhole_r", "shoulder_l", "shoulder_r", "side_l", "side_r", "under_l", "under_r"]),
                    ("pants", P, ["centre_f", "centre_b", "in_l", "in_r"])):
    drop_slivers(g, us)
    uv, isl = unwrap(g, name, us)
    v, f, w = g["v"], g["f"], g["w"]
    # seam sharpness is carried as "is on seam k" weights: subdivided linearly they give a distance-like falloff
    keys = [k for k in g["seams"]] + [k for k in ("hem", "collar", "cuff_l", "cuff_r", "waist") if k in g]
    S = np.zeros((len(v), len(keys)))
    seam_edges = {}
    for j, k in enumerate(keys):
        if k in g["seams"]:
            S[np.unique(np.array(g["seams"][k])), j] = 1
            seam_edges[k] = np.array(g["seams"][k])
        if k in g and k != "collar" or (k == "collar" and k in g):
            S[np.array(g[k]), j] = 1
            seam_edges[k + "_edge"] = np.array(topo.pairs(g[k]))
    print(name, "coarse", len(v), len(f))
    vb = g["body"]
    e_attrs = [w, S, vb]
    par = np.arange(len(f))
    V_, F_, UV_, A_ = v, f, uv, e_attrs
    for it in range(2):
        V_, F_, UV_, A_, p_ = topo.subdivide(V_, F_, UV_, A_)
        par = par[p_]
        for k in list(seam_edges):                       # follow the seams through the subdivision
            nold = None
        # refine seam polylines: old edge (a,b) -> (a,m),(m,b)
    # clearance and evenness of the starting shape
    bnd = np.unique(L.boundary_edges(F_))
    e = L.edges_of(F_)
    gap = 0.0055 if name == "pants" else 0.0085
    gp = np.full(len(V_), gap)
    for it in range(3):
        V_ = push_out(V_, BVH, gp)
        V_ = L.smooth_fast(V_, e, len(V_), 3, 0.4, fixed=bnd)
    V_ = push_out(V_, BVH, gp)
    wsum = A_[0].sum(1, keepdims=True)
    out[name] = 1
    np.savez(L.WORK + f"/{name}_pattern.npz", v=V_, f=F_, uv=UV_, W=A_[0] / wsum, S=A_[1], skeys=np.array(keys), body=A_[2],
             isl=isl[par], par=par, cv=v, cf=f, cw=w, cS=S, cuv=uv, cisl=isl)
    el = np.linalg.norm(V_[e[:, 0]] - V_[e[:, 1]], axis=1)
    print(name, "sim mesh", len(V_), len(F_), "edge mm mean/min/max", (el.mean() * 1000).round(1), (el.min() * 1000).round(1), (el.max() * 1000).round(1))
