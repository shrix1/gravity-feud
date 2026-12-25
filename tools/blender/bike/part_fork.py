"""Dual-crown fork, in fork space (x, s, z): s along the steering axis, front axle at (0, 0, FORK_OFFSET)."""
import math
import numpy as np
from dims import *
from sdf import *
from geo import *
from part_frame import bar2

SX, SZ, FO = STANCHION_X, STANCHION_Z, FORK_OFFSET
R_ST = .0190
LC, UC = .592, .7085        # crown centres along s
SEAL = .366                 # top of the lowers


def crown(s, half, clamp_h, front, back, name):
    """Forged crown: bridge plate, two split clamps, steerer boss, pockets."""
    poly = [(-SX, SZ + front * .55), (-.042, SZ + front), (.042, SZ + front), (SX, SZ + front * .55), (SX, SZ - back * .55), (.030, -.020), (-.030, -.020), (-SX, SZ - back * .55)]
    br = plate(poly, s - half, s + half, r=.004, edge=.0035, axes=(0, 2, 1))
    f = U(.012, br, cyl((0, s - half, 0), (0, s + half, 0), .0265, .003))
    cl = MIRX(cyl((SX, s - clamp_h, SZ), (SX, s + clamp_h, SZ), .0268, .0028))
    f = U(.012, f, cl)
    # clamp ears with the pinch slot, facing backwards and outwards
    ear = MIRX(box((SX + .004, s, SZ - .0285), (.0115, clamp_h - .003, .0085), .003))
    f = U(.006, f, ear)
    f = SUB(.0012, f, MIRX(box((SX + .004, s, SZ - .030), (.0011, .05, .0130), .0003)))
    # weight pockets on both faces
    for sg in (1, -1):
        f = SUB(.0035, f, MIRX(plate([(.030, SZ - .010), (.052, SZ - .008), (.050, SZ + .008), (.030, SZ + .012)], s + sg * (half - .0030), s + sg * (half + .02), r=.004, edge=.002, axes=(0, 2, 1))))
    f = SUB(.0008, f, MIRX(cyl((SX, s - .05, SZ), (SX, s + .05, SZ), R_ST - .0004, .0002)))
    return f


def lower(left=True):
    z = lambda s: SZ + (FO - SZ) * np.clip((.17 - s) / .17, 0, 1) ** 1.6
    leg = sweep([(SX, SEAL - .004, SZ, .0252, .0252, .0250), (SX, .335, SZ, .0244, .0248, .0243), (SX, .24, z(.24), .0232, .0242, .0225), (SX, .13, z(.13), .0222, .0240, .0200),
                 (SX, .055, z(.055), .0188, .0232, .0150), (SX, .012, z(.012) - .001, .0160, .0235, .0130), (SX, -.018, FO - .001, .0140, .0180, .0125)], n=40, rnd_end=.004)
    f = U(.004, leg, cyl((SX, .350, SZ), (SX, SEAL, SZ), .0268, .0022))
    f = U(.010, f, cyl((.0560, 0, FO), (SX + .0165, 0, FO), .0185, .002))
    # arch: a deep, hollowed bridge in front of the stanchions
    arch = sweep([(.0790, .318, SZ + .020, .0085, .0150, .005, .002), (.0770, .350, SZ + .0265, .0085, .0165, .005, .003), (.0610, .3860, SZ + .0310, .0085, .0145, .005, .003),
                  (.0320, .4030, SZ + .0330, .0085, .0125, .005, .003), (0, .4070, SZ + .0335, .0085, .0125, .005, .003), (-.02, .4060, SZ + .0333, .0085, .0125, .005, .003)], side=(0, 0, 1), n=40)
    f = U(.016, f, arch)
    f = SUB(.0035, f, sweep([(.0735, .356, SZ + .0375, .0045, .0075, .002), (.0590, .3855, SZ + .0405, .0045, .0068, .002), (.032, .4010, SZ + .0425, .0045, .0056, .002)], side=(0, 0, 1), n=20))
    # post mount for the brake caliper, left leg only
    cu = np.array([.045, -.078]); cu = cu / np.linalg.norm(cu); ct = np.array([-cu[1], cu[0]])
    for k in (-.0375, .0375) if left else ():
        e = cu * .0915 + ct * k + [0, FO]; f = U(.007, f, bar2([0, e[0], e[1]], [0, e[0] + .006, e[1] + .040], .0085, .012, .0610, .0735))
    # bolt-on guard ribs and a flat face on the outside of the leg
    f = SUB(.004, f, sweep([(SX + .0285, .290, SZ + .003, .0065, .0125, .004), (SX + .0270, .100, z(.10) + .002, .0062, .0115, .004)], n=12))
    return f


def build():
    out = []; add = lambda node, *ms: out.extend((node, 'fork', m) for m in ms if m is not None)
    up, lo = 'fork_upper', 'fork_lower'
    # stanchions
    for s in (1, -1):
        add(up, lathe([(R_ST, .200), (R_ST, .7165)], 28, 'stanchion').xf(t=(s * SX, 0, SZ)))
        add(up, lathe([(R_ST - .0002, .7160), (.0186, .7195), (.0165, .7205), (.0150, .7205), (.0145, .7180), (.0060, .7180), (.0050, .7205), (0, .7207)], 24, 'metal_dark').xf(t=(s * SX, 0, SZ)))
    add(up, solid('crown_low', crown(LC, .0130, .0165, .0215, .030, ''), (-.112, .565, -.034), (.112, .619, .070), .0012, 1050, 'metal_dark', eps=2.5e-4))
    add(up, solid('crown_up', crown(UC, .0085, .0115, .0180, .030, ''), (-.112, .690, -.034), (.112, .727, .070), .0012, 800, 'metal_dark', eps=2.5e-4))
    # steerer top cap and pinch bolts
    add(up, lathe([(.0165, UC + .0080), (.0165, UC + .0110), (.0150, UC + .0125), (.0040, UC + .0125), (.0035, UC + .0105), (0, UC + .0105)], 20, 'metal_light'))
    for s in (1, -1):
        for c, dy in ((LC, .0075), (LC, -.0075), (UC, 0)):
            add(up, bolt((s * (SX + .0150), c + dy, SZ - .0305), (s, 0, 0), .0042, 'metal_light', seg=8))
    # lowers
    lL, lR = lower(True), FLIPX(lower(False))
    add(lo, solid('lowers', U(.004, lL, lR), (-.112, -.030, -.008), (.112, .426, .085), .0016, 2300, 'paint', eps=3e-4, w=1.4))
    for s in (1, -1):
        add(lo, lathe([(.0240, SEAL - .0005), (.0240, SEAL + .0030), (.0222, SEAL + .0048), (.0200, SEAL + .0062), (R_ST, SEAL + .0062)], 24, 'plastic').xf(t=(s * SX, 0, SZ)))
        # pinch bolts and foot bolts
        for ds in (.0245, .0365): add(lo, bolt((s * (SX + .002), ds, FO - .0245), (0, 0, -1), .0038, 'metal_light', seg=8))
        add(lo, bolt((s * SX, -.0165, FO - .001), (0, -1, 0), .0080, 'metal_dark', .005, 10))
    # through axle
    add(lo, lathe([(0, -.0985), (.0070, -.0985), (.0110, -.0975), (.0118, -.0965), (.0118, -.0560)], 16, 'metal_dark').xf(np.array([[0, 1, 0], [-1, 0, 0], [0, 0, 1.]]), (0, 0, FO)))
    add(lo, lathe([(.0118, .0560), (.0118, .0965), (.0108, .0980), (.0062, .0980), (.0055, .0930), (0, .0930)], 16, 'metal_dark').xf(np.array([[0, 1, 0], [-1, 0, 0], [0, 0, 1.]]), (0, 0, FO)))
    # race fender: thin shell that follows the tyre, bolted under the arch
    a = np.radians(np.array([14, 4, -8, -22, -36, -50])); wd = np.array([.020, .037, .043, .042, .036, .018]); xs = np.array([-1, -.72, -.38, 0, .38, .72, 1.])
    v = []; f = []
    for i, (an, w) in enumerate(zip(a, wd)):
        for x in xs:
            r = .3930 - .020 * abs(x) ** 2.4; v.append((x * w, r * math.cos(an), FO + r * math.sin(an)))
    n = len(xs)
    for i in range(len(a) - 1):
        for j in range(n - 1):
            q = (i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j); f.append(q)
    top = M(v, f, 'plastic', angle=60)
    vv = top.v.copy(); d = vv - np.array([0, 0, FO]); d[:, 0] = 0; d /= np.linalg.norm(d, axis=1)[:, None]
    bot = M(vv - d * .0018, [q[::-1] for q in f], 'plastic', angle=60)
    # make sure the outer skin faces outwards
    p, q, r_ = top.v[f[0][0]], top.v[f[0][1]], top.v[f[0][2]]
    if np.cross(q - p, r_ - p) @ d[f[0][0]] < 0: top.f = [q[::-1] for q in top.f]; bot.f = [q[::-1] for q in bot.f]
    add(lo, top, bot)
    for s in (1, -1): add(lo, bolt((s * .024, .3965, SZ + .0415), (0, .0, 1), .0036, seg=8))
    return out
