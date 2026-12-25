"""Seatpost, clamp and slim downhill saddle (world space)."""
import math
import numpy as np
from dims import *
from sdf import *
from geo import *

AX = np.array([0, 1., -.300]); AX /= np.linalg.norm(AX)
TOPC = np.array([0, .776, seat_tube(.776)])
SAD = np.array([0, .8620, -.2650])             # top centre of the saddle, also the `seat` empty
PITCH = math.radians(7)                        # nose up


def saddle_field():
    """Plan outline by station, domed on top, dished along the length, thin skirt."""
    zz = np.array([-.125, -.110, -.085, -.050, -.010, .040, .085, .115, .128])
    ww = np.array([.036, .054, .0655, .0610, .0430, .0270, .0215, .0185, .0120])
    top = np.array([.0035, .0070, .0065, .0020, -.0010, .0000, .0005, -.0030, -.0085])
    thk = np.array([.016, .022, .027, .030, .031, .030, .028, .024, .016])
    c, s = math.cos(PITCH), math.sin(PITCH)
    def f(P):
        q = P - SAD.astype(P.dtype); y = q[:, 1] * c - q[:, 2] * s; z = q[:, 1] * s + q[:, 2] * c
        w = np.interp(z, zz, ww); t = np.interp(z, zz, top); h = np.interp(z, zz, thk)
        u = np.abs(q[:, 0]) / w; crown = t - .0085 * np.clip(u, 0, 1.3) ** 2.2 - .012 * np.clip(u - .55, 0, 1) ** 2
        groove = .0045 * np.exp(-(q[:, 0] / .0075) ** 2) * np.clip((.075 - np.abs(z + .010)) / .03, 0, 1)
        hi = y - (crown - groove); lo = (t - h * (1 - .35 * np.clip(u, 0, 1) ** 2)) - y
        d = smax(hi, lo, .009); side = (np.abs(q[:, 0]) - w) * .92; end = np.maximum(z - .128, -.125 - z)
        return smax(smax(d, side, .010), end, .012).astype(P.dtype)
    return f


def build():
    out = []; add = lambda *ms: out.extend(('frame', 'world', m) for m in ms if m is not None)
    head = TOPC + AX * .0395
    add(lathe([(.0154, -.020), (.0154, .035)], 20, 'metal_dark').at(TOPC, TOPC + AX))
    clamp = U(.006, cyl(TOPC + AX * .0245, TOPC + AX * .0445, .0158, .003, .0130), box(head + [0, .0055, -.002], (.0175, .0055, .0200), .003), cyl(head + [-.0205, .010, -.002], head + [.0205, .010, -.002], .0075, .001))
    add(solid('post_head', clamp, head - .035, head + .035, .0010, 200, 'metal_dark', eps=2e-4))
    add(solid('saddle', saddle_field(), SAD - [.075, .045, .140], SAD + [.075, .035, .140], .0016, 560, 'saddle', eps=4e-4))
    # rails
    c, s = math.cos(PITCH), math.sin(PITCH); L = lambda x, y, z: SAD + np.array([x, y * c + z * s, -y * s + z * c])
    for k in (1, -1):
        add(tube([L(k * .0310, -.021, -.100), L(k * .0225, -.034, -.060), L(k * .0215, -.0365, -.035), L(k * .0215, -.0365, .040), L(k * .0130, -.022, .098)], .0036, 'metal_light', 5, 11))
        add(bolt(head + [k * .0205, .010, -.002], (k, 0, 0), .0050, 'metal_light', seg=8))
    return out
