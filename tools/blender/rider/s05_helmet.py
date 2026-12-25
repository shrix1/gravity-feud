"""Stage 5: mesh the helmet SDFs at high resolution (OpenVDB) and make light versions of them."""
import os
import sys
import time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import openvdb
import bpy
import lib as L
import blib as B
import helmet_sdf as H

TARGET = {"helmet": 6500, "visor": 1250, "goggle_lens": 420, "goggle_frame": 1000, "strap": 900, "pads": 620}


def visible(name, v, f):
    """Drop faces nobody can ever see (inside of the strap, back of the lens, hidden padding)."""
    c = v[f].mean(1)
    n = L.unit(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]))
    x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]
    if name == "goggle_lens":
        a, s = H.lens_coords(x, y, z)
        return ~((s < -0.0004))
    if name == "goggle_frame":
        a, s = H.lens_coords(x, y, z)
        return ~((s < -0.0185) & (x < 0.098))
    if name == "strap":
        return ~((H.base(x, y, z) < 0.0024) & (np.abs(y - H.strap_y(z)) < 0.0185) & (n[:, 1] ** 2 < 0.5))
    if name == "pads":
        return H.bottom(x, y, z) > -0.030
    return np.ones(len(f), bool)


def field(fn, lo, hi, h):
    """Sample one half, mirror it to the full width. Returns array and origin."""
    nx = int(round((hi[0] - lo[0]) / h)) + 1
    xs = np.arange(nx) * h
    ys = np.arange(lo[1], hi[1] + h, h)
    zs = np.arange(lo[2], hi[2] + h, h)
    a = np.empty((nx, len(ys), len(zs)), np.float32)
    for i in range(0, nx, 16):
        X, Y, Z = np.meshgrid(xs[i:i + 16], ys, zs, indexing="ij")
        a[i:i + 16] = fn(X, Y, Z)
    a = np.clip(a, -6 * h, 6 * h)
    full = np.concatenate([a[:0:-1], a], 0)
    return full, np.array([-(nx - 1) * h, lo[1], lo[2]])


def sample(a, org, h, p):
    """Trilinear sample."""
    q = (p - org) / h
    i = np.clip(np.floor(q).astype(int), 0, np.array(a.shape) - 2)
    t = q - i
    r = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (t[:, 0] if dx else 1 - t[:, 0]) * (t[:, 1] if dy else 1 - t[:, 1]) * (t[:, 2] if dz else 1 - t[:, 2])
                r = r + w * a[i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz]
    return r


def grad(a, org, h, p, e=0.8):
    g = np.stack([sample(a, org, h, p + d * h * e) - sample(a, org, h, p - d * h * e) for d in np.eye(3)], 1)
    return g / (2 * h * e)


def main():
    B.clear()
    only = L.argv()
    for name, (fn, lo, hi, h) in H.PARTS.items():
        if only and name not in only:
            continue
        t0 = time.time()
        a, org = field(fn, lo, hi, h)
        a[[0, -1]] = np.maximum(a[[0, -1]], h); a[:, [0, -1]] = np.maximum(a[:, [0, -1]], h); a[:, :, [0, -1]] = np.maximum(a[:, :, [0, -1]], h)
        g = openvdb.FloatGrid(6 * h)
        g.copyFromArray(a)
        p, q = g.convertToQuads(isovalue=0.0)
        p = p.astype(float) * h + org
        for _ in range(3):
            d = sample(a, org, h, p)
            n = grad(a, org, h, p)
            l2 = np.maximum((n * n).sum(1), 0.05)
            p -= np.clip(d / l2, -h, h)[:, None] * n * 0.8
        n = L.unit(grad(a, org, h, p, 1.0))
        q = q.astype(int)
        # orientation: outward
        fn_ = np.cross(p[q[:, 1]] - p[q[:, 0]], p[q[:, 2]] - p[q[:, 0]])
        if (fn_ * n[q[:, 0]]).sum() < 0:
            q = q[:, ::-1]
        t = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
        np.savez(L.WORK + f"/hp_{name}.npz", v=p.astype(np.float32), f=t.astype(np.int32), n=n.astype(np.float32))
        if name == "strap":                              # the light strap leaves its fine ribs to the normal map
            a, org = field(H.strap_plain, lo, hi, h)
            a[[0, -1]] = np.maximum(a[[0, -1]], h); a[:, [0, -1]] = np.maximum(a[:, [0, -1]], h); a[:, :, [0, -1]] = np.maximum(a[:, :, [0, -1]], h)
            g = openvdb.FloatGrid(6 * h)
            g.copyFromArray(a)
            p, q = g.convertToQuads(isovalue=0.0)
            p, q = p.astype(float) * h + org, q.astype(int)
            fn_ = np.cross(p[q[:, 1]] - p[q[:, 0]], p[q[:, 2]] - p[q[:, 0]])
            if (fn_ * grad(a, org, h, p[q[:, 0]])).sum() < 0:
                q = q[:, ::-1]
        ob = B.mesh_obj(name, p, q)
        m = ob.modifiers.new("d", "DECIMATE")
        m.ratio = min(1, TARGET[name] / (2 * len(q)))
        m.use_symmetry = True
        m.symmetry_axis = "X"
        lv, lf = B.get_mesh(ob, evaluated=True)
        lf = lf[visible(name, lv, lf)]
        lf = L.drop_crumbs(lf)
        lv, lf, _ = L.compact(lv, lf)
        w = np.zeros((len(lv), 20))
        w[:, L.BI["head"]] = 1
        np.savez(L.WORK + f"/lp_{name}.npz", v=lv, f=lf, W=w)
        print(f"{name}: hi {2*len(q)} tris, low {len(lf)} tris, {time.time()-t0:.1f}s", flush=True)
        bpy.data.objects.remove(ob)


if __name__ == "__main__":
    main()
