"""Signed-distance modelling in numpy: rounded solids, swept hydroformed tubes, smooth blends, then surface nets.

A solid is any function f(P[N,3]) -> d[N] (metres, negative inside). Normals of the final mesh come from the
gradient of the field, not from the triangles, so a decimated mesh still shades like the real surface.
"""
import numpy as np

F = np.float32


def _a(p): return np.asarray(p, F)


# ---------------------------------------------------------------- 2D sections
def sec_round(u, v, w, h, r, ch=0.):
    """Rounded rectangle, half sizes w x h, corner radius r, optional 45 degree chamfer of size ch (hydroform crease)."""
    r = np.minimum(r, np.minimum(w, h) * .999)
    qx = np.abs(u) - (w - r); qy = np.abs(v) - (h - r)
    d = np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2) + np.minimum(np.maximum(qx, qy), 0) - r
    if np.any(np.asarray(ch) > 0):
        c = (np.abs(u) + np.abs(v) - (w + h - ch)) * .70710678
        d = smax(d, c, .0025)
    return d


def smin(a, b, k):
    if k <= 0: return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * .25


def smax(a, b, k): return -smin(-a, -b, k)


# ---------------------------------------------------------------- booleans
def U(k, *s):
    def f(P):
        d = s[0](P)
        for g in s[1:]: d = smin(d, g(P), k)
        return d
    return f


def SUB(k, a, *b):
    def f(P):
        d = a(P)
        for g in b: d = smax(d, -g(P), k)
        return d
    return f


def INT(k, *s):
    def f(P):
        d = s[0](P)
        for g in s[1:]: d = smax(d, g(P), k)
        return d
    return f


def OFF(a, t): return lambda P: a(P) - t


def MIRX(a):
    """Solid authored on +X, mirrored to both sides."""
    def f(P):
        Q = P.copy(); Q[:, 0] = np.abs(Q[:, 0]); return a(Q)
    return f


def FLIPX(a):
    def f(P):
        Q = P.copy(); Q[:, 0] = -Q[:, 0]; return a(Q)
    return f


def HALF(n, c):
    """Half space, inside where (P - c).n < 0."""
    n = _a(n); n = n / np.linalg.norm(n); c = _a(c)
    return lambda P: (P - c) @ n


# ---------------------------------------------------------------- primitives
def sphere(c, r):
    c = _a(c); return lambda P: np.linalg.norm(P - c, axis=1) - r


def ellipsoid(c, r):
    c, r = _a(c), _a(r)
    def f(P):
        q = P - c; k0 = np.linalg.norm(q / r, axis=1); k1 = np.linalg.norm(q / (r * r), axis=1)
        return k0 * (k0 - 1) / np.maximum(k1, 1e-9)
    return f


def frame_from(axis, ref=None):
    a = np.asarray(axis, float); a = a / np.linalg.norm(a)
    if ref is None: ref = (1, 0, 0) if abs(a[0]) < .8 else (0, 1, 0)
    s = np.asarray(ref, float); s = s - a * (s @ a); s /= np.linalg.norm(s)
    return a, s, np.cross(a, s)


def cyl(a, b, r, rnd=.001, r2=None):
    """Cylinder or cone from a to b with rounded rims."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    L = np.linalg.norm(b - a); ax = _a((b - a) / L); a = _a(a)
    r2 = r if r2 is None else r2
    def f(P):
        q = P - a; t = q @ ax
        rad = np.sqrt(np.maximum((q * q).sum(1) - t * t, 0))
        rr = r + (r2 - r) * np.clip(t / L, 0, 1)
        dx = rad - (rr - rnd); dy = np.abs(t - L / 2) - (L / 2 - rnd)
        return np.sqrt(np.maximum(dx, 0) ** 2 + np.maximum(dy, 0) ** 2) + np.minimum(np.maximum(dx, dy), 0) - rnd
    return f


def capsule(a, b, ra, rb=None):
    rb = ra if rb is None else rb
    a, b = _a(a), _a(b); ab = b - a; l2 = float(ab @ ab)
    def f(P):
        t = np.clip(((P - a) @ ab) / l2, 0, 1)
        return np.linalg.norm(P - a - t[:, None] * ab, axis=1) - (ra + (rb - ra) * t)
    return f


def box(c, half, rnd=.001, R=None):
    """R: rows are the box axes."""
    c, half = _a(c), _a(half); R = None if R is None else _a(R)
    def f(P):
        q = P - c
        if R is not None: q = q @ R.T
        q = np.abs(q) - (half - rnd)
        return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - rnd
    return f


def torus(c, axis, R, r):
    c = _a(c); ax = _a(frame_from(axis)[0])
    def f(P):
        q = P - c; t = q @ ax; rad = np.sqrt(np.maximum((q * q).sum(1) - t * t, 0))
        return np.sqrt((rad - R) ** 2 + t * t) - r
    return f


def poly2(poly, px, py):
    """Exact signed distance to a closed 2D polygon."""
    V = _a(poly); n = len(V); d = np.full(len(px), 1e9, F); s = np.ones(len(px), F)
    for i in range(n):
        a, b = V[i], V[i - 1]
        ex, ey = b[0] - a[0], b[1] - a[1]; wx, wy = px - a[0], py - a[1]
        t = np.clip((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1)
        d = np.minimum(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2)
        c1 = py >= a[1]; c2 = py < b[1]; c3 = ex * wy > ey * wx
        s = np.where((c1 & c2 & c3) | (~c1 & ~c2 & ~c3), -s, s)
    return s * np.sqrt(d)


def plate(poly, x0, x1, r=.004, edge=.0012, axes=(1, 2, 0), org=(0, 0, 0)):
    """Polygon extruded along an axis. axes = (u, v, extrude) indices; r rounds the outline, edge bevels the rim."""
    poly = np.asarray(poly, float); u, v, w = axes; org = _a(org)
    lo, hi = min(x0, x1), max(x0, x1)
    def f(P):
        Q = P - org
        d = poly2(poly, Q[:, u], Q[:, v]) - r + edge
        e = np.abs(Q[:, w] - (lo + hi) / 2) - ((hi - lo) / 2 - edge)
        return np.sqrt(np.maximum(d, 0) ** 2 + np.maximum(e, 0) ** 2) + np.minimum(np.maximum(d, e), 0) - edge
    return f


# ---------------------------------------------------------------- swept tubes
def spline(ctrl, n):
    """Centripetal Catmull-Rom through ctrl rows; extra columns (radii...) follow along. Returns n rows."""
    C = np.asarray(ctrl, float)
    if len(C) == 2:
        t = np.linspace(0, 1, n)[:, None]; return C[0] * (1 - t) + C[1] * t
    E = np.vstack([2 * C[0] - C[1], C, 2 * C[-1] - C[-2]])
    seg = np.linalg.norm(np.diff(C[:, :3], axis=0), axis=1); cum = np.r_[0, np.cumsum(seg)]
    out = []
    for s in np.linspace(0, cum[-1], n):
        i = min(np.searchsorted(cum, s, side='right') - 1, len(C) - 2)
        t = (s - cum[i]) / seg[i]
        P0, P1, P2, P3 = E[i], E[i + 1], E[i + 2], E[i + 3]
        d = lambda a, b: max(np.linalg.norm(b[:3] - a[:3]) ** .5, 1e-6)
        d1, d2, d3 = d(P0, P1), d(P1, P2), d(P2, P3)
        m1 = d2 * ((P1 - P0) / d1 - (P2 - P0) / (d1 + d2) + (P2 - P1) / d2)
        m2 = d2 * ((P2 - P1) / d2 - (P3 - P1) / (d2 + d3) + (P3 - P2) / d3)
        out.append((2 * t ** 3 - 3 * t ** 2 + 1) * P1 + (t ** 3 - 2 * t ** 2 + t) * m1 + (-2 * t ** 3 + 3 * t ** 2) * P2 + (t ** 3 - t ** 2) * m2)
    return np.array(out)


def frames(pts, side=None):
    """Tangent, side, up per point. side fixed (projected) or parallel transported."""
    T = np.gradient(pts, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]
    S = np.zeros_like(T)
    if side is not None:
        S[:] = np.asarray(side, float)
        S -= T * (S * T).sum(1)[:, None]
    else:
        s = frame_from(T[0])[1]
        for i in range(len(T)):
            s = s - T[i] * (s @ T[i]); s = s / np.linalg.norm(s); S[i] = s
    S /= np.linalg.norm(S, axis=1)[:, None]
    return T, S, np.cross(T, S)


def sweep(ctrl, side=(1, 0, 0), n=48, taper=0., rnd_end=0.):
    """Tube with a changing section. ctrl rows: x y z w h r [ch]: half width along `side`, half height, corner
    radius, crease chamfer. taper > 0 makes the section wider on its lower side (trapezoid)."""
    C = np.asarray(ctrl, float)
    if C.shape[1] == 6: C = np.hstack([C, np.zeros((len(C), 1))])
    S = spline(C, n); T, Sd, Up = (_a(q) for q in frames(S[:, :3], side)); S = _a(S)
    A = S[:-1, :3]; B = S[1:, :3]; AB = B - A; L2 = (AB * AB).sum(1)
    def f(P):
        best = np.full(len(P), 1e9, F); idx = np.zeros(len(P), np.int32); tt = np.zeros(len(P), F)
        for i in range(len(A)):
            q = P - A[i]; t = np.clip((q @ AB[i]) / L2[i], 0, 1)
            q = q - t[:, None] * AB[i]; d = (q * q).sum(1)
            m = d < best; best[m] = d[m]; idx[m] = i; tt[m] = t[m]
        lerp = lambda X: X[idx] * (1 - tt[:, None]) + X[idx + 1] * tt[:, None]
        s = lerp(S); c = s[:, :3]; q = P - c
        t3, sd, up = lerp(T), lerp(Sd), lerp(Up)
        u = (q * sd).sum(1); v = (q * up).sum(1); w = np.abs((q * t3).sum(1))
        ww = s[:, 3]
        if taper: ww = ww * (1 - taper * np.clip(v / s[:, 4], -1, 1))
        d = sec_round(u, v, ww, s[:, 4], s[:, 5], s[:, 6])
        end = ((idx == 0) & (tt <= 0)) | ((idx == len(A) - 1) & (tt >= 1))
        e = np.where(end, w, -1e9)
        if rnd_end:
            dd = d + rnd_end; ee = np.where(end, w, 0)
            return np.where(end, np.sqrt(np.maximum(dd, 0) ** 2 + ee ** 2) - rnd_end, d)
        return np.where(end, np.sqrt(np.maximum(d, 0) ** 2 + e ** 2), d)
    return f


# ---------------------------------------------------------------- meshing
def grad(f, P, e=1.5e-4):
    P = P.astype(np.float64); g = np.zeros_like(P)
    for i in range(3):
        o = np.zeros(3); o[i] = e
        g[:, i] = f((P + o).astype(F)).astype(float) - f((P - o).astype(F)).astype(float)
    n = np.linalg.norm(g, axis=1); g /= np.maximum(n, 1e-12)[:, None]
    return g


def project(f, V, it=3, e=1.5e-4):
    V = V.astype(float).copy()
    for _ in range(it):
        g = grad(f, V, e); d = f(V.astype(F)).astype(float)
        V -= g * np.clip(d, -.002, .002)[:, None]
    return V


def surface(f, lo, hi, h, block=5):
    """Sparse surface nets. Returns verts, quads (outward winding)."""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    nb = np.ceil((hi - lo) / (h * block)).astype(int) + 1; n = nb * block + 1
    gx = [lo[i] + (np.arange(nb[i]) + .5) * block * h for i in range(3)]
    C = np.stack(np.meshgrid(*gx, indexing='ij'), -1).reshape(-1, 3)
    d = np.concatenate([f(c.astype(F)) for c in np.array_split(C, max(1, len(C) // 400000))])
    near = np.abs(d) < block * h * .87 * 1.35 + h
    D = np.where(d.reshape(nb) > 0, F(1), F(-1))
    D = np.repeat(np.repeat(np.repeat(D, block, 0), block, 1), block, 2)
    D = np.pad(D, ((0, 1),) * 3, mode='edge')
    ids = np.argwhere(near.reshape(nb))
    o = np.stack(np.meshgrid(*[np.arange(block + 1)] * 3, indexing='ij'), -1).reshape(-1, 3)
    for ch in np.array_split(ids, max(1, len(ids) // 400)):
        G = (ch[:, None, :] * block + o[None]).reshape(-1, 3)
        v = f((lo + G * h).astype(F)); D[G[:, 0], G[:, 1], G[:, 2]] = v
    ins = D < 0
    s = np.zeros(tuple(np.array(D.shape) - 1), np.int8)
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                s += ins[a:a + D.shape[0] - 1, b:b + D.shape[1] - 1, c:c + D.shape[2] - 1]
    cell = np.argwhere((s > 0) & (s < 8)); vid = np.full(s.shape, -1, np.int32); vid[tuple(cell.T)] = np.arange(len(cell))
    acc = np.zeros((len(cell), 3)); cnt = np.zeros(len(cell))
    for ax in range(3):
        for a in (0, 1):
            for b in (0, 1):
                o0 = [0, 0, 0]; o1 = [0, 0, 0]
                i, j = [k for k in range(3) if k != ax]
                o0[i] = o1[i] = a; o0[j] = o1[j] = b; o1[ax] = 1
                p0 = cell + o0; p1 = cell + o1
                d0 = D[tuple(p0.T)].astype(float); d1 = D[tuple(p1.T)].astype(float)
                m = (d0 < 0) != (d1 < 0); t = d0[m] / (d0[m] - d1[m])
                acc[m] += p0[m] + t[:, None] * (p1[m] - p0[m]); cnt[m] += 1
    V = lo + acc / cnt[:, None] * h
    quads = []
    for ax in range(3):
        i, j = (ax + 1) % 3, (ax + 2) % 3
        sl0 = [slice(None)] * 3; sl1 = [slice(None)] * 3
        sl0[ax] = slice(0, -1); sl1[ax] = slice(1, None)
        c = ins[tuple(sl0)] != ins[tuple(sl1)]
        e = np.argwhere(c); e = e[(e[:, i] > 0) & (e[:, j] > 0) & (e[:, i] < s.shape[i]) & (e[:, j] < s.shape[j])]
        q = []
        for a, b in ((0, 0), (1, 0), (1, 1), (0, 1)):
            k = e.copy(); k[:, i] -= a; k[:, j] -= b; q.append(vid[tuple(k.T)])
        q = np.stack(q, 1); inside_first = ins[tuple(e.T)]
        # +ax edge going from inside to outside: outward normal is +ax, loop (0,0),(1,0)... runs the other way round
        q[~inside_first] = q[~inside_first][:, ::-1]
        quads.append(q)
    Q = np.vstack(quads); Q = Q[(Q >= 0).all(1)]
    return V, Q
