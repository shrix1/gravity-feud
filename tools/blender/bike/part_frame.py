"""Main frame, guards, rear linkage and shock."""
import math
import numpy as np
from dims import *
from sdf import *
from geo import *


def W(s, z=0., x=0.): return fork_to_world(np.array([x, s, z]))


def yz(p): return (p[1], p[2])


def bar2(a, b, ra, rb, x0, x1, edge=.0014):
    """Flat tapered bar between two points of the YZ plane, extruded in X: the look of a machined link."""
    a, b = np.asarray(a, float), np.asarray(b, float); A, B = _p2(a), _p2(b); ab = B - A; l2 = ab @ ab
    lo, hi = min(x0, x1), max(x0, x1)
    def f(P):
        q = P[:, 1:3] - A.astype(P.dtype); t = np.clip((q @ ab.astype(P.dtype)) / l2, 0, 1)
        d = np.linalg.norm(q - t[:, None] * ab.astype(P.dtype), axis=1) - (ra + (rb - ra) * t) + edge
        e = np.abs(P[:, 0] - (lo + hi) / 2) - ((hi - lo) / 2 - edge)
        return np.sqrt(np.maximum(d, 0) ** 2 + np.maximum(e, 0) ** 2) + np.minimum(np.maximum(d, e), 0) - edge
    return f


def _p2(p): return np.asarray(p, float)[-2:]


def xcyl(c, r, x0, x1, rnd=.001): return cyl((x0, c[1], c[2]), (x1, c[1], c[2]), r, rnd)


DT = [(0, *yz(W(.634)), .0265, .0340, .016, .004),
      (0, .872, .262, .0300, .0380, .017, .012),
      (0, .722, .134, .0335, .0360, .014, .016),
      (0, .545, -.032, .0365, .0340, .014, .016),
      (0, .418, -.136, .0395, .0310, .015, .012),
      (0, .352, -.186, .0400, .0270, .016, .006)]
TT = [(0, *yz(W(.672)), .0255, .0190, .012, .002),
      (0, .921, .208, .0245, .0195, .010, .008),
      (0, .858, .066, .0225, .0170, .009, .008),
      (0, .790, -.100, .0205, .0150, .009, .006),
      (0, .742, -.236, .0200, .0165, .010, .003)]


def st(y, w, h, r, ch=0.): return (0, y, seat_tube(y), w, h, r, ch)


def main_frame():
    ht = sweep([(*W(HT_BOT + .000), .0290, .0300, .0285), (*W(.622), .0285, .0300, .0280), (*W(.650), .0255, .0270, .0245),
                (*W(.678), .0265, .0275, .0260), (*W(HT_TOP), .0270, .0275, .0265)], n=30)
    dt = sweep(DT, n=56, taper=-.06); tt = sweep(TT, n=48, taper=.10)
    seat = sweep([st(.365, .034, .030, .018), st(.455, .0285, .0275, .016), st(.560, .0225, .0245, .015),
                  st(.680, .0195, .0205, .0165), st(.778, .0190, .0190, .0188)], n=40)
    collar = cyl((0, .764, seat_tube(.764)), (0, .777, seat_tube(.777)), .0215, .0015)
    f = U(.030, dt, tt)
    f = U(.024, f, ht)
    f = U(.026, f, seat)
    # deep web that ties down tube, seat tube and main pivot together
    web = plate([(.372, -.165), (.505, -.070), (.560, -.170), (.500, -.200), (.440, -.200)], -.0215, .0215, r=.012, edge=.007)
    f = U(.030, f, web)
    f = U(.018, f, xcyl(BB, .0245, -.0415, .0415, .0020))
    f = U(.016, f, xcyl(PIVOT, .0235, -.0325, .0325, .0020))
    f = U(.012, f, xcyl(ROCK, .0165, -.0275, .0275, .0015))
    f = U(.004, f, collar)
    # head tube gusset with an open window
    g = plate([(.925, .262), (.905, .165), (.868, .150), (.815, .205), (.86, .262)], -.0085, .0085, r=.010, edge=.004)
    f = U(.020, f, g)
    f = SUB(.006, f, plate([(.880, .200), (.868, .186), (.853, .197), (.866, .213)], -.05, .05, r=.006, edge=.001))
    # seat tube / top tube gusset
    f = U(.018, f, plate([(.750, -.215), (.765, -.170), (.700, -.232)], -.0075, .0075, r=.006, edge=.003))
    # shock mount ears on the down tube
    e = SHOCK_EYE
    ear = lambda x0, x1: U(.006, bar2(e, (.700, .060), .0135, .024, x0, x1), bar2((.712, .085), (.672, .030), .013, .016, x0, x1))
    f = U(.012, f, ear(.0155, .0235), ear(-.0235, -.0155))
    f = SUB(.003, f, box((0, .741, .062), (.0150, .026, .026), .008))
    f = SUB(.002, f, plate([(.760, .02), (.742, -.06), (.690, -.03), (.705, .055)], -.0150, .0150, r=.004, edge=.004))
    # machined pockets in the web and a shallow side recess along the down tube (catches light)
    f = SUB(.004, f, *[plate([(.452, -.118), (.498, -.096), (.520, -.140), (.480, -.158)], a, b, r=.006, edge=.002) for a, b in ((.0185, .06), (-.06, -.0185))])
    rec = sweep([(.0, .842, .236, .080, .0100, .006), (0, .722, .134, .080, .0125, .008), (0, .560, -.018, .080, .0110, .007)], n=30)
    core = OFF(dt, -.0011)
    f2 = f
    def carve(P):  # sink the band 1.1 mm
        d = f2(P); b = rec(P); c = core(P)
        return np.where(np.abs(P[:, 0]) > .012, smax(d, np.minimum(-smax(b, -c - .0, .001), d + .01), .0015), d)
    f = carve
    # bearing seats, bottom bracket and pivot bores
    f = SUB(.0012, f, xcyl(BB, .0205, .0385, .06, .0004), xcyl(BB, .0205, -.06, -.0385, .0004))
    f = SUB(.0012, f, xcyl(PIVOT, .0165, .0300, .05, .0004), xcyl(PIVOT, .0165, -.05, -.0300, .0004))
    f = SUB(.0012, f, cyl(W(.55), W(HT_BOT + .003), .0245, .0004), cyl(W(HT_TOP - .003), W(.75), .0225, .0004))
    f = SUB(.0015, f, box((0, .770, seat_tube(.770) - .021), (.0012, .012, .012), .0004))
    return f


def guard_field(ff):
    """Down tube guard: an offset skin of the real frame, trimmed to an outline."""
    d = np.array([0, .872 - .418, .262 + .136]); d /= np.linalg.norm(d); up = np.cross([1, 0, 0], d); up *= -1 if up[1] < 0 else 1
    under = HALF(up, np.array([0, .545, -.032]) - up * .0165)
    along = lambda P: (P[:, 1] - .545) * d[1] + (P[:, 2] + .032) * d[2]
    def skin(P):  # raised pads with shallow grooves: the skin only gets thinner, so paint never shows through
        t = along(P); w = np.abs(P[:, 0]); g_ = np.abs((t + w * .35 + .5) % .0290 - .0145)
        cut = np.clip((g_ - .0118) / .0014, 0, 1) * np.clip((.0245 - w) / .002, 0, 1) * np.clip((.150 - np.abs(t - .005)) / .004, 0, 1)
        return ff(P) - (.0034 - .0017 * cut).astype(P.dtype)
    return INT(.012, skin, under, HALF(d, (0, .690, .104)), HALF(-d, (0, .345, -.205)), HALF((0, 0, -1), (0, 0, -.222)))


def bumper_field(ff):
    c = np.array([.030, .880, .262]); R = np.stack([[1, 0, 0], [0, .74, .67], [0, -.67, .74]])
    return MIRX(INT(.006, OFF(ff, .0045), box(c, (.018, .024, .017), .010, R)))


def swingarm_l():
    """One side (+X) of the one-piece swingarm."""
    cs = sweep([(.0405, .4700, -.200, .0075, .0220, .006, .003), (.0420, .4590, -.255, .0075, .0205, .006, .004), (.0480, .4360, -.340, .0075, .0175, .006, .004),
                (.0580, .4090, -.440, .0075, .0145, .006, .004), (.0715, .3830, -.540, .0068, .0125, .005, .003), (.0785, .3700, -.612, .0062, .0135, .005, 0),
                (.0785, .3690, -.636, .0060, .0135, .005, 0)], n=44)
    ss = sweep([(.0550, .5250, -.345, .0062, .0118, .005, .002), (.0555, .5050, -.392, .0062, .0112, .005, .003), (.0610, .4660, -.470, .0062, .0105, .005, .003),
                (.0725, .4200, -.556, .0062, .0105, .005, .003), (.0785, .3880, -.612, .0060, .0120, .005, 0)], n=40)
    up = sweep([(.0455, .4500, -.292, .0055, .0150, .005), (.0470, .4850, -.314, .0052, .0100, .005), (.0530, .5230, -.343, .0055, .0120, .005)], n=20)
    f = U(.014, cs, ss)
    f = U(.012, f, up)
    f = U(.006, f, xcyl(PIVOT, .0255, .0335, .0480, .0018))
    f = U(.004, f, xcyl(T_REST, .0128, .0490, .0612, .0014))
    f = U(.010, f, xcyl(AXLE_R, .0205, .0725, .0845, .0016))
    # shallow machined recess on the outer face of the chainstay
    f = SUB(.002, f, sweep([(.0560, .4360, -.335, .0022, .0085, .002), (.0668, .4090, -.440, .0022, .0065, .002)], n=12))
    return f


def swingarm():
    f = MIRX(swingarm_l())
    f = U(.016, f, sweep([(-.040, .4560, -.2435, .0125, .0085, .006), (0, .4545, -.2440, .0135, .0085, .006), (.040, .4560, -.2435, .0125, .0085, .006)], side=(0, 1, 0), n=16))
    # brake mount on the left, derailleur hanger on the right
    c = AXLE_R; a = math.radians(56); u = np.array([0, math.sin(a), math.cos(a)]); t = np.array([0, math.cos(a), -math.sin(a)])
    f = U(.008, f, bar2(c + u * .070 - t * .036, c + u * .085 + t * .030, .010, .009, .0700, .0790), bar2(c + u * .02 + t * .012, c + u * .082 + t * .030, .010, .008, .0720, .0790))
    f = U(.006, f, bar2((.366, -.634), (.343, -.652), .012, .0100, -.0835, -.0760))
    f = SUB(.001, f, xcyl(AXLE_R, .0105, .05, .1, .0003), xcyl(AXLE_R, .0105, -.1, -.05, .0003))
    return f


def protector_field(sf):
    """Ribbed chainstay protector on the drive side."""
    zz, yy = [-.54, -.44, -.34, -.255], [.383, .409, .436, .459]
    def skin(P):  # rubber ribs: one skin whose thickness ripples along the stay
        r = .5 + .5 * np.cos((P[:, 2] + .24 * P[:, 1]) * 2 * np.pi / .0185); r = np.clip(r * 1.9 - .35, 0, 1); r = r * r * (3 - 2 * r)
        return sf(P) - (.0013 + .0021 * r).astype(P.dtype)
    lower = lambda P: -(P[:, 1] - np.interp(P[:, 2], zz, yy).astype(P.dtype)) + .0098    # stops above the machined recess
    return INT(.002, skin, lower, plate([(.500, -.268), (.456, -.468), (.380, -.480), (.400, -.268)], -.07, -.036, r=.002))


def rocker_l():
    F_, A, B = ROCK, R1_REST, R2_REST; x0, x1 = .0290, .0378
    f = U(.010, bar2(F_, A, .0195, .0140, x0, x1), bar2(F_, B, .0195, .0150, x0, x1), bar2(A, B, .0100, .0100, x0, x1))
    pocket = lambda a, b, r: bar2(a + (b - a) * .28, a + (b - a) * .74, r, r * .8, x1 - .0022, x1 + .01, .0008)
    f = SUB(.0015, f, pocket(F_, A, .0078), pocket(F_, B, .0078))
    return f


def shock_parts():
    """Built along +Z from the rear eye (z = 0) to the front eye (z = L), Y up. Returned per node."""
    L = float(np.linalg.norm(SHOCK_EYE - R2_REST)); X = lambda m: m.xf(np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]]).T @ np.eye(3))
    zl = lambda prof, seg, mat, **k: lathe(prof, seg, mat, **k).xf(np.array([[1, 0, 0], [0, 0, -1.], [0, 1, 0]]))  # +Y -> +Z
    o = -L  # node origin is the front eye
    eye = lambda z: cyl((-.0145, 0, z), (.0145, 0, z), .0128, .0012)
    body = U(.006, eye(0), cyl((0, 0, -.034), (0, 0, -.006), .0150, .004), cyl((0, 0, -.046), (0, 0, -.028), .0205, .002))
    # piggyback bridge and reservoir
    rc = np.array([0, .0415, 0])
    body = U(.008, body, cyl((0, .002, -.036), (0, .040, -.036), .0125, .003), cyl((0, .0415, -.050), (0, .0415, -.022), .0185, .003))
    parts = {}
    st_ = solid('shock_head', body, (-.03, -.03, -.06), (.03, .07, .02), .0010, 450, 'metal_dark')
    res = zl([(0, -.126), (.0140, -.126), (.0168, -.1235), (.0172, -.120), (.0172, -.048)], 18, 'metal_light')
    res.v[:, 1] += rc[1]
    band = zl([(.0174, -.100), (.0178, -.0995), (.0178, -.0735), (.0174, -.073)], 18, 'plastic'); band.v[:, 1] += rc[1]
    tube_ = zl([(0, -.128), (.0160, -.128), (.0172, -.1265), (.0172, -.046)], 18, 'metal_light')
    collar = zl([(.0165, -.0640), (.0320, -.0640), (.0335, -.0625), (.0335, -.0570), (.0320, -.0555), (.0165, -.0555)], 24, 'metal_dark')
    dial = zl([(0, -.054 + .036), (0, -.018)], 3, 'metal_dark') if 0 else None
    knob = bolt((.0205, .0, -.037), (1, 0, 0), .0085, 'metal_light', .007, 12, False)
    parts['shock'] = [st_, res, band, tube_, collar, knob]
    # moving shaft end
    s = U(.004, cyl((-.0145, 0, o), (.0145, 0, o), .0128, .0012), cyl((0, 0, o + .004), (0, 0, o + .021), .0100, .002))
    parts['shock_shaft'] = [solid('shock_eye', s, (-.02, -.02, o - .02), (.02, .02, o + .03), .0008, 170, 'metal_dark'),
                            zl([(.0062, o + .012), (.0062, o + .150)], 12, 'metal_light'),
                            zl([(.0085, o + .0340), (.0105, o + .040), (.0085, o + .049)], 12, 'plastic'),
                            zl([(.0075, o + .0205), (.0315, o + .0205), (.0330, o + .0220), (.0330, o + .0265), (.0215, o + .0268), (.0205, o + .0320), (.0065, o + .0325)], 24, 'metal_dark')]
    # coil
    z0, z1 = o + .0265 + .0052, -.0640 - .0052; turns = 6.6; n = int(turns * 15); a = np.linspace(0, turns * 2 * np.pi, n + 1)
    zz = np.interp(a, [0, 1.1 * np.pi, a[-1] - 1.1 * np.pi, a[-1]], [z0, z0 + .0058, z1 - .0058, z1])
    P = np.stack([.0262 * np.cos(a), .0262 * np.sin(a), zz], 1)
    coil = tube(P, .0054, 'paint_coil', seg=5, side='raw')
    coil.v[:, 2] += .0640; parts['shock_coil'] = [coil]
    return parts, L, z1


def build():
    out = []; add = lambda node, *ms: out.extend((node, 'world', m) for m in ms if m is not None)
    fr = main_frame()
    add('frame', solid('frame', fr, (-.052, .305, -.295), (.052, 1.0, .345), .0017, 4900, 'paint', eps=3e-4, w=1.45))
    add('frame', solid('dt_guard', guard_field(fr), (-.052, .305, -.235), (.052, .74, .14), .0016, 460, 'plastic', eps=3e-4))
    add('frame', solid('bumpers', bumper_field(fr), (-.05, .84, .22), (.05, .92, .30), .0014, 150, 'plastic', eps=3e-4))
    sw = swingarm()
    add('swingarm', solid('swingarm', sw, (-.09, .32, -.672), (.09, .555, -.165), .0014, 2560, 'paint', eps=2.5e-4, w=1.45))
    add('swingarm', solid('cs_guard', protector_field(sw), (-.075, .37, -.52), (-.03, .50, -.25), .0011, 340, 'plastic', eps=2e-4))
    rk = solid('rocker', rocker_l(), (.02, .53, -.335), (.045, .715, -.145), .0009, 330, 'metal_dark', eps=2e-4)
    lk = solid('link', U(.006, bar2(T_REST, R1_REST, .0115, .0115, .0392, .0478, .0016)), (.03, .50, -.37), (.055, .625, -.285), .0009, 120, 'metal_light', eps=2e-4)
    for m in (rk, rk.mir()): add('rocker', m)
    for m in (lk, lk.mir()): add('link', m)
    for s in (1, -1):
        n = (s, 0, 0); p = lambda c, x: (s * x, c[1], c[2])
        add('swingarm', bolt(p(T_REST, .0610), n, .0080), )
        add('rocker', bolt(p(R1_REST, .0476), n, .0080), bolt(p(ROCK, .0376), n, .0105, seg=10), bolt(p(R2_REST, .0376), n, .0080))
        add('frame', bolt(p(SHOCK_EYE, .0234), n, .0069))
        # bearing seal rings
        for c, r, x in ((PIVOT, .0205, .0330),):
            add('frame', lathe([(r, 0), (r, .0012), (.010, .0012)], 18, 'metal_dark').at(p(c, x - .0003), np.array(p(c, x)) + n))
    add('swingarm', bolt((.0478, PIVOT[1], PIVOT[2]), (1, 0, 0), .0165, 'metal_light', .0050, 12))
    # headset cups and seat clamp
    for a, b, r in ((HT_BOT - .0015, HT_BOT + .004, .0268), (HT_TOP - .004, HT_TOP + .0095, .0255)):
        add('frame', lathe([(r, a), (r, b - .002), (r - .003, b)], 18, 'metal_dark').at(W(0), W(1)))
    add('frame', bolt((.0070, .770, seat_tube(.770) - .0215), (1, 0, 0), .0035, seg=8), tube([(-.008, .770, seat_tube(.770) - .0215), (.008, .770, seat_tube(.770) - .0215)], .0045, 'metal_dark', 6))
    parts, L, zc = shock_parts()
    for k, ms in parts.items(): out.extend((k, 'node', m) for m in ms)
    return out
