"""Full-face helmet, visor, goggles, strap and padding as signed distance functions (metres, game space).
Every function takes arrays x (>= 0, the helmet is symmetric), y, z and returns a distance array (< 0 inside)."""
import numpy as np
from lib import smoothstep


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def interp(x, xs, ys):
    """Smooth-ish 1D profile (cosine eased between the knots is too lumpy; use cubic Hermite with finite slopes)."""
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    d = np.diff(ys) / np.diff(xs)
    m = np.concatenate([[d[0]], (d[:-1] + d[1:]) / 2, [d[-1]]])
    i = np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2)
    h = xs[i + 1] - xs[i]
    t = np.clip((x - xs[i]) / h, 0, 1)
    return ((2 * t**3 - 3 * t**2 + 1) * ys[i] + (t**3 - 2 * t**2 + t) * h * m[i]
            + (-2 * t**3 + 3 * t**2) * ys[i + 1] + (t**3 - t**2) * h * m[i + 1])


def polygon(px, py, pts, r=0.0):
    """Signed distance to a polygon in the plane, corners rounded by r."""
    pts = np.asarray(pts, float)
    if r > 0:                                            # shrink towards the inside, then offset back
        c = pts.mean(0)
        n = len(pts)
        e = np.roll(pts, -1, 0) - pts
        nn = np.stack([e[:, 1], -e[:, 0]], 1)
        nn /= np.linalg.norm(nn, axis=1, keepdims=True)
        if ((c - pts) * nn).sum(1).mean() > 0:
            nn = -nn
        q = []
        for i in range(n):
            a, b = nn[i - 1], nn[i]
            M = np.stack([a, b])
            q.append(np.linalg.solve(M, [a @ pts[i] - r, b @ pts[i] - r]) if abs(np.linalg.det(M)) > 1e-3 else pts[i] - a * r)
        pts = np.array(q)
    d = np.full(np.broadcast(px, py).shape, 1e9)
    s = np.ones_like(d)
    n = len(pts)
    for i in range(n):
        a, b = pts[i], pts[i - 1]
        ex, ey = b - a
        wx, wy = px - a[0], py - a[1]
        t = np.clip((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1)
        dx, dy = wx - ex * t, wy - ey * t
        d = np.minimum(d, dx * dx + dy * dy)
        c1, c2, c3 = py >= a[1], py < b[1], ex * wy > ey * wx
        s = np.where((c1 & c2 & c3) | (~c1 & ~c2 & ~c3), -s, s)
    return s * np.sqrt(d) - r


def ellipsoid(x, y, z, rx, ry, rz):
    k0 = np.sqrt((x / rx) ** 2 + (y / ry) ** 2 + (z / rz) ** 2)
    k1 = np.sqrt((x / rx**2) ** 2 + (y / ry**2) ** 2 + (z / rz**2) ** 2)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


CY, CZ = 1.715, 0.052


def base(x, y, z):
    """Clean outer shell without details: cranium + jaw and chin bar."""
    yy, zz = y - CY, z - CZ
    cran = ellipsoid(x, yy, zz, 0.124, np.where(yy > 0, 0.139, 0.165), np.where(zz > 0, 0.136, 0.149))
    # jaw: superelliptic plan, long towards the chin, tucked in at the bottom
    t = np.clip((1.665 - y) / 0.09, -0.4, 1.4)
    f = 1 - 0.085 * np.clip(t, 0, 2) ** 2
    zj = z - 0.050
    lean = 0.014 * np.clip((1.60 - y) / 0.04, 0, 1.5) ** 2                       # chin undercut
    rx, rz = 0.1135 * f, np.where(zj > 0, 0.2020 * f - lean, 0.136 * f)
    n = 2.35
    ax, az = np.abs(x) / rx, np.abs(zj) / rz
    k0 = (ax**n + az**n) ** (1 / n)
    g = np.sqrt((ax ** (n - 1) / rx) ** 2 + (az ** (n - 1) / rz) ** 2) / np.maximum(k0, 1e-3) ** (n - 1)
    plan = (k0 - 1) / np.maximum(g, 1e-3)
    plan = np.maximum(plan, -0.09)
    jaw = smax(plan, np.abs(y - 1.622) - 0.058, 0.026)
    return smin(cran, jaw, 0.034)


def bottom(x, y, z):
    """Lower edge: positive below the rim line."""
    yb = interp(z, [-0.10, -0.06, 0.0, 0.06, 0.13, 0.20, 0.27], [1.640, 1.630, 1.606, 1.590, 1.580, 1.574, 1.574])
    return (yb - y) * 0.97


PORT = [(0.34, 1.6640), (0.215, 1.6600), (0.150, 1.6630), (0.104, 1.6720), (0.086, 1.6920), (0.085, 1.7230), (0.100, 1.7480),
        (0.140, 1.7610), (0.200, 1.7660), (0.34, 1.7700)]


def port(x, y, z):
    return polygon(z, y, PORT, 0.012)


def strap_y(z):
    return interp(z, [-0.10, -0.03, 0.05, 0.14], [1.6985, 1.7010, 1.7050, 1.7090])


def side_line(z):
    """Character line on the flank, sweeping up from the temple to the crown and down to the tail."""
    return interp(z, [-0.10, -0.06, -0.01, 0.05, 0.10, 0.16], [1.7480, 1.7700, 1.7880, 1.7920, 1.7830, 1.7600])


def plateau(d, w):
    return smoothstep(-w, w, d)


def relief(x, y, z):
    """Raised design surfaces (metres above the base shell)."""
    zz = z - CZ
    up = smoothstep(1.735, 1.752, y)
    # spine: widens towards the tail
    hw = interp(np.clip(z, -0.10, 0.19), [-0.10, 0.0, 0.19], [0.034, 0.021, 0.015])
    spine = 0.0045 * plateau(hw - x, 0.0026) * up
    # flank panel below the character line
    d = (side_line(z) - y)
    flank = 0.0038 * plateau(d, 0.0026) * smoothstep(1.7315, 1.7375, y) * smoothstep(0.150, 0.105, z)
    # tail spoiler: the crown shell kicks out at the back above the strap
    ang = np.abs(np.arctan2(x, -zz))
    sp = smoothstep(1.7300, 1.7362, y) * smoothstep(1.800, 1.742, y) * smoothstep(1.05, 0.55, ang) * (zz < 0)
    tail = 0.0085 * sp
    # nape panel under the strap
    nape = 0.0030 * plateau(1.6712 - y, 0.0024) * plateau(y - (1.6440 + 0.10 * np.clip(z + 0.09, 0, 1)), 0.0024) * smoothstep(0.085, 0.045, z)
    # chin bar: a chiselled upper band
    chin = 0.0034 * plateau(y - interp(z, [0.09, 0.16, 0.25], [1.628, 1.640, 1.6460]), 0.0024) * smoothstep(0.098, 0.118, z)
    return np.maximum(np.maximum(spine, flank), tail) + nape + chin


def vents(x, y, z, S):
    """Air openings: list of (sdf of the cutter). Depth is limited relative to the shell."""
    zz = z - CZ
    out = []
    deep = lambda d, depth: np.maximum(d, -(S + depth))
    top = y > 1.75
    # crown: two pairs of long slots between spine and flank
    a = polygon(x, z, [(0.030, 0.128), (0.046, 0.118), (0.054, 0.066), (0.040, 0.062), (0.030, 0.090)], 0.0035)
    b = polygon(x, z, [(0.036, 0.046), (0.054, 0.048), (0.063, 0.004), (0.050, -0.010), (0.038, 0.010)], 0.0035)
    for q in (a, b):
        out.append(np.where(top, deep(q, 0.013), 1))
    # tail: big exhausts either side of the spine, open under the spoiler
    rear = zz < -0.02
    c = polygon(x, y, [(0.040, 1.7440), (0.070, 1.7500), (0.066, 1.7780), (0.046, 1.7860), (0.0385, 1.7780)], 0.0040)
    out.append(np.where(rear, deep(c, 0.016), 1))
    # nape exhausts below the strap
    e = polygon(x, y, [(0.014, 1.6500), (0.050, 1.6540), (0.058, 1.6660), (0.014, 1.6655)], 0.0030)
    out.append(np.where(rear, deep(e, 0.011), 1))
    # chin bar: mouth vent with ribs, and gills on the sides
    f = polygon(x, y, [(-0.040, 1.5960), (0.034, 1.5960), (0.043, 1.6330), (-0.050, 1.6330)], 0.0050)
    rib = np.minimum(np.abs(x - 0.0) - 0.0022, np.abs(x - 0.0190 - 0.12 * (y - 1.615)) - 0.0018)
    f1 = np.maximum(f, -rib)
    out.append(np.where(z > 0.19, np.maximum(deep(f1, 0.010), -1), 1))
    out.append(np.where(z > 0.19, np.maximum(f, np.maximum(-(S + 0.018), (S + 0.0065))), 1))
    for k in range(3):
        o = 0.0175 * k
        g = polygon(z, y, [(0.132 + o, 1.6010), (0.1395 + o, 1.6010), (0.1480 + o, 1.6260 + 0.002 * k), (0.1405 + o, 1.6260 + 0.002 * k)], 0.0022)
        out.append(np.where(x > 0.03, deep(g, 0.010), 1))
    # brow intake under the visor
    h = polygon(x, y, [(0.016, 1.7850), (0.050, 1.7820), (0.047, 1.7960), (0.016, 1.8000)], 0.0030)
    out.append(np.where(zz > 0.05, deep(h, 0.012), 1))
    return out


def shell(x, y, z, parts=False):
    S = base(x, y, z)
    Sr = S - relief(x, y, z)
    B, P = bottom(x, y, z), port(x, y, z)
    d = smax(Sr, B, 0.004)
    d = smax(d, -np.maximum(P, -(S + 0.046)), 0.004)
    # neck opening
    d = smax(d, -np.maximum(S + 0.021, -(B + 0.055)), 0.004)
    for c in vents(x, y, z, S):
        d = smax(d, -c, 0.0022)
    # panel gaps: spine edge and chin bar joint, 1.4 mm wide
    # edge trims: rubber beads along the eye port and the lower rim
    bead = np.minimum(np.hypot(S - 0.0002, P - 0.0004) - 0.0030, np.hypot(S - 0.0002, B - 0.0002) - 0.0030)
    d = smin(d, np.where(bead < 0.01, bead, 1), 0.0010)
    # visor pivots
    pv = np.hypot(y - 1.7535, z - 0.0640)
    disc = smax(pv - 0.0105, np.abs(S - 0.0035) - 0.0055, 0.002)
    slot = np.maximum(np.maximum(np.abs((y - 1.7535) * 0.8 + (z - 0.064) * 0.6) - 0.0013, pv - 0.0065), -(S - 0.0075))
    disc = np.where(x > 0.05, smax(disc, -slot, 0.0006), 1)
    d = smin(d, disc, 0.0008)
    if parts:
        return d, dict(S=S, B=B, P=P, bead=bead, disc=disc)
    return d


def visor_y(x, z):
    y0 = interp(z, [0.05, 0.10, 0.15, 0.22, 0.29, 0.35], [1.8620, 1.8560, 1.8560, 1.8630, 1.8720, 1.8800])
    c = interp(z, [0.05, 0.12, 0.20, 0.30, 0.35], [6.4, 5.2, 3.4, 2.2, 2.1])
    return y0 - c * x * x - 40 * x**4


def visor(x, y, z):
    S = base(x, y, z)
    yv = visor_y(x, z)
    ridge = 0.0042 * plateau(0.0130 - x, 0.0022) * smoothstep(0.12, 0.15, z)
    ridge2 = 0.0032 * plateau(x - (0.056 + 0.05 * (z - 0.2)), 0.0022)
    slab = np.abs(y - yv - (ridge + ridge2) * 0.9) * 0.93 - 0.0019
    out = polygon(x, z, [(-0.05, 0.3330), (0.030, 0.3310), (0.066, 0.3160), (0.0830, 0.2880), (0.0920, 0.2300), (0.1000, 0.1700), (0.1035, 0.1240),
                         (0.0900, 0.1060), (0.050, 0.1120), (-0.05, 0.1160)], 0.008)
    plate = smax(slab, out, 0.0022)
    bead = np.hypot(slab + 0.0019, out + 0.0012) - 0.0030
    plate = smin(plate, np.where(z > 0.12, bead, 1), 0.0015)
    s1 = polygon(x, z, [(0.0215, 0.1700), (0.0430, 0.1720), (0.0480, 0.2480), (0.0240, 0.2620)], 0.005)
    plate = smax(plate, -s1, 0.0018)
    arm = smax(np.abs(S - 0.0062) - 0.0019,
               polygon(z, y, [(0.050, 1.7600), (0.056, 1.7430), (0.071, 1.7400), (0.092, 1.7560), (0.150, 1.8000), (0.190, 1.8240), (0.150, 1.8640), (0.098, 1.8640), (0.078, 1.8060)], 0.006), 0.0018)
    arm = np.where(x > 0.055, arm, 1)
    d = smin(plate, arm, 0.007)
    d = smax(d, -(S - 0.0036), 0.001)
    return d


LZ, LR = 0.0840, 0.1040


def lens_coords(x, y, z):
    a = np.arctan2(x, np.maximum(z - LZ, 1e-4)) * LR
    r = np.hypot(x, z - LZ)
    return a, r - (LR - (y - 1.711) ** 2 / (2 * 0.22))


def lens_outline(a, y):
    lo = 1.6680 + 0.0200 * np.exp(-(a / 0.0155) ** 2)
    hi = 1.7520 - 0.10 * np.clip(a - 0.05, 0, 1)
    q = np.maximum(np.maximum(lo - y, y - hi), a - 0.0920)
    # rounded corners
    cx = np.maximum(a - (0.0920 - 0.022), 0)
    cy = np.maximum(np.maximum((lo + 0.022) - y, y - (hi - 0.022)), 0)
    rnd = np.hypot(cx, cy) - 0.022
    return np.where((cx > 0) & (cy > 0), rnd, q)


def lens(x, y, z):
    a, s = lens_coords(x, y, z)
    return smax(np.abs(s) - 0.0013, lens_outline(a, y) - 0.0010, 0.001)


def goggle_frame(x, y, z):
    a, s = lens_coords(x, y, z)
    o = lens_outline(a, y)
    body = smax(o - 0.0095, np.abs(s + 0.0095) - 0.0125, 0.005)
    body = smax(body, -np.maximum(o, -(s + 0.0030)), 0.0014)
    S = base(x, y, z)
    ys = strap_y(z)
    out = smax(smax(np.abs(S + 0.0030) - 0.0066, np.abs(y - ys) - 0.0235, 0.004), np.abs(z - 0.1290) - 0.0150, 0.004)
    out = np.where(x > 0.05, out, 1)
    d = smin(body, out, 0.012)
    # bond the frame down on the lens
    return np.where(z > 0.05, d, 1)


def strap_plain(x, y, z):
    return strap(x, y, z, lines=False)


def strap(x, y, z, lines=True):
    S = base(x, y, z)
    ys = strap_y(z)
    ang = np.arctan2(x, -(z - CZ))
    d = smax(np.abs(S - 0.0032) - 0.0014, np.abs(y - ys) - 0.0205, 0.0012)
    # woven edge and silicone grip lines
    for o in (-0.0085, 0.0, 0.0085) if lines else ():
        d = smin(d, np.hypot(S - 0.0046, y - ys - o) - 0.0011, 0.0006)
    d = smax(d, z - 0.1260, 0.002)
    # slider buckle
    b = smax(np.abs(S - 0.0046) - 0.0026, np.maximum(np.abs(y - ys) - 0.0240, np.abs(ang - 0.42) * 0.14 - 0.0075), 0.0016)
    return smin(d, b, 0.0006)


def pads(x, y, z):
    S, B = base(x, y, z), bottom(x, y, z)
    d = smax(np.abs(S + 0.0290) - 0.0125, np.abs(B + 0.0170) - 0.0230, 0.014)
    # stitched segments
    ang = np.arctan2(x, -(z - CZ))
    d = d + 0.0016 * np.exp(-(np.abs(np.mod(ang, 0.52) - 0.26) * 0.09 / 0.0022) ** 2)
    return np.where(z < 0.175, smax(d, z - 0.165, 0.01), 1)


PARTS = {  # name: (function, bounds lo, hi, voxel)
    "helmet": (shell, (0, 1.560, -0.112), (0.146, 1.872, 0.268), 0.0013),
    "visor": (visor, (0, 1.728, 0.036), (0.128, 1.890, 0.342), 0.0011),
    "goggle_lens": (lens, (0, 1.655, 0.080), (0.102, 1.762, 0.196), 0.0010),
    "goggle_frame": (goggle_frame, (0, 1.648, 0.060), (0.128, 1.770, 0.200), 0.0011),
    "strap": (strap, (0, 1.670, -0.112), (0.136, 1.738, 0.132), 0.00085),
    "pads": (pads, (0, 1.560, -0.090), (0.122, 1.672, 0.180), 0.0016),
}
