"""Geometry kit shared by all generators: vertex buffers, tubes, picture-hugging cards, crown occlusion, coverage
measurement and a small GLB writer. World axes are those of the game: +Y up, metres."""
import json, math, struct
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from paths import *

UP = np.array([0., 1., 0.])


def nrm(v):
    v = np.asarray(v, float); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def rot(v, ax, a):
    ax = nrm(ax); return v * math.cos(a) + np.cross(ax, v) * math.sin(a) + ax * np.dot(ax, v) * (1 - math.cos(a))


class Buf:
    """one primitive: position, normal, uv, colour (R wind, G phase, B occlusion, A spare), triangles"""
    def __init__(s): s.p = []; s.n = []; s.uv = []; s.c = []; s.f = []

    def add(s, p, n, uv, c, f):
        o = sum(len(x) for x in s.p); s.p.append(np.asarray(p, float).reshape(-1, 3)); s.n.append(np.asarray(n, float).reshape(-1, 3)); s.uv.append(np.asarray(uv, float).reshape(-1, 2))
        c = np.asarray(c, float); s.c.append(np.broadcast_to(c, (len(s.p[-1]), 4)).copy()); s.f.append(np.asarray(f, int).reshape(-1, 3) + o)

    def arr(s):
        if not s.p: return None
        return [np.concatenate(x) for x in (s.p, s.n, s.uv, s.c, s.f)]

    @property
    def tris(s): return sum(len(f) for f in s.f)


class Atlas:
    def __init__(s, fam):
        j = json.load(open(f'{WORK}/{fam}_atlas.json')); s.W, s.H, s.cells, s.cut = j['W'], j['H'], j['cells'], j['cut']
        s.alpha = np.asarray(Image.open(f'{MASTERS}/{fam}_leaf_color.png'))[..., 3].astype(np.float32) / 255

    def length(s, name): c = s.cells[name]; return (c['w'] - c['bx'] - 8) * c['mpp']

    def stations(s, name, n, u0=0., u1=1.):
        """n+1 stations: fraction along the cell, and an outline that encloses the picture between them"""
        c = s.cells[name]; up, dn = np.array(c['up']), np.array(c['dn']); m = len(up); u = np.linspace(u0, u1, n + 1); eu, ed = [], []
        for i in range(n + 1):
            a = max(0, int((u[i] - .5 / max(n, 1) * (u1 - u0)) * m)); b = min(m, int(math.ceil((u[i] + .5 / max(n, 1) * (u1 - u0)) * m)))
            eu.append(up[a:b].max() if b > a else 0); ed.append(dn[a:b].max() if b > a else 0)
        return u, np.array(eu) + 3, np.array(ed) + 3


def roof(buf, at, name, curve, up, n=2, sc=1., fold=.45, wsc=1., col=None, nfun=None, mirror=False, u0=0.):
    """top-view picture laid along `curve(x metres)`, folded along its stem like a roof. up: rough face direction."""
    c = at.cells[name]; u, eu, ed = at.stations(name, n, u0, 1.); q = c['mpp'] * sc
    x = (u * c['w'] - c['bx']) * q; P = np.array([curve(v) for v in x]); T = nrm(np.gradient(P, axis=0)) if n else None
    S = nrm(np.cross(T, up)); U = np.cross(S, T); cf, sf = math.cos(fold), math.sin(fold)
    if mirror: eu, ed = ed, eu
    a = eu * q * wsc; b = ed * q * wsc
    L = P - S * (a * cf)[:, None] - U * (a * sf)[:, None]; R = P + S * (b * cf)[:, None] - U * (b * sf)[:, None]
    uu = (c['x'] + u * c['w']) / at.W; vt = (c['y'] + c['by'] - eu) / at.H; vb = (c['y'] + c['by'] + ed) / at.H; vm = np.full(n + 1, (c['y'] + c['by']) / at.H)
    if mirror: vt, vb = (c['y'] + c['by'] + eu) / at.H, (c['y'] + c['by'] - ed) / at.H
    p = np.concatenate([L, P, R]); uv = np.concatenate([np.c_[uu, vt], np.c_[uu, vm], np.c_[uu, vb]])
    side = np.concatenate([-S, S * 0, S]); f = []; k = n + 1
    for i in range(n): f += [(i, k + i, k + i + 1), (i, k + i + 1, i + 1), (k + i, 2 * k + i, 2 * k + i + 1), (k + i, 2 * k + i + 1, k + i + 1)]
    buf.add(p, nfun(p, np.concatenate([U] * 3), side), uv, col(p), f)


def curtain(buf, at, name, curve, up, n=1, sc=1., hsc=1., col=None, nfun=None, lean=0., u0=0.):
    """side-view picture standing along `curve`"""
    c = at.cells[name]; u, eu, ed = at.stations(name, n, u0, 1.); q = c['mpp'] * sc
    x = (u * c['w'] - c['bx']) * q; P = np.array([curve(v) for v in x]); T = nrm(np.gradient(P, axis=0)); S = nrm(np.cross(T, up)); U = np.cross(S, T)
    # the picture already droops: measure from the picture's own stem line, i.e. keep the curve straight at its start height
    U = nrm(U + S * lean); A = P + U * (eu * q * hsc)[:, None]; B = P - U * (ed * q * hsc)[:, None]
    uu = (c['x'] + u * c['w']) / at.W; p = np.concatenate([A, B]); uv = np.concatenate([np.c_[uu, (c['y'] + c['by'] - eu) / at.H], np.c_[uu, (c['y'] + c['by'] + ed) / at.H]])
    k = n + 1; f = []
    for i in range(n): f += [(i, k + i, k + i + 1), (i, k + i + 1, i + 1)]
    buf.add(p, nfun(p, np.concatenate([U, U]) * .4, np.concatenate([S, S]) * 0), uv, col(p), f)


def upright(buf, at, name, base, axis, az, n=2, sc=1., col=None, nfun=None, cross=2, wsc=1.):
    """front-view picture (crown tip) as crossed standing cards whose outline follows the picture"""
    c = at.cells[name]; al = at.alpha[c['y']:c['y'] + c['h'], c['x']:c['x'] + c['w']] > .3; q = c['mpp'] * sc; H = c['h']
    v = np.linspace(8, c['by'], n + 1); l, r = [], []
    for i in range(n + 1):
        d = (c['by'] - 8) / n * .55; m = al[max(0, int(v[i] - d)):int(v[i] + d) + 1].any(0); xs = np.where(m)[0]; l.append(c['bx'] - xs.min() if len(xs) else 2); r.append(xs.max() - c['bx'] if len(xs) else 2)
    l, r = np.array(l) + 3, np.array(r) + 3
    for k in range(cross):
        a = az + k * math.pi / cross; S = np.array([math.cos(a), 0, math.sin(a)]); S = nrm(S - axis * np.dot(S, axis))
        P = base + axis * ((c['by'] - v) * q)[:, None]; A = P - S * (l * q * wsc)[:, None]; B = P + S * (r * q * wsc)[:, None]; vv = (c['y'] + v) / at.H
        p = np.concatenate([A, B]); uv = np.concatenate([np.c_[(c['x'] + c['bx'] - l) / at.W, vv], np.c_[(c['x'] + c['bx'] + r) / at.W, vv]]); f = []; m = n + 1
        for i in range(n): f += [(i, m + i, m + i + 1), (i, m + i + 1, i + 1)]
        buf.add(p, nfun(p, np.tile(UP * .5, (len(p), 1)), np.zeros((len(p), 3))), uv, col(p), f)


def strip(buf, at, name, curve, up, n=2, sc=1., wsc=1., col=None, nfun=None, mirror=False, u0=0.):
    """top-view picture on a flat ribbon (two triangles per segment)"""
    c = at.cells[name]; u, eu, ed = at.stations(name, n, u0, 1.); q = c['mpp'] * sc; x = (u * c['w'] - c['bx']) * q; P = np.array([curve(v) for v in x]); T = nrm(np.gradient(P, axis=0)); S = nrm(np.cross(T, up)); U = np.cross(S, T); k = n + 1
    g = -1 if mirror else 1; A = P - S * (g * eu * q * wsc)[:, None]; B = P + S * (g * ed * q * wsc)[:, None]; uu = (c['x'] + u * c['w']) / at.W; f = []
    for i in range(n): f += [(i, k + i, k + i + 1), (i, k + i + 1, i + 1)]
    p = np.concatenate([A, B]); buf.add(p, nfun(p, np.concatenate([U, U]), np.concatenate([-S, S]) * g), np.concatenate([np.c_[uu, (c['y'] + c['by'] - eu) / at.H], np.c_[uu, (c['y'] + c['by'] + ed) / at.H]]), col(p), f)


def standing(buf, at, name, curve, S, n=2, sc=1., wsc=1., cols=1, cup=0., col=None, nfun=None, mirror=False):
    """front-view picture of an upright plant on a card that leans / bends along `curve(height)`; S = its width direction.
    cols=2 adds a middle line pushed back by `cup` (fraction of the half width) so that the card is never a plane"""
    c = at.cells[name]; al = at.alpha[c['y']:c['y'] + c['h'], c['x']:c['x'] + c['w']] > .3; q = c['mpp'] * sc; v = np.linspace(6, min(c['by'] + 2, c['h'] - 2), n + 1); l, r = [], []
    for i in range(n + 1):
        d = (v[-1] - v[0]) / n * .55; xs = np.where(al[max(0, int(v[i] - d)):int(v[i] + d) + 1].any(0))[0]; l.append(c['bx'] - xs.min() if len(xs) else 2); r.append(xs.max() - c['bx'] if len(xs) else 2)
    l, r = np.array(l) + 3, np.array(r) + 3; y = (c['by'] - v) * q; P = np.array([curve(a) for a in y]); T = nrm(np.gradient(P, axis=0)) * -1; S = nrm(S); N = nrm(np.cross(S, T)); g = -1 if mirror else 1
    A = P - S * (g * l * q * wsc)[:, None]; B = P + S * (g * r * q * wsc)[:, None]; vv = (c['y'] + v) / at.H; k = n + 1; rows = [(A, np.c_[(c['x'] + c['bx'] - l) / at.W, vv], -S * g)]
    if cols == 2: rows.append((P - N * (cup * (l + r) / 2 * q * wsc)[:, None], np.c_[np.full(k, (c['x'] + c['bx']) / at.W), vv], S * 0))
    rows.append((B, np.c_[(c['x'] + c['bx'] + r) / at.W, vv], S * g)); f = []
    for j in range(len(rows) - 1):
        for i in range(n): a = j * k + i; f += [(a, a + k, a + k + 1), (a, a + k + 1, a + 1)]
    p = np.concatenate([x[0] for x in rows]); buf.add(p, nfun(p, np.tile(N, (len(rows), 1)) * .3, np.concatenate([np.broadcast_to(x[2], (k, 3)) for x in rows])), np.concatenate([x[1] for x in rows]), col(p), f)


def tube(buf, pts, rad, sides, tile, col, cap=False, vrep=1., urep=None, twist=0., wob=None):
    """bark tube; rad scalar per ring or function(ring, angles)->radii. tile = metres per texture repeat"""
    pts = np.asarray(pts, float); n = len(pts); T = nrm(np.gradient(pts, axis=0)); ref = np.array([1., 0, 0]) if abs(T[0][0]) < .9 else np.array([0, 0, 1.])
    A = nrm(np.cross(T, ref)); B = np.cross(T, A); th = np.linspace(0, 2 * math.pi, sides + 1); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
    R = np.array([rad(i, th) if callable(rad) else np.full(sides + 1, rad[i]) for i in range(n)])
    if urep is None: urep = max(1, round(2 * math.pi * R.max(1)[min(1, n - 1)] / tile))
    dirs = A[:, None] * np.cos(th)[None, :, None] + B[:, None] * np.sin(th)[None, :, None]; p = pts[:, None] + dirs * R[..., None]
    # normals from the surface itself (flare, taper)
    dt = np.gradient(p, axis=1); dt[:, 0] = dt[:, -1] = (p[:, 1] - p[:, -2]) / 2; ds = np.gradient(p, axis=0); nn = nrm(np.cross(ds, dt)); nn *= np.sign((nn * dirs).sum(-1, keepdims=True) + 1e-9)
    uv = np.stack([np.tile(th / (2 * math.pi) * urep, (n, 1)) + (twist * d)[:, None], np.tile((-d / tile * vrep)[:, None], (1, sides + 1))], -1)
    k = sides + 1; f = []
    for i in range(n - 1):
        for j in range(sides): a = i * k + j; f += [(a, a + k, a + k + 1), (a, a + k + 1, a + 1)] if False else [(a, a + 1, a + k + 1), (a, a + k + 1, a + k)]
    P = p.reshape(-1, 3); F = np.array(f); e = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]); m = nn.reshape(-1, 3)[F[:, 0]]
    if ((e * m).sum(1) < 0).mean() > .5: F = F[:, ::-1]
    buf.add(P, nn, uv, col(P), F)
    if cap:
        c = P[-k:]; ce = c[:-1].mean(0); buf.add(np.r_[c, [ce]], np.tile(T[-1], (k + 1, 1)), np.r_[(c[:, [0, 2]] - ce[[0, 2]]) / tile, [[0, 0]]], col(np.r_[c, [ce]]), [(j, j + 1, k) if np.dot(np.cross(c[j + 1] - c[j], ce - c[j]), T[-1]) > 0 else (j + 1, j, k) for j in range(sides)])


# ---------------------------------------------------------------- crown occlusion
def samples(arr, step, rng):
    """random points on the triangles, one per step^2; returns points, uv, area per point"""
    p, n, uv, c, f = arr; a, b, d = p[f[:, 0]], p[f[:, 1]], p[f[:, 2]]; ar = np.linalg.norm(np.cross(b - a, d - a), axis=1) / 2
    cnt = np.maximum(1, np.round(ar / step ** 2)).astype(int); i = np.repeat(np.arange(len(f)), cnt); r1, r2 = rng.random((2, len(i))); s = np.sqrt(r1); w = np.c_[1 - s, s * (1 - r2), s * r2]
    q = lambda x: (x[f[i]] * w[..., None]).sum(1)
    return q(p), q(uv), (ar / cnt)[i]


class Crown:
    """leaf area density grid -> how much sky each point sees"""
    def __init__(s, arr, at, cell=.4, k=.5):
        r = np.random.default_rng(1); p, uv, a = samples(arr, .06, r); al = at.alpha[np.clip((uv[:, 1] * at.H).astype(int), 0, at.H - 1), np.clip((uv[:, 0] * at.W).astype(int), 0, at.W - 1)] > at.cut
        p, a = p[al], a[al]; s.lo = p.min(0) - cell * 2; n = np.ceil((p.max(0) + cell * 2 - s.lo) / cell).astype(int); i = ((p - s.lo) / cell).astype(int)
        g = np.zeros(n); np.add.at(g, tuple(i.T), a); s.g = ndi.gaussian_filter(g / cell ** 3, .7) * k; s.cell = cell

    def sky(s, pts, reach=6., nd=48):
        i = np.arange(nd) + .5; z = 1 - 1.55 * i / nd; ph = i * 2.39996; d = np.c_[np.sqrt(1 - z * z) * np.cos(ph), z, np.sqrt(1 - z * z) * np.sin(ph)]; w = .25 + np.clip(z, 0, 1) * .75
        st = np.arange(.5, reach / s.cell) * s.cell; out = np.zeros(len(pts))
        for dd, ww in zip(d, w):
            q = pts[:, None] + dd * (st[None, :, None] + .15); t = ndi.map_coordinates(s.g, ((q - s.lo) / s.cell - .5).reshape(-1, 3).T, order=1, mode='constant').reshape(len(pts), -1).sum(1) * s.cell
            out += ww * np.exp(-t)
        return out / w.sum()


def picture(arr, at, az, px=.05, box=None, bark=None):
    """occupancy image of alpha-tested foliage seen from azimuth az (point splatting)"""
    r = np.random.default_rng(3); p, uv, a = samples(arr, px * .55, r); al = at.alpha[np.clip((uv[:, 1] * at.H).astype(int), 0, at.H - 1), np.clip((uv[:, 0] * at.W).astype(int), 0, at.W - 1)] > at.cut; p = p[al]
    X = p[:, 0] * math.cos(az) + p[:, 2] * math.sin(az); Y = p[:, 1]; x0, x1, y0, y1 = box; W, H = int((x1 - x0) / px), int((y1 - y0) / px)
    im = np.zeros((H, W), bool); i, j = ((X - x0) / px).astype(int), ((y1 - Y) / px).astype(int); m = (i >= 0) & (i < W) & (j >= 0) & (j < H); im[j[m], i[m]] = 1; return im


# ---------------------------------------------------------------- GLB
def write_glb(path, lods, mats, extras=None):
    """lods: list of {material name: Buf}; mats: {name: dict(leaf=bool, extras=dict)}"""
    bin_ = bytearray(); views = []; acc = []; meshes = []; nodes = []; names = list(mats)

    def push(a, ctype, typ, target, norm=False, mm=False):
        while len(bin_) % 4: bin_.append(0)
        b = a.tobytes(); views.append(dict(buffer=0, byteOffset=len(bin_), byteLength=len(b), target=target)); bin_.extend(b)
        d = dict(bufferView=len(views) - 1, componentType=ctype, count=len(a), type=typ)
        if typ == 'SCALAR': d['count'] = a.size
        if norm: d['normalized'] = True
        if mm: d['min'] = a.min(0).tolist(); d['max'] = a.max(0).tolist()
        acc.append(d); return len(acc) - 1
    for k, lod in enumerate(lods):
        pr = []
        for m, buf in lod.items():
            a = buf.arr() if isinstance(buf, Buf) else buf
            if a is None: continue
            p, n, uv, c, f = a; q = lambda x, s: (np.round(x * s) / s).astype('<f4')
            at = dict(POSITION=push(q(p, 2048), 5126, 'VEC3', 34962, mm=True), NORMAL=push(nrm(n).astype('<f4'), 5126, 'VEC3', 34962), TEXCOORD_0=push(q(uv, 16384), 5126, 'VEC2', 34962),
                      COLOR_0=push((np.clip(c, 0, 1) * 255 + .5).astype(np.uint8), 5121, 'VEC4', 34962, True))
            pr.append(dict(attributes=at, indices=push(f.astype('<u4').ravel(), 5125, 'SCALAR', 34963), material=names.index(m)))
        meshes.append(dict(name=f'LOD{k}', primitives=pr)); nodes.append(dict(name=f'LOD{k}', mesh=k))
    M = []
    for n, d in mats.items():
        x = dict(name=n, pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=d.get('rough', .9), baseColorFactor=[1, 1, 1, 1]))
        if d.get('leaf'): x.update(alphaMode='MASK', alphaCutoff=.4, doubleSided=True)
        if d.get('extras'): x['extras'] = d['extras']
        M.append(x)
    while len(bin_) % 4: bin_.append(0)
    j = dict(asset=dict(version='2.0', generator='gravity-feud plants'), scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes, materials=M, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(bin_))])
    if extras: j['scenes'][0]['extras'] = extras
    b = json.dumps(j, separators=(',', ':')).encode(); b += b' ' * (-len(b) % 4)
    open(path, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(b) + len(bin_)) + struct.pack('<II', len(b), 0x4E4F534A) + b + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))
