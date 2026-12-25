"""Step 2 (Blender): grow detailed boughs out of the photographed sprays and photograph them orthographically.
Every cell gives <name>.npy = float32 [H,W,8]: albedo rgb (sRGB), alpha, normal xyz (x right, y up, z to the camera), sky visibility.
run: Blender -b -t 4 --factory-startup -P bake_boughs.py -- <kind> [cell ...]"""
import bpy, sys, os, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from paths import WORK
argv = sys.argv[sys.argv.index('--') + 1:]
KIND = argv[0]; ONLY = argv[1:]
DEG = math.pi / 180
META = json.load(open(f'{WORK}/{KIND}_spray.json')); SPR = META['sprays']; SIZE = META['size']
MM = {'fir': .00046, 'pine': .00040}[KIND]  # metres per atlas pixel


def nrm(v): return v / max(np.linalg.norm(v), 1e-9)


def rot(v, ax, a):
    ax = nrm(ax); return v * math.cos(a) + np.cross(ax, v) * math.sin(a) + ax * np.dot(ax, v) * (1 - math.cos(a))


class Build:
    def __init__(s, seed): s.r = np.random.default_rng(seed); s.v = []; s.f = []; s.uv = []; s.c = []; s.m = []

    def quad(s, p, uv, col, m):
        i = len(s.v); s.v += p; s.uv += uv; s.c += [col] * 4; s.f.append((i, i + 1, i + 2, i + 3)); s.m.append(m)

    def spray(s, k, at, d, up, scale=1., bend=.0, tint=(1, 1, 1), roll=0., mirror=False):
        """put spray k with its stem base at `at`, pointing along d, its face towards up"""
        S = SPR[k]; x0, y0, x1, y1 = S['box']; bx, by = S['base']; tx, ty = S['tip']
        d = nrm(d); side = nrm(np.cross(d, up)); n = np.cross(side, d)
        if roll: side = rot(side, d, roll); n = rot(n, d, roll)
        if mirror: side = -side
        ang = math.atan2(tx - bx, by - ty); ca, sa = math.cos(ang), math.sin(ang); q = MM * scale
        L = math.hypot(tx - bx, by - ty) * q; N = 3

        def P(x, y):
            u, v = (x - bx) * q, (by - y) * q
            a = u * ca - v * sa; b = u * sa + v * ca
            w = -bend * (b / L) ** 2 * L - .22 * bend * (a / L) ** 2 * L
            return at + side * a + d * b + n * w
        for j in range(N):
            ya, yb = y1 + (y0 - y1) * j / N, y1 + (y0 - y1) * (j + 1) / N
            s.quad([P(x0, ya), P(x1, ya), P(x1, yb), P(x0, yb)],
                   [(x0 / SIZE, 1 - ya / SIZE), (x1 / SIZE, 1 - ya / SIZE), (x1 / SIZE, 1 - yb / SIZE), (x0 / SIZE, 1 - yb / SIZE)], tint, 0)

    def tube(s, pts, rad, col, n=6):
        pts = np.asarray(pts); rings = []
        for i, p in enumerate(pts):
            t = nrm(pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]); a = nrm(np.cross(t, (0.13, .2, 1.))); b = np.cross(t, a)
            rings.append([p + (a * math.cos(k * 2 * math.pi / n) + b * math.sin(k * 2 * math.pi / n)) * rad[i] for k in range(n)])
        for i in range(len(pts) - 1):
            for k in range(n):
                k1 = (k + 1) % n
                s.quad([rings[i][k], rings[i][k1], rings[i + 1][k1], rings[i + 1][k]], [(0, 0)] * 4, col, 1)


WOOD = {'fir': (.20, .155, .115), 'pine': (.22, .165, .115)}[KIND]
LICHEN = (.36, .37, .31)


def tint(r, age=0.):
    """age 0 = bright young tip, 1 = old inner foliage"""
    b = r.uniform(.82, 1.16) * (1.08 - .3 * age); h = r.normal(0, .028)
    return (b * (1 + h + .05 * age), b * (1 + .3 * h), b * (1 - h - .10 * age))


def fir_bough(L=3.2, W=1.0, seed=1, bare=.22, hang=.35, droop=.10, spacing=.125, dens=1., lat_droop=.32, up0=.0, sc=1.):
    B = Build(seed); r = B.r
    X = lambda t: np.array([L * t, .05 * L * math.sin(t * 3.1 + seed) * t, L * (up0 * t - droop * t * t) + .02 * math.sin(t * 9 + seed)])
    ts = np.linspace(0, 1, 26); B.tube([X(t) for t in ts], [.0055 * L * (1 - .88 * t) + .0015 for t in ts], WOOD)
    t = bare * .6; side = 1
    while t < .975:
        d0 = nrm(X(min(t + .02, 1)) - X(max(t - .02, 0))); pf = min(1, (t + .10) / .42) ** .8 * (1 - t) ** .72 + .05
        l = L * W * .36 * pf * r.uniform(.72, 1.18)
        if r.random() < .06: l *= .35
        a = (66 - 24 * t + r.normal(0, 5)) * DEG; h = np.array([0, 0, 1.])
        d = rot(d0, h, side * a); dr = lat_droop * r.uniform(.6, 1.4); base = X(t); n = max(3, int(l / .05))
        lat = lambda q: base + d * l * q + np.array([0, 0, -dr * l * q * q]) + d0 * .10 * l * q * q
        qs = np.linspace(0, 1, n + 1); B.tube([lat(q) for q in qs], [.0042 * l * (1 - .8 * q) + .0012 for q in qs], WOOD, 4)
        q = max(bare * 1.4 * (1 - t), .06) ; s2 = 1
        step = .082 * sc / max(l, .05) / dens
        while q < .97:
            dq = nrm(lat(min(q + .03, 1)) - lat(q - .03)); aa = r.uniform(34, 56) * DEG * s2
            dd = rot(dq, h, aa); room = max(.45, min(1.15, (1 - q) * l / .2 + .45))
            k = int(r.choice([0, 1, 2, 4, 5, 6], p=[.22, .12, .22, .12, .16, .16]))
            if r.random() < hang: dd = nrm(dd * .75 + np.array([0, 0, -r.uniform(.3, 1.1)]))
            B.spray(k, lat(q), dd, nrm(h + r.normal(0, .2, 3)), sc * room * r.uniform(.72, 1.08), r.uniform(.05, .3), tint(r, .9 - q * .8), mirror=r.random() < .5)
            q += step * r.uniform(.7, 1.3); s2 = -s2
        B.spray(int(r.choice([2, 5, 6])), lat(.96), nrm(lat(1.) - lat(.9)), nrm(h + r.normal(0, .18, 3)), sc * min(1.05, .45 + l) * r.uniform(.85, 1.1), .15, tint(r, 0), mirror=r.random() < .5)
        t += spacing / L * r.uniform(.7, 1.3) * .5; side = -side
    B.spray(5, X(.955), nrm(X(1) - X(.9)), np.array([0, 0, 1.]), sc * .95, .15, tint(r, 0))
    for t in np.linspace(max(bare, .15), .95, int(9 * L * dens)):
        dd = rot(nrm(X(min(t + .02, 1)) - X(t - .02)), np.array([0, 0, 1.]), r.choice([-1, 1]) * r.uniform(8, 48) * DEG)
        B.spray(int(r.choice([0, 1, 3, 4])), X(t), nrm(dd + np.array([0, 0, r.uniform(-.2, .3)])), nrm(np.array([0, 0, 1.]) + r.normal(0, .25, 3)), sc * r.uniform(.6, .95), .1, tint(r, .6), mirror=r.random() < .5)
    return B


def fir_leader(H=2.2, seed=5):
    B = Build(seed); r = B.r; up = np.array([0, 0, 1.])
    B.tube([up * H * t for t in np.linspace(0, .97, 12)], [.016 * (1 - .8 * t) for t in np.linspace(0, 1, 12)], WOOD)
    B.spray(1, up * H * .9, up, np.array([0, -1., 0]), 1.0, 0, tint(r, 0)); B.spray(1, up * H * .9, up, np.array([1., 0, 0]), 1.0, 0, tint(r, 0))
    h = .0
    while h < H * .90:
        f = 1 - h / H
        for i in range(r.integers(4, 7)):
            az = r.uniform(0, 2 * math.pi); l = .05 + .62 * f ** .85 * r.uniform(.6, 1.15); sz = min(1, .55 + 1.1 * f); el = (28 + 30 * (1 - f)) * DEG
            d = np.array([math.cos(az) * math.cos(el), math.sin(az) * math.cos(el), math.sin(el)]); base = up * h
            lat = lambda q: base + d * l * q + up * (-.12 * l * math.sin(q * 3) + .1 * l * q * q)
            B.tube([lat(q) for q in np.linspace(0, 1, 6)], [.005 * (1 - .7 * q) for q in np.linspace(0, 1, 6)], WOOD, 4)
            q = .15; s = 1
            while q < .95:
                dq = nrm(lat(q + .05) - lat(q)); nn = nrm(up + r.normal(0, .3, 3))
                B.spray(int(r.choice([0, 1, 2, 4, 6])), lat(q), rot(dq, nn, s * r.uniform(30, 55) * DEG), nn, sz * r.uniform(.5, .85), .1, tint(r, .5 * (1 - q)), mirror=r.random() < .5)
                q += .09 / l * r.uniform(.8, 1.2); s = -s
            B.spray(5, lat(.9), nrm(lat(1.) - lat(.8)), up, sz * r.uniform(.6, .9), .1, tint(r, 0))
        for _ in range(3):
            az = r.uniform(0, 6.28); d = np.array([math.cos(az) * .7, math.sin(az) * .7, .8]); B.spray(1, up * h, nrm(d), rot(up, d, r.uniform(0, 6)), .9 * sz, .1, tint(r, .3))
        h += .15 * r.uniform(.7, 1.2)
    return B


def dead_branch(L=2., seed=9, sub=16):
    B = Build(seed); r = B.r; h = np.array([0, 0, 1.])
    X = lambda t: np.array([L * t, .06 * L * math.sin(t * 5 + seed) * t, -.10 * L * t * t + .03 * L * math.sin(t * 7)])
    col = lambda: tuple(np.array(LICHEN) * r.uniform(.6, 1.05) * (1 - (m := r.uniform(0, .7))) + np.array(WOOD) * m)
    B.tube([X(t) for t in np.linspace(0, 1, 24)], [.0085 * L * (1 - .85 * t) + .001 for t in np.linspace(0, 1, 24)], tuple(np.array(WOOD) * 1.25))

    def grow(base, d, l, rad, lev):
        w = nrm(r.normal(0, 1, 3)); P = lambda q: base + d * l * q + w * .12 * l * math.sin(q * 3.) * q + np.array([0, 0, -.18 * l * q * q])
        B.tube([P(q) for q in np.linspace(0, 1, 9)], [rad * (1 - .8 * q) + .0009 for q in np.linspace(0, 1, 9)], col(), 4)
        if lev < 2:
            for q in np.arange(.2, .95, .16 + .06 * lev):
                if r.random() < .8: grow(P(q), nrm(rot(d, nrm(h + r.normal(0, .5, 3)), r.choice([-1, 1]) * r.uniform(35, 70) * DEG)), l * r.uniform(.2, .5) * (1.1 - q * .6), rad * .5, lev + 1)
    for i in range(sub):
        t = r.uniform(.12, .97); grow(X(t), nrm(rot(nrm(X(min(1, t + .02)) - X(t - .02)), nrm(h + r.normal(0, .35, 3)), r.choice([-1, 1]) * r.uniform(35, 75) * DEG)), L * .36 * (1.05 - t) * r.uniform(.5, 1.2), .0032 * L * (1.1 - t), 0)
    return B


def tuft(B, at, d, sc, age):
    """a shoot of pine needles: the two photographed twigs crossed around the shoot axis"""
    r = B.r; ref = nrm(np.cross(d, r.normal(0, 1, 3)))
    for i in range(3): B.spray(0, at - d * .05 * sc, nrm(d + ref * 0.02), rot(ref, d, i * math.pi / 3 + r.uniform(-.2, .2)), sc * r.uniform(.9, 1.1), r.uniform(-.1, .15), tint(r, age), mirror=r.random() < .5)
    for i in range(2): B.spray(int(r.random() < .5), at - d * .1 * sc, nrm(d + rot(ref, d, r.uniform(0, 6.28)) * r.uniform(.4, .9)), rot(ref, d, r.uniform(0, 6.28)), sc * r.uniform(.55, .85), .1, tint(r, age), mirror=r.random() < .5)


def pine_bough(L=2.4, W=1., seed=1, bare=.3, spacing=.2, rise=.22, sc=.8, dens=1.):
    B = Build(seed); r = B.r; h = np.array([0, 0, 1.])
    X = lambda t: np.array([L * t, .07 * L * math.sin(t * 4 + seed) * t, L * (rise * t * t - .06 * math.sin(t * 3)) + .02 * L * math.sin(t * 8 + seed)])
    B.tube([X(t) for t in np.linspace(0, 1, 24)], [.0085 * L * (1 - .85 * t) + .002 for t in np.linspace(0, 1, 24)], WOOD)
    t = bare; side = 1
    while t < .97:
        d0 = nrm(X(min(1, t + .02)) - X(t - .02)); l = L * W * .42 * (min(1, (t - bare + .25) / .4) ** .8 * (1 - t) ** .6 + .06) * r.uniform(.65, 1.2)
        d = nrm(rot(d0, h, side * r.uniform(38, 66) * DEG) + h * r.uniform(-.05, .35)); base = X(t); wob = nrm(r.normal(0, 1, 3)) * .07
        lat = lambda q: base + d * l * q + wob * l * math.sin(q * 5) + h * .16 * l * q * q
        B.tube([lat(q) for q in np.linspace(0, 1, 10)], [.008 * l * (1 - .7 * q) + .0025 for q in np.linspace(0, 1, 10)], WOOD, 5)
        q = .42 * r.uniform(.7, 1.2); s2 = 1
        while q < .95:
            dq = nrm(lat(min(1, q + .05)) - lat(q)); l2 = min(.28, .5 * l) * (1.15 - q) * r.uniform(.6, 1.2)
            d2 = nrm(rot(dq, nrm(h + r.normal(0, .4, 3)), s2 * r.uniform(35, 60) * DEG) + h * r.uniform(0, .4)); p = lat(q)
            B.tube([p, p + d2 * l2 * .5, p + d2 * l2], [.004, .003, .002], WOOD, 4)
            tuft(B, p + d2 * l2 * .75, d2, sc * r.uniform(.75, 1.05), .6 - .5 * q)
            q += .15 / l * r.uniform(.8, 1.3) / dens; s2 = -s2
        tuft(B, lat(.92), nrm(lat(1.) - lat(.85)), sc * r.uniform(.9, 1.1), 0)
        t += spacing / L * r.uniform(.6, 1.3) * .5 / dens; side = -side
    tuft(B, X(.95), nrm(X(1.) - X(.93)), sc * 1.05, 0)
    return B


def pine_leader(H=1.7, seed=3):
    B = Build(seed); r = B.r; up = np.array([0, 0, 1.])
    B.tube([up * H * .93 * t for t in np.linspace(0, 1, 10)], [.02 * (1 - .75 * t) for t in np.linspace(0, 1, 10)], WOOD); tuft(B, up * H * .88, up, .8, 0)
    for h in np.arange(.05, .92, .15):
        for i in range(r.integers(3, 6)):
            az = r.uniform(0, 6.28); l = (.18 + .52 * (1 - h)) * r.uniform(.7, 1.15); d = nrm(np.array([math.cos(az), math.sin(az), .55 + .6 * h])); b = up * H * h
            B.tube([b, b + d * l * .5, b + d * l + up * .08 * l], [.008, .006, .003], WOOD, 4)
            for q in (.45, .75, 1.): tuft(B, b + d * l * q + up * .08 * l * q, nrm(d + r.normal(0, .3, 3) * (q < 1)), .72, .4 * (1 - q))
    return B


def litter(R=.55, seed=77):
    """what lies on the floor of a fir wood: shed twigs, brown needles, bark flakes; seen from above"""
    B = Build(seed); r = B.r; up = np.array([0, 0, 1.])
    P = lambda sc=1.: (lambda a, q: np.array([q * math.cos(a), q * math.sin(a), 0]))(r.uniform(0, 6.28), R * sc * r.random() ** .62)
    for i in range(420):      # single needles
        p = P(1.05) + up * r.uniform(0, .01); a = r.uniform(0, 3.14); d = np.array([math.cos(a), math.sin(a), 0]) * r.uniform(.010, .017); s = np.cross(up, nrm(d)) * r.uniform(.0009, .0014); c = np.array([.42, .27, .13]) * r.uniform(.5, 1.25)
        B.quad([p - d - s, p + d - s, p + d + s, p - d + s], [(0, 0)] * 4, tuple(c), 1)
    for i in range(46):       # bark flakes
        p = P(.95) + up * r.uniform(.005, .02); a = r.uniform(0, 6.28); d = np.array([math.cos(a), math.sin(a), r.uniform(-.3, .3)]) * r.uniform(.012, .034); s = np.cross(up, nrm(d)) * r.uniform(.006, .016); c = np.array([.27, .19, .13]) * r.uniform(.6, 1.5)
        B.quad([p - d - s * r.uniform(.5, 1), p + d * r.uniform(.6, 1) - s, p + d + s * r.uniform(.3, 1), p - d * r.uniform(.5, 1) + s], [(0, 0)] * 4, tuple(c), 1)
    for i in range(20):       # dead twigs, forked
        p = P(.75) + up * r.uniform(.01, .03); a = r.uniform(0, 6.28); l = r.uniform(.12, .42); d = np.array([math.cos(a), math.sin(a), 0]); w = np.cross(up, d); k = r.uniform(-.25, .25); c = np.array(LICHEN if r.random() < .4 else WOOD) * r.uniform(.7, 1.3)
        X = lambda t: p + d * l * (t - .5) + w * k * l * t * (1 - t) + up * .01 * math.sin(t * 9); rad = r.uniform(.0022, .0065)
        B.tube([X(t) for t in np.linspace(0, 1, 8)], [rad * (1 - .6 * t) for t in np.linspace(0, 1, 8)], tuple(c), 5)
        for t in np.arange(.25, .9, .2): e = nrm(rot(d, up, r.choice([-1, 1]) * r.uniform(.5, 1.1))); m = l * r.uniform(.08, .3); B.tube([X(t), X(t) + e * m * .5, X(t) + e * m + w * .01], [rad * .5, rad * .4, .0009], tuple(c), 4)
    for i in range(26):       # shed sprays, brown and a few still green
        a = r.uniform(0, 6.28); g = r.random() < .3; c = np.array([1.05, 1., .9]) * r.uniform(.6, .95) if g else np.array([1.75, .95, .55]) * r.uniform(.5, .95)
        B.spray(int(r.choice([0, 1, 2, 3, 4])), P(.8) + up * r.uniform(.01, .035), np.array([math.cos(a), math.sin(a), 0]), nrm(up + r.normal(0, .12, 3)), r.uniform(.5, .9), .1, tuple(c), mirror=r.random() < .5)
    return B


# cell: builder, view, metres per pixel in the atlas
CELLS = {
    'fir': {
        'big0_top': (lambda: fir_bough(3.2, 1., 11), 'top', .0044), 'big0_side': (lambda: fir_bough(3.2, 1., 11), 'side', .0044),
        'big1_top': (lambda: fir_bough(3.0, 1.12, 23, hang=.45, lat_droop=.4), 'top', .0044), 'big1_side': (lambda: fir_bough(3.0, 1.12, 23, hang=.45, lat_droop=.4), 'side', .0044),
        'spr0_top': (lambda: fir_bough(1.55, 1.15, 31, bare=.10, hang=.2, spacing=.13, droop=.07, dens=1.0), 'top', .00165),
        'spr1_top': (lambda: fir_bough(1.45, 1.25, 47, bare=.06, hang=.2, spacing=.13, droop=.05, dens=1.05), 'top', .00165),
        'spr2_top': (lambda: fir_bough(1.50, 1.05, 53, bare=.16, hang=.3, spacing=.14, droop=.1, dens=.9), 'top', .00165),
        'spr0_side': (lambda: fir_bough(1.55, 1.1, 61, bare=.08, hang=.75, spacing=.12, droop=.08, lat_droop=.75), 'side', .00165),
        'small_top': (lambda: fir_bough(.72, 1.35, 71, bare=.04, hang=.15, spacing=.10, droop=.05, sc=.72, dens=1.1), 'top', .00115),
        'leader': (lambda: fir_leader(), 'front', .0024), 'dead0': (lambda: dead_branch(2., 9, 15), 'top', .0032), 'dead1': (lambda: dead_branch(1.8, 14, 11), 'top', .0032), 'litter': (lambda: litter(), 'top', .0015),
    },
    'pine': {
        'big0_top': (lambda: pine_bough(2.4, 1., 3), 'top', .0032), 'big0_side': (lambda: pine_bough(2.4, 1., 3), 'side', .0032),
        'spr0_top': (lambda: pine_bough(1.35, 1.2, 8, bare=.12, spacing=.2, rise=.15), 'top', .0020), 'spr1_top': (lambda: pine_bough(1.25, 1.35, 15, bare=.12, spacing=.2, rise=.12), 'top', .0020),
        'spr0_side': (lambda: pine_bough(1.35, 1.1, 21, bare=.15, spacing=.18, rise=.2), 'side', .0020),
        'leader': (lambda: pine_leader(), 'front', .0030), 'dead0': (lambda: dead_branch(2., 27, 10), 'top', .0036),
    },
}[KIND]


def img(p, cs):
    im = bpy.data.images.load(p); im.colorspace_settings.name = cs; im.alpha_mode = 'CHANNEL_PACKED'; return im


def materials(mode):
    """mode: albedo | normal | ao; index 0 = sprays, 1 = wood"""
    out = []
    for wood in (0, 1):
        m = bpy.data.materials.new(f'{mode}{wood}'); m.use_nodes = True; N = m.node_tree.nodes; K = m.node_tree.links; N.clear()
        o = N.new('ShaderNodeOutputMaterial'); vc = N.new('ShaderNodeVertexColor'); vc.layer_name = 'tint'
        if not wood: tx = N.new('ShaderNodeTexImage'); tx.image = img(f'{WORK}/{KIND}_spray.png', 'Non-Color')
        if mode != 'ao':
            em = N.new('ShaderNodeEmission')
            if mode == 'albedo':
                mx = N.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1
                if wood:
                    no = N.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = 60; mr = N.new('ShaderNodeMapRange'); mr.inputs[3].default_value = .55; mr.inputs[4].default_value = 1.45
                    K.new(no.outputs['Fac'], mr.inputs[0]); K.new(mr.outputs[0], mx.inputs[6])
                else: K.new(tx.outputs['Color'], mx.inputs[6])
                K.new(vc.outputs['Color'], mx.inputs[7]); K.new(mx.outputs[2], em.inputs[0])
            else:
                g = N.new('ShaderNodeNewGeometry')
                if wood: src = g.outputs['Normal']
                else:
                    nt = N.new('ShaderNodeTexImage'); nt.image = img(f'{WORK}/{KIND}_spray_n.png', 'Non-Color'); nm = N.new('ShaderNodeNormalMap'); nm.uv_map = 'uv'; nm.inputs[0].default_value = 1.4
                    K.new(nt.outputs[0], nm.inputs['Color']); src = nm.outputs[0]
                va = N.new('ShaderNodeVectorMath'); va.operation = 'MULTIPLY_ADD'; va.inputs[1].default_value = (.5,) * 3; va.inputs[2].default_value = (.5,) * 3
                K.new(src, va.inputs[0]); K.new(va.outputs[0], em.inputs[0])
            sh = em.outputs[0]
        else:
            df = N.new('ShaderNodeBsdfDiffuse'); df.inputs[0].default_value = (.35,) * 3 + (1,); tr = N.new('ShaderNodeBsdfTranslucent'); tr.inputs[0].default_value = (.35,) * 3 + (1,)
            ms = N.new('ShaderNodeMixShader'); ms.inputs[0].default_value = 0 if wood else .35; K.new(df.outputs[0], ms.inputs[1]); K.new(tr.outputs[0], ms.inputs[2]); sh = ms.outputs[0]
        if wood: K.new(sh, o.inputs[0])
        else:
            t = N.new('ShaderNodeBsdfTransparent'); mm = N.new('ShaderNodeMixShader'); K.new(tx.outputs['Alpha'], mm.inputs[0]); K.new(t.outputs[0], mm.inputs[1]); K.new(sh, mm.inputs[2]); K.new(mm.outputs[0], o.inputs[0])
        out.append(m)
    return out


bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.transparent_max_bounces = 48; sc.cycles.max_bounces = 3
sc.render.film_transparent = True; sc.view_settings.view_transform = 'Raw'; sc.cycles.use_denoising = False; sc.cycles.pixel_filter_type = 'BOX'
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_depth = '32'; sc.render.image_settings.color_mode = 'RGBA'
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
MATS = {m: materials(m) for m in ('albedo', 'normal', 'ao')}
info = {}
jp = f'{WORK}/{KIND}_cells.json'
if os.path.exists(jp): info = json.load(open(jp))
for name, (fn, view, mpp) in CELLS.items():
    if ONLY and name not in ONLY: continue
    B = fn(); V = np.array(B.v, np.float32); F = np.array(B.f, np.int32)
    me = bpy.data.meshes.new(name); me.from_pydata(V.tolist(), [], F.tolist()); u = me.uv_layers.new(name='uv')
    u.data.foreach_set('uv', np.array(B.uv, np.float32)[F.ravel()].ravel()); c = me.color_attributes.new('tint', 'FLOAT_COLOR', 'POINT')
    c.data.foreach_set('color', np.c_[np.array(B.c, np.float32), np.ones(len(V), np.float32)].ravel())
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    if view == 'top': ax, ay, sgn = 0, 1, 2
    else: ax, ay, sgn = 0, 2, 1
    lo, hi = V.min(0) - .02, V.max(0) + .02
    w, h = hi[ax] - lo[ax], hi[ay] - lo[ay]; cx, cy = (hi[ax] + lo[ax]) / 2, (hi[ay] + lo[ay]) / 2
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.type = 'ORTHO'; cam.data.clip_end = 50
    if view == 'top': cam.location = (cx, cy, 10)
    else: cam.location = (cx, -10, cy); cam.rotation_euler = (math.pi / 2, 0, 0)
    px = mpp / 2; W, H = int(math.ceil(w / px)), int(math.ceil(h / px)); sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = W, H, 100
    cam.data.ortho_scale = max(W, H) * px
    P = {}
    for mode, spp in (('albedo', 24), ('normal', 16), ('ao', 24)):
        me.materials.clear(); [me.materials.append(m) for m in MATS[mode]]; me.polygons.foreach_set('material_index', np.array(B.m, np.int32)); me.update()
        sc.cycles.samples = spp; sc.render.filepath = f'{WORK}/tmp_{KIND}.exr'; bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(sc.render.filepath); im.colorspace_settings.name = 'Non-Color'; a = np.empty(W * H * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im); P[mode] = a.reshape(H, W, 4)[::-1]
    al = P['albedo'][..., 3]; q = np.maximum(al, 1e-4)[..., None]
    alb = P['albedo'][..., :3] / q; n = P['normal'][..., :3] / np.maximum(P['normal'][..., 3:], 1e-4) * 2 - 1; ao = P['ao'][..., :3].mean(-1) / np.maximum(P['ao'][..., 3], 1e-4) / .35
    if view != 'top': n = np.stack([n[..., 0], n[..., 2], -n[..., 1]], -1)
    n = np.where(n[..., 2:] < 0, -n, n); n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-5)
    np.save(f'{WORK}/{KIND}_{name}.npy', np.dstack([alb, al, n, np.clip(ao, 0, 2)]).astype(np.float32))
    info[name] = dict(view=view, mpp=mpp, px=px, W=W, H=H, x0=float(cx - W * px / 2), y0=float(cy - H * px / 2), sprays=len(F))
    print('CELL', name, W, H, 'quads', len(F), 'cov %.3f' % (al > .4).mean(), 'ao %.2f' % ao[al > .5].mean(), flush=True)
    bpy.data.objects.remove(ob); bpy.data.objects.remove(cam)
    json.dump(info, open(jp, 'w'), indent=1)
