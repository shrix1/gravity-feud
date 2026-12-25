"""Step 2b (Blender): photograph Poly Haven undergrowth models (grass, shrubs, flowers) and a litter patch from the
front or from above. Same .npy layout as bake_boughs.py.  run: Blender -b -t 4 -P bake_models.py -- [cell ...]"""
import bpy, sys, os, json, math, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from mathutils import Matrix
from paths import WORK, SRC
ONLY = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; r = np.random.default_rng(4)
CACHE = {}; MATS = {}


def load(asset):
    if asset in CACHE: return CACHE[asset]
    old = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=glob.glob(f'{SRC}/{asset}/*.gltf')[0]); new = [o for o in bpy.data.objects if o not in old]
    d = {}
    for o in new:
        if o.type == 'MESH':
            m = o.matrix_world.copy(); m.translation = (0, 0, 0); o.data.transform(m); d[o.name.split('.')[0]] = o.data
        sc.collection.objects.unlink(o)
    CACHE[asset] = d; return d


def img(p, cs='Non-Color'):
    for i in bpy.data.images:
        if i.get('src') == p: return i
    im = bpy.data.images.load(p); im.colorspace_settings.name = cs; im['src'] = p; return im


def material(asset, mode, tint=(1, 1, 1)):
    k = (asset, mode, tint)
    if k in MATS: return MATS[k]
    T = lambda *n: next(f for q in n for f in glob.glob(f'{SRC}/{asset}/textures/*{q}*'))
    m = bpy.data.materials.new(str(k)); m.use_nodes = True; N = m.node_tree.nodes; K = m.node_tree.links; N.clear(); o = N.new('ShaderNodeOutputMaterial')
    tex = lambda p: (lambda t: (setattr(t, 'image', img(p)), t)[1])(N.new('ShaderNodeTexImage'))
    em = N.new('ShaderNodeEmission'); sh = em.outputs[0]
    if mode == 'albedo':
        mx = N.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1; K.new(tex(T('_diff_')).outputs[0], mx.inputs[6]); mx.inputs[7].default_value = (*tint, 1); K.new(mx.outputs[2], em.inputs[0])
    elif mode == 'normal':
        nm = N.new('ShaderNodeNormalMap'); K.new(tex(T('_nor_gl_')).outputs[0], nm.inputs['Color']); va = N.new('ShaderNodeVectorMath'); va.operation = 'MULTIPLY_ADD'; va.inputs[1].default_value = (.5,) * 3; va.inputs[2].default_value = (.5,) * 3; K.new(nm.outputs[0], va.inputs[0]); K.new(va.outputs[0], em.inputs[0])
    else:
        df = N.new('ShaderNodeBsdfDiffuse'); df.inputs[0].default_value = (.35,) * 3 + (1,); tr = N.new('ShaderNodeBsdfTranslucent'); tr.inputs[0].default_value = (.35,) * 3 + (1,); ms = N.new('ShaderNodeMixShader'); ms.inputs[0].default_value = .35; K.new(df.outputs[0], ms.inputs[1]); K.new(tr.outputs[0], ms.inputs[2]); sh = ms.outputs[0]
    t = N.new('ShaderNodeBsdfTransparent'); mm = N.new('ShaderNodeMixShader'); K.new(tex(T('_alpha_', '_opacity_')).outputs[0], mm.inputs[0]); K.new(t.outputs[0], mm.inputs[1]); K.new(sh, mm.inputs[2]); K.new(mm.outputs[0], o.inputs[0]); MATS[k] = m; return m


def scatter(asset, names, n, R, s, tilt=.15, zs=0):
    out = []
    for i in range(n):
        a = r.uniform(0, 6.28); q = R * math.sqrt(r.random()); out.append((asset, names[i % len(names)], (q * math.cos(a), q * math.sin(a), 0), r.uniform(0, 6.28), s * r.uniform(.75, 1.25)))
    return out


G1 = lambda s: f'grass_medium_01_{s}_LOD0'
SOR = [f'shrub_sorrel_01_{c}' for c in 'abcdefabcdef'] + ['shrub_sorrel_01_k']
CELLS = {
    'grass0': ([('grass_medium_01', G1('tall_a'), (-.05, 0, 0), .3, 1.25), ('grass_medium_01', G1('tall_b'), (.06, .02, 0), 2., 1.3), ('grass_medium_01', G1('mid_b'), (0, 0, 0), 1., 1.3), ('grass_medium_01', G1('tall_c'), (.0, .03, 0), 4., 1.4)], 'front', .00085),
    'grass1': ([('grass_medium_02', 'grass_medium_02_e', (0, 0, 0), .9, 1.05), ('grass_medium_01', G1('mid_a'), (.02, 0, 0), 2., 1.3), ('grass_medium_01', G1('tall_b'), (-.03, 0, 0), 1., 1.3), ('grass_medium_02', 'grass_medium_02_d', (.03, 0, 0), 3., 1.1), ('grass_medium_01', G1('mid_b'), (-.05, 0, 0), 4., 1.3)], 'front', .00085),
    'grass2': ([('grass_medium_01', G1('large_a'), (0, 0, 0), 0., 1.25), ('grass_medium_01', G1('mid_b'), (.05, 0, 0), 2., 1.3), ('grass_medium_01', G1('mid_a'), (-.06, 0, 0), 3., 1.2)], 'front', .00085),
    'shrub0': ([('shrub_02', 'shrub_02_a', (0, 0, 0), .5, .85), ('shrub_02', 'shrub_02_b', (.05, .1, 0), 2.2, .95), ('shrub_02', 'shrub_02_d', (-.05, -.1, 0), 4.2, .9), ('shrub_02', 'shrub_02_b', (0, 0, 0), 4.9, .8)], 'front', .0024),
    'shrub1': ([('shrub_02', 'shrub_02_d', (0, 0, 0), 1.2, .95), ('shrub_02', 'shrub_02_a', (0, .1, 0), 3.6, .7), ('shrub_02', 'shrub_02_b', (0, -.1, 0), .4, .9), ('shrub_02', 'shrub_02_d', (.05, 0, 0), 3.9, .8)], 'front', .0022),
    'peri0': ([('periwinkle_plant', 'periwinkle_plant_02_LOD0', (0, 0, 0), .4, 1.)], 'front', .0010), 'peri1': ([('periwinkle_plant', 'periwinkle_plant_01_LOD0', (0, 0, 0), 1.2, 1.)], 'front', .0010),
    'sorrel_top': (scatter('shrub_sorrel_01', SOR, 64, .15, 2.1), 'top', .0009), 'sorrel_side': (scatter('shrub_sorrel_01', SOR, 40, .13, 2.1), 'front', .0009),
    # later mountains
    'dand0': ([('dandelion_01', 'dandelion_01_a_LOD0', (0, 0, 0), .4, 1.)], 'front', .0009), 'dand_top': ([('dandelion_01', 'dandelion_01_a_LOD0', (0, 0, 0), .4, 1.)], 'top', .0009), 'ursi0': ([('flower_ursinia', 'flower_ursinia_a_LOD0', (0, 0, 0), .4, 1.)], 'front', .0010), 'ursi_top': ([('flower_ursinia', 'flower_ursinia_a_LOD0', (0, 0, 0), .4, 1.)], 'top', .0010),
    'sear0': ([('searsia_burchellii', 'searsia_burchellii_medium_LOD0', (0, 0, 0), .3, 1.)], 'front', .0046), 'sear1': ([('searsia_burchellii', 'searsia_burchellii_small_LOD0', (0, 0, 0), 1.5, 1.)], 'front', .0036),
    'dry0': ([('grass_medium_02', 'grass_medium_02_e', (0, 0, 0), 2.4, 1.1), ('grass_medium_02', 'grass_medium_02_d', (.05, 0, 0), .4, 1.1)], 'front', .0009), 'shr3': ([('shrub_03', 'shrub_03_a', (0, 0, 0), .4, 1.), ('shrub_03', 'shrub_03_b', (.12, .03, 0), 1.4, 1.)], 'front', .0010),
}
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.transparent_max_bounces = 48; sc.cycles.max_bounces = 3; sc.render.film_transparent = True; sc.view_settings.view_transform = 'Raw'; sc.cycles.use_denoising = False; sc.cycles.pixel_filter_type = 'BOX'
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_depth = '32'; sc.render.image_settings.color_mode = 'RGBA'
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
jp = f'{WORK}/under_cells.json'; info = json.load(open(jp)) if os.path.exists(jp) else {}
for name, (parts, view, mpp) in CELLS.items():
    if ONLY and name not in ONLY: continue
    obs = []; lo, hi = np.full(3, 9.), np.full(3, -9.)
    for asset, ob, pos, yaw, s in parts:
        me = load(asset)[ob].copy(); me.transform(Matrix.Translation(pos) @ Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Scale(s, 4)); o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); obs.append((o, asset))
        v = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', v); v = v.reshape(-1, 3); lo = np.minimum(lo, v.min(0)); hi = np.maximum(hi, v.max(0))
    if view == 'front': lo[2] = max(lo[2], -.004)
    lo -= .008; hi += .008; ax, ay = (0, 1) if view == 'top' else (0, 2); w, h = hi[ax] - lo[ax], hi[ay] - lo[ay]; cx, cy = (hi[ax] + lo[ax]) / 2, (hi[ay] + lo[ay]) / 2
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.type = 'ORTHO'
    if view == 'top': cam.location = (cx, cy, 10)
    else: cam.location = (cx, -10, cy); cam.rotation_euler = (math.pi / 2, 0, 0)
    px = mpp / 2; W, H = int(math.ceil(w / px)), int(math.ceil(h / px)); sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = W, H, 100; cam.data.ortho_scale = max(W, H) * px; P = {}
    for mode, spp in (('albedo', 24), ('normal', 16), ('ao', 32)):
        for o, asset in obs: o.data.materials.clear(); o.data.materials.append(material(asset, mode))
        sc.cycles.samples = spp; sc.render.filepath = f'{WORK}/tmp_under.exr'; bpy.ops.render.render(write_still=True); im = bpy.data.images.load(sc.render.filepath); im.colorspace_settings.name = 'Non-Color'; a = np.empty(W * H * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im); P[mode] = a.reshape(H, W, 4)[::-1]
    al = P['albedo'][..., 3]; q = np.maximum(al, 1e-4)[..., None]; alb = P['albedo'][..., :3] / q; n = P['normal'][..., :3] / np.maximum(P['normal'][..., 3:], 1e-4) * 2 - 1; ao = P['ao'][..., :3].mean(-1) / np.maximum(P['ao'][..., 3], 1e-4) / .35
    if view != 'top': n = np.stack([n[..., 0], n[..., 2], -n[..., 1]], -1)
    n = np.where(n[..., 2:] < 0, -n, n); n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-5)
    np.save(f'{WORK}/under_{name}.npy', np.dstack([alb, al, n, np.clip(ao, 0, 2)]).astype(np.float32)); info[name] = dict(view=view, mpp=mpp, px=px, W=W, H=H, x0=float(cx - W * px / 2), y0=float(cy - H * px / 2)); json.dump(info, open(jp, 'w'), indent=1)
    print('CELL', name, W, H, 'cov %.3f' % (al > .4).mean(), flush=True)
    for o, _ in obs: bpy.data.objects.remove(o)
    bpy.data.objects.remove(cam)
