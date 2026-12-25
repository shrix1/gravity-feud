"""Stage 10: textures. Base colour, colour mask (R primary, G secondary, B accent), ORM and the final normal map.
All graphics are analytic functions of garment / helmet coordinates, so their edges are crisp and never stretched."""
import json
import os
import sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
import blib as B
import rig as RG
import helmet_sdf as H
from lib import BI, smoothstep, unit
from s07_uv import RIGID, DENS
from s09_bake import fill

fld = np.load(L.WORK + "/fields.npz")
RES = int(fld["res"])
part, ins, pos, dist, at = fld["part"], fld["inside"], fld["pos"].astype(np.float64), fld["dist"].astype(np.float64), fld["at"]
PARTS = list(fld["parts"])
info = json.load(open(L.WORK + "/uvinfo.json"))
PX = info["jersey_texels_per_m"] / DENS["jersey"] * RES / 2048     # texels per metre at density 1
DN = {**{k: v[1] for k, v in RIGID.items()}, **DENS}
rg = RG.Rig.load()
n = RES * RES
base = np.full((n, 3), 0.05, np.float32)
mask = np.zeros((n, 3), np.float32)
rough = np.full(n, 0.8, np.float32)
metal = np.zeros(n, np.float32)
height = np.zeros(n, np.float32)
vv, uu = np.divmod(np.arange(n), RES)
GREY = 0.84


def noise(scale, seed, octaves=3):
    """Smooth value noise over the atlas, feature size in metres at density 1."""
    rng = np.random.default_rng(seed)
    out = np.zeros((RES, RES), np.float32)
    amp = 0
    for o in range(octaves):
        cell = max(2.0, scale * PX / 2**o)
        m = int(np.ceil(RES / cell)) + 3
        g = rng.random((m, m), np.float32)
        x = np.arange(RES) / cell
        i = x.astype(int)
        t = x - i
        t = t * t * (3 - 2 * t)
        r = g[:, i] * (1 - t) + g[:, i + 1] * t
        out += (r[i] * (1 - t)[:, None] + r[i + 1] * t[:, None]) / 2**o
        amp += 1 / 2**o
    return (out / amp).ravel()


N1, N2, N3 = noise(0.10, 1), noise(0.025, 2), noise(0.006, 3, 2)
gy, gx = np.gradient(dist.reshape(RES, RES))
gl = np.maximum(np.hypot(gx, gy), 1e-6)
along = ((uu.reshape(RES, RES) * -gy + vv.reshape(RES, RES) * gx) / gl).ravel()


class Paint:
    def __init__(self, name):
        self.names = [p for p in PARTS if p == name or p.rsplit("_", 1)[0] == name] if name not in PARTS else [name]
        self.i = np.where(np.isin(part, [PARTS.index(p) for p in self.names]))[0]
        i = self.i
        self.k = PX * DN[self.names[0]]                     # texels per metre here
        self.w = 0.75 / self.k                              # half a texel and a bit, in metres
        self.x, self.y, self.z = pos[i].T
        self.d = dist.ravel()[i] / self.k                   # distance to the panel edge (m)
        self.s = along[i] / self.k
        self.C = np.tile(np.array([0.05] * 3), (len(i), 1))
        self.M = np.zeros((len(i), 3))
        self.U0 = np.full(len(i), 0.05)                     # share of the base that is NOT tinted, and the plain base
        self.C0 = np.full(len(i), 0.05)
        self.R = np.full(len(i), 0.8)
        self.E = np.zeros(len(i))
        self.H = np.zeros(len(i))
        self.n1, self.n2, self.n3 = N1[i], N2[i], N3[i]

    def step(self, d, w=1.0):
        return smoothstep(-self.w * w, self.w * w, d)

    def line(self, d, half, w=1.0):
        return self.step(half - np.abs(d), w)

    def put(self, a, col=None, m=None, r=None, e=None):
        """a: coverage. m: 0/1/2 = tintable by primary/secondary/accent (base becomes neutral grey)."""
        a = np.clip(a, 0, 1)
        if m is not None:
            t = np.zeros(3); t[m] = 1
            self.M += (t - self.M) * a[:, None]
            col = (GREY,) * 3 if col is None else col
        elif col is not None:
            self.M *= (1 - a)[:, None]
        if col is not None:
            self.C += (np.array(col) - self.C) * a[:, None]
            g = float(np.mean(col))
            self.C0 += (g - self.C0) * a
            self.U0 += ((0 if m is not None else g) - self.U0) * a
        if r is not None:
            self.R += (r - self.R) * a
        if e is not None:
            self.E += (e - self.E) * a

    def stitch(self, d0, depth=0.00035, pitch=0.0042):
        """Top stitching parallel to the panel edge."""
        l = np.exp(-((self.d - d0) / 0.0011) ** 2)
        dash = smoothstep(0.25, 0.45, np.abs(np.mod(self.s / pitch, 1) - 0.5) * 2)
        self.H += l * (0.0004 * dash - depth)
        self.C *= (1 - 0.16 * l * (1 - dash))[:, None]
        self.C *= (1 + 0.10 * l * dash)[:, None]

    def seam(self):
        g = np.exp(-(self.d / 0.0016) ** 2)
        self.H -= 0.0011 * g
        self.C *= (1 - 0.40 * g)[:, None]
        # the cloth puckers a little along a seam
        self.H += 0.00022 * np.exp(-((self.d - 0.006) / 0.006) ** 2) * np.sin(self.s / 0.0125 * 2 * np.pi + 5 * self.n2)

    def done(self):
        i = self.i
        # at soft edges between a tinted and a dark area the mask is weighted by what each side contributes,
        # so that base * mix(1, tint, mask) has no light fringe
        tot = np.maximum(self.M.sum(1), 1e-6)
        self.M *= ((1 - self.U0 / np.maximum(self.C0, 1e-6)) / tot * np.clip(tot * 50, 0, 1))[:, None]
        base[i], mask[i], rough[i], metal[i], height[i] = np.clip(self.C, 0, 1), np.clip(self.M, 0, 1), np.clip(self.R, 0.04, 1), self.E, self.H * self.k


def slashes(p, u, v, t, pitch=0.030, slope=0.75):
    """Diagonal bars whose width grows with t (0..1): sublimation-print style fade."""
    c = np.mod((u + v * slope) / pitch, 1)
    return smoothstep(-0.05, 0.05, np.clip(t, -0.2, 1.2) * 1.08 - np.abs(c - 0.5) * 2)


g_ = np.load(L.WORK + "/jersey_pattern.npz")
SLEEVES = [k for k in range(g_["cisl"].max() + 1) if abs(g_["cv"][g_["cf"][g_["cisl"] == k]][..., 0].mean()) > 0.2]


def jersey():
    p = Paint("jersey")
    x, y, z, ax_ = p.x, p.y, p.z, np.abs(p.x)
    p.put(np.ones(len(x)), m=0, r=0.80)
    arm = np.zeros(len(x), bool)
    q, an = np.zeros(len(x)), np.zeros(len(x))
    for s, sg in (("l", 1), ("r", -1)):
        S, W_ = rg.P[BI["upperarm_" + s]], rg.P[BI["hand_" + s]]
        E_ = np.load(L.WORK + "/body.npz")
        jn = {k[6:]: v for k, v in zip(E_["jn"], E_["jp"])}
        P3 = np.stack([jn[f"{s}-shoulder"], jn[f"{s}-elbow"], jn[f"{s}-hand"]])     # garment coordinates live on the original pose
        b = np.stack([x, y, z], 1)
        a1, a2 = unit(P3[1] - P3[0]), unit(P3[2] - P3[1])
        l1, l2 = np.linalg.norm(P3[1] - P3[0]), np.linalg.norm(P3[2] - P3[1])
        t1, t2 = (b - P3[0]) @ a1, (b - P3[1]) @ a2
        up = t1 < l1 * 0.98
        t = np.where(up, t1, l1 + np.maximum(t2, 0)) / (l1 + l2)
        far = ~np.isin(fld["isl"][p.i], SLEEVES)
        for a_, o_, sel in ((a1, P3[0], up), (a2, P3[1], ~up)):
            u0 = unit(np.array([0, 1, 0]) - a_ * a_[1]); u1 = np.cross(a_, u0) * sg
            r = b - o_
            aa = np.arctan2(r @ u1, r @ u0)
            m = sel & (x * sg > 0)
            an[m] = aa[m]
        m = (x * sg > 0) & ~far
        q[m] = t[m]
    # torso
    phi = np.arctan2(z - 0.010, ax_)
    torso = q < 0.05
    side = np.interp(y, [0.92, 1.05, 1.20, 1.30, 1.385, 1.42], [0.46, 0.44, 0.38, 0.30, 0.17, -0.2])
    dside = (side - np.abs(phi + 0.05)) * 0.155                      # metres inside the side panel
    # lower back: slashes fade to black
    t = (1.105 - y) / 0.150
    p.put(slashes(p, x, y, t) * (t > 0) * (z < 0.02), (0.020,) * 3, r=0.82)
    p.put(slashes(p, x, y, (1.12 - y) / 0.15) * (y < 1.12) * (z >= 0.02), (0.020,) * 3, r=0.82)
    # yoke
    yk = np.where(z < 0, 1.474, 1.438) + np.where(z < 0, 0.10, 0.30) * ax_ - 0.5 * np.clip(ax_ - 0.17, 0, 1)
    onb = np.where(q > 0.02, 1, 0)
    dy = (y - yk)
    p.put(p.step(dy) * (torso | (q < 0.35)), m=1)
    p.put(p.line(dy + 0.0125, 0.0050) * (torso | (q < 0.35)), m=2)
    p.put(p.line(dy + 0.0255, 0.0022) * (torso | (q < 0.35)), m=1)
    # side panels
    p.put(p.step(dside) * torso, (0.018,) * 3, r=0.86)
    p.put(p.line(dside, 0.0022) * torso, m=2)
    # sleeves: secondary cap, accent chevrons, dark forearm
    sl = smoothstep(0.02, 0.06, q)
    L_ = 0.535
    tb = 0.36 + 0.050 * np.cos(an)
    dc = (tb - q) * L_
    p.put(p.step(dc) * (q > 0.02), m=1)
    p.put(p.step(-dc) * (q > 0.10), m=0)
    p.put(p.line(dc + 0.013, 0.0060) * (q > 0.1), m=2)
    p.put(p.line(dc + 0.027, 0.0025) * (q > 0.1), m=1)
    td = 0.700 + 0.040 * np.cos(an)
    dd = (q - td) * L_
    p.put(slashes(p, an * 0.045, q * L_, 1.0 + dd / 0.075, 0.026, 0.8) * (q > 0.45) * (dd < 0), (0.020,) * 3, r=0.82)
    p.put(p.step(dd) * (q > 0.45), (0.020,) * 3, r=0.84)
    # collar rib
    col = smoothstep(1.553, 1.556, y) * (ax_ < 0.12)
    p.put(col, (0.028,) * 3, r=0.86)
    p.H += col * 0.00030 * np.cos(np.arctan2(x, z - 0.015) * 0.075 / 0.0045 * 2 * np.pi)
    # knit: eyelet mesh on the dark panels, very fine rows elsewhere
    dark = 1 - p.M.sum(1)
    U, V = uu[p.i] / p.k, vv[p.i] / p.k
    eye = np.cos(2 * np.pi * U / 0.0046) * np.cos(2 * np.pi * V / 0.0046)
    hole = smoothstep(0.35, 0.8, eye) * dark * torso * (y < 1.5)
    p.C *= (1 - 0.55 * hole)[:, None]
    p.H -= 0.00022 * hole
    p.H += 0.00004 * np.sin(2 * np.pi * V / 0.0034) * (1 - dark)
    p.C *= (1 + 0.05 * (p.n2 - 0.5) + 0.05 * (p.n3 - 0.5))[:, None]
    p.R += 0.10 * (p.n2 - 0.5)
    p.seam(); p.stitch(0.0050); p.stitch(0.0088, 0.0002)
    hem = (y < 0.985) & torso
    p.H -= hem * 0.0005 * np.exp(-((p.d - 0.017) / 0.0012) ** 2)
    p.C *= (1 - hem * 0.18 * np.exp(-((p.d - 0.017) / 0.0012) ** 2))[:, None]
    p.done()


def pants():
    p = Paint("pants")
    x, y, z = p.x, p.y, p.z
    sg = np.where(x >= 0, 1, -1)
    B_ = np.load(L.WORK + "/body.npz")
    jn = {k[6:]: v for k, v in zip(B_["jn"], B_["jp"])}
    hip, kn, an_ = jn["l-upper-leg"], jn["l-knee"], jn["l-ankle"]
    cx = np.interp(y, [an_[1], kn[1], hip[1]], [an_[0], kn[0], hip[0]])
    cz = np.interp(y, [an_[1], kn[1], hip[1]], [an_[2] - 0.012, kn[2] - 0.022, hip[2]])
    a = np.degrees(np.arctan2(np.abs(x) - cx, z - cz))               # 0 front, 90 outside, +-180 back, -90 inside
    a = np.where(a < -90, a + 360, a)
    ab = np.degrees(np.arctan2(np.abs(x), z + 0.01))                 # around the pelvis
    hipm = smoothstep(0.93, 1.02, y)
    aa = a * (1 - hipm) + np.clip(ab, 0, 180) * hipm
    rad = np.interp(y, [0.12, 0.3, 0.45, 0.55, 0.7, 0.9, 1.05], [.045, .058, .062, .062, .078, .095, .13])
    m_ = lambda deg: np.radians(deg) * rad
    p.put(np.ones(len(x)), (0.021, 0.0215, 0.0235), r=0.76)
    # swoosh from the hip to the knee, wrapping backwards
    a0 = np.interp(y, [0.58, 0.66, 0.80, 0.95, 1.10], [128, 88, 66, 62, 66])
    a1 = np.interp(y, [0.58, 0.66, 0.80, 0.95, 1.10], [140, 152, 148, 132, 122])
    inside = np.minimum(m_(aa - a0), m_(a1 - aa))
    inside = np.minimum(inside, (y - 0.585) * 0.8)
    p.put(p.step(inside), m=0, r=0.78)
    front = np.minimum(m_(aa - a0), (y - 0.60))
    p.put(p.line(front - 0.0, 0.0045) * (m_(a1 - aa) > 0), m=2)
    p.put(p.step(np.minimum(np.minimum(m_(aa - a0) - 0.012, 0.030 - m_(aa - a0)), np.minimum(y - 0.655, m_(a1 - aa)))), m=1)
    # lower leg blade with slashes
    b0 = np.interp(y, [0.13, 0.25, 0.40, 0.49], [112, 84, 80, 112])
    b1 = np.interp(y, [0.13, 0.25, 0.40, 0.49], [150, 176, 178, 140])
    ins2 = np.minimum(np.minimum(m_(aa - b0), m_(b1 - aa)), np.minimum(y - 0.135, 0.485 - y))
    p.put(p.step(ins2), m=0, r=0.78)
    p.put(p.step(ins2) * slashes(p, m_(aa), y, (0.33 - y) / 0.17, 0.026, 0.8), (0.021, 0.0215, 0.0235), r=0.78)
    p.put(p.line(ins2 - 0.0, 0.0022), m=2)
    # stretch panels: ribbed yoke above the seat, back of the knee, knee front articulation
    yoke = np.minimum(np.minimum(y - 1.005, 1.082 - y), m_(ab - 128))
    kb = np.minimum(np.minimum(y - 0.475, 0.620 - y), m_(38 - np.abs(aa - 195)))
    kf = np.minimum(np.minimum(y - 0.440, 0.670 - y), m_(46 - np.abs(np.where(a > 180, a - 360, a) + 2)))
    for d_, pitch, amp in ((yoke, 0.0085, 0.0011), (kb, 0.0075, 0.0009)):
        k = p.step(d_)
        p.put(k, (0.013, 0.0133, 0.0145), r=0.88)
        p.H += k * amp * 0.5 * np.cos(2 * np.pi * y / pitch)
        p.C *= (1 - k * 0.25 * (0.5 - 0.5 * np.cos(2 * np.pi * y / pitch)))[:, None]
        p.H -= 0.0005 * np.exp(-(d_ / 0.0013) ** 2)
    k = p.step(kf)
    p.put(k, (0.016, 0.0163, 0.0175), r=0.60)                          # abrasion panel over the knee pad
    hexa = np.cos(2 * np.pi * x / 0.0105) + np.cos(2 * np.pi * (x * 0.5 + y * 0.866) / 0.0105) + np.cos(2 * np.pi * (x * 0.5 - y * 0.866) / 0.0105)
    p.H += k * 0.0005 * smoothstep(-0.9, -0.2, hexa)
    p.H -= 0.0007 * np.exp(-(kf / 0.0014) ** 2)
    p.C *= (1 - 0.25 * np.exp(-(kf / 0.0014) ** 2))[:, None]
    # waist band and ankle cuff
    p.put(smoothstep(1.088, 1.091, y), (0.02,) * 3, r=0.8)
    cuff = smoothstep(0.128, 0.125, y)
    p.put(cuff, (0.022,) * 3, r=0.85)
    U, V = uu[p.i] / p.k, vv[p.i] / p.k
    dark = 1 - p.M.sum(1)
    p.H += 0.00005 * np.sin(2 * np.pi * (U + V) / 0.0036)             # twill
    p.C *= (1 + 0.10 * (p.n2 - 0.5) + 0.10 * (p.n3 - 0.5))[:, None]
    # trail dust creeping up from the shoes
    dust = np.clip(smoothstep(0.62, 0.10, y) * 0.75 + 0.10, 0, 1) * smoothstep(0.42, 0.72, p.n1 * 0.6 + p.n2 * 0.4)
    p.C += (np.array([0.150, 0.112, 0.074]) - p.C) * (dust * 0.26 * dark)[:, None]
    p.C *= (1 - (1 - np.array([0.86, 0.78, 0.68])) * (dust * 0.7 * (1 - dark))[:, None])
    p.R += 0.10 * dust
    p.seam(); p.stitch(0.0050); p.stitch(0.0088, 0.0002)
    p.done()


def helmet():
    p = Paint("helmet")
    x, y, z = np.abs(p.x), p.y, p.z
    S, P, B_ = H.base(x, y, z), H.port(x, y, z), H.bottom(x, y, z)
    p.put(np.ones(len(x)), m=0, r=0.22)
    hw = H.interp(np.clip(z, -0.10, 0.19), [-0.10, 0.0, 0.19], [0.034, 0.021, 0.015])
    up = y > 1.7355
    fl = H.side_line(z) - y
    p.put(p.step(fl) * up, m=1)                                       # flank and tail below the character line
    p.put(p.line(fl + 0.0050, 0.0018) * up, m=2)
    p.put(p.step(hw - x) * up, (0.022,) * 3, r=0.35)                  # dark spine with accent edges
    p.put(p.line(x - hw - 0.0028, 0.0017) * up, m=2)
    # tail: accent lip over the strap
    p.put(p.step(1.7425 - y) * up * (z < 0.09), (0.022,) * 3, r=0.4)
    low = ~up
    ch = H.interp(z, [0.09, 0.16, 0.25], [1.628, 1.640, 1.6460])
    lowt = y - (1.6440 + 0.10 * np.clip(z + 0.09, 0, 1))
    p.put(p.step(-lowt) * low * (z < 0.09), m=1)
    p.put(p.line(lowt, 0.0016) * low * (z < 0.075), m=2)
    # chin: secondary blade that fades back in slashes
    dch = ch - y
    p.put(p.step(dch) * low * (z >= 0.075) * slashes(p, z, y, (z - 0.075) / 0.085, 0.024, 0.8), m=1)
    p.put(p.line(dch, 0.0016) * low * (z > 0.095), m=2)
    # everything recessed: vents, inner edge, EPS and mesh
    deep = p.step(-0.0024 - (S - H.relief(x, y, z)))
    p.put(deep, (0.012,) * 3, r=0.85)
    bead = np.minimum(np.hypot(S - 0.0002, P - 0.0004), np.hypot(S - 0.0002, B_ - 0.0002)) - 0.0033
    p.put(p.step(-bead), (0.014,) * 3, r=0.62)
    pv = np.hypot(y - 1.7535, z - 0.0640)
    p.put(p.step(0.0106 - pv) * (S > 0.0012), (0.30, 0.31, 0.33), r=0.32, e=1.0)
    p.R += 0.10 * (p.n2 - 0.5) * (p.R < 0.5) + 0.05 * smoothstep(0.6, 0.8, p.n3) * (p.R < 0.5)
    p.C *= (1 - 0.10 * smoothstep(0.5, 0.8, p.n1))[:, None]
    p.done()

    p = Paint("visor")
    x, y, z = np.abs(p.x), p.y, p.z
    yv = H.visor_y(x, z)
    top = y > yv + 0.0002
    S = H.base(x, y, z)
    arm = (S < 0.0105) & (z < 0.18)
    p.put(np.ones(len(x)), (0.018,) * 3, r=0.55)
    pl = top & ~arm & (z > 0.112)
    r2 = x - (0.056 + 0.05 * (z - 0.2))
    p.put(p.step(r2) * pl, m=0, r=0.30)
    p.put(p.step(-r2 - 0.0025) * p.step(x - 0.0160) * pl, m=1, r=0.30)
    p.put(p.line(r2 + 0.0002, 0.0017) * pl, m=2, r=0.30)
    p.put(p.step(z - 0.3010 + 1.6 * x * x) * pl, (0.018,) * 3, r=0.5)
    p.R += 0.08 * (p.n2 - 0.5)
    p.done()

    p = Paint("goggle_frame")
    x, y, z = np.abs(p.x), p.y, p.z
    a, s = H.lens_coords(x, y, z)
    p.put(np.ones(len(x)), (0.020,) * 3, r=0.45)
    o = H.lens_outline(a, y)
    p.put(p.step(s + 0.0035) * p.step(o - 0.0022), m=2, r=0.40)
    p.put(p.step(-0.0140 - s) * (x < 0.10), (0.03,) * 3, r=0.95)      # face foam
    p.done()

    p = Paint("strap")
    x, y, z = np.abs(p.x), p.y, p.z
    ys = H.strap_y(z)
    dy = y - ys
    ang = np.arctan2(x, -(z - H.CZ))
    p.put(np.ones(len(x)), (0.024,) * 3, r=0.82)
    blk = np.mod(ang * 0.14 / 0.052 + dy * 9, 1)
    p.put(p.line(dy, 0.0132) * smoothstep(0.10, 0.14, blk) * smoothstep(0.76, 0.72, blk), m=2, r=0.8)
    p.put(p.line(dy, 0.0132) * smoothstep(0.80, 0.84, blk) * smoothstep(0.96, 0.92, blk), m=1, r=0.8)
    for o in (-0.0085, 0.0, 0.0085):
        p.put(p.line(dy - o, 0.0011), (0.05,) * 3, r=0.35)
    p.put(p.step(0.0075 - np.abs(ang - 0.42) * 0.14), (0.02,) * 3, r=0.35)
    U, V = uu[p.i] / p.k, vv[p.i] / p.k
    p.H += 0.00008 * np.sin(2 * np.pi * U / 0.0024) * np.sin(2 * np.pi * V / 0.0024)
    p.done()

    p = Paint("goggle_lens")
    a, s = H.lens_coords(np.abs(p.x), p.y, p.z)
    t = np.clip((p.y - 1.668) / 0.085 + 0.12 * p.x / 0.09, 0, 1)
    c = np.stack([np.interp(t, [0, .35, .7, 1], v) for v in ([0.95, 0.90, 0.42, 0.12], [0.45, 0.16, 0.10, 0.22], [0.06, 0.05, 0.42, 0.70])], 1)
    p.C[:] = c
    p.R[:] = 0.07 + 0.03 * p.n2
    p.E[:] = 1.0
    p.done()

    p = Paint("pads")
    p.put(np.ones(len(p.i)), (0.018, 0.018, 0.020), r=0.95)
    U, V = uu[p.i] / p.k, vv[p.i] / p.k
    p.H += 0.0002 * np.cos(2 * np.pi * U / 0.0060) * np.cos(2 * np.pi * V / 0.0060)
    p.done()


def hands_feet():
    for s in "lr":
        p = Paint("gloves_" + s)
        A_ = at[p.i]
        dor, fin, t, seg = A_[:, 0], A_[:, 1], A_[:, 2], A_[:, 3]
        p.put(np.ones(len(t)), (0.024, 0.024, 0.026), r=0.72)
        back = smoothstep(0.10, 0.22, dor)
        w = 0.02
        p.put(back * (1 - smoothstep(0.10, 0.30, fin)) * smoothstep(0.010, 0.012, t), m=0, r=0.78)
        p.put(smoothstep(0.55 - w, 0.70, dor) * (1 - smoothstep(0.05, 0.25, fin)) * smoothstep(0.046, 0.052, t), (0.020,) * 3, r=0.48)   # knuckle armour
        p.put(smoothstep(0.62, 0.70, seg) * smoothstep(0.45, 0.60, dor), m=1, r=0.55)
        p.put(smoothstep(-0.02, -0.12, dor) * smoothstep(0.0, 0.01, t), (0.045, 0.042, 0.040), r=0.60)                                   # leather palm
        band = smoothstep(-0.0125, -0.0145, t) * smoothstep(-0.034, -0.031, t)
        p.put(band * smoothstep(0.3, 0.5, dor), m=2, r=0.6)
        g = np.exp(-((dor - 0.02) / 0.05) ** 2) * (t > -0.01)
        p.C *= (1 - 0.35 * g)[:, None]
        U, V = uu[p.i] / p.k, vv[p.i] / p.k
        p.H += 0.00006 * np.sin(2 * np.pi * U / 0.0028) * np.sin(2 * np.pi * V / 0.0028)
        p.C *= (1 + 0.16 * (p.n2 - 0.5) + 0.12 * (p.n3 - 0.5))[:, None]
        p.done()

        p = Paint("shoes_" + s)
        pid = np.round(at[p.i][:, 0]).astype(int)
        x, y, z = p.x, p.y, p.z
        o = np.abs(x) - 0.1965
        p.put(np.ones(len(x)), (0.055, 0.057, 0.062), r=0.74)
        p.put((pid == 5).astype(float), (0.022, 0.022, 0.024), r=0.55)
        p.put((pid == 4).astype(float), (0.020,) * 3, r=0.9)
        p.put((pid == 2).astype(float), (0.52, 0.51, 0.48), r=0.85)
        p.put((pid == 3).astype(float), m=2, r=0.65)
        # flash on the quarter
        fl = np.minimum(0.0085 - np.abs((z - 0.028) * 0.80 + (y - 0.060) * 0.60 - 0.0), y - 0.046)
        p.put(p.step(np.minimum(fl, 0.098 - y)) * (pid == 0), m=0, r=0.6)
        sole = pid == 1
        p.put(sole.astype(float), (0.40, 0.385, 0.35), r=0.72)
        p.put(sole * smoothstep(0.0150, 0.0135, y - 0.008 * smoothstep(0.165, 0.245, z)), (0.030, 0.028, 0.026), r=0.80)
        dirt = smoothstep(0.35, 0.65, p.n2 * 0.6 + p.n1 * 0.4) * smoothstep(0.10, 0.015, y)
        dk = 1 - p.M.sum(1)
        p.C += (np.array([0.170, 0.125, 0.082]) - p.C) * (0.55 * dirt * dk)[:, None]
        p.C *= (1 - (1 - np.array([0.8, 0.7, 0.58])) * (0.6 * dirt * (1 - dk))[:, None])
        p.R += 0.15 * dirt
        p.done()
        p = Paint("sock_" + s)
        p.put(np.ones(len(p.i)), (0.020,) * 3, r=0.92)
        p.H += 0.0002 * np.cos(2 * np.pi * uu[p.i] / p.k / 0.008)
        p.done()
    p = Paint("skin")
    p.C[:] = np.array([0.34, 0.195, 0.135]) * (1 + 0.12 * (p.n2 - 0.5) + 0.10 * (p.n3 - 0.5))[:, None]
    p.R[:] = 0.52
    # cropped hair running down the nape, so that the strip under the helmet is not a flat patch
    hl = 1.577 + 0.030 * np.clip(np.abs(p.x) / 0.05, 0, 1) ** 2 + 0.010 * (p.n2 - 0.5)
    hair = smoothstep(hl - 0.012, hl + 0.014, p.y) * smoothstep(0.045, 0.015, p.z)
    strand = 0.5 + 0.5 * np.sin(uu[p.i] / p.k * 2 * np.pi / 0.0046 + 6 * p.n2)
    p.C += (np.array([0.030, 0.021, 0.015]) * (0.7 + 0.6 * strand)[:, None] - p.C) * (0.88 * hair)[:, None]
    p.R += 0.15 * hair
    p.H += 0.0004 * hair * strand
    p.done()


def number_rect():
    """Largest clean rectangle for the print on the back panel, measured from the bake itself."""
    i = np.where((part == 0) & ins)[0]
    b = pos[i]
    m = (b[:, 2] < 0) & (np.abs(b[:, 0]) < 0.135) & (b[:, 1] > 1.212) & (b[:, 1] < 1.437)
    u, v = (uu[i][m] + 0.5) / RES, (vv[i][m] + 0.5) / RES
    x, y = b[m][:, 0], b[m][:, 1]
    cu = np.median(u[np.abs(x) < 0.004])
    hw = 0.125 * PX / RES
    k = np.abs(u - cu) < hw
    v0, v1 = np.percentile(v[k], 1.0), np.percentile(v[k], 99.0)
    # rows must be complete over the whole width
    good = np.ones(RES, bool)
    img = np.zeros((RES, RES), bool); img.ravel()[i[m]] = True
    c0, c1 = int((cu - hw) * RES), int((cu + hw) * RES)
    rows = img[:, c0:c1].mean(1) > 0.985
    r = np.where(rows)[0]
    v0, v1 = r.min() / RES, (r.max() + 1) / RES
    A = np.linalg.lstsq(np.stack([x, y, np.ones(len(x))], 1), np.stack([u, v], 1), rcond=None)[0]
    print("d(u,v)/dx", A[0].round(3), "d(u,v)/dy", A[1].round(3), "(u must fall with x: the print reads from behind)")
    return dict(u0=round(cu - hw, 4), u1=round(cu + hw, 4), v0_bottom=round(v0, 4), v1_top=round(v1, 4), width_m=0.25, height_m=round((v1 - v0) * RES / PX, 3))


def main():
    jersey(); pants(); helmet(); hands_feet()
    have = part.reshape(RES, RES) >= 0
    # detail normals from the painted height, combined with the baked normal
    h = fill(height.reshape(RES, RES, 1), have, 3)[..., 0]
    hy, hx = np.gradient(h)
    N = fld["N"].reshape(RES, RES, 3).astype(np.float64)
    edge = np.clip(dist - 1.0, 0, 1)
    nx, ny, nz = N[..., 0] - hx * edge, N[..., 1] - hy * edge, np.maximum(N[..., 2], 0.05)
    N = unit(np.stack([nx, ny, nz], -1))
    ao = fld["ao"].reshape(RES, RES).astype(np.float64)
    # light smoothing of the sampling noise, inside the panels only
    for _ in range(2):
        s, c = ao * have, have.astype(float)
        for ax in (0, 1):
            s = s + np.roll(s, 1, ax) + np.roll(s, -1, ax)
            c = c + np.roll(c, 1, ax) + np.roll(c, -1, ax)
        ao = np.where(have, s / np.maximum(c, 1e-6), ao)
    ao = np.clip((ao - 0.04) / 0.92, 0, 1) ** 0.9
    ao = 0.18 + 0.82 * ao
    out = np.concatenate([N * 0.5 + 0.5, base.reshape(RES, RES, 3), mask.reshape(RES, RES, 3), ao[..., None], rough.reshape(RES, RES, 1), metal.reshape(RES, RES, 1)], -1).astype(np.float32)
    out = fill(out, have, 14)
    # neutral values far from any panel
    far = np.ones((RES, RES), bool)
    g = have.copy()
    for _ in range(14):
        g = g | np.roll(g, 1, 0) | np.roll(g, -1, 0) | np.roll(g, 1, 1) | np.roll(g, -1, 1)
    out[~g] = [0.5, 0.5, 1, 0.05, 0.05, 0.05, 0, 0, 0, 1, 0.8, 0]
    srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - 0.055)
    os.makedirs(L.WORK + "/tex", exist_ok=True)
    B.save_png(L.WORK + "/tex/rider_normal.png", out[..., :3])
    B.save_png(L.WORK + "/tex/rider_base.png", srgb(out[..., 3:6]))
    B.save_png(L.WORK + "/tex/rider_mask.png", out[..., 6:9])
    B.save_png(L.WORK + "/tex/rider_orm.png", out[..., 9:12])
    r = number_rect()
    json.dump(r, open(L.WORK + "/number.json", "w"))
    print("number rectangle (v up)", r)


if __name__ == "__main__":
    main()
