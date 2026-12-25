"""Orchestrator. Usage: Blender -b -t 4 -P build.py -- <stage> [args]
  preview <out_dir> <view,view..> [only=mod,mod]   quick render with plain materials
"""
import sys, os, math, importlib, time, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, numpy as np
from mathutils import Matrix
import dims
from dims import *
import geo
from part_drive import CHAIN_LOW_P, CHAIN_LOW_A

C = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0.]])  # glTF -> Blender
MODS = ['part_frame', 'part_fork', 'part_cockpit', 'part_wheels', 'part_drive', 'part_saddle']


PEDAL_X = .1500


def nodes():
    """name -> (parent, position in parent, rotation about X in parent). glTF axes."""
    s = STEER_S; r = -(math.pi / 2 - HEAD); d = SHOCK_EYE - R2_REST
    f = lambda p: tuple(np.array([p[0], p[1] - s, p[2]]))
    return {
        'bike': (None, (0, 0, 0), 0),
        'frame': ('bike', (0, 0, 0), 0),
        'rocker': ('frame', ROCK, 0),
        'shock': ('frame', SHOCK_EYE, math.atan2(-d[1], d[2])),
        'shock_shaft': ('shock', (0, 0, 0), 0),
        'shock_coil': ('shock', (0, 0, -.0640), 0),
        'swingarm': ('bike', PIVOT, 0),
        'link': ('swingarm', T_REST - PIVOT, 0),
        'wheel_rear': ('swingarm', AXLE_R - PIVOT, 0),
        'caliper_rear': ('swingarm', AXLE_R - PIVOT, 0),
        'steer': ('bike', STEER_POS, r),
        'fork_upper': ('steer', (0, 0, 0), 0),
        'fork_lower': ('steer', (0, 0, 0), 0),
        'wheel_front': ('fork_lower', f((0, 0, FORK_OFFSET)), 0),
        'caliper_front': ('fork_lower', f((0, 0, FORK_OFFSET)), 0),
        'chain_lower': ('swingarm', CHAIN_LOW_P - PIVOT, CHAIN_LOW_A),
        'crank': ('bike', BB, 0),
        'pedal_l': ('crank', (PEDAL_X, 0, CRANK), 0),
        'pedal_r': ('crank', (-PEDAL_X, 0, -CRANK), 0),
    }


def Rx(a): c, s = math.cos(a), math.sin(a); return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def world_of(nd):
    out = {}
    def w(k):
        if k in out: return out[k]
        p, t, r = nd[k]; L = np.eye(4); L[:3, :3] = Rx(r); L[:3, 3] = t
        out[k] = L if p is None else w(p) @ L; return out[k]
    for k in nd: w(k)
    return out


def collect(only=None):
    """All parts in node-local space: list of (node, M)."""
    nd = nodes(); wm = world_of(nd); res = []
    F2W = np.eye(4); F2W[:3, :3] = np.stack([[1, 0, 0], AX_UP, AX_FW], 1); F2W[:3, 3] = AX_P0
    for m in MODS:
        if only and m not in only: continue
        if not os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), m + '.py')): continue
        t = time.time()
        for node, space, part in importlib.import_module(m).build():
            if space != 'node':
                A = np.linalg.inv(wm[node]) @ (F2W if space == 'fork' else np.eye(4)); part = part.xf(A[:3, :3], A[:3, 3])
            res.append((node, part))
        print(f'{m}: {time.time() - t:.1f}s', flush=True)
    return res


def b2(M4):
    K = np.eye(4); K[:3, :3] = C; return Matrix((K @ M4 @ K.T).tolist())


def to_mesh(m, name):
    me = bpy.data.meshes.new(name); me.from_pydata((m.v @ C.T).tolist(), [], m.f); me.update()
    if m.uv is not None:
        l = me.uv_layers.new(name='UVMap'); l.data.foreach_set('uv', np.array([c for q in m.uv for c in q], float).ravel())
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    if m.n is not None: me.normals_split_custom_set_from_vertices((m.n @ C.T).tolist())
    else: me.set_sharp_from_angle(angle=math.radians(m.angle))
    return me


def scene(parts, mats):
    """Create the node tree and one object per part."""
    nd = nodes(); obs = {}; col = bpy.context.scene.collection
    for k, (p, t, r) in nd.items():
        o = bpy.data.objects.new(k, None); col.objects.link(o); obs[k] = o; o.empty_display_size = .03
        if p: o.parent = obs[p]
        L = np.eye(4); L[:3, :3] = Rx(r); L[:3, 3] = t; o.matrix_local = b2(L)
    out = []
    for i, (node, m) in enumerate(parts):
        me = to_mesh(m, f'{node}__{i}_{m.name or m.mat}'); me.materials.append(mats[m.mat])
        o = bpy.data.objects.new(me.name, me); col.objects.link(o); o.parent = obs[node]; out.append(o)
    bpy.context.view_layer.update(); return obs, out


def report(parts):
    from collections import Counter
    n, mt = Counter(), Counter()
    for k, m in parts: n[k] += m.tris(); mt[m.mat] += m.tris()
    d = Counter()
    for k, m in parts: d[f'{k}/{m.name or m.mat}'] += m.tris()
    print('PARTS', ' '.join(f'{k}:{v}' for k, v in d.most_common(60)))
    print('TRIS', sum(n.values()), dict(n)); print('MATS', dict(mt))


def check_winding(parts):
    for k, m in parts:
        vol = 0.
        for q in m.f:
            a = m.v[q[0]]
            for i in range(1, len(q) - 1): vol += a @ np.cross(m.v[q[i]], m.v[q[i + 1]])
        c = m.v.mean(0); V = 0.
        for q in m.f:
            a = m.v[q[0]] - c
            for i in range(1, len(q) - 1): V += a @ np.cross(m.v[q[i]] - c, m.v[q[i + 1]] - c)
        if V < 0: print('  FLIPPED?', k, m.name, m.mat, m.tris())


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if a[0] == 'preview':
        import preview
        only = [x[5:].split(',') for x in a if x.startswith('only=')]
        parts = collect(only[0] if only else None); report(parts); check_winding(parts)
        obs, _ = scene(parts, preview.plain_materials()); preview.render(a[1], a[2].split(','), tag=a[3] if len(a) > 3 and '=' not in a[3] else '')
    if a[0] == 'textures':      # textures <out_dir>: unwrap, bake, paint; keeps the state for the later stages
        import textures
        textures.run(a[1], paint_only='paint_only' in a)
    if a[0] == 'export':        # export <work_dir>: raw parts for assemble.mjs
        import export
        export.run(a[1])
    if a[0] == 'shot':          # shot <tex_dir> <out_dir> <views>: textured preview of the baked state
        import textures, preview
        parts = textures.load(); scene(parts, preview.textured_materials(a[1])); preview.render(a[2], a[3].split(','))
