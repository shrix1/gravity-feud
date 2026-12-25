"""Tyres with real knobs, rims, laced spokes, hubs, rotors and calipers. Node space: origin on the axle, spin about X."""
import math
import numpy as np
from dims import *
from sdf import *
from geo import *

N_PITCH = 50            # tread pitches around the tyre
TILE = 2                # pitches per texture tile
PROF = np.array([(-.0168, .3130), (-.0258, .3222), (-.0286, .3345), (-.0262, .3472), (-.0195, .3560), (0, .3622)])
PROF = np.vstack([PROF, (PROF[:-1] * [-1, 1])[::-1]])   # x, r from the right bead to the left bead
_f = spline(np.column_stack([PROF, np.zeros(len(PROF))]), 240)[:, :2]
_a = np.r_[0, np.cumsum(np.linalg.norm(np.diff(_f, axis=0), axis=1))]; ARC = float(_a[-1]); _mid = ARC / 2
# (lateral arc position, pitch phase, half width, half length, height, skew, ramp)
KNOBS = []
for sg in (1, -1):
    KNOBS += [(sg * .0066, .20 + sg * .02, .0053, .0088, .0079, sg * .10, .0014), (sg * .0094, .70 - sg * .02, .0050, .0080, .0076, -sg * .12, .0012),
              (sg * .0262, .10 + sg * .03, .0060, .0074, .0072, sg * .05, 0), (sg * .0250, .60 + sg * .03, .0066, .0064, .0068, -sg * .10, 0)]


def section(s):
    """Point (x, r) and outward normal of the carcass at lateral arc position s from the crown."""
    p = np.array([np.interp(s + _mid, _a, _f[:, k]) for k in (0, 1)]); q = np.array([np.interp(s + _mid + .0004, _a, _f[:, k]) - np.interp(s + _mid - .0004, _a, _f[:, k]) for k in (0, 1)])
    q /= np.linalg.norm(q); return p, np.array([-q[1], q[0]])


def ring(x, r, a): return np.array([x, r * math.cos(a), r * math.sin(a)])


def tyre(lod=0):
    """lod 0: carcass plus 512 knobs. lod > 0: carcass only, slightly fatter, the normal map draws the blocks.
    uv: u counts texture tiles around the tyre, v runs bead to bead."""
    if lod == 0: ns, pr = N_PITCH, PROF
    elif lod == 1: ns, pr = 44, PROF[[0, 1, 2, 4, 5, 6, 8, 9, 10]].copy()
    else: ns, pr = 24, PROF[[0, 2, 5, 8, 10]].copy()
    prs = np.array([_a[np.argmin(np.linalg.norm(_f - p, axis=1))] - _mid for p in pr]); v = []; f = []; uv = []; n = []
    tread = [0 if abs(s) > .036 or lod == 0 else (.0074 if abs(s) < .012 else .0060) for s in prs]; m = len(pr); rep = N_PITCH / TILE
    for k in range(ns + 1):
        a = 2 * math.pi * k / ns
        for p, s, t in zip(pr, prs, tread):
            _, nn = section(s); q = p + nn * t; v.append(ring(*q, a)); n.append([nn[0], nn[1] * math.cos(a), nn[1] * math.sin(a)])
    co = lambda k, j: (rep * k / ns, (prs[j] + _mid) / ARC)
    for k in range(ns):
        for j in range(m - 1):
            f.append((k * m + j, k * m + j + 1, (k + 1) * m + j + 1, (k + 1) * m + j)); uv.append([co(k, j), co(k, j + 1), co(k + 1, j + 1), co(k + 1, j)])
    car = M(v, f, 'rubber', n=n, uv=uv, name='tyre'); fix(car)
    if lod: return car
    v, f, uv, n = [], [], [], []
    for i in range(N_PITCH):
        for (s, ph, hw, hl, h, sk, rp) in KNOBS:
            base, top = [], []; R0 = .366
            for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                for lst, k, hh in ((base, 1.13, -.0006), (top, .93, h - (rp if du > 0 else 0))):
                    ds, dl = dv * hw * k, du * hl * k; ds, dl = ds, dl + sk * ds * 2.2
                    p, nn = section(s + ds); q = p + nn * hh; q[1] = min(q[1], TYRE_R)
                    if hh > 0: q[0] = np.clip(q[0], -.0312, .0312)
                    a = 2 * math.pi * (i + ph) / N_PITCH + dl / R0; lst.append((ring(*q, a), (rep * (a / (2 * math.pi)), (s + ds + _mid) / ARC)))
            quads = [top] + [[base[j], base[(j + 1) % 4], top[(j + 1) % 4], top[j]] for j in range(4)]
            c = np.mean([p for p, _ in base + top], 0)
            for q in quads:
                P = np.array([p for p, _ in q]); nn = np.cross(P[1] - P[0], P[2] - P[0]); nn /= np.linalg.norm(nn); U_ = [t for _, t in q]
                if nn @ (P.mean(0) - c) < 0: P, U_, nn = P[::-1], U_[::-1], -nn
                o = len(v); v += list(P); n += [nn] * 4; f.append((o, o + 1, o + 2, o + 3)); uv.append(U_)
    return join([car, M(v, f, 'rubber', n=n, uv=uv)], 'tyre')


def fix(m):
    """Flip faces that oppose their vertex normals."""
    for i, q in enumerate(m.f):
        p = m.v[list(q)]
        if np.cross(p[1] - p[0], p[2] - p[0]) @ m.n[list(q)].sum(0) < 0:
            m.f[i] = q[::-1]
            if m.uv is not None: m.uv[i] = m.uv[i][::-1]


LX = np.array([[0, 1, 0], [-1, 0, 0], [0, 0, 1.]])  # lathe +Y -> +X ... x = y


def latx(prof, seg, mat, **k):
    """Lathe about X; rows are (radius, x) with x increasing for an outward surface."""
    m = lathe(prof, seg, mat, **k); return M(np.stack([m.v[:, 1], m.v[:, 0], -m.v[:, 2]], 1), m.f, mat, angle=m.angle)


def rim(seg=54):
    h = [(.3172, -.0186), (.3120, -.0192), (.3015, -.0168), (.2930, -.0098)]
    prof = h + [(.2906, 0)] + [(r, -x) for r, x in h[::-1]]
    m = latx(prof, seg, 'rim', angle=42); m.f = [q[::-1] for q in m.f]; return m


SP = 32


def spokes(xl, xr, rf):
    """Three-cross lacing: 16 spokes per flange, alternately leading and trailing."""
    out = []
    for i in range(SP):
        left = i % 2 == 0; lead = 1 if (i // 2) % 2 else -1; a = 2 * math.pi * (i + .5) / SP; b = a + lead * math.radians(66)
        xf = (xl if left else xr) + lead * .0016; rimp = ring(.0040 if left else -.0040, .2915, a); hub = ring(xf, rf, b)
        d = (hub - rimp) / np.linalg.norm(hub - rimp)
        sp = lathe([(.00100, 0), (.00100, 1)], 3, 'metal_light', angle=180); sp.v[:, 1] *= np.linalg.norm(hub - rimp)
        out.append(sp.at(rimp, hub))
        out.append(lathe([(.0028, -.001), (.0018, .0135)], 3, 'metal_dark', angle=180).at(rimp, rimp + d))
    li = [m for m in out if m.mat == 'metal_light']; dk = [m for m in out if m.mat == 'metal_dark']
    dk.append(lathe([(.0033, 0), (.0033, .012), (.0022, .014), (.0022, .044)], 5, 'metal_dark', angle=60).at((0, .2925, 0), (0, .2, 0)))  # valve
    a, b = join(li, 'spokes'), join(dk, 'nipples'); a.w = b.w = 0; return [a, b]  # w = 0: flat neutral texel


def hub(front):
    if front:
        p = [(0, -.0550), (.0125, -.0550), (.0150, -.0440), (.0315, -.0365), (.0315, -.0335), (.0175, -.0290), (.0152, -.0050),
             (.0180, .0190), (.0310, .0235), (.0310, .0262), (.0188, .0300), (.0188, .0400), (.0225, .0425), (.0225, .0470), (.0140, .0472), (.0125, .0550), (0, .0550)]
    else:
        p = [(0, -.0725), (.0130, -.0725), (.0170, -.0690), (.0172, -.0340), (.0320, -.0290), (.0322, -.0255), (.0190, -.0215), (.0163, -.0050),
             (.0190, .0280), (.0315, .0325), (.0315, .0353), (.0198, .0390), (.0198, .0480), (.0230, .0505), (.0230, .0555), (.0145, .0557), (.0130, .0725), (0, .0725)]
    return latx(p, 13, 'metal_dark', angle=38)


def rotor(x):
    wav = lambda a: .1000 + .0011 * math.cos(12 * a)
    outer = [(wav(a) * math.cos(a), wav(a) * math.sin(a)) for a in np.arange(48) * 2 * math.pi / 48]
    sw = lambda r: .62 * (1 - ((r - .024) / .060)) ** 1.3 if r < .084 else 0.   # swept arms
    pol = lambda r, a: (r * math.cos(a), r * math.sin(a)); holes = []
    for k in range(6):
        a0 = k * math.pi / 3; hw = lambda r: np.interp(r, [.030, .055, .0815], [.0048, .0036, .0052]) / r
        L = [pol(r, a0 + sw(r) + hw(r)) for r in (.0325, .046, .062, .0790)]; R = [pol(r, a0 + math.pi / 3 + sw(r) - hw(r)) for r in (.0790, .062, .046, .0325)]
        holes.append(L + [pol(.0825, a0 + math.pi / 3 * q + (.012 if q == .1 else 0)) for q in (.10, .366, .634, .90)] + R)
    for k in range(24):
        a = (k + .5) * math.pi / 12; r0, r1 = ((.0858, .0915), (.0900, .0965))[k % 2]; hw = .0025
        holes.append([pol(r0, a - hw / r0 - .012), pol(r0, a + hw / r0 - .012), pol(r1, a + hw / r1 + .030), pol(r1, a - hw / r1 + .030)])
    holes.append([pol(.0165, a) for a in np.arange(12) * math.pi / 6])
    m = prism(outer, x - .0010, x + .0010, 'disc', holes=holes, hole_walls=False, angle=30); m.name = 'rotor'
    b = [bolt((x + .0009, *pol(.0215, k * math.pi / 3 + .3)), (1, 0, 0), .0038, 'metal_dark', .0020, 6, False) for k in range(6)]
    return [m, join(b)]


def caliper(cu, xr, node, hose):
    """Four-piston caliper at 88 mm from the axle along cu = (y, z), straddling the rotor at xr."""
    cu = np.asarray(cu, float) / np.linalg.norm(cu); u = np.array([0, *cu]); t = np.array([0, -cu[1], cu[0]]); X = np.array([1., 0, 0]); c = u * .0885; R = np.stack([X, u, t])
    P = lambda x, r, k: np.array([xr + x, 0, 0]) + c + u * r + t * k
    f = U(.004, box(P(-.0020, .0020, 0), (.0165, .0185, .0310), .0055, R), box(P(-.0020, .010, 0), (.0120, .0120, .0390), .0055, R))
    for k in (-.0150, .0150): f = U(.0035, f, cyl(P(-.0215, -.0020, k), P(.0160, -.0020, k), .0112 if k > 0 else .0125, .0022))
    f = SUB(.0012, f, box(P(0, -.012, 0), (.0026, .0280, .0600), .0004, R), box(P(-.002, .020, 0), (.0060, .0100, .0150), .003, R))
    lo = c - .06 + [xr, 0, 0]; hi = c + .06 + [xr, 0, 0]; lo[0] = xr - .03; hi[0] = xr + .025
    out = [solid('caliper_' + node[-1] + ('f' if 'front' in node else ''), f, lo, hi, .0010, 360, 'metal_dark', eps=2e-4)]
    out.append(cbox(P(-.0060, .0215, 0), (.0008, .0095, .0120), 'metal_light', .0006, R, bottom=False)); out.append(cbox(P(.0020, .0215, 0), (.0008, .0095, .0120), 'metal_light', .0006, R, bottom=False))
    for k in (-.0345, .0345): out.append(bolt(P(.0098, .0110, k), X, .0050, 'metal_light', seg=8))
    b = P(-.0170, .0080, .0330); out.append(cyl_m(b, b + X * .010, .0050, 'metal_light')); out.append(tube([b + X * .005 + q for q in hose], .0025, 'cable', 5, 17))
    return [(node, 'node', m) for m in out]


def cyl_m(a, b, r, mat, seg=10):
    return lathe([(0, 0), (r * .9, 0), (r, .0006), (r, 1), (0, 1)], seg, mat).xf(np.diag([1, np.linalg.norm(np.subtract(b, a)), 1])).at(a, b)


def build(lod=0):
    out = []
    for node, front in (('wheel_front', True), ('wheel_rear', False)):
        fl = (.0249, -.0350, .0275) if front else (.0339, -.0272, .0280)
        ms = [tyre(), rim(), hub(front)] + spokes(fl[0], fl[1], fl[2]) + rotor(ROTOR_XF if front else ROTOR_XR)
        out += [(node, 'node', m) for m in ms]
    # hose offsets start at the banjo bolt: front climbs the back of the leg, rear follows the seatstay
    out += caliper((.045, -.078), ROTOR_XF, 'caliper_front', np.array([(0, 0, 0), (.010, .018, -.004), (.030, .060, .010), (.040, .110, .032), (.043, .180, .036), (.0440, .240, .034), (.0440, .285, .033)]))
    a = math.radians(56)
    out += caliper((math.sin(a), math.cos(a)), ROTOR_XR, 'caliper_rear', np.array([(0, 0, 0), (.004, .004, .022), (.018, -.014, .056), (.010, .004, .110), (.0020, .032, .170), (-.0035, .038, .200), (-.0060, .020, .238), (-.008, -.010, .280), (-.0095, -.018, .320)]))
    return out
