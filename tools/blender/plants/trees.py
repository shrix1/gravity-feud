"""Step 4: grow the conifers. One bough list per tree drives every LOD, so the levels keep the same outline;
foliage width of LOD1/2 is then solved so that the crown covers as much sky as LOD0 does.
run: venv/bin/python trees.py [id ...]  ->  work/glb/<id>.glb + work/trees.json"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *

SPEC = {
    # H height, R trunk radius at 1.3 m, hc crown base, Lm longest bough, prof (f of max, taper exponent), gap between whorls
    'treeA_1': dict(fam='fir', inner=44, H=28.4, R=.34, hc=7.6, Lm=3.7, peak=.24, taper=.82, gap=.86, per=(4, 6), pitch=(-10, 34), droop=.17, seed=101, flare=.62, dead=17, lean=.25),
    'treeA_2': dict(fam='fir', inner=44, H=26.3, R=.34, hc=8.8, Lm=3.5, peak=.34, taper=.72, gap=.84, per=(4, 6), pitch=(-14, 30), droop=.20, seed=202, flare=.70, dead=20, lean=.45),
    'treeB_1': dict(fam='fir', inner=40, H=16.8, R=.24, hc=2.5, Lm=2.75, peak=.16, taper=.92, gap=.60, per=(5, 7), pitch=(-8, 40), droop=.15, seed=303, flare=.45, dead=9, lean=.12),
    'treeB_2': dict(fam='fir', inner=36, H=14.4, R=.24, hc=2.3, Lm=2.6, peak=.20, taper=.88, gap=.56, per=(5, 7), pitch=(-12, 38), droop=.17, seed=404, flare=.45, dead=8, lean=.2),
    'treeC_1': dict(fam='pine', H=19.6, R=.20, hc=10.8, Lm=2.6, peak=.36, taper=.60, gap=.52, per=(3, 6), pitch=(4, 46), droop=-.02, seed=505, flare=.35, dead=15, lean=.5),
    'treeC_2': dict(fam='pine', H=17.6, R=.20, hc=8.9, Lm=2.4, peak=.30, taper=.55, gap=.52, per=(3, 6), pitch=(0, 44), droop=.0, seed=606, flare=.35, dead=13, lean=.8),
}
TILE = dict(fir=1.15, pine=1.3)     # metres per bark repeat


class Bough: inner = False


def grow(S):
    r = np.random.default_rng(S['seed']); H, hc = S['H'], S['hc']; out = []
    ph = r.uniform(0, 6.28, 4); amp = S['lean']
    axis = lambda h: np.array([amp * (math.sin(h / H * 2.6 + ph[0]) - math.sin(ph[0])) * (h / H), h, amp * (math.sin(h / H * 2.1 + ph[1]) - math.sin(ph[1])) * (h / H)])
    # ragged outline: slow noise over azimuth and height
    nz = [(r.uniform(1, 3.3), r.uniform(.25, .9), r.uniform(0, 6.28), r.uniform(.5, 1)) for _ in range(7)]
    rag = lambda az, h: sum(a * math.sin(round(k) * az + w * h + p) for k, w, p, a in nz) / 3.2

    def prof(f): return min(1., .50 + .50 * f / S['peak']) * min(1, (1 - f) / (1 - S['peak'])) ** S['taper']
    trad = lambda h: S['R'] * max(.03, 1 - (h / H) ** 1.02) ** .98 * 1.05
    h = hc; az0 = 0.; tip = H - (1.5 if S['fam'] == 'fir' else 1.25)
    while h < tip:
        f = (h - hc) / (H - hc); n = r.integers(S['per'][0], S['per'][1] + 1); az0 += r.uniform(.4, 1.2)
        for i in range(n):
            az = az0 + i * 2 * math.pi / n + r.normal(0, .2); hh = h + r.normal(0, .36) * S['gap']; q = rag(az, hh)
            L = S['Lm'] * prof(np.clip(f, 0, 1)) * (1 + .26 * q) * r.uniform(.82, 1.14)
            if r.random() < .07 + .10 * max(0, .25 - f): L *= r.uniform(.35, .6)
            if r.random() < (.10 if S['fam'] == 'fir' else .06): continue
            b = Bough(); b.h = min(max(hh, hc * .97), tip); b.az = az; b.L = max(L, .55); b.f = f
            b.pitch = math.radians(S['pitch'][0] + (S['pitch'][1] - S['pitch'][0]) * f ** 1.1 + r.normal(0, 9)); b.droop = S['droop'] * r.uniform(.5, 1.9) * (1.15 - .7 * f); b.hook = r.uniform(.0, .16)
            b.roll = r.normal(0, .30); b.ph = r.random(); b.kind = int(r.integers(0, 2)); b.mir = r.random() < .5; b.rnd = r.random(6); b.r = trad(b.h); b.sweep = r.normal(0, .12); out.append(b)
        h += S['gap'] * r.uniform(.8, 1.2) * (1 - .38 * f)
    # short inner shoots that hide the stem
    for i in range(S.get('inner', 0)):
        h = hc + (tip - hc) * ((i + r.random()) / S['inner']) ** 1.1; f = (h - hc) / (H - hc); b = Bough(); b.h = h; b.az = i * 2.4 + r.normal(0, .3); b.L = min(S['Lm'] * prof(f) * r.uniform(.38, .55), 1.7); b.f = f; b.inner = True
        b.pitch = math.radians(r.uniform(-25, 25)); b.droop = r.uniform(.1, .3); b.hook = 0; b.roll = r.normal(0, .5); b.ph = r.random(); b.kind = int(r.integers(0, 2)); b.mir = r.random() < .5; b.rnd = r.random(6); b.r = trad(h); b.sweep = r.normal(0, .2); out.append(b)
    dead = []
    for i in range(S['dead']):
        b = Bough(); b.h = hc * (.16 + .92 * (i + r.random()) / S['dead']); b.az = r.uniform(0, 6.28); b.L = r.uniform(.15, .45) if r.random() < .5 else r.uniform(.7, 1.9) * (.45 + .55 * b.h / hc)
        b.pitch = math.radians(r.normal(-6, 12)); b.droop = r.uniform(.05, .2); b.hook = 0; b.sweep = r.normal(0, .2); b.ph = r.random(); b.r = trad(b.h); b.mir = r.random() < .5; b.kind = int(r.integers(0, 2)); b.roll = r.uniform(-1, 1); dead.append(b)
    return out, dead, axis, trad


def curve_of(b, axis):
    d = np.array([math.cos(b.az), 0, math.sin(b.az)]); s = np.cross(d, UP); o = axis(b.h) + d * b.r * .55

    def c(x):
        t = x / b.L; return o + d * (x * math.cos(b.pitch)) + UP * (x * math.sin(b.pitch) - b.droop * b.L * t * t + b.hook * b.L * t ** 4) + s * b.sweep * b.L * t * t
    return c, d, s


def build(id_, S, at):
    boughs, dead, axis, trad = grow(S); fam = S['fam']; H = S['H']; Lref = S['Lm'] * .95; rs = np.random.default_rng(S['seed'] + 7)
    fl = [(int(k), rs.uniform(0, 6.28), rs.uniform(.3, 1)) for k in (3, 5, 8)]

    def nf(p, U, side):
        c = np.array([axis(y) for y in p[:, 1]]); rad = p - c; rad[:, 1] = 0; l = np.linalg.norm(rad, axis=1, keepdims=True); o = rad / np.maximum(l, .15); f = np.clip((p[:, 1:2] - S['hc']) / (H - S['hc']), 0, 1)
        return nrm(o * .62 + UP * (.18 + .30 * f) + U * .38 + side * .34)

    def colf(ph): return lambda p: np.c_[np.clip((np.maximum(np.linalg.norm(p[:, [0, 2]] - np.array([axis(y) for y in p[:, 1]])[:, [0, 2]], axis=1) - .12, 0) / Lref) ** 1.35, 0, 1), np.full(len(p), ph), np.ones(len(p)), np.ones(len(p))]
    barkc = lambda p: np.c_[np.zeros(len(p)), np.zeros(len(p)), np.ones(len(p)), np.ones(len(p))]

    def trunk(buf, hs, sides, detail):
        def rad(i, th):
            h = hs[i]; b = trad(h); w = S['flare'] * math.exp(-h / .42) + .10 * math.exp(-h / 1.6)
            lob = sum(a * np.cos(k * th + p + h * .3) for k, p, a in fl) / 2.0
            return b * (1 + w * (.75 + .55 * lob * detail)) * (1 + detail * .018 * np.sin(3 * th + h * 1.7) + detail * .012 * np.sin(5 * th - h * 2.3))
        tube(buf, [axis(h) - UP * (.30 if h == 0 else 0) for h in hs], rad, sides, TILE[fam], barkc, twist=.17)

    lods = []
    # ---------------- LOD0
    bark, leaf = Buf(), Buf()
    trunk(bark, [0, .1, .28, .55, .95, 1.6, 2.6, 4., 6., 8.5, 11.5, 15, 19, 23, H * .985] if H > 24 else [0, .1, .28, .55, .95, 1.6, 2.6, 4., 6., 8.5, 11.2, H * .985] if H < 17 else [0, .1, .28, .55, .95, 1.6, 2.6, 4., 6., 8.5, 11., 14, H * .985], 15 if H > 24 else 13, 1.)
    for b in dead:
        c, d, s = curve_of(b, axis); q = [0, .5, 1] if b.L > .6 else [0, 1]
        tube(bark, [c(b.L * t) for t in q], [.030 * (1 - .55 * t) * (1 + .3 * b.L) * .75 for t in q], 3, .5, colf(b.ph), urep=1)
        if b.L > .7: roof(leaf, at, 'dead%d' % (b.kind if 'dead1' in at.cells else 0), c, nrm(UP + s * b.roll), 1, b.L / at.length('dead0') * 1.05, .0, 1., colf(b.ph), nf, b.mir)
    for b in boughs:
        c, d, s = curve_of(b, axis); up = nrm(UP + s * b.roll); col = colf(b.ph); L = b.L; r = np.random.default_rng(int(b.ph * 1e9)); names = ['spr0_top', 'spr1_top'] + (['spr2_top'] if fam == 'fir' else [])
        pick = lambda: names[r.integers(0, len(names))]
        if L > 1.0:
            q = np.array([0, .4, .8]) * L if L > 1.6 else np.array([0, .7]) * L; k = .0125 if fam == 'fir' else .015
            tube(bark, [c(x) for x in q], [max(.012, k * L * (1 - .8 * x / L)) for x in q], 3, .5, col, urep=1)
        nm = pick(); l0 = at.length(nm); lt = min(L, l0 * (1.18 if L > 2.4 else 1.0)); lt = max(lt, L * .52); x0 = L - lt   # terminal spray
        roof(leaf, at, nm, lambda x: c(x0 + x), up, 2, lt / l0, .30 + .25 * b.rnd[0], 1.08, col, nf, b.mir)
        if b.inner: continue
        nl = 0 if L < .95 else 2 if L < 1.7 else 4 if L < 2.7 else 5
        if fam == 'pine': nl = 0 if L < .7 else 2 if L < 1.2 else 4 if L < 1.9 else 6
        sd = 1 if b.mir else -1
        for i in range(nl):   # laterals: shorter towards the tip, alternate sides, hanging a little more
            t = .16 + .50 * (i + .5 * b.rnd[1]) / max(nl, 1); base = c(L * t); T = nrm(c(L * t + .05) - c(L * t - .05)); a = math.radians(r.uniform(44, 66)) * sd; dd = nrm(rot(T, up, a) + UP * (r.uniform(-.24, .04) if fam == 'fir' else r.uniform(.05, .5)))
            ll = L * (.50 if fam == 'fir' else .46) * (1.12 - .55 * t) * r.uniform(.82, 1.15); nm = pick(); g = r.uniform(.04, .20) if fam == 'fir' else -r.uniform(0, .15)
            roof(leaf, at, nm, lambda x: base + dd * x - UP * g * x * x / ll, nrm(up + s * r.normal(0, .22) + d * r.normal(0, .15)), 2 if ll > 1.45 else 1, ll / at.length(nm), .25 + .3 * r.random(), 1.12, col, nf, r.random() < .5); sd = -sd
        if L > 1.15:          # hanging curtain / vertical spray under the stem
            nm = 'spr0_side'; lc = L * .80; xs = L * .16; curtain(leaf, at, nm, lambda x: c(xs + x) + UP * (.07 if fam == 'fir' else -.10) * x * x / lc, up, 2 if L > 2.2 else 1, lc / at.length(nm), 1.30 if fam == 'fir' else 1.05, col, nf, b.roll * .8)
    tipb = axis(H - (2.05 if fam == 'fir' else 1.62)); lc = 'leader'
    upright(leaf, at, lc, tipb, UP, .4, 3, 1., colf(.5), nf, 3)
    lods.append((bark, leaf))
    crown = Crown(leaf.arr(), at)

    def far(k, n, seg, cs, wsc, lsc, sides, hs, every_dead):
        bark, leaf = Buf(), Buf(); trunk(bark, hs, sides, .6 if k == 1 else 0)
        for b in dead[::every_dead] if every_dead else []:
            if b.L > .7: c, d, s = curve_of(b, axis); roof(leaf, at, 'dead0', c, nrm(UP + s * b.roll), 1, b.L / at.length('dead0') * 1.05, 0, 1.4, colf(b.ph), nf, b.mir)
        big = sorted(boughs, key=lambda b: -b.L * (1 + .35 * b.rnd[2])); m = len(boughs)
        # stratified pick: keep the largest boughs of every height slice so that no gap opens in the crown
        order = sorted(boughs, key=lambda b: b.h); keep = []; step = max(1., m / n)
        for i in range(min(n, m)):
            g = order[int(i * step):max(int((i + 1) * step), int(i * step) + 1)]
            last = keep[-1].az if keep else 0; keep.append(max(g, key=lambda b: b.L * (1 + .35 * b.rnd[2]) * (1 + .22 * abs(math.sin((b.az - last) / 2)))))
        for b in keep:
            c, d, s = curve_of(b, axis); up = nrm(UP + s * b.roll); col = colf(b.ph); i = b.kind if fam == 'fir' else 0; nm = f'big{i}_top'; sc = b.L * lsc / at.length(nm); g = lambda x: c(x / lsc)
            if b.L < 1.3 and k == 1: nm = 'spr0_top' if i == 0 else 'spr1_top'; sc = b.L * lsc / at.length(nm)
            if k == 1: roof(leaf, at, nm, g, up, seg if b.L > 1.3 else 1, sc, .42 + .25 * b.rnd[0], wsc, col, nf, b.mir)
            else: strip(leaf, at, nm, g, nrm(up + s * (.45 if b.mir else -.45)), 1, sc, wsc, col, nf, b.mir)
            if cs and (b.L > .9 or k == 2): nm = f'big{i}_side'; sc = b.L * lsc / at.length(nm); curtain(leaf, at, nm, lambda x: g(x) + UP * (.10 if fam == 'fir' else -.16) * x * x / b.L, up, cs, sc, wsc * (1.35 if fam == 'fir' else 1.), col, nf, b.roll * .8)
        upright(leaf, at, lc, tipb, UP, .4, 2 if k == 1 else 1, 1., colf(.5), nf, 3 if k == 1 else 2, 1. if k == 1 else 1.1)
        return bark, leaf
    # ---------------- solve the width of LOD1 / LOD2 for equal sky coverage
    box = (-S['Lm'] * 1.5, S['Lm'] * 1.5, S['hc'] * .6, H + .5); azs = (.2, 1.3, 2.4); cov = lambda lf: [picture(lf.arr(), at, a, .06, box) for a in azs]
    ref = cov(leaf); tgt = np.mean([x.mean() for x in ref]); rep = {}
    par = {1: dict(n=S.get('n1', 172 if fam == 'fir' else 130), seg=2, cs=1, lsc=1.0, sides=7, hs=[0, .28, .9, 2.6, 7., 14., H * .97], every_dead=2), 2: dict(n=S.get('n2', 74), seg=1, cs=1, lsc=1.06, sides=5, hs=[0, .6, H * .4, H * .93], every_dead=0)}
    for k in (1, 2):
        lo, hi = .6, 2.6
        for _ in range(7):
            w = (lo + hi) / 2; t = far(k, wsc=w, **par[k]); v = np.mean([x.mean() for x in cov(t[1])])
            if v < tgt: lo = w
            else: hi = w
        im = cov(t[1]); f = lambda a: ndi.uniform_filter(a.astype(float), 12); rep[k] = dict(w=round(w, 2), cover=round(v / tgt, 3), diff=round(float(np.mean([np.abs(f(a) - f(b)).sum() / f(a).sum() for a, b in zip(ref, im)])), 3)); lods.append(t)
    res = []
    for bark, leaf in lods:
        ba, la = bark.arr(), leaf.arr()
        for a, isleaf in ((ba, 0), (la, 1)):
            v = crown.sky(a[0]); v = np.clip((v - .12) / .72, 0, 1) if isleaf else np.clip((v - .10) / .75, 0, 1) * .75 + .25
            if not isleaf: v *= .55 + .45 * np.clip(a[0][:, 1] / .5, 0, 1)   # contact shade at the foot
            a[3][:, 2] = (.18 + .82 * v) if isleaf else v
            if not isleaf: a[3][:, 3] = np.clip(1.1 - a[0][:, 1] / 2.2, 0, 1) * (.6 + .4 * a[1][:, 2])  # moss, optional
        res.append({'bark': ba, 'leaf': la})
    return res, dict(tris=[len(x['bark'][4]) + len(x['leaf'][4]) for x in res], boughs=len(boughs), fit=rep, axis=[axis(0).tolist(), axis(H).tolist()])


if __name__ == '__main__':
    os.makedirs(f'{WORK}/glb', exist_ok=True); jp = f'{WORK}/trees.json'; J = json.load(open(jp)) if os.path.exists(jp) else {}; at = {}
    for i in sys.argv[1:] or SPEC:
        S = SPEC[i]; fam = S['fam']; at.setdefault(fam, Atlas(fam)); lods, info = build(i, S, at[fam])
        ext = lambda leaf: dict(family=fam, color=f'plants/{fam}_leaf_color.ktx2', normal=f'plants/{fam}_leaf_normal.ktx2') if leaf else dict(family=fam, color=f'plants/{fam}_bark_color.ktx2', normal=f'plants/{fam}_bark_normal.ktx2', orm=f'plants/{fam}_bark_orm.ktx2')
        write_glb(f'{WORK}/glb/{i}.glb', lods, dict(bark=dict(rough=.9, extras=ext(0)), leaf=dict(leaf=1, rough=.75, extras=ext(1))))
        P = np.concatenate([lods[0][m][0] for m in lods[0]]); info.update(fam=fam, height=float(P[:, 1].max()), radius=float(np.linalg.norm(P[:, [0, 2]], axis=1).max()), trunk=S['R']); J[i] = info
        json.dump(J, open(jp, 'w'), indent=1); print(i, info['tris'], 'boughs', info['boughs'], info['fit'], 'h %.1f r %.2f' % (info['height'], info['radius']), 'verts', [len(l['leaf'][0]) + len(l['bark'][0]) for l in lods], flush=True)
