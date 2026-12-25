"""Shared UV atlas, texel rasteriser, ambient occlusion bake and the painted masks."""
import math, os
import numpy as np
import bpy
from geo import M

SIZE = 2048
NEUTRAL = (.0060, .0060)       # uv of the flat patch used by spokes, pins and nipples
OWN = {'rubber', 'plate', 'chain'}   # materials with their own uv layout
WEIGHT = {'paint': 1.0, 'metal_dark': .90, 'metal_light': .80, 'plastic': .85, 'grip': .8, 'cable': .5, 'disc': .9, 'saddle': .9, 'carbon': .8}   # times the part's own w
STRIP = {'rim': (2 * math.pi * .305 / 3, .072, .95), 'stanchion': (2 * math.pi * .019, .520, .5)}   # shared unrolled strips: metres u, v, weight


def in_atlas(m): return m.mat not in OWN and m.w > 0


def tri_split(m):
    """Triangulate so that every lod and the baker see the same faces."""
    f = []; uv = None if m.uv is None else []
    for i, q in enumerate(m.f):
        if len(q) == 3: f.append(q); uv is not None and uv.append(m.uv[i]); continue
        if len(q) == 4:
            a, b, c, d = (m.v[j] for j in q); k = 0 if np.linalg.norm(a - c) <= np.linalg.norm(b - d) else 1
            for t in (((0, 1, 2), (0, 2, 3)) if k == 0 else ((1, 2, 3), (1, 3, 0))): f.append(tuple(q[j] for j in t)); uv is not None and uv.append([m.uv[i][j] for j in t])
        else:
            for j in range(1, len(q) - 1): t = (0, j, j + 1); f.append(tuple(q[j] for j in t)); uv is not None and uv.append([m.uv[i][j] for j in t])
    r = M(m.v, f, m.mat, m.n, uv, m.angle, m.name, m.w); return r


def corner_normals(m):
    """Per-corner normals: given ones, or area-weighted smoothing with a split angle."""
    F = np.array(m.f); P = m.v[F]; fn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); ar = np.linalg.norm(fn, axis=1); un = fn / np.maximum(ar, 1e-15)[:, None]
    if m.n is not None: return m.n[F]
    key = {}; ids = np.zeros(len(m.v), int)
    for i, p in enumerate(np.round(m.v, 6)): ids[i] = key.setdefault(tuple(p), len(key))
    around = [[] for _ in key]
    for t, q in enumerate(F):
        for c in q: around[ids[c]].append(t)
    out = np.zeros((len(F), 3, 3)); ct = math.cos(math.radians(m.angle))
    for t, q in enumerate(F):
        for k, c in enumerate(q):
            nb = np.array(around[ids[c]]); s = nb[(un[nb] @ un[t]) >= ct - 1e-6]; n = fn[s].sum(0); l = np.linalg.norm(n); out[t, k] = n / l if l > 1e-15 else un[t]
    return out


def cull_hidden(parts, rays=56):
    """Drop triangles nobody can ever see: every ray leaving them hits geometry of the same rigid node."""
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    k = np.arange(rays) + .5; ph = np.arccos(1 - k / rays); th = math.pi * (1 + 5 ** .5) * k; hemi = np.stack([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)], 1); out = []; cut = {}
    for nd in dict.fromkeys(k_ for k_, _ in parts):
        ms = [m for k_, m in parts if k_ == nd]; V, F, o = [], [], 0
        for m in ms: V.append(m.v); F += [tuple(c + o for c in q) for q in m.f]; o += len(m.v)
        bvh = BVHTree.FromPolygons([tuple(p) for p in np.vstack(V)], F)
        for m in ms:
            if m.mat in ('rubber', 'chain', 'plate') or m.w <= 0: out.append((nd, m)); continue
            keep = []
            for i, q in enumerate(m.f):
                a, b, c = m.v[list(q)]; n = np.cross(b - a, c - a); l = np.linalg.norm(n)
                if l < 1e-14: continue
                n /= l; s = b - a; s /= np.linalg.norm(s); D = hemi @ np.stack([s, np.cross(n, s), n]); vis = False
                for w in ((.34, .33, .33), (.9, .05, .05), (.05, .9, .05), (.05, .05, .9)):
                    p = Vector(w[0] * a + w[1] * b + w[2] * c + n * 2e-4)
                    for d in D:
                        if bvh.ray_cast(p, Vector(d), .6)[0] is None: vis = True; break
                    if vis: break
                if vis: keep.append(i)
            cut[nd] = cut.get(nd, 0) + len(m.f) - len(keep)
            if not keep: continue
            used = np.unique(np.array([m.f[i] for i in keep])); re = -np.ones(len(m.v), int); re[used] = np.arange(len(used))
            out.append((nd, M(m.v[used], [tuple(re[c] for c in m.f[i]) for i in keep], m.mat, None if m.n is None else m.n[used], None if m.uv is None else [m.uv[i] for i in keep], m.angle, m.name, m.w)))
    print('hidden triangles removed', sum(cut.values()), cut, flush=True); return out


def islands(F, uv):
    """Island id per triangle: triangles sharing a vertex at the same uv belong together."""
    par = list(range(len(F))); seen = {}
    def find(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    for t, q in enumerate(F):
        for c, p in zip(q, uv[t]):
            k = (c, round(p[0], 6), round(p[1], 6)); o = seen.setdefault(k, t)
            if o != t: par[find(t)] = find(o)
    return np.array([find(t) for t in range(len(F))])


def strip_uv(m, kind):
    """0..1 coordinates on the shared strip: around the part, and across its profile."""
    P = m.v[np.array(m.f)]; c = P.mean(1)
    if kind == 'rim':
        third = 2 * math.pi / 3; at = lambda p: np.arctan2(p[..., 2], p[..., 1]) % (2 * math.pi); k = np.floor((at(c) + 1e-4) / third); a = at(P); a += 2 * math.pi * (a < at(c)[:, None] - math.pi); a -= 2 * math.pi * (a > at(c)[:, None] + math.pi)
        r = np.hypot(P[..., 1], P[..., 2]); hx = P[..., 0]; s = np.abs(hx) + (r - .2906) * 1.0; smax_ = .0186 + (.3172 - .2906); v = .5 + .5 * np.sign(hx) * np.clip(s / smax_, 0, 1); return np.stack([np.clip(a / third - k[:, None], 0, 1), v], -1)
    x0 = np.sign(c[:, 0]) * .0800; dx = P[..., 0] - x0[:, None]; dz = P[..., 2] - P[..., 2].mean(); a = np.arctan2(dz, dx); ac = a[:, :1]; a = np.where(a - ac > math.pi, a - 2 * math.pi, np.where(a - ac < -math.pi, a + 2 * math.pi, a)); a = a - 2 * math.pi * np.floor(a.min(1) / (2 * math.pi) + 1e-6)[:, None]
    y = P[..., 1]; return np.stack([np.clip(a / (2 * math.pi), 0, 1), np.clip((y - (-.45)) / .52, 0, 1)], -1)


def unwrap(parts):
    """Smart-project every atlas part, scale islands by material weight, pack once. Sets m.uv."""
    ob_faces = []; V, F, W, o = [], [], [], 0; strips = {}
    for j, (k, (a, b, w)) in enumerate(STRIP.items()):   # one stand-in rectangle per strip goes through the packer
        strips[k] = len(F); V.append(np.array([(0, 0, 0), (a, 0, 0), (a, b, 0), (0, b, 0)]) - [2 * j + 5, 0, 0]); F += [(o, o + 1, o + 2), (o, o + 2, o + 3)]; o += 4; W += [w] * 2
    for i, (_, m) in enumerate(parts):
        if m.mat in OWN or m.mat in STRIP: continue
        if m.w <= 0: m.uv = [[NEUTRAL] * 3 for _ in m.f]; continue
        ob_faces.append((i, len(F), len(m.f))); V.append(m.v + np.array([i * 2., 0, 0])); F += [tuple(c + o for c in q) for q in m.f]; o += len(m.v); W += [WEIGHT.get(m.mat, .8) * m.w] * len(m.f)
    me = bpy.data.meshes.new('atlas'); me.from_pydata(np.vstack(V).tolist(), [], F); ob = bpy.data.objects.new('atlas', me); bpy.context.scene.collection.objects.link(ob)
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob; me.uv_layers.new(name='UVMap')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0., area_weight=.6, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    n = len(me.loops); uv = np.zeros(n * 2); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2); w = np.array(W); uv *= w[:, None, None]
    # slivers such as the side of a chainring tooth are not worth a texel border: they use the flat patch
    P = np.vstack(V)[np.array(F)]; ar = np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1) / 2; isl = islands(F, uv); size = np.bincount(isl, ar, len(F))[isl]; tiny = size < 1.6e-5
    print('islands', len(np.unique(isl)), 'tiny', len(np.unique(isl[tiny])), flush=True)
    uv[tiny] = 0; me.uv_layers[0].data.foreach_set('uv', uv.ravel())
    for p in me.polygons: p.hide = bool(tiny[p.index]); p.select = not p.hide
    for e_ in me.edges: e_.hide = False
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True, margin_method='FRACTION', margin=3.5 / SIZE, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT'); me.uv_layers[0].data.foreach_get('uv', uv_ := np.zeros(n * 2)); uv = uv_.reshape(-1, 3, 2)
    uv = .010 + uv * .987                 # keep the lower left corner free for the neutral patch
    uv[tiny] = NEUTRAL
    for i, s, c in ob_faces: parts[i][1].uv = [[tuple(p) for p in q] for q in uv[s:s + c]]
    for k, s in strips.items():
        p0, pu, pv = uv[s, 0], uv[s, 1], uv[s + 1, 2]
        for _, m in parts:
            if m.mat == k: m.uv = [[tuple(p0 + (pu - p0) * a + (pv - p0) * b) for a, b in q] for q in strip_uv(m, k)]
    bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    P = np.vstack(V)[np.array(F)]; a3 = np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1).sum() / 2; e1, e2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]; a2 = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum() / 2
    print(f'atlas: fill {a2:.2f}, surface {a3:.3f} m2, {SIZE * math.sqrt(a2 / a3) / 1000:.2f} px/mm', flush=True)


def raster(parts, wm, size=SIZE):
    """World position, normal, part index per texel (index -1 outside), dilated a few texels."""
    pos = np.zeros((size, size, 3), np.float32); nor = np.zeros((size, size, 3), np.float32); idx = np.full((size, size), -1, np.int32)
    for i, (node, m) in enumerate(parts):
        if not in_atlas(m): continue
        A = wm[node]; V = m.v @ A[:3, :3].T + A[:3, 3]; F = np.array(m.f); N = corner_normals(m) @ A[:3, :3].T; UV = np.array(m.uv) * size - .5
        for t in range(len(F)):
            q = UV[t]; lo = np.maximum(np.floor(q.min(0) - 1), 0).astype(int); hi = np.minimum(np.ceil(q.max(0) + 1), size - 1).astype(int)
            x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1)); e1, e2 = q[1] - q[0], q[2] - q[0]; d = e1[0] * e2[1] - e1[1] * e2[0]
            if abs(d) < 1e-9: continue
            px, py = x - q[0, 0], y - q[0, 1]; b = (px * e2[1] - py * e2[0]) / d; c = (e1[0] * py - e1[1] * px) / d; a = 1 - b - c
            mrg = 1.0 / math.sqrt(abs(d)); k = (a > -mrg) & (b > -mrg) & (c > -mrg)
            ins = (a >= 0) & (b >= 0) & (c >= 0); k &= ins | (idx[y, x] < 0)
            B = np.clip(np.stack([a[k], b[k], c[k]], 1), 0, 1); B /= B.sum(1)[:, None]
            pos[y[k], x[k]] = B @ V[F[t]]; nor[y[k], x[k]] = B @ N[t]; idx[y[k], x[k]] = i
    return pos, nor / np.maximum(np.linalg.norm(nor, axis=2), 1e-6)[..., None], idx


def dilate(img, mask, it=6):
    """Grow covered texels outwards. img [H,W,C]."""
    img = img.copy(); mask = mask.copy()
    for _ in range(it):
        acc = np.zeros_like(img); cnt = np.zeros(mask.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            m = np.roll(mask, (dy, dx), (0, 1)); acc += np.roll(img, (dy, dx), (0, 1)) * m[..., None]; cnt += m
        n = ~mask & (cnt > 0); img[n] = acc[n] / cnt[n][:, None]; mask |= n
    return img


def bake_ao(parts, wm, samples=96):
    """Cycles AO in three passes so that spinning parts never carry the shadow of something that stands still."""
    from build import C
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'METAL'; p.get_devices()
    for d in p.devices: d.use = d.type == 'METAL'
    sc.cycles.device = 'GPU'; sc.cycles.samples = samples; sc.cycles.use_denoising = False
    if not sc.world: sc.world = bpy.data.worlds.new('w')
    sc.world.light_settings.distance = .22
    img = bpy.data.images.new('ao', SIZE, SIZE, float_buffer=True, alpha=False); img.colorspace_settings.name = 'Non-Color'
    mt = bpy.data.materials.new('ao'); mt.use_nodes = True; t = mt.node_tree.nodes.new('ShaderNodeTexImage'); t.image = img; mt.node_tree.nodes.active = t
    grp = lambda k: 'crank' if k in ('crank', 'pedal_l', 'pedal_r') else k if k.startswith('wheel') else 'static'
    obs = {}
    for g in ('static', 'wheel_front', 'wheel_rear', 'crank'):
        for at in (True, False):
            V, F, U, o = [], [], [], 0
            for k, m in parts:
                if grp(k) != g or in_atlas(m) != at: continue
                A = wm[k]; V.append((m.v @ A[:3, :3].T + A[:3, 3]) @ C.T); F += [tuple(c + o for c in q) for q in m.f]; o += len(m.v)
                if at: U += [p for q in m.uv for p in q]
            if not V: continue
            me = bpy.data.meshes.new(g); me.from_pydata(np.vstack(V).tolist(), [], F); me.materials.append(mt)
            if at: me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.array(U).ravel())
            me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.set_sharp_from_angle(angle=math.radians(40))
            ob = bpy.data.objects.new(g + str(at), me); sc.collection.objects.link(ob); obs[g, at] = ob
    sees = {'static': ('static', 'wheel_front', 'wheel_rear'), 'wheel_front': ('wheel_front',), 'wheel_rear': ('wheel_rear',), 'crank': ('crank',)}
    first = True
    for g in sees:
        for (h, at), ob in obs.items(): ob.hide_render = h not in sees[g]
        bpy.ops.object.select_all(action='DESELECT'); ob = obs[g, True]; ob.select_set(True); bpy.context.view_layer.objects.active = ob
        bpy.ops.object.bake(type='AO', margin=0, use_clear=first); first = False
    a = np.zeros(SIZE * SIZE * 4, np.float32); img.pixels.foreach_get(a)
    for ob in obs.values(): bpy.data.objects.remove(ob)
    return a.reshape(SIZE, SIZE, 4)[..., 0]


# ---------------------------------------------------------------- painting
def noise(P, f, seed=0):
    """Value noise in 0..1 at points P * f."""
    q = P * f + seed * 17.13; i = np.floor(q).astype(np.int64); t = (q - i).astype(np.float32); t = t * t * (3 - 2 * t); r = np.zeros(len(P), np.float32)
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                h = (i[:, 0] + a) * 374761393 + (i[:, 1] + b) * 668265263 + (i[:, 2] + c) * 2147483647 + seed * 9176; h = (h ^ (h >> 13)) * 1274126177; h = (h ^ (h >> 16)) & 0xffff
                w = (t[:, 0] if a else 1 - t[:, 0]) * (t[:, 1] if b else 1 - t[:, 1]) * (t[:, 2] if c else 1 - t[:, 2]); r += w * (h / 65535.).astype(np.float32)
    return r


def fbm(P, f, o=4, seed=0):
    r = 0; a = .5; s = 0
    for k in range(o): r = r + a * noise(P, f * 2.03 ** k, seed + k); s += a; a *= .5
    return r / s


sst = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
