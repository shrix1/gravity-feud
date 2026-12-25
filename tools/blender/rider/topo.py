"""Quad-mesh topology helpers: edge loops, cuts, flood fill, shortest edge paths."""
import heapq
import numpy as np


class Topo:
    def __init__(self, v, f):
        self.v, self.f = v, f
        self.ef = {}
        self.ve = {}
        for i, q in enumerate(f.tolist()):
            q = list(dict.fromkeys(q))
            for a, b in zip(q, q[1:] + q[:1]):
                e = (min(a, b), max(a, b))
                self.ef.setdefault(e, []).append(i)
        for a, b in self.ef:
            self.ve.setdefault(a, set()).add(b)
            self.ve.setdefault(b, set()).add(a)
        self.vf = {}
        for i, q in enumerate(f.tolist()):
            for a in set(q):
                self.vf.setdefault(a, set()).add(i)

    def across(self, a, b):
        """Continue the edge a->b straight over vertex b (valence 4 interior or boundary valence 3)."""
        fa = set(self.ef[(min(a, b), max(a, b))])
        cand = [c for c in self.ve[b] if c != a and not (fa & set(self.ef[(min(b, c), max(b, c))]))]
        if len(self.ve[b]) == 4 and len(cand) == 1:
            return cand[0]
        return None

    def ring(self, a, b, maxn=400):
        """Closed edge loop through a->b, or None."""
        path = [a, b]
        while len(path) < maxn:
            c = self.across(path[-2], path[-1])
            if c is None:
                return None
            if c == path[0]:
                return path
            if c in path:
                return None
            path.append(c)
        return None

    def rings(self):
        seen, out = set(), []
        for a, b in self.ef:
            if (a, b) in seen:
                continue
            r = self.ring(a, b)
            if r:
                for x, y in zip(r, r[1:] + r[:1]):
                    seen.add((min(x, y), max(x, y)))
                out.append(r)
        return out

    def boundary_loops(self):
        nb = {}
        for (a, b), fs in self.ef.items():
            if len(fs) == 1:
                nb.setdefault(a, []).append(b)
                nb.setdefault(b, []).append(a)
        out, left = [], set(nb)
        while left:
            s = left.pop()
            loop = [s]
            p, c = s, nb[s][0]
            while c != s:
                loop.append(c)
                left.discard(c)
                n = [x for x in nb[c] if x != p]
                p, c = c, n[0]
            out.append(loop)
        return out

    def flood(self, seed_face, cut):
        cut = set(cut)
        seen, st = {seed_face}, [seed_face]
        while st:
            i = st.pop()
            q = list(dict.fromkeys(self.f[i].tolist()))
            for a, b in zip(q, q[1:] + q[:1]):
                e = (min(a, b), max(a, b))
                if e in cut:
                    continue
                for j in self.ef[e]:
                    if j not in seen:
                        seen.add(j)
                        st.append(j)
        return np.array(sorted(seen))

    def path(self, a, b, cost):
        """Shortest edge path a -> b, cost(u, w) > 0."""
        D, prev, h = {a: 0}, {}, [(0, a)]
        while h:
            d, u = heapq.heappop(h)
            if u == b:
                break
            if d > D.get(u, 9e9):
                continue
            for w in self.ve[u]:
                nd = d + cost(u, w)
                if nd < D.get(w, 9e9):
                    D[w] = nd
                    prev[w] = u
                    heapq.heappush(h, (nd, w))
        p = [b]
        while p[-1] != a:
            p.append(prev[p[-1]])
        return p[::-1]


def pairs(loop, closed=True):
    p = list(zip(loop, loop[1:] + (loop[:1] if closed else [])))
    if not closed:
        p = list(zip(loop[:-1], loop[1:]))
    return [(min(a, b), max(a, b)) for a, b in p]


def subdivide(v, f, uv=None, attrs=(), smooth=True):
    """One Catmull-Clark step on an all-quad mesh (boundaries become cubic B-splines).
    uv: per-loop (nf, 4, 2), interpolated linearly. attrs: per-vertex arrays, interpolated linearly.
    New vertex order: old vertices, edge points, face points. Returns v, f, uv, [attrs], parent face index."""
    n, nf = len(v), len(f)
    e = np.stack([f, np.roll(f, -1, 1)], 2).reshape(-1, 2)
    es = np.sort(e, 1)
    u, inv, cnt = np.unique(es, axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(nf, 4)
    ne = len(u)
    fp = v[f].mean(1)
    mid = v[u].mean(1)
    bnd = cnt == 1
    ep = mid.copy()
    if smooth:
        s = np.zeros((ne, 3))
        np.add.at(s, inv.ravel(), np.repeat(fp, 4, 0))
        ep[~bnd] = (v[u[~bnd]].sum(1) + s[~bnd]) / 4
        vv = v.copy()
        val = np.bincount(u.ravel(), minlength=n).astype(float)
        nfv = np.bincount(f.ravel(), minlength=n).astype(float)
        F = np.zeros((n, 3)); np.add.at(F, f.ravel(), np.repeat(fp, 4, 0)); F /= np.maximum(nfv, 1)[:, None]
        E = np.zeros((n, 3)); np.add.at(E, u.ravel(), np.repeat(mid, 2, 0)); E /= np.maximum(val, 1)[:, None]
        vv = (F + 2 * E + (val - 3)[:, None] * v) / np.maximum(val, 1)[:, None]
        bv = np.unique(u[bnd])
        S = np.zeros((n, 3)); np.add.at(S, u[bnd].ravel(), v[u[bnd][:, ::-1]].reshape(-1, 3))
        vv[bv] = 0.75 * v[bv] + 0.125 * S[bv]
    else:
        vv = v
    nv = np.concatenate([vv, ep, fp])
    fi = np.arange(nf)
    nf_ = []
    nuv = []
    for k in range(4):
        nf_.append(np.stack([f[:, k], n + inv[:, k], n + ne + fi, n + inv[:, (k + 3) % 4]], 1))
        if uv is not None:
            a, b, c = uv[:, k], uv[:, (k + 1) % 4], uv[:, (k + 3) % 4]
            nuv.append(np.stack([a, (a + b) / 2, uv.mean(1), (a + c) / 2], 1))
    out_a = [np.concatenate([a, a[u].mean(1), a[f].mean(1)]) for a in attrs]
    par = np.tile(fi, 4)
    return nv, np.concatenate(nf_), (np.concatenate(nuv) if uv is not None else None), out_a, par
