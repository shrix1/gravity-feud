"""Shared helpers for the rider pipeline.

All numpy geometry lives in GAME space: metres, +Y up, +Z forward, the rider's left is +X.
Blender space is only used when a mesh object is created: (x, y, z)game -> (x, -z, y)blender.
"""
import os
import sys
import numpy as np

SCRATCH = os.environ.get(
    "RIDER_SCRATCH", "/private/tmp/claude-501/s/528686449658/scratchpad/rider")
MH = SCRATCH + "/dl/mh/makehuman/data"
WORK = SCRATCH + "/work"
OUT = SCRATCH + "/out"
HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.abspath(HERE + "/../../../public/assets/rider")
for _d in (WORK, OUT):
    os.makedirs(_d, exist_ok=True)

BONES = ["root", "hips", "spine", "chest", "neck", "head",
         "clavicle_l", "upperarm_l", "forearm_l", "hand_l",
         "clavicle_r", "upperarm_r", "forearm_r", "hand_r",
         "thigh_l", "shin_l", "foot_l",
         "thigh_r", "shin_r", "foot_r"]
BI = {n: i for i, n in enumerate(BONES)}
PARENT = {"root": None, "hips": "root", "spine": "hips", "chest": "spine", "neck": "chest", "head": "neck",
          "clavicle_l": "chest", "upperarm_l": "clavicle_l", "forearm_l": "upperarm_l", "hand_l": "forearm_l",
          "clavicle_r": "chest", "upperarm_r": "clavicle_r", "forearm_r": "upperarm_r", "hand_r": "forearm_r",
          "thigh_l": "hips", "shin_l": "thigh_l", "foot_l": "shin_l",
          "thigh_r": "hips", "shin_r": "thigh_r", "foot_r": "shin_r"}


def argv():
    return sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def g2b(v):
    v = np.asarray(v, float)
    return np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1)


def b2g(v):
    v = np.asarray(v, float)
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)


def unit(v, axis=-1):
    v = np.asarray(v, float)
    n = np.linalg.norm(v, axis=axis, keepdims=True)
    return v / np.maximum(n, 1e-12)


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def rot(axis, ang):
    """3x3 rotation about a (unit) axis."""
    a = unit(axis)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(ang) * K + (1 - np.cos(ang)) * (K @ K)


def vertex_normals(v, f):
    """f: (n,3) or (n,4) int array; area weighted."""
    v = np.asarray(v, float)
    if f.shape[1] == 4:
        n = np.cross(v[f[:, 2]] - v[f[:, 0]], v[f[:, 3]] - v[f[:, 1]])
    else:
        n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    out = np.zeros_like(v)
    for k in range(f.shape[1]):
        np.add.at(out, f[:, k], n)
    return unit(out)


def edges_of(f):
    k = f.shape[1]
    e = np.concatenate([np.stack([f[:, i], f[:, (i + 1) % k]], 1) for i in range(k)])
    e.sort(1)
    return np.unique(e, axis=0)


def boundary_edges(f):
    k = f.shape[1]
    e = np.concatenate([np.stack([f[:, i], f[:, (i + 1) % k]], 1) for i in range(k)])
    e.sort(1)
    u, c = np.unique(e, axis=0, return_counts=True)
    return u[c == 1]


def laplacian(x, e, n, it=1, lam=0.5, fixed=None):
    """Uniform laplacian smoothing of per-vertex data x over edges e."""
    x = np.array(x, float)
    deg = np.bincount(e.ravel(), minlength=n).astype(float)
    deg[deg == 0] = 1
    shape = (n,) + (1,) * (x.ndim - 1)
    for _ in range(it):
        s = np.zeros_like(x)
        np.add.at(s, e[:, 0], x[e[:, 1]])
        np.add.at(s, e[:, 1], x[e[:, 0]])
        d = s / deg.reshape(shape) - x
        if fixed is not None:
            d[fixed] = 0
        x += lam * d
    return x


def smooth_fast(x, e, n, it=1, lam=0.5, fixed=None):
    """Same as laplacian() but with bincount (fast for big meshes)."""
    x = np.array(x, float)
    flat = x.reshape(n, -1)
    a = np.concatenate([e[:, 0], e[:, 1]])
    b = np.concatenate([e[:, 1], e[:, 0]])
    deg = np.maximum(np.bincount(a, minlength=n), 1).astype(float)
    for _ in range(it):
        s = np.stack([np.bincount(a, flat[b, k], minlength=n) for k in range(flat.shape[1])], 1)
        d = s / deg[:, None] - flat
        if fixed is not None:
            d[fixed] = 0
        flat += lam * d
    return flat.reshape(x.shape)


def compact(v, f, *attrs):
    """Drop unused vertices. Returns v, f, index map (new -> old), attrs..."""
    used = np.unique(f)
    m = -np.ones(len(v), int)
    m[used] = np.arange(len(used))
    return (v[used], m[f], used) + tuple(a[used] for a in attrs)


def drop_crumbs(f, least=12):
    """Remove tiny loose pieces and duplicate faces left behind by decimation."""
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    _, i = np.unique(np.sort(f, 1), axis=0, return_index=True)
    f = f[np.sort(i)]
    n = f.max() + 1
    lab = np.arange(n)
    while True:
        m = lab[f].min(1)
        new = lab.copy()
        for k in range(3):
            np.minimum.at(new, f[:, k], m)
        if (new == lab).all():
            break
        lab = new
    c = np.bincount(lab[f[:, 0]], minlength=n)
    return f[c[lab[f[:, 0]]] >= least]
