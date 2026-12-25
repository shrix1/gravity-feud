"""Chainring, guide, idler, cranks, pedals, cassette, derailleur and chain."""
import math
import numpy as np
from dims import *
from sdf import *
from geo import *
from part_frame import bar2, xcyl

CX = COG_X0 + COG_DX * COG_ON                        # chain plane at the cassette
GUIDE = np.array([0, .3110, -.6170]); TENS = np.array([0, .2490, -.5930]); R_PUL = .0127 / (2 * math.sin(math.pi / 11))
R_COG = .0127 / (2 * math.sin(math.pi / COGS[COG_ON]))


def belt():
    """Chain centre line as tangent lines and arcs. Circles as (z, y), signed radius: + turns clockwise seen from the right."""
    cs = [(AXLE_R, R_COG), (PIVOT, R_IDLER), (BB, R_RING), (TENS, R_PUL), (GUIDE, -R_PUL)]
    cs = [(np.array([c[2], c[1]]), r) for c, r in cs]; n = len(cs); tan = []
    for i in range(n):
        (A, ra), (B, rb) = cs[i], cs[(i + 1) % n]; D_ = B - A; L = np.linalg.norm(D_)
        th = math.atan2(D_[1], D_[0]) - math.asin((ra - rb) / L); l = np.array([-math.sin(th), math.cos(th)]); tan.append((A + ra * l, B + rb * l))
    runs = []
    for i in range(n):  # straight i -> i+1, then the arc on i+1
        c, r = cs[(i + 1) % n]; p, q = tan[i][1], tan[(i + 1) % n][0]
        a0 = math.atan2(*(p - c)[::-1]); a1 = math.atan2(*(q - c)[::-1])
        if r > 0:
            while a1 > a0: a1 -= 2 * math.pi
        else:
            while a1 < a0: a1 += 2 * math.pi
        m = max(3, int(abs(a1 - a0) * abs(r) / .003)); arc = np.array([c + abs(r) * np.array([math.cos(a), math.sin(a)]) for a in np.linspace(a0, a1, m)])
        runs.append((np.array(tan[i]), arc))
    return runs


RUNS = belt()
CHAIN_LOW_P = np.array([0, RUNS[2][0][1][1], RUNS[2][0][1][0]])     # where the lower run meets the tension pulley
CHAIN_LOW_E = np.array([0, RUNS[2][0][0][1], RUNS[2][0][0][0]])     # where it leaves the chainring
_d = CHAIN_LOW_E - CHAIN_LOW_P
CHAIN_LOW_A = math.atan2(-_d[1], _d[2]); CHAIN_LOW_L = float(np.linalg.norm(_d))


def chain_path():
    """Points every half inch: list of (y, z, x, segment) around the whole loop."""
    segs = ['up', 'idler', 'front', 'ring', 'low', 'tens', 'cross', 'guide', 'cog_in', 'cog']; P, S = [], []
    for i, (ln, arc) in enumerate(RUNS):
        k = np.linspace(0, 1, 40)[:, None]; P += list(ln[0] * (1 - k) + ln[1] * k); S += [2 * i] * 40; P += list(arc); S += [2 * i + 1] * len(arc)
    P = np.array(P); S = np.array(S); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    n = int(round(d[-1] / .0127 / 2)) * 2; t = np.linspace(0, d[-1], n + 1)[:-1]
    q = np.stack([np.interp(t, d, P[:, k]) for k in (0, 1)], 1); s = S[np.minimum(np.searchsorted(d, t + 1e-9), len(S) - 1)]
    # lateral position: idler/ring plane to cassette plane
    x = np.where((s == 0), CHAIN_X + (CX - CHAIN_X) * np.clip((PIVOT[2] - q[:, 0]) / (PIVOT[2] - AXLE_R[2]), 0, 1), np.where((s >= 1) & (s <= 3), CHAIN_X, np.where(s == 4, CHAIN_X + (CX - CHAIN_X) * np.clip((BB[2] - q[:, 0]) / (BB[2] - TENS[2]), 0, 1), CX)))
    return np.stack([x, q[:, 1], q[:, 0]], 1), [segs[i] for i in s], n


# chain texture: u = one inner + one outer link (25.4 mm), v: 0..0.5 side view over 10 mm height, 0.5..1 top view over 10 mm width
def chain(lod=0):
    P, seg, n = chain_path(); out = {}
    node = lambda s: 'frame' if s in ('idler', 'front', 'ring') else 'chain_lower' if s == 'low' else 'swingarm'
    for i in range(n):
        a, b = P[i], P[(i + 1) % n]; t = b - a; L = np.linalg.norm(t); t /= L; X = np.array([1., 0, 0]); up = np.cross(t, X); up /= np.linalg.norm(up); X = np.cross(up, t)
        outer = i % 2; k = node(seg[i]); u0 = .5 * outer; V, F_, UV = out.setdefault(k, ([], [], [])); Q = lambda x, y, z: a + X * x + up * y + t * (z + 0)
        if lod == 0:
            hx = .0041 if outer else .0029; R = .0042 if outer else .0040; W_ = .0031
            z = [-R * .98, -R * .55, R * .55, L * .5, L - R * .55, L + R * .55, L + R * .98]
            top = [(z[0], 0), (z[1], R * .84), (z[2], R * .84), (z[3], W_), (z[4], R * .84), (z[5], R * .84), (z[6], 0), (z[5], -R * .84), (z[4], -R * .84), (z[3], -W_), (z[2], -R * .84), (z[1], -R * .84)]
            uvp = [(u0 + .5 * q[0] / L, .25 + q[1] / .010 * .5) for q in top]
            for s in (1, -1):
                o = len(V); V += [Q(s * hx, y, zz) for zz, y in top]; f = tuple(range(o, o + 12)); F_.append(f if s < 0 else f[::-1]); UV.append(uvp if s < 0 else uvp[::-1])
            # one closed core per link: rollers and plate edges seen from above and below
            o = len(V); hw = hx; e = [(-hw, W_ * .95), (hw, W_ * .95), (hw, -W_ * .95), (-hw, -W_ * .95)]
            for zz in (-R * .3, L + R * .3): V += [Q(x, y, zz) for x, y in e]
            for (p, q, y) in ((0, 1, 1), (2, 3, -1)):
                f = (o + p, o + q, o + 4 + q, o + 4 + p); w = [(u0 - .04, .5 + .5 * (.5 - hw / .010)), (u0 - .04, .5 + .5 * (.5 + hw / .010)), (u0 + .54, .5 + .5 * (.5 + hw / .010)), (u0 + .54, .5 + .5 * (.5 - hw / .010))]
                nn = np.cross(np.subtract(V[f[1]], V[f[0]]), np.subtract(V[f[2]], V[f[0]]))
                if nn @ (up * y) < 0: f = f[::-1]; w = w[::-1]
                F_.append(f); UV.append(w)
    ms = []
    for k, (V, F_, UV) in out.items():
        m = M(V, F_, 'chain', uv=UV, angle=30, name='chain')
        if k == 'chain_lower':  # node space: origin at the tension pulley, +Z towards the chainring
            ca, sa = math.cos(-CHAIN_LOW_A), math.sin(-CHAIN_LOW_A); m = m.xf(t=-CHAIN_LOW_P).xf(np.array([[1, 0, 0], [0, ca, -sa], [0, sa, ca]])); ms.append((k, 'node', m))
        else: ms.append((k, 'world', m))
    return ms


def sprocket(T, x, th, mat, inner, windows=0, tip=.0042, root=.0036, phase=0., wr=None):
    r = .0127 / (2 * math.sin(math.pi / T)); o = []
    for k in range(T):
        a = 2 * math.pi * k / T + phase; d = 2 * math.pi / T
        o += [((r - root) * math.cos(a + s * d), (r - root) * math.sin(a + s * d)) for s in (-.17, .17)] + [((r + tip) * math.cos(a + s * d), (r + tip) * math.sin(a + s * d)) for s in (.40, .60)] if T > 20 and mat != 'metal_light' else \
             [((r - root) * math.cos(a), (r - root) * math.sin(a)), ((r + tip) * math.cos(a + .5 * d), (r + tip) * math.sin(a + .5 * d))]
    holes = [ring_pts((0, 0), inner, 12)]
    if windows:
        r0, r1 = wr
        for k in range(windows):
            a = 2 * math.pi * k / windows; w = math.pi / windows
            holes.append([(r1 * math.cos(a + q * w), r1 * math.sin(a + q * w)) for q in (-.66, -.22, .22, .66)] + [(r0 * math.cos(a + q * w), r0 * math.sin(a + q * w)) for q in (.42, -.42)])
    return prism(o, x - th / 2, x + th / 2, mat, holes=holes, hole_walls=windows > 0 and T > 30, angle=30)


def crank_arm(side):
    """Arm in crank space. side=+1 left arm pointing +Z, side=-1 right arm pointing -Z."""
    x0, x1 = .0790, .0905; s = side
    f = sweep([(x0 - .0010, 0, 0, .0085, .0195, .006, .002), (x0, 0, .030, .0072, .0165, .006, .004), (x0 + .0045, 0, .085, .0064, .0142, .005, .004), (x1 - .0025, 0, .140, .0062, .0140, .005, .003), (x1, 0, CRANK, .0062, .0145, .005, .002)], n=30, rnd_end=.004)
    f = U(.008, f, cyl((.0600 if side < 0 else .0640, 0, 0), (x0 + .0095, 0, 0), .0205, .0025), cyl((x1 - .0070, 0, CRANK), (x1 + .0070, 0, CRANK), .0152, .0022))
    f = SUB(.003, f, sweep([(x0 + .0088, 0, .036, .0030, .0080, .004), (x0 + .0115, 0, .085, .0030, .0068, .004), (x1 + .0030, 0, .128, .0030, .0055, .004)], n=16))
    f = SUB(.0015, f, cyl((x0 + .0060, 0, 0), (x0 + .02, 0, 0), .0115, .001))
    if side > 0: return f
    return lambda P: f(np.stack([-P[:, 0], P[:, 1], -P[:, 2]], 1))


def pedal():
    """Platform centred on its axle, X outwards."""
    o = [(-.050, -.030), (-.036, -.050), (.036, -.050), (.049, -.036), (.049, .036), (.036, .050), (-.036, .050), (-.050, .030)]
    f = plate(o, -.0066, .0066, r=.004, edge=.0028, axes=(0, 2, 1))
    dish = lambda P: P[:, 1] * np.sign(P[:, 1]) - (.0052 + .0016 * np.clip(np.abs(P[:, 2]) / .045, 0, 1) ** 2 + .0030 * np.exp(-(P[:, 2] / .012) ** 2))
    f = INT(.002, U(.004, f, cyl((-.054, 0, 0), (.044, 0, 0), .0092, .002)), dish)
    for a, b in ((-.0375, -.0145), (-.0085, .0130), (.0190, .0385)):
        for s in (1, -1): f = SUB(.0022, f, plate([(a, s * .0165), (b, s * .0165), (b, s * .0375), (a, s * .0375)], -.02, .02, r=.0025, edge=.0008, axes=(0, 2, 1)))
    return f


def build():
    out = []; add = lambda node, *ms: out.extend((node, 'world', m) for m in ms if m is not None); at = lambda m, c: m.xf(t=c)
    cr = lambda *ms: out.extend(('crank', 'node', m) for m in ms)
    X = np.array([1., 0, 0])
    # crank set
    ph = math.pi / N_RING * 0
    cr(sprocket(N_RING, CHAIN_X, .0036, 'metal_dark', .0290, 8, .0046, .0040, wr=(.0365, .0560)))
    ra = solid('crank_r', crank_arm(-1), (-.105, -.03, -.19), (-.055, .03, .03), .0011, 640, 'metal_dark', eps=2.5e-4); la = solid('crank_l', crank_arm(1), (.055, -.03, -.03), (.105, .03, .19), .0011, 640, 'metal_dark', eps=2.5e-4)
    spider = U(.004, xcyl((0, 0, 0), .0315, CHAIN_X - .0040, CHAIN_X + .0036, .0015), xcyl((0, 0, 0), .0220, -.0650, -.0480, .002))
    cr(ra, la, solid('spider', spider, (-.075, -.04, -.04), (-.04, .04, .04), .0012, 220, 'metal_dark', eps=2e-4))
    cr(lathe([(.0145, -.075), (.0145, .075)], 14, 'metal_light').at((0, 0, 0), X))
    for s in (1, -1): cr(lathe([(.0110, 0), (.0110, .0020), (.0060, .0030), (.0055, .0010), (0, .0010)], 12, 'metal_light').at((s * .0845, 0, 0), (s, 0, 0) + np.array([s * .0845, 0, 0])))
    for k in range(8):
        a = 2 * math.pi * (k + .5) / 8; cr(bolt((CHAIN_X - .0038, .0262 * math.cos(a), .0262 * math.sin(a)), -X, .0032, 'metal_light', .0014, 6, False)) if k % 2 else None
    # pedals
    pd = solid('pedal', pedal(), (-.058, -.013, -.058), (.056, .013, .058), .0011, 760, 'metal_dark', eps=2.5e-4)
    pins = [(-.043, .034), (-.030, .0445), (-.012, .0455), (.012, .0455), (.030, .0445), (.0435, .030)]; ps = []
    for (x, z) in pins:
        for sz in (1, -1):
            for sy in (1, -1): ps.append(lathe([(.0021, 0), (.0018, .0044), (0, .0044)], 4, 'metal_light', angle=50).at((x, sy * .0062, sz * z), (x, sy * 1, sz * z)))
    pj = join(ps, 'pins'); axle = lathe([(.0075, 0), (.0075, .012)], 10, 'metal_light').at((-.063, 0, 0), (0, 0, 0)); cap = lathe([(.0088, 0), (.0080, .0018), (0, .0022)], 10, 'metal_light').at((.0438, 0, 0), (1, 0, 0))
    for m in (pd, pj, axle, cap): out.append(('pedal_l', 'node', m)); out.append(('pedal_r', 'node', m.mir()))
    # idler, concentric with the main pivot
    add('frame', at(sprocket(N_IDLER, CHAIN_X, .0032, 'metal_dark', .0120, 0), PIVOT * [0, 1, 1]))
    add('frame', lathe([(.0245, -.0535), (.0245, -.0550), (.0120, -.0560)], 18, 'metal_dark').xf(np.diag([1, -1, 1])).xf(np.array([[0, -1, 0], [1, 0, 0], [0, 0, 1.]]), PIVOT) if 0 else None)
    add('frame', xl([(.0185, -.0480), (.0185, -.0545), (.0110, -.0560)], 16, 'metal_dark', PIVOT, -1), xl([(.0245, -.0605), (.0245, -.0622), (.0205, -.0632), (.0100, -.0632), (.0085, -.0615), (0, -.0615)], 20, 'metal_light', PIVOT, -1))
    # chain guide: back plate on the ISCG tabs, lower skid and upper keeper
    y0, z0 = BB[1], BB[2]; pol = lambda r, a: (y0 + r * math.sin(math.radians(a)), z0 + r * math.cos(math.radians(a)))
    arc = lambda r, a0, a1, n: [pol(r, a) for a in np.linspace(a0, a1, n)]
    bp = plate(arc(.0790, 72, -112, 24) + arc(.0400, -112, 72, 10), -.0510, -.0478, r=.0012, edge=.0008)
    skid = plate(arc(.0885, -18, -112, 16) + arc(.0785, -112, -18, 16), -.0668, -.0478, r=.0012, edge=.0010)
    face = plate(arc(.0885, -14, -116, 16) + arc(.0600, -116, -14, 12), -.0668, -.0640, r=.0015, edge=.0008)
    keep = plate(arc(.0860, 52, 26, 6) + arc(.0560, 26, 52, 5), -.0668, -.0478, r=.002, edge=.0015)
    slot = plate(arc(.0772, 90, -10, 14) + arc(.0400, -10, 90, 10), -.0632, -.0528, r=.0005, edge=.0004)
    win = [plate(arc(.0700, a - 9, a + 9, 4) + arc(.0520, a + 7, a - 7, 3), -.08, -.03, r=.003, edge=.0005) for a in (0, -28, -56, -84)]
    g = SUB(.001, U(.0025, bp, skid, face, keep), slot, *win)
    add('frame', solid('guide', g, (-.072, .245, -.285), (-.042, .440, -.095), .0011, 820, 'plastic', eps=2e-4))
    for a in (60, -10, -75): add('frame', bolt((-.0508, *pol(.0460, a)), -X, .0045, 'metal_light', .003, 8))
    # cassette and lock ring
    w = lambda *ms: out.extend(('wheel_rear', 'node', m) for m in ms)
    for i, T in enumerate(COGS): w(sprocket(T, COG_X0 + COG_DX * i, .0018, 'metal_light', .0165 if i else .0165, 6 if i < 2 else 0, .0036, .0030, wr=(.0235, .0345 if i == 0 else .0300) if i < 2 else None, phase=.13 * i))
    w(xl([(.0215, -.0350), (.0215, -.0690), (.0190, -.0700), (.0130, -.0700)], 14, 'metal_dark', np.zeros(3), -1))
    # derailleur
    H = np.array([-.0795, .3430, -.6520]); K = np.array([-.0790, .3020, -.6330]); 
    f = U(.006, capsule(H, H + [.0, -.004, .002], .0118), capsule(H + [0, -.004, 0], K + [-.002, .004, -.006], .0095, .0085), xcyl(GUIDE, .0150, -.0850, -.0725, .002))
    f = U(.004, f, box(K + [-.0055, .012, -.012], (.0055, .018, .012), .004, np.stack([[1, 0, 0], [0, .90, .43], [0, -.43, .90]])))
    f = SUB(.0015, f, box(K + [-.0115, .012, -.012], (.002, .012, .0055), .002, np.stack([[1, 0, 0], [0, .90, .43], [0, -.43, .90]])))
    add('swingarm', solid('mech', f, (-.10, .275, -.68), (-.06, .365, -.595), .0010, 520, 'metal_dark', eps=2e-4))
    for x in (CX - .0068, CX + .0050):
        cg = U(.006, bar2(GUIDE, TENS, .0130, .0125, x, x + .0018, .0005)); cg = SUB(.0006, cg, bar2(GUIDE * .62 + TENS * .38, GUIDE * .38 + TENS * .62, .0045, .0045, x - .01, x + .01, .0004))
        add('swingarm', solid(f'cage{int(x * -1e4)}', cg, (x - .004, .225, -.64), (x + .006, .33, -.57), .0008, 130, 'metal_dark', eps=2e-4))
    for c in (GUIDE, TENS): add('swingarm', at(sprocket(11, CX, .0030, 'plastic', .0040, 0, .0036, .0030), c * [0, 1, 1]), xl([(.0055, CX + .006), (.0055, CX - .0080), (0, CX - .0085)], 8, 'metal_light', c, -1))
    add('swingarm', bolt(H + [-.0115, 0, 0], -X, .0075, 'metal_light', .003, 10))
    # rear axle ends
    add('swingarm', bolt((-.0843, AXLE_R[1], AXLE_R[2]), -X, .0125, 'metal_light', .0042, 14), bolt((.0843, AXLE_R[1], AXLE_R[2]), X, .0125, 'metal_dark', .0042, 14))
    # gear cable: frame port near the pivot, along the chainstay, loop into the mech
    add('swingarm', tube([(-.0290, .4900, -.196), (-.0370, .5020, -.222), (-.0415, .4800, -.262), (-.0440, .4420, -.330), (-.0530, .4060, -.430), (-.0680, .3700, -.535), (-.0800, .3440, -.610), (-.0850, .3260, -.665), (-.0850, .3080, -.672), (-.0830, .3000, -.655)], .0022, 'cable', 6, 30))
    out += chain()
    return out


def xl(prof, seg, mat, c, s):
    """Lathe about X with rows (radius, x); s = -1 when x decreases along an outward surface."""
    m = lathe(prof, seg, mat, angle=35); v = np.stack([m.v[:, 1], m.v[:, 0], -m.v[:, 2]], 1)
    return M(v + np.asarray(c, float) * [0, 1, 1], m.f if s > 0 else [q[::-1] for q in m.f], mat, angle=35)
