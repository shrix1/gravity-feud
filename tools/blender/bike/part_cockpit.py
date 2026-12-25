"""Bar, stem, grips, levers, shifter, hoses and number plate, in fork space (x, s, z)."""
import math
import numpy as np
from dims import *
from sdf import *
from geo import *

BAR_S, BAR_Z = .7420, .0500
RISE, UP, BACK = .0140, math.radians(5), math.radians(8)
LV = np.array([0, -.80, .60])                       # lever plane direction, forward and down in the world
LV = LV / np.linalg.norm(LV)


def bar_pt(x):
    """Bar centre line on the left side (x >= 0)."""
    x = float(x); s = np.clip((x - .055) / .10, 0, 1); s = s * s * (3 - 2 * s); o = max(0, x - .150)
    return np.array([x, BAR_S + RISE * s + o * math.tan(UP), BAR_Z - o * math.tan(BACK) - .004 * s])


def bar_r(x): return float(np.interp(x, [0, .045, .150, .4], [.0159, .0159, .0112, .0111]))


GRIP0, GRIP1 = .2660, .3990
GRIP_C = bar_pt((GRIP0 + GRIP1) / 2)
D = bar_pt(.39) - bar_pt(.30); D /= np.linalg.norm(D)   # bar direction at the grip, pointing outwards


def along(x0, x1): return bar_pt(x0), bar_pt(x1)


def stem():
    """Direct-mount stem: two forged arms on the upper crown and a split four-bolt clamp."""
    c = np.array([0, BAR_S, BAR_Z])
    arms = MIRX(box((.0170, .7265, .0400), (.0090, .0130, .0245), .005))
    base = box((0, .7205, .0370), (.0240, .0045, .0220), .003)
    cl = MIRX(cyl((.0075, *c[1:]), (.0275, *c[1:]), .0222, .0022))
    f = U(.008, U(.010, base, arms), cl)
    ears = MIRX(box((.0175, BAR_S, BAR_Z), (.0085, .0275, .0110), .004))
    f = U(.004, f, ears)
    f = SUB(.0008, f, cyl((-.05, *c[1:]), (.05, *c[1:]), .0157, .0002), box((0, BAR_S, BAR_Z + .0012), (.05, .05, .0010), .0003))
    f = SUB(.002, f, box((0, .735, .030), (.0070, .013, .040), .003))
    return f


def lever_body():
    """Master cylinder with reservoir and clamp, left side."""
    x = .238; p = bar_pt(x); side = np.array([1., 0, 0])
    q = p + LV * .0225 + np.array([0, .003, 0])
    f = cyl(bar_pt(x - .0075), bar_pt(x + .0075), .0165, .0015)
    f = U(.006, f, box(p + LV * .012, (.0065, .008, .008), .002))
    f = U(.008, f, capsule(q + side * -.052, q + side * .012, .0092, .0105))
    up = np.array([0, .60, .80]); up = up - LV * (up @ LV); up /= np.linalg.norm(up)
    res = q + side * -.024 + up * .0125
    f = U(.006, f, box(res, (.0225, .0075, .0088), .004, np.stack([side, up, np.cross(side, up)])))
    f = U(.006, f, box(q + side * .020 + LV * .006, (.0100, .0055, .0095), .003, np.stack([side, up, np.cross(side, up)])))
    f = SUB(.001, f, cyl(bar_pt(x - .03), bar_pt(x + .03), .0110, .0002))
    return f, q, up, res


def blade(q, up):
    a = q + np.array([.022, 0, 0]) + LV * .008
    pts = [a, a + LV * .016 + np.array([.014, 0, 0]), a + LV * .021 + np.array([.040, 0, 0]), a + LV * .016 + np.array([.064, 0, 0]), a + LV * .0225 + np.array([.083, 0, 0])]
    w = [(.0055, .0040), (.0050, .0045), (.0045, .0055), (.0045, .0062), (.0052, .0062)]
    return sweep([(*p, a_, b_, .0035) for p, (a_, b_) in zip(pts, w)], side=np.cross(up, [1, 0, 0]), n=24, rnd_end=.003)


def grip():
    """Lock-on grip as a lathe: ridged zones, flange, two clamp rings."""
    L = GRIP1 - GRIP0; out = []
    prof = [(.0120, .0085), (.0230, .0085), (.0236, .0100), (.0225, .0118), (.0163, .0128)]
    y = .0160
    for zone, n, h in (((.0160, .0560), 6, .0014), ((.0600, .0800), 2, .0008), ((.0840, .1200), 5, .0014)):
        ys = np.linspace(zone[0], zone[1], n + 1)
        for i in range(n):
            a, b = ys[i], ys[i + 1]; prof += [(.0153, a + (b - a) * .1), (.0154 + h, a + (b - a) * .42)] + ([(.0154 + h, a + (b - a) * .85)] if i % 2 else [])
        prof += [(.0154, zone[1])]
    prof += [(.0160, L - .0105), (.0120, L - .0100)]
    out.append(lathe(prof, 14, 'grip', angle=50))
    ring = lambda a, b, r: lathe([(r - .003, a), (r, a + .0008), (r, b - .0008), (r - .003, b)], 18, 'metal_light')
    out.append(ring(.0, .0085, .0170)); out.append(ring(L - .0098, L - .0008, .0170))
    out.append(lathe([(.0150, L - .0010), (.0146, L + .0008), (.0100, L + .0015), (0, L + .0017)], 16, 'plastic'))
    a, b = along(GRIP0, GRIP1)
    return [m.at(a, b, ref=(0, 1, 0)) for m in out] + [bolt(a + D * .0043 + np.array([0, -.4, -.9]) / .985 * .0165, np.array([0, -.4, -.9]), .0028, seg=6)]


def build():
    out = []; add = lambda *ms: out.extend(('fork_upper', 'fork', m) for m in ms if m is not None)
    xs = [0, .045, .070, .095, .120, .150, .200, .300, .396]
    xs = [-x for x in xs[:0:-1]] + xs
    P = [bar_pt(abs(x)) * np.array([np.sign(x) or 1, 1, 1]) for x in xs]
    add(tube(P, [bar_r(abs(x)) for x in xs], 'carbon', 16, side='raw'))
    add(solid('stem', stem(), (-.035, .708, .005), (.035, .776, .080), .0010, 760, 'metal_dark', eps=2e-4))
    for s in (1, -1):
        for ds in (.0215, -.0215): add(bolt((s * .0185, BAR_S + ds, BAR_Z + .0108), (0, 0, 1), .0036, 'metal_light', seg=8))
    f, q, up, res = lever_body(); lo = np.minimum(q, res) - .06; hi = np.maximum(q, res) + .06
    lo[0] = .165; hi[0] = .285
    body = solid('lever_body', f, lo, hi, .0010, 560, 'metal_dark', eps=2e-4)
    bf = blade(q, up); lo = q - .02; hi = q + .05; lo[0] = .245; hi[0] = .37
    bl = solid('lever_blade', bf, lo, hi, .0009, 200, 'metal_light', eps=2e-4)
    cap = cbox(res + up * .0082, (.0205, .0012, .0070), 'plastic', .0008, np.stack([np.array([1., 0, 0]), up, np.cross([1., 0, 0], up)]), bottom=False)
    gr = grip()
    for m in [body, bl, cap] + gr: add(m, m.mir())
    # clamp bolts
    b0 = bar_pt(.238) + LV * .0215; b1 = bolt(b0 - LV * .037 , -LV, .0030, seg=6)
    # shifter pod under the right side, with two paddles
    p = bar_pt(.205); dn = np.array([0, -.95, -.10]); dn /= np.linalg.norm(dn)
    sh = U(.005, cyl(bar_pt(.200), bar_pt(.210), .0160, .0015), ellipsoid(p + dn * .0270 + np.array([-.004, 0, .004]), (.0230, .0105, .0170)))
    sh = SUB(.001, sh, cyl(bar_pt(.18), bar_pt(.23), .0110, .0002))
    lo = p - .05; hi = p + .035
    add(solid('shifter', sh, lo, hi, .0011, 260, 'plastic', eps=2e-4).mir())
    pad = sweep([(*(p + dn * .034 + np.array([.004, 0, -.010])), .0060, .0016, .0012), (*(p + dn * .036 + np.array([.016, 0, -.024])), .0070, .0016, .0012), (*(p + dn * .032 + np.array([.028, 0, -.030])), .0060, .0016, .0012)], side=(.7, 0, .7), n=12, rnd_end=.001)
    add(solid('paddle', pad, p - .065, p + .065, .0009, 90, 'metal_dark', eps=2e-4).mir())

    # hoses. Everything for the rear goes through the upper crown, on the steering axis, so steering never pulls on it.
    mo = q + np.array([-.060, 0, 0])   # hose outlet of the master cylinder
    mir = np.array([-1, 1, 1])
    r = .0025
    def hose(pts, r=.0025, n=22, seg=6, mat='cable'): return tube(np.array(pts), r, mat, seg, n)
    ferr = lathe([(.0052, 0), (.0052, .010), (.0036, .013), (.0030, .013)], 8, 'metal_dark')
    for m in (1, mir):
        e = ferr.at(mo + np.array([.010, 0, 0]), mo + np.array([-.01, 0, 0])); add(e if m is 1 else e.mir())
    # left lever: rear brake -> loops in front of the stem, back into the crown port on the right
    add(hose([mo, mo + [-.035, -.004, .010], (.090, .752, .094), (.030, .760, .1050), (-.012, .752, .094), (-.030, .737, .062), (-.031, .727, .030), (-.026, .716, .006)], n=26))
    # shifter cable, same port
    sc = p * mir + dn * .026 + np.array([.018, 0, .008])
    add(hose([sc, sc + [.030, .004, .016], (-.120, .744, .090), (-.070, .750, .1000), (-.036, .746, .086), (-.036, .736, .056), (-.035, .726, .028), (-.030, .716, .004)], .0022, n=24))
    # right lever: front brake -> down behind the crowns to the left leg
    add(hose([mo * mir, mo * mir + [.035, -.006, .010], (-.085, .744, .098), (-.020, .728, .1080), (.050, .690, .0960), (.092, .640, .0800), (.1080, .590, .0560), (.1130, .520, .0340), (.1130, .420, .0260), (.1130, .315, .0245)], n=34))
    clip = lambda s: tube([(.1130, s - .004, .0245 + (.0095 if s > .55 else 0)), (.1130, s + .004, .0245 + (.0095 if s > .55 else 0))], .0045, 'plastic', 8)
    # number plate with rolled edge, standing in front of the bar
    pw, ph = .105, .100; c = np.array([0, .7180, .1330]); tilt = math.radians(9)
    ey = np.array([0, math.cos(tilt), -math.sin(tilt)]); ez = np.array([0, math.sin(tilt), math.cos(tilt)])
    o = [(-.105, .088), (-.093, .100), (.093, .100), (.105, .088), (.105, -.030), (.066, -.100), (-.066, -.100), (-.105, -.030)]
    def plate3(u, v, d=0.): return c + np.array([u, 0, 0]) + ey * v + ez * (d - .022 * (u / .105) ** 2)
    # grid clipped to the outline by columns
    cols = np.linspace(-.105, .105, 9); vs = []; uv = []; f = []; rows = 4
    lowv = np.interp(np.abs(cols), [0, .066, .105], [-.100, -.100, -.030]); topv = np.interp(np.abs(cols), [0, .093, .105], [.100, .100, .088])
    for i, u in enumerate(cols):
        for j in range(rows + 1):
            v = lowv[i] + (topv[i] - lowv[i]) * j / rows; vs.append(plate3(u, v)); uv.append(((.105 - u) / .21, (v + .1) / .2))  # u runs left to right for somebody facing the bike
    for i in range(8):
        for j in range(rows):
            a = i * (rows + 1) + j; f.append((a, a + rows + 1, a + rows + 2, a + 1))
    add(M(vs, f, 'plate', uv=[[uv[i] for i in q_] for q_ in f], angle=60, name='plate_front'))
    back = M(np.array(vs) - ez * .0018, [q_[::-1] for q_ in f], 'plastic', angle=60); add(back)
    # rim closing the edge
    ring = [i * (rows + 1) for i in range(9)] + [8 * (rows + 1) + j for j in range(1, rows + 1)] + [i * (rows + 1) + rows for i in range(7, -1, -1)] + [j for j in range(rows - 1, 0, -1)]
    n = len(ring); V = np.vstack([np.array(vs)[ring], (np.array(vs) - ez * .0018)[ring]])
    add(M(V, [(j, n + j, n + (j + 1) % n, (j + 1) % n) for j in range(n)], 'plastic'))
    # plate stand-offs to the bar and the lower crown
    for s in (1, -1):
        add(tube([bar_pt(.062) * [s, 1, 1] + [0, 0, .0], bar_pt(.062) * [s, 1, 1] + [0, .004, .040], plate3(s * .062, .030, -.003)], [.0060, .0052, .0065], 'plastic', 6, 5))
        add(bolt(plate3(s * .062, .030, .0002), ez, .0052, 'metal_dark', .0018, 8))
        add(lathe([(.0168, -.006), (.0176, -.005), (.0176, .005), (.0168, .006)], 14, 'plastic').at(bar_pt(.062) * [s, 1, 1], bar_pt(.066) * [s, 1, 1]).xf(t=(0, 0, 0)))
    add(clip(.592))
    return out
