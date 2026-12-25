"""Step 5a (Blender): decimate photoscanned logs / stumps into three levels that keep the scan's UVs and take their
normals from the full mesh. Dumps work/scan_<id>.npz (glTF axes).  run: Blender -b -t 4 -P scan_lods.py -- [id ...]"""
import bpy, sys, os, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from mathutils.kdtree import KDTree
from paths import WORK, SRC
IDS = {'stump_1': ('tree_stump_01', (2450, 690, 150)), 'stump_2': ('tree_stump_02', (2450, 690, 150)), 'log_1': ('dead_tree_trunk', (2300, 640, 140)), 'log_2': ('dead_tree_trunk_02', (2450, 690, 150)),
       'quiver_1': ('quiver_tree_02', (5800, 1500, 340))}


def dump(me):
    me.calc_loop_triangles(); nt = len(me.loop_triangles); L = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get('loops', L); V = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', V)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3); uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    nl = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get('vector', nl); return co[V[L]], uv[L], nl.reshape(-1, 3)[L]


for i in sys.argv[sys.argv.index('--') + 1:] or IDS:
    a, targets = IDS[i]; bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=glob.glob(f'{SRC}/{a}/*.gltf')[0]); ob = next(o for o in bpy.data.objects if o.type == 'MESH')
    me = ob.data; me.transform(ob.matrix_world); ob.matrix_world.identity(); bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.object.mode_set(mode='OBJECT')
    P, U, N = dump(me); y = lambda v: np.stack([v[:, 0], v[:, 2], -v[:, 1]], -1); D = {'hp': y(P), 'hu': U, 'hn': y(N)}
    kd = KDTree(len(me.vertices)); vn = np.empty(len(me.vertices) * 3, np.float32); me.vertex_normals.foreach_get('vector', vn); vn = vn.reshape(-1, 3); [kd.insert(v.co, k) for k, v in enumerate(me.vertices)]; kd.balance(); n0 = len(me.loop_triangles)
    for l, t in enumerate(targets):
        o = ob.copy(); o.data = me.copy(); bpy.context.scene.collection.objects.link(o); m = o.modifiers.new('d', 'DECIMATE'); m.ratio = t / n0; m.use_collapse_triangulate = True; dg = bpy.context.evaluated_depsgraph_get(); e = o.evaluated_get(dg).to_mesh()
        p, u, _ = dump(e); n = np.array([vn[[k for _, k, _ in kd.find_n(q, 6)]].mean(0) for q in p]); D[f'p{l}'], D[f'u{l}'], D[f'n{l}'] = y(p), u, y(n); print('SCAN', i, 'LOD', l, len(p) // 3, flush=True); bpy.data.objects.remove(o)
    np.savez(f'{WORK}/scan_{i}.npz', **D)
