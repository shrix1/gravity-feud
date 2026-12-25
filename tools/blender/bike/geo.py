"""Mesh container, polygon modelling helpers, and the bridge to Blender. Coordinates are glTF (Y up, Z forward)."""
import hashlib, os, math
import numpy as np
import sdf

CACHE = os.environ.get('BIKE_CACHE', '/private/tmp/claude-501/s/528686449658/scratchpad/bike/cache')
QUALITY = 1.0


class M:
    """v[N,3], f list of index tuples, mat, n per-vertex normals (or None: from faces, split above `angle`),
    uv per-loop list matching f (or None: unwrapped into the shared atlas)."""
    def __init__(s, v, f, mat, n=None, uv=None, angle=35., name='', w=1.):
        s.v = np.asarray(v, float).reshape(-1, 3); s.f = [tuple(int(i) for i in q) for q in f]
        s.mat = mat; s.n = None if n is None else np.asarray(n, float); s.uv = uv; s.angle = angle; s.name = name; s.w = w

    def tris(s): return sum(len(q) - 2 for q in s.f)

    def xf(s, R=None, t=None):
        R = np.eye(3) if R is None else np.asarray(R, float); t = np.zeros(3) if t is None else np.asarray(t, float)
        f = s.f if np.linalg.det(R) > 0 else [q[::-1] for q in s.f]
        uv = s.uv if (s.uv is None or np.linalg.det(R) > 0) else [u[::-1] for u in s.uv]
        return M(s.v @ R.T + t, f, s.mat, None if s.n is None else s.n @ R.T, uv, s.angle, s.name, s.w)

    def mir(s): return s.xf(np.diag([-1, 1, 1]))

    def at(s, a, b, ref=None):
        """Move a part built along +Y at the origin so +Y runs from a towards b."""
        ax, sd, up = sdf.frame_from(np.asarray(b, float) - np.asarray(a, float), ref)
        return s.xf(np.stack([sd, ax, np.cross(sd, ax)], 1), a)


def join(ms, name='', mat=None):
    ms = [m for m in ms if m is not None]; v, f, n, uv, o = [], [], [], [], 0
    hasn = all(m.n is not None for m in ms); hasuv = all(m.uv is not None for m in ms)
    for m in ms:
        v.append(m.v); f += [tuple(i + o for i in q) for q in m.f]; o += len(m.v)
        if hasn: n.append(m.n)
        if hasuv: uv += m.uv
    return M(np.vstack(v), f, mat or ms[0].mat, np.vstack(n) if hasn else None, uv if hasuv else None, ms[0].angle, name or ms[0].name, ms[0].w)


# ---------------------------------------------------------------- polygon parts
def lathe(prof, seg, mat, closed=False, angle=35., phase=0., arc=2 * math.pi, uv=None):
    """Revolve (radius, y) rows around +Y. Rows with radius 0 collapse to a point."""
    prof = np.asarray(prof, float); n = len(prof); full = abs(arc - 2 * math.pi) < 1e-6
    ns = seg if full else seg + 1; v = []; idx = np.zeros((n, ns), int)
    for i, (r, y) in enumerate(prof):
        if r < 1e-7:
            idx[i] = len(v); v.append((0, y, 0))
        else:
            for k in range(ns):
                a = phase + arc * k / seg; idx[i, k] = len(v); v.append((r * math.cos(a), y, -r * math.sin(a)))
    f = []; rows = range(n if closed else n - 1)
    for i in rows:
        j = (i + 1) % n
        for k in range(seg):
            l = (k + 1) % ns; q = [idx[i, k], idx[i, l], idx[j, l], idx[j, k]]
            q = [q[a] for a in range(4) if q[a] != q[a - 1]]
            if len(q) > 2: f.append(q)
    return M(v, f, mat, angle=angle)


def tube(ctrl, r, mat, seg=6, n=None, caps=True, closed=False, side=None):
    """Round tube along a spline; r scalar or list per control point."""
    C = np.asarray(ctrl, float); rr = np.broadcast_to(np.asarray(r, float), (len(C),))
    if n is None: n = len(C)
    if n == len(C) and side == 'raw': S = np.column_stack([C, rr])
    else: S = sdf.spline(np.column_stack([C[:, :3], rr]), n) if n != len(C) or len(C) > 2 else np.column_stack([C, rr])
    P = S[:, :3]
    if closed:
        T = np.roll(P, -1, 0) - np.roll(P, 1, 0); T /= np.linalg.norm(T, axis=1)[:, None]
        s = sdf.frame_from(T[0])[1]; Sd = []
        for t in T: s = s - t * (s @ t); s = s / np.linalg.norm(s); Sd.append(s)
        Sd = np.array(Sd); Up = np.cross(T, Sd)
    else: T, Sd, Up = sdf.frames(P, None if side in (None, 'raw') else side)
    v = []; nn = []; f = []; m = len(P)
    for i in range(m):
        for k in range(seg):
            a = 2 * math.pi * k / seg; d = math.cos(a) * Sd[i] + math.sin(a) * Up[i]; v.append(P[i] + d * S[i, 3]); nn.append(d)
    for i in range(m if closed else m - 1):
        j = (i + 1) % m
        for k in range(seg):
            l = (k + 1) % seg; f.append((i * seg + k, i * seg + l, j * seg + l, j * seg + k))
    if caps and not closed:
        o = len(v)
        for k in range(seg): v.append(v[k]); nn.append(-T[0])
        for k in range(seg): v.append(v[(m - 1) * seg + k]); nn.append(T[-1])
        f.append(tuple(range(o, o + seg))[::-1]); f.append(tuple(range(o + seg, o + 2 * seg)))
    return M(v, f, mat, n=nn)


def prism(poly, x0, x1, mat, holes=(), axes=(1, 2, 0), chamfer=0., walls=True, hole_walls=True, back=True, angle=35.):
    """Flat plate: outline (u, v) with holes, extruded along axes[2] from x0 to x1. Triangulated with CDT."""
    from mathutils.geometry import delaunay_2d_cdt
    from mathutils import Vector
    loops = [np.asarray(poly, float)] + [np.asarray(h, float) for h in holes]
    def area(p): return .5 * np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1])
    loops = [p if (area(p) > 0) == (i == 0) else p[::-1] for i, p in enumerate(loops)]
    pts = np.vstack(loops); edges = []; o = 0; rng = []
    for p in loops:
        rng.append((o, len(p))); edges += [(o + i, o + (i + 1) % len(p)) for i in range(len(p))]; o += len(p)
    r = delaunay_2d_cdt([Vector(p) for p in pts], edges, [], 0, 1e-9)
    P = np.array([tuple(p) for p in r[0]]); T = []
    for t in r[2]:
        c = P[list(t)].mean(0); q = np.array([[c[0]], [c[1]]])
        if sdf.poly2(loops[0], q[0], q[1])[0] < 0 and all(sdf.poly2(h, q[0], q[1])[0] > 0 for h in loops[1:]):
            a = P[t[1]] - P[t[0]]; b = P[t[2]] - P[t[0]]
            T.append(tuple(t) if a[0] * b[1] - a[1] * b[0] > 0 else tuple(t)[::-1])
    u, vv, w = axes; sgn = 1 if (u, vv, w) in ((0, 1, 2), (1, 2, 0), (2, 0, 1)) else -1
    def lift(p, x):
        o3 = np.zeros((len(p), 3)); o3[:, u] = p[:, 0]; o3[:, vv] = p[:, 1]; o3[:, w] = x; return o3
    lo, hi = min(x0, x1), max(x0, x1); v = []; f = []; o = 0
    def add(vs, fs):
        nonlocal o
        v.append(vs); f.extend(tuple(i + o for i in q) for q in fs); o += len(vs)
    c = chamfer
    def inset(p, d):  # move each loop vertex inwards (outline) by d
        a = np.roll(p, 1, 0); b = np.roll(p, -1, 0); t = b - a; t /= np.maximum(np.linalg.norm(t, axis=1), 1e-9)[:, None]
        return p + np.stack([-t[:, 1], t[:, 0]], 1) * d
    PP = P.copy()
    if c:
        k = 0
        for (a, n), L in zip(rng, loops): PP[a:a + n] = inset(L, c)
    add(lift(PP, hi), T if sgn > 0 else [t[::-1] for t in T])
    if back: add(lift(PP, lo), [t[::-1] for t in T] if sgn > 0 else T)
    if walls:
        for i, L in enumerate(loops):
            if i and not hole_walls: continue
            n = len(L); rows = [(L, lo), (L, hi)] if not c else [(inset(L, c), lo), (L, lo + c), (L, hi - c), (inset(L, c), hi)]
            if c and not back: rows = rows[1:]
            vs = np.vstack([lift(p, x) for p, x in rows]); fs = []
            for q in range(len(rows) - 1):
                for j in range(n):
                    l = (j + 1) % n; g = (q * n + j, q * n + l, (q + 1) * n + l, (q + 1) * n + j); fs.append(g if sgn > 0 else g[::-1])
            add(vs, fs)
    return M(np.vstack(v), f, mat, angle=angle)


def cbox(c, half, mat, ch=.0008, R=None, bottom=True):
    """Box with chamfered edges in the X-Z outline and top rim (cheap bevel), local +Y is up."""
    hx, hy, hz = half; k = ch
    o = [(-hx + k, -hz), (hx - k, -hz), (hx, -hz + k), (hx, hz - k), (hx - k, hz), (-hx + k, hz), (-hx, hz - k), (-hx, -hz + k)]
    rows = [(1, -hy), (1, hy - k), (max(0, 1 - k / min(hx, hz)), hy)]
    v = []; f = []
    for s, y in rows: v += [(x * s, y, z * s) for x, z in o]
    for i in range(2):
        for j in range(8):
            l = (j + 1) % 8; f.append((i * 8 + j, (i + 1) * 8 + j, (i + 1) * 8 + l, i * 8 + l))
    f.append(tuple(range(16, 24))[::-1])
    if bottom: f.append(tuple(range(8)))
    m = M(v, f, mat, angle=20.); return m.xf(None if R is None else np.asarray(R, float).T, c)


def bolt(p, n, r, mat='metal_dark', h=None, seg=8, sock=True):
    """Button-head bolt with a hex socket, standing on p along n."""
    h = h or r * .7
    big = r > .0070
    prof = [(r, 0), (r, h * .5), (r * .74, h)] if big else [(r, 0), (r * .80, h)]
    prof += ([(r * .46, h)] if big else []) + [(r * .42, h * .30), (0, h * .28)] if sock else [(0, h * 1.03)]
    return lathe(prof, seg, mat, angle=40.).at(p, np.asarray(p, float) + n)


def ring_pts(c, r, n, phase=0.):
    a = phase + np.arange(n) * 2 * np.pi / n; return np.stack([c[0] + r * np.cos(a), c[1] + r * np.sin(a)], 1)


# ---------------------------------------------------------------- SDF solid -> game mesh
MESHER = b'2'  # bump when surface()/project() change, to drop cached solids


def _hash(*a):
    h = hashlib.sha1(MESHER)
    for x in a: h.update(repr(x).encode())
    return h.hexdigest()[:16]


def fingerprint(f, lo, hi):
    """Hash a field by sampling it, so an unchanged shape is not rebuilt."""
    r = np.random.RandomState(7); P = np.asarray(lo) + r.rand(6000, 3) * (np.asarray(hi) - np.asarray(lo))
    return hashlib.sha1(np.round(f(P.astype(np.float32)), 6).tobytes()).hexdigest()[:16]


def solid(name, f, lo, hi, h, tris, mat, eps=1.5e-4, w=1., sym=False):
    """Mesh a field at grid size h, decimate to `tris` with quadric error, shade from the field gradient."""
    import bpy
    os.makedirs(CACHE, exist_ok=True); tris = int(tris * QUALITY)
    fp = _hash(name, fingerprint(f, lo, hi), h, eps, tuple(lo), tuple(hi)); hi_p = f'{CACHE}/{name}_{fp}_hi.npz'; lo_p = f'{CACHE}/{name}_{fp}_{tris}_{int(sym)}.npz'
    if os.path.exists(lo_p):
        z = np.load(lo_p); return M(z['v'], z['f'], mat, n=z['n'], name=name, w=w)
    if os.path.exists(hi_p): z = np.load(hi_p); V, Q = z['v'], z['q']
    else:
        V, Q = sdf.surface(f, lo, hi, h); V = sdf.project(f, V, 2, eps); np.savez(hi_p, v=V, q=Q)
    me = bpy.data.meshes.new('t'); me.from_pydata(V, [], Q.tolist()); me.update()
    ob = bpy.data.objects.new('t', me); bpy.context.scene.collection.objects.link(ob)
    t0 = len(Q) * 2; mod = ob.modifiers.new('d', 'DECIMATE'); mod.ratio = min(1, tris / t0); mod.use_collapse_triangulate = True
    if sym: mod.use_symmetry = True; mod.symmetry_axis = 'X'
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()); em = ev.to_mesh()
    v = np.zeros(len(em.vertices) * 3); em.vertices.foreach_get('co', v); v = v.reshape(-1, 3)
    em.calc_loop_triangles(); t = np.zeros(len(em.loop_triangles) * 3, np.int32); em.loop_triangles.foreach_get('vertices', t); t = t.reshape(-1, 3)
    ev.to_mesh_clear(); bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    v = sdf.project(f, v, 2, eps); n = sdf.grad(f, v, max(eps, h * .35))
    # drop slivers whose face opposes the field
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]; fn = np.cross(b - a, c - a); ar = np.linalg.norm(fn, axis=1)
    t = t[ar > 1e-12]
    np.savez(lo_p, v=v, f=t, n=n); print(f'  solid {name}: {t0} -> {len(t)} tris', flush=True)
    return M(v, t, mat, n=n, name=name, w=w)
