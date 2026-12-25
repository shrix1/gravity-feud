"""Hand-made low-detail stand-ins for parts a simplifier cannot thin out: toothed and slotted discs, ridged grips."""
import math
import numpy as np
from mathutils import Vector
from dims import *
from geo import lathe, prism, ring_pts, M
from atlas import tri_split
import part_cockpit as pc


def grip_low(seg, detailed):
    a, b = pc.along(pc.GRIP0, pc.GRIP1); L = pc.GRIP1 - pc.GRIP0
    p = [(.0225, .0085), (.0225, .0118), (.0163, .0130), (.0163, L - .0100)] if detailed else [(.0166, 0), (.0166, L)]
    return lathe(p, seg, 'grip', angle=50).at(a, b, ref=(0, 1, 0))


def borrow_uv(m, src, const=False):
    """Give a hand-made low part the texels of the detailed part it replaces.
    const: one texel per triangle; otherwise the affine map of the nearest facing source triangle."""
    V, F, UV, o = [], [], [], 0
    for s in src:
        V.append(s.v); F += [tuple(c + o for c in q) for q in s.f]; UV += s.uv; o += len(s.v)
    T = np.vstack(V)[np.array(F)]; UV = np.array(UV); fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); ar = np.linalg.norm(fn, axis=1)
    fn /= np.maximum(ar, 1e-15)[:, None]; c = T.mean(1); bad = (ar < 2e-6) * 1.
    m = tri_split(m); m.uv = []
    for q in m.v[np.array(m.f)]:
        n = np.cross(q[1] - q[0], q[2] - q[0]); n /= np.linalg.norm(n) + 1e-15
        i = int(np.argmin(np.linalg.norm(c - q.mean(0), axis=1) + .05 * (1 - fn @ n) + bad))
        if const: m.uv.append([tuple(UV[i].mean(0))] * 3); continue
        e1, e2 = T[i, 1] - T[i, 0], T[i, 2] - T[i, 0]
        B = np.linalg.lstsq(np.stack([e1, e2], 1), (q - T[i, 0]).T, rcond=None)[0]
        m.uv.append([tuple(UV[i, 0] + B[0, k] * (UV[i, 1] - UV[i, 0]) + B[1, k] * (UV[i, 2] - UV[i, 0])) for k in range(3)])
    return m


def rotor_low(x, lod):
    if lod == 2: return prism(ring_pts((0, 0), .1000, 12), x - .0009, x + .0009, 'disc', holes=[ring_pts((0, 0), .0835, 12)], walls=False)
    sw = lambda r: .62 * (1 - ((r - .024) / .060)) ** 1.3 if r < .084 else 0.
    pol = lambda r, a: (r * math.cos(a), r * math.sin(a)); rs = ((.0325, .0048), (.055, .0037), (.0800, .0052))
    holes = [ring_pts((0, 0), .0165, 6)]
    for k in range(6):
        a0 = k * math.pi / 3
        holes.append([pol(r, a0 + sw(r) + w / r) for r, w in rs] + [pol(.0825, a0 + math.pi / 6)] + [pol(r, a0 + math.pi / 3 + sw(r) - w / r) for r, w in rs[::-1]])
    return prism(ring_pts((0, 0), .1000, 24), x - .0009, x + .0009, 'disc', holes=holes, walls=False)


def ring_low(T, x, lod, windows):
    r = .0127 / (2 * math.sin(math.pi / T)); holes = []
    if windows and lod == 1:
        for k in range(8):
            a = math.pi * k / 4; w = math.pi / 8
            holes.append([(q * math.cos(a + e * w), q * math.sin(a + e * w)) for q, e in ((.056, -.66), (.056, .66), (.0365, .42), (.0365, -.42))])
    n = (24 if T > 20 else 12) if lod == 1 else (9 if T > 20 else 5)
    return prism(ring_pts((0, 0), r, n), x - .0016, x + .0016, 'metal_dark', holes=holes, walls=lod == 1)


def build(parts, wm):
    """parts: detailed parts with uv. Returns items for the exporter; `replaces` names what they stand in for."""
    out = []; get = lambda node, name: [m for k, m in parts if k == node and m.name == name]
    A = np.eye(4); A[:3, :3] = np.stack([[1, 0, 0], AX_UP, AX_FW], 1); A[:3, 3] = AX_P0; A = np.linalg.inv(wm['fork_upper']) @ A
    add = lambda node, name, lod, m: (setattr(m, 'name', name), out.append(dict(node=node, m=m, lods=[lod], fixed=1, replaces=name)))
    grips = [m for _, m in parts if m.mat == 'grip']
    # lod 2: the coil becomes a tube
    coil = next(m for k, m in parts if k == 'shock_coil'); z = coil.v[:, 2]; t = lathe([(.0290, 0), (.0290, z.max() - z.min())], 6, coil.mat).at((0, 0, z.min()), (0, 0, z.max()))
    add('shock_coil', coil.name, 2, borrow_uv(t, [coil], True))
    for lod in (1, 2):
        g = grip_low(10, True) if lod == 1 else grip_low(5, False)
        for h in (g, g.mir()): add('fork_upper', 'grip', lod, borrow_uv(h.xf(A[:3, :3], A[:3, 3]), grips, True))
        for node, x in (('wheel_front', ROTOR_XF), ('wheel_rear', ROTOR_XR)): add(node, 'rotor', lod, borrow_uv(rotor_low(x, lod), get(node, 'rotor')))
        for i, T in enumerate(COGS):
            if lod == 2 and i % 3: continue
            r = .0127 / (2 * math.sin(math.pi / T)); x = COG_X0 + COG_DX * i
            d = prism(ring_pts((0, 0), r + .001, 14 if lod == 1 else 8), x - .0009, x + .0009, 'metal_light', back=i == 0, walls=lod == 1)
            add('wheel_rear', f'cog{T}', lod, borrow_uv(d, get('wheel_rear', f'cog{T}'), True))
        add('crank', f'cog{N_RING}', lod, borrow_uv(ring_low(N_RING, CHAIN_X, lod, True), get('crank', f'cog{N_RING}')))
        add('frame', f'cog{N_IDLER}', lod, borrow_uv(ring_low(N_IDLER, CHAIN_X, lod, False).xf(t=PIVOT * [0, 1, 1]), get('frame', f'cog{N_IDLER}')))
    return out
