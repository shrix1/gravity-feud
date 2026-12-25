"""Step 5: undergrowth and saplings.   run: venv/bin/python plants.py [id ...]  ->  work/glb/<id>.glb + work/plants.json"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *

D = lambda a: np.array([math.cos(a), 0, math.sin(a)])


def soft(up=.75, out=.55, card=.3, side=.25):
    """normals that treat the whole plant as one soft dome"""
    def f(p, U, S):
        o = p * [1, 0, 1]; r = np.linalg.norm(o, axis=1, keepdims=True); return nrm(UP * up + o / np.maximum(r, .08) * out * np.clip(r / .15, 0, 1) + U * card * np.sign((U @ UP)[:, None] + 1e-6) + S * side)
    return f


def shade(buf, H, R, lo=.3, flex=1.3):
    """COLOR_0 of low plants: wind grows with height and reach, occlusion fades from the heart of the plant outwards"""
    for p, c in zip(buf.p, buf.c):
        h = np.clip(p[:, 1] / H, 0, 1); r = np.clip(np.linalg.norm(p[:, [0, 2]], axis=1) / R, 0, 1); c[:, 0] = np.clip((.75 * h + .45 * r * h ** .5), 0, 1) ** flex; c[:, 2] = np.clip(lo + (1 - lo) * np.clip(.75 * h ** .8 + .45 * r, 0, 1), 0, 1)


col = lambda ph: (lambda p: np.c_[np.zeros(len(p)), np.full(len(p), ph), np.ones(len(p)), np.ones(len(p))])


def fern(at, seed, H=.72, R=.62, n=20):
    r = np.random.default_rng(seed); fr = []
    for i in range(n):
        inner = i >= n - 5; az = i * 2.39996 + r.normal(0, .22); fr.append(dict(az=az, e0=math.radians(r.uniform(80, 87) if inner else r.uniform(75, 88)), e1=math.radians(r.uniform(10, 35) if inner else r.uniform(-62, -18)), L=(.72 if inner else .84) * r.uniform(.82, 1.12), nm='frond2' if inner else ['frond0', 'frond1', 'frond3'][r.integers(0, 3)], ph=r.random(), roll=r.normal(0, .18), sw=r.normal(0, .22), fold=r.uniform(.18, .42), m=r.random() < .5, k=r.uniform(1.6, 2.4)))

    def curve(f, L):
        s = np.linspace(0, L, 40); th = f['e0'] + (f['e1'] - f['e0']) * (s / L) ** f['k']; az = f['az'] + f['sw'] * (s / L) ** 1.5; ds = L / 39
        P = np.c_[np.cumsum(np.cos(th) * np.cos(az)), np.cumsum(np.sin(th)), np.cumsum(np.cos(th) * np.sin(az))] * ds + D(f['az']) * .035 + UP * -.02
        return lambda x: np.array([np.interp(x, s, P[:, c]) for c in range(3)])
    out = []; nf = soft(.8, .45, .45, .2)
    for lod, (cnt, seg, w) in enumerate(((n, 6, 1.22), (16, 4, 1.42), (6, 2, 2.6))):
        b = Buf(); use = fr if lod == 0 else [fr[int(i * (n - .01) / cnt)] for i in range(cnt)]
        for f in use:
            c = at.cells[f['nm']]; l0 = (c['w'] - c['bx'] - 8) * c['mpp']; cv = curve(f, f['L']); s = np.cross(D(f['az']), UP); up = nrm(UP * .35 - D(f['az']) * .8 + s * f['roll'])
            if lod == 0: roof(b, at, f['nm'], cv, up, seg, f['L'] / l0, f['fold'], w, col(f['ph']), nf, f['m'])
            else: strip(b, at, f['nm'], cv, up, seg, f['L'] / l0, w, col(f['ph']), nf, f['m'])
        shade(b, H, R, .28); out.append(b)
    return out


def grass(at, seed, H, R, names, n0):
    r = np.random.default_rng(seed); cards = []; nf = soft(.95, .3, .12, .08)
    for i in range(n0):
        a = i * 2.39996; q = R * .55 * math.sqrt((i + .3) / n0) if i else 0; nm = names[i % len(names)]; c = at.cells[nm]
        cards.append(dict(p=D(a) * q, az=a, w=i * math.pi / 2.7 + r.normal(0, .25), lean=r.uniform(.05, .28) * (q / R + .3) * 1.5, nm=nm, s=H / (c['by'] * c['mpp']) * r.uniform(.78, 1.08) * (1 if q < R * .4 else .85), ph=r.random(), m=r.random() < .5))
    out = []
    for lod, (cnt, seg, w) in enumerate(((n0, 3, 1.), (7, 2, 1.3), (3, 1, 1.45))):
        b = Buf()
        for c in cards[:cnt]:
            k = c['lean']; h = H; cv = lambda y: c['p'] * (1 if lod < 2 else .5) + UP * (y - .015) + D(c['az']) * k * y * y / h
            standing(b, at, c['nm'], cv, D(c['w']), seg, c['s'], w, 1, 0, col(c['ph']), nf, c['m'])
        shade(b, H, R, .3, 1.5); out.append(b)
    return out


def bush(at, seed, H=1.25, R=.95, names=('shrub0', 'shrub1'), spread=1.):
    r = np.random.default_rng(seed); cards = []; nf = soft(.55, .75, .2, .3)
    for i in range(24):
        ring = 0 if i < 8 else 1; az = i * 2.39996 + r.normal(0, .2); nm = names[i % len(names)]; c = at.cells[nm]; h = (1. if ring == 0 else .82) * H * r.uniform(.78, 1.05)
        cards.append(dict(p=D(az) * (.05 if ring == 0 else r.uniform(.14, .34)), az=az, w=az + math.pi / 2 + r.normal(0, .35), lean=spread * (r.uniform(.0, .25) if ring == 0 else r.uniform(.45, .85)), nm=nm, s=h / (c['by'] * c['mpp']), ph=r.random(), m=r.random() < .5))
    out = []
    for lod, (cnt, seg, w, cols) in enumerate(((24, 4, .95, 2), (15, 2, 1.12, 2), (8, 1, 1.45, 1))):
        b = Buf(); use = [cards[int(i * 23.99 / cnt)] for i in range(cnt)]
        for c in use:
            cv = lambda y: c['p'] + UP * (y * (1 - .22 * c['lean'] * y / H) - .03) + D(c['az']) * c['lean'] * y * (.55 + .45 * y / H); standing(b, at, c['nm'], cv, D(c['w']), seg, c['s'], w, cols, -.32, col(c['ph']), nf, c['m'])
        shade(b, H, R, .25); out.append(b)
    return out


def flower(at, v, seed):
    r = np.random.default_rng(seed); out = []; nf = soft(1., .25, .2, .1)
    if v == 1:   # wood sorrel carpet: domed picture from above plus a rim seen from the side
        P = [(0, 0, 1.0)] + [(a := i * 2.4, r.uniform(.17, .27), r.uniform(.62, .85))[0:3] for i in range(5)]; c = at.cells['sorrel_top']
        for lod, (cnt, seg, side) in enumerate(((6, 2, 7), (4, 1, 4), (2, 1, 0))):
            b = Buf()
            for i, (a, q, s) in enumerate(P[:cnt]):
                k = s * 1.15 * (1 if lod < 2 else 1.5); o = D(a) * q; d = D(i * 1.9); L = (c['w'] - 16) * c['mpp'] * k; h0 = .075 + .025 * r.random()
                xm = c['w'] / 2 * c['mpp'] * k; cv = lambda x: o + d * x + UP * (h0 - .30 * (x / (L / 2)) ** 2 * .16)
                roof(b, at, 'sorrel_top', cv, nrm(UP + D(i) * .12), seg, k, .16, 1., col((i * .37) % 1), nf)
            for i in range(side):
                a = i * 2.4 + .6; cs = at.cells['sorrel_side']; standing(b, at, 'sorrel_side', lambda y: D(a) * (.08 + .035 * i) + UP * (y - .012) + D(a) * .3 * y, D(a + 1.57 + r.normal(0, .3)), 1, 1.1 * r.uniform(.85, 1.2), 1.1, 1, 0, col((i * .21) % 1), nf)
            shade(b, .13, .4, .4, .75); out.append(b)
    else:
        n = 9; cards = [dict(p=D(i * 2.4) * .055 * math.sqrt(i) * 1.5, az=i * 2.4, w=i * 1.17, lean=.12 + .035 * i, nm=f'peri{i % 2}', s=r.uniform(.72, 1.1), ph=r.random(), m=i % 3 == 0) for i in range(n)]
        for lod, (cnt, seg, w) in enumerate(((n, 3, 1.), (6, 2, 1.2), (3, 1, 1.7))):
            b = Buf()
            for c in cards[:cnt]: standing(b, at, c['nm'], lambda y: c['p'] + UP * (y - .015) + D(c['az']) * c['lean'] * y * (y / .35), D(c['w']), seg, c['s'], w, 2 if lod == 0 else 1, .3, col(c['ph']), nf, c['m'])
            shade(b, .4, .3, .35); out.append(b)
    return out


def posy(at, nm, seed):
    """low rosette with flower heads: one domed picture from above, the rest standing around it"""
    r = np.random.default_rng(seed); out = []; nf = soft(1., .3, .2, .1); c = at.cells[nm + '_top']
    for lod, (seg, n, cols, w) in enumerate(((3, 7, 2, 1.), (2, 4, 1, 1.15), (1, 2, 1, 1.4))):
        b = Buf(); L = (c['w'] - 16) * c['mpp'] * 1.1; h = .035; xm = c['bx'] * c['mpp'] * 1.1; cv = lambda x: np.array([x, h - .10 * (x / L * 2) ** 2 * .3, 0]); roof(b, at, nm + '_top', cv, UP, seg, 1.1, .12, 1., col(.5), nf)
        for i in range(n): a = i * 2.39996; k = r.uniform(.8, 1.2); standing(b, at, nm + '0', lambda y: D(a) * .03 * i ** .5 + UP * (y - .01) + D(a) * .2 * y, D(a * 1.3 + .5), max(1, seg - 1), k, w, cols, .25, col((i * .31) % 1), nf, i % 2 == 0)
        shade(b, .18, .3, .4, .9); out.append(b)
    return out


def debris(at, seed):
    r = np.random.default_rng(seed); out = []; nf = soft(1., 0, .15, .1); c = at.cells['litter']
    tw = [dict(p=D(i * 2.2 + .4) * r.uniform(.08, .42), az=r.uniform(0, 6.28), L=r.uniform(.55, .95), nm=f'twig{i % 2}', h=r.uniform(.02, .06), arch=r.uniform(.03, .10), roll=r.uniform(-1.1, 1.1)) for i in range(7)]
    bump = lambda x, z: .022 + .012 * math.sin(x * 7 + seed) * math.cos(z * 6)
    for lod, (g, nt, seg) in enumerate(((5, 7, 3), (2, 4, 1), (1, 0, 1))):
        b = Buf(); S = c['w'] * c['mpp'] * 1.25; V = []; uv = []; F = []
        for i in range(g + 1):
            for j in range(g + 1):
                x, z = (j / g - .5) * S, (i / g - .5) * S * c['h'] / c['w']; e = max(abs(j / g - .5), abs(i / g - .5)) * 2; V.append([x, bump(x, z) * (1 if g > 1 else 1) * (1 - .5 * e), z]); uv.append([(c['x'] + 4 + j / g * (c['w'] - 8)) / at.W, (c['y'] + 4 + i / g * (c['h'] - 8)) / at.H])
        for i in range(g):
            for j in range(g): a = i * (g + 1) + j; F += [(a, a + g + 1, a + g + 2), (a, a + g + 2, a + 1)]
        V = np.array(V); b.add(V, np.tile(UP, (len(V), 1)), uv, [0, .5, .9, 1], F)
        for t in tw[:nt]:
            l0 = at.length(t['nm']); d = D(t['az']); s = np.cross(d, UP); cv = lambda x: t['p'] + d * (x - t['L'] / 2) + UP * (t['h'] + t['arch'] * math.sin(np.clip(x / t['L'], 0, 1) * math.pi)); strip(b, at, t['nm'], cv, nrm(UP + s * t['roll']), seg, t['L'] / l0, 1.3, col(.5), nf)
        for p, cc in zip(b.p, b.c): cc[:, 0] = 0; cc[:, 2] = np.clip(.6 + p[:, 1] * 5, 0, 1)
        out.append(b)
    return out


def sapling(at, seed, H, W):
    """young fir: whorls of short fans, foliage down to the ground"""
    r = np.random.default_rng(seed); B = []; h = .10 * H; az = 0
    while h < H * .90:
        f = h / H; n = r.integers(4, 6); az += r.uniform(.4, 1.1)
        for i in range(n):
            L = W * (min(1, .62 + 1.6 * f) * (1 - f) ** .78 + .07) * r.uniform(.72, 1.16); B.append(dict(h=h + r.normal(0, .02 * H), az=az + i * 6.2832 / n + r.normal(0, .2), L=L, pitch=math.radians(6 + 40 * f + r.normal(0, 11)), droop=r.uniform(.05, .22) * (1.1 - f), ph=r.random(), m=r.random() < .5, roll=r.normal(0, .38), nm='small_top' if r.random() < .75 else 'spr1_top', fold=r.uniform(.2, .5)))
        h += H * .056 * r.uniform(.75, 1.25) * (1 - .35 * f)
    ax = lambda y: np.array([.03 * H * math.sin(y / H * 2.2 + seed), y, .02 * H * math.sin(y / H * 3 + seed * 2)]) - np.array([.03 * H * math.sin(seed), 0, .02 * H * math.sin(seed * 2)])

    def nf(p, U, S): o = p - np.array([ax(y) for y in p[:, 1]]); l = np.linalg.norm(o, axis=1, keepdims=True); return nrm(o / np.maximum(l, .05) * .6 + UP * .35 + U * .4 + S * .3)
    colf = lambda ph: (lambda p: np.c_[np.clip(np.linalg.norm(p[:, [0, 2]], axis=1) / W, 0, 1) ** 1.3, np.full(len(p), ph), np.ones(len(p)), np.ones(len(p))])
    bc = lambda p: np.c_[np.zeros(len(p)), np.zeros(len(p)), np.ones(len(p)), np.full(len(p), .3)]
    lods = []

    def make(lod, n, wsc):
        bark, leaf = Buf(), Buf(); hs = [0, .3, .65, .97] if lod == 0 else [0, .5, .95] if lod == 1 else [0, .9]; tube(bark, [ax(q * H) - UP * (.05 if q == 0 else 0) for q in hs], [H * .0115 * (1 - .85 * q) + .003 for q in hs], [7, 4, 3][lod], .5, bc, urep=1)
        step = max(1., len(B) / n)
        for i in range(min(n, len(B))):
            g = B[int(i * step):max(int((i + 1) * step), int(i * step) + 1)]; b = max(g, key=lambda q: q['L']); d = D(b['az']); s = np.cross(d, UP); o = ax(b['h']); L = b['L'] * (1 if lod < 2 else 1.05); l0 = at.length(b['nm']); up = nrm(UP + s * b['roll'])
            cv = lambda x: o + d * x * math.cos(b['pitch']) + UP * (x * math.sin(b['pitch']) - b['droop'] * x * x / L)
            if lod == 0: roof(leaf, at, b['nm'], cv, up, 2, L / l0, b['fold'], .86 * wsc, colf(b['ph']), nf, b['m'])
            elif lod == 1: roof(leaf, at, b['nm'], cv, up, 1, L / l0, b['fold'], wsc, colf(b['ph']), nf, b['m'])
            else: strip(leaf, at, b['nm'], cv, nrm(up + s * (.5 if i % 2 else -.5)), 1, L / l0, wsc, colf(b['ph']), nf, b['m'])
            if lod == 0 and b['L'] > .32 * W:   # side twigs break up the plane
                for sg in (-1, 1): p0 = cv(L * .38); dd = nrm(d * .75 + s * sg * .75 + UP * (.18 + .25 * b['roll'] * sg)); l2 = L * .5; strip(leaf, at, 'small_top', lambda x: p0 + dd * x - UP * .12 * x * x / l2, nrm(UP + s * sg * .5), 1, l2 / at.length('small_top'), .8, colf(b['ph']), nf)
            elif lod == 1 and i % 2: nm = 'spr0_side'; curtain(leaf, at, nm, cv, up, 1, L * .9 / at.length(nm), .9, colf(b['ph']), nf)
        k = [('small_top', 3)] if lod == 0 else [('small_top', 2)]   # leader: upright sprays around the tip
        for nm, m in k:
            for i in range(m):
                S = D(i * math.pi / m + .3); c0 = ax(H * .80); l = H * .21; roof(leaf, at, nm, lambda x: c0 + UP * x, S, 2 if lod == 0 else 1, l / at.length(nm), .1, .55, colf(.5), nf)
        return bark, leaf
    base = make(0, 99, 1.); box = (-W * 1.4, W * 1.4, 0, H * 1.1); cv = lambda lf: np.mean([picture(lf.arr(), at, a, .012, box).mean() for a in (.2, 1.3, 2.4)]); tgt = cv(base[1]); lods.append(base)
    for lod, n in ((1, 60), (2, 48)):
        lo, hi = .6, 2.6
        for _ in range(7):
            w = (lo + hi) / 2; t = make(lod, n, w)
            if cv(t[1]) < tgt: lo = w
            else: hi = w
        lods.append(t)
    cr = Crown(base[1].arr(), at, cell=.09, k=.45); res = []
    for bark, leaf in lods:
        ba, la = bark.arr(), leaf.arr(); v = cr.sky(la[0], 1.2); la[3][:, 2] = .2 + .8 * np.clip((v - .1) / .7, 0, 1); ba[3][:, 2] = .25 + .75 * np.clip((cr.sky(ba[0], 1.2) - .1) / .7, 0, 1); res.append({'bark': ba, 'leaf': la})
    return res


JOBS = {
    'fern_1': ('under', lambda a: fern(a, 1)), 'fern_2': ('under', lambda a: fern(a, 8, .66, .58, 17)),
    'grass_1': ('under', lambda a: grass(a, 1, .42, .26, ['grass0', 'grass2', 'grass0'], 13)), 'grass_2': ('under', lambda a: grass(a, 2, .45, .28, ['grass1', 'grass2', 'grass0'], 13)), 'grass_3': ('under', lambda a: grass(a, 3, .27, .28, ['grass2'], 12)),
    'bush_1': ('under', lambda a: bush(a, 5)), 'flower_1': ('under', lambda a: flower(a, 1, 3)), 'flower_2': ('under', lambda a: flower(a, 2, 4)), 'debris_1': ('under', lambda a: debris(a, 2)),
    'sapling_1': ('fir', lambda a: sapling(a, 11, 2.7, .95)), 'sapling_2': ('fir', lambda a: sapling(a, 23, 1.7, .72)),
    # later mountains
    'meadow_1': ('meadow', lambda a: grass(a, 21, .5, .3, ['grass0', 'dry0', 'grass1'], 13)), 'meadow_2': ('meadow', lambda a: grass(a, 22, .42, .3, ['dry0', 'grass1'], 13)),
    'alpine_1': ('meadow', lambda a: posy(a, 'dand', 31)), 'alpine_2': ('meadow', lambda a: posy(a, 'ursi', 32)), 'alpine_3': ('meadow', lambda a: grass(a, 33, .42, .24, ['shr3'], 9)),
    'dryshrub_1': ('desert', lambda a: bush(a, 41, .95, .8, ('shrub0',))), 'dryshrub_2': ('desert', lambda a: grass(a, 42, .5, .32, ['dry0'], 13)),
    'searsia_1': ('desert', lambda a: bush(a, 43, 3.1, 2.1, ('sear0', 'sear1'), .75)), 'searsia_2': ('desert', lambda a: bush(a, 47, 2.3, 1.7, ('sear1', 'sear0'), .9)),
}
TEXT = lambda fam: dict(family=fam, color=f'plants/{fam}_leaf_color.ktx2', normal=f'plants/{fam}_leaf_normal.ktx2')
at_ready = lambda f: os.path.exists(f'{WORK}/{f}_atlas.json')
if __name__ == '__main__':
    os.makedirs(f'{WORK}/glb', exist_ok=True); jp = f'{WORK}/plants.json'; J = json.load(open(jp)) if os.path.exists(jp) else {}; at = {}
    for i in sys.argv[1:] or [k for k in JOBS if at_ready(JOBS[k][0])]:
        fam, fn = JOBS[i]; at.setdefault(fam, Atlas(fam)); L = fn(at[fam]); L = [x if isinstance(x, dict) else {'leaf': x} for x in L]
        mats = dict(bark=dict(rough=.9, extras=dict(family='fir', color='plants/fir_bark_color.ktx2', normal='plants/fir_bark_normal.ktx2', orm='plants/fir_bark_orm.ktx2')), leaf=dict(leaf=1, rough=.75, extras=TEXT(fam)))
        write_glb(f'{WORK}/glb/{i}.glb', L, {k: v for k, v in mats.items() if k in L[0]})
        A = lambda b: b.arr() if isinstance(b, Buf) else b
        P = np.concatenate([A(b)[0] for b in L[0].values()]); J[i] = dict(fam=fam, tris=[sum(len(A(b)[4]) for b in l.values()) for l in L], height=float(P[:, 1].max()), radius=float(np.linalg.norm(P[:, [0, 2]], axis=1).max()), ymin=float(P[:, 1].min())); json.dump(J, open(jp, 'w'), indent=1); print(i, J[i], flush=True)
