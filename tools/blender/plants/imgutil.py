"""Image helpers: colour dilation under transparent texels, box downsampling, alpha-coverage-preserving mip chains."""
import numpy as np
from scipy import ndimage as ndi


def dilate(rgb, solid, soften=True):
    """Fill every non-solid texel with the colour of the nearest solid one (then blur the fill so mips stay clean)."""
    if solid.all() or not solid.any(): return rgb
    idx = ndi.distance_transform_edt(~solid, return_distances=False, return_indices=True)
    out = rgb[idx[0], idx[1]]
    if soften:
        w = solid.astype(np.float32)
        num = np.stack([ndi.gaussian_filter(rgb[..., c] * w, 12) for c in range(rgb.shape[2])], -1)
        den = ndi.gaussian_filter(w, 12)[..., None]
        blur = num / np.maximum(den, 1e-5)
        d = ndi.distance_transform_edt(~solid)[..., None]
        k = np.clip((d - 2) / 10, 0, 1) * np.clip(den * 200, 0, 1)
        out = out * (1 - k) + blur * k
        far = np.clip((d - 14) / 30, 0, 1); out = out * (1 - far) + rgb[solid].mean(0) * far   # flat far fill compresses to nothing
    return np.where(solid[..., None], rgb, out)


def half(x):
    return (x[0::2, 0::2] + x[1::2, 0::2] + x[0::2, 1::2] + x[1::2, 1::2]) / 4


def coverage_scale(a, cut, target):
    """scale s so that mean(a*s > cut) == target"""
    lo, hi = .2, 12.
    for _ in range(22):
        m = (lo + hi) / 2
        if (a * m > cut).mean() < target: lo = m
        else: hi = m
    return (lo + hi) / 2


def mips_rgba(rgba, cut, cells=None):
    """Mip chain, colour averaged alpha-weighted, alpha rescaled per atlas cell so that the share of texels
    passing the alpha test stays that of level 0. rgba is float 0..1 in *linear or sRGB* space (kept as is)."""
    H, W = rgba.shape[:2]
    cells = cells or [(0, 0, W, H)]
    tgt = [(rgba[y0:y1, x0:x1, 3] > cut).mean() for x0, y0, x1, y1 in cells]
    out = [rgba]; cur = rgba.copy()
    while min(cur.shape[:2]) > 1:
        w = np.maximum(cur[..., 3:], 1 / 255.)
        a = half(cur[..., 3:]); rgb = half(cur[..., :3] * w) / half(w)
        cur = np.dstack([rgb, a]); lev = cur.copy(); f = W // cur.shape[1]
        for (x0, y0, x1, y1), t in zip(cells, tgt):
            sl = np.s_[y0 // f:max(y1 // f, y0 // f + 1), x0 // f:max(x1 // f, x0 // f + 1)]
            c = lev[sl]
            if c.size and t > 0 and min(c.shape[:2]) >= 4:
                c[..., 3] = np.clip(c[..., 3] * coverage_scale(c[..., 3], cut, t), 0, 1)
            elif c.size: c[..., 3] = np.clip(c[..., 3] * 1.6, 0, 1)
        out.append(lev)
    return out


def mips_normal(n):
    """n: float -1..1 xyz (+ optional extra channels averaged plainly)"""
    out = [n]; cur = n
    while min(cur.shape[:2]) > 1:
        cur = half(cur); l = np.linalg.norm(cur[..., :3], axis=-1, keepdims=True)
        cur = np.concatenate([cur[..., :3] / np.maximum(l, 1e-6), cur[..., 3:]], -1); out.append(cur)
    return out
