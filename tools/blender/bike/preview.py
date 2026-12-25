"""Preview materials, lighting and cameras."""
import math, os
import bpy, numpy as np
from mathutils import Vector

PBR = {  # base colour (linear), roughness, metalness
    'paint': ((.52, .050, .012), .34, 0.), 'carbon': ((.018, .018, .020), .38, 0.), 'metal_dark': ((.028, .029, .032), .42, .85),
    'metal_light': ((.56, .57, .59), .30, 1.), 'stanchion': ((.60, .36, .11), .16, 1.), 'rubber': ((.022, .021, .020), .82, 0.),
    'rim': ((.022, .022, .024), .45, .3), 'disc': ((.50, .50, .51), .32, 1.), 'plastic': ((.020, .020, .021), .62, 0.),
    'grip': ((.022, .022, .023), .80, 0.), 'saddle': ((.016, .016, .017), .55, 0.), 'cable': ((.012, .012, .012), .45, 0.),
    'chain': ((.36, .35, .34), .36, 1.), 'plate': ((.80, .80, .78), .45, 0.)}
ALIAS = {'paint_coil': 'paint'}


def plain_materials():
    r = {}
    for k, (c, ro, me) in PBR.items():
        m = bpy.data.materials.new(k); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = ro; b.inputs['Metallic'].default_value = me; m.diffuse_color = (*c, 1); m.use_backface_culling = True; r[k] = m
    for k, v in ALIAS.items(): r[k] = r[v]
    return r


PRIMARY, SECOND, ACCENT = (.50, .042, .010), (.012, .013, .015), (.78, .76, .70)
DUST = (.30, .215, .135)


def textured_materials(d):
    """The same mixing the game does: mask picks the paint, dust and wear come from bike_surface."""
    r = plain_materials()
    def img(nt, f, cs='Non-Color', uv=None):
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(os.path.join(d, f), check_existing=True); n.image.colorspace_settings.name = cs; return n
    def mix(nt, a, b, f, mode='MIX'):
        n = nt.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = mode; L = nt.links
        for s, v in ((6, a), (7, b)):
            if isinstance(v, tuple): n.inputs[s].default_value = (*v, 1)
            else: L.new(v, n.inputs[s])
        if isinstance(f, float): n.inputs[0].default_value = f
        else: L.new(f, n.inputs[0])
        return n.outputs[2]
    def mth(nt, op, a, b):
        n = nt.nodes.new('ShaderNodeMath'); n.operation = op
        for i, v in enumerate((a, b)):
            if isinstance(v, float): n.inputs[i].default_value = v
            else: nt.links.new(v, n.inputs[i])
        return n.outputs[0]
    for k, m in list(r.items()):
        if k in ALIAS: continue
        nt = m.node_tree; b = nt.nodes['Principled BSDF']; c, ro, me = PBR[k]; sep = nt.nodes.new('ShaderNodeSeparateColor')
        if k == 'plate': continue
        if k == 'chain':
            t = img(nt, 'bike_chain.png', 'sRGB'); nt.links.new(mix(nt, c, t.outputs[0], 1., 'MULTIPLY'), b.inputs['Base Color']); nt.links.new(t.outputs[1], b.inputs['Alpha']); continue
        s = img(nt, 'tyre_surface.png' if k == 'rubber' else 'bike_surface.webp'); nt.links.new(s.outputs[0], sep.inputs[0]); col = c
        if k == 'rubber':
            t = img(nt, 'tyre_normal.png'); nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(t.outputs[0], nm.inputs['Color']); nt.links.new(nm.outputs[0], b.inputs['Normal'])
        if k in ('paint', 'rim'):
            q = nt.nodes.new('ShaderNodeSeparateColor'); t = img(nt, 'bike_mask.png'); nt.links.new(t.outputs[0], q.inputs[0])
            col = mix(nt, mix(nt, mix(nt, c, PRIMARY, q.outputs[0]), SECOND, q.outputs[1]), ACCENT, q.outputs[2])
        dust = mth(nt, 'MULTIPLY', sep.outputs[1], .85); col = mix(nt, col, DUST, dust); ao = mth(nt, 'ADD', mth(nt, 'MULTIPLY', sep.outputs[0], .75), .25)
        cc = nt.nodes.new('ShaderNodeCombineColor'); [nt.links.new(ao, cc.inputs[i]) for i in range(3)]
        nt.links.new(mix(nt, col, cc.outputs[0], 1., 'MULTIPLY'), b.inputs['Base Color'])
        nt.links.new(mth(nt, 'ADD', mth(nt, 'MULTIPLY', dust, .92 - ro), ro), b.inputs['Roughness']); nt.links.new(mth(nt, 'MULTIPLY', mth(nt, 'SUBTRACT', 1., dust), float(me)), b.inputs['Metallic'])
    return r


def g(x, y, z): return Vector((x, -z, y))  # glTF point -> Blender


VIEWS = {  # eye, target, lens (glTF axes: +X is the rider's left)
    'chase': ((-1.05, 1.45, -2.65), (0, .62, .05), 50), 'rear': ((0, 1.35, -2.9), (0, .6, 0), 50), 'side': ((-3.6, .70, 0), (0, .53, 0), 66), 'side_l': ((3.6, .70, 0), (0, .53, 0), 66),
    'front34': ((-1.55, 1.15, 2.35), (0, .58, .05), 50), 'front_l': ((1.55, 1.15, 2.35), (0, .58, .05), 50),
    'linkage': ((-.75, .85, -.62), (0, .60, -.14), 50), 'linkage_l': ((.75, .85, -.62), (0, .60, -.14), 50), 'fork': ((-.80, .95, 1.10), (0, .70, .38), 50), 'fork_l': ((.85, .75, 1.20), (0, .50, .55), 50),
    'drive': ((-.95, .42, -.60), (0, .37, -.36), 50), 'cassette': ((-.52, .42, -.98), (-.04, .34, -.58), 50), 'cockpit': ((-.35, 1.42, -.45), (0, 1.0, .30), 45), 'cockpit_f': ((-.45, 1.25, 1.05), (0, .98, .30), 50),
    'headtube': ((-.62, .95, -.12), (0, .87, .22), 50), 'wheel': ((.55, .60, 1.35), (0, .37, .63), 50), 'tyre': ((-.30, .75, -1.15), (0, .55, -.80), 60), 'saddle': ((-.55, 1.15, -.75), (0, .8, -.25), 55),
    'top': ((0, 3.2, 0), (0, 0, .001), 60), 'pedal': ((-.55, .62, -.55), (-.13, .345, -.30), 60), 'brake_r': ((.55, .72, -.95), (.05, .43, -.58), 55), 'under': ((-.8, .12, .25), (0, .5, -.05), 45)}


def render(out, views, tag='', res=1000, samples=48, world='forest', ground=True, strength=1.0):
    sc = bpy.context.scene; os.makedirs(out, exist_ok=True)
    sc.render.engine = 'CYCLES'; p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'METAL'; p.get_devices()
    for d in p.devices: d.use = d.type == 'METAL'
    sc.cycles.device = 'GPU'; sc.cycles.samples = samples; sc.cycles.use_denoising = True; sc.cycles.max_bounces = 5
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; nt = w.node_tree
    e = nt.nodes.new('ShaderNodeTexEnvironment'); e.image = bpy.data.images.load(os.path.join(bpy.utils.resource_path('LOCAL'), 'datafiles/studiolights/world', world + '.exr'))
    bg = nt.nodes['Background']; bg.inputs[1].default_value = strength; nt.links.new(e.outputs[0], bg.inputs[0])
    b2 = nt.nodes.new('ShaderNodeBackground'); b2.inputs[0].default_value = (.30, .33, .36, 1); lp = nt.nodes.new('ShaderNodeLightPath'); mx = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(lp.outputs['Is Camera Ray'], mx.inputs[0]); nt.links.new(bg.outputs[0], mx.inputs[1]); nt.links.new(b2.outputs[0], mx.inputs[2]); nt.links.new(mx.outputs[0], nt.nodes['World Output'].inputs[0])
    s = bpy.data.lights.new('sun', 'SUN'); s.energy = 3.2; s.angle = .02; so = bpy.data.objects.new('sun', s); so.rotation_euler = (math.radians(42), math.radians(-28), math.radians(20)); sc.collection.objects.link(so)
    if ground:
        me = bpy.data.meshes.new('ground'); me.from_pydata([(-6, -6, 0), (6, -6, 0), (6, 6, 0), (-6, 6, 0)], [], [(0, 1, 2, 3)]); o = bpy.data.objects.new('ground', me); sc.collection.objects.link(o)
        m = bpy.data.materials.new('ground'); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (.17, .14, .11, 1); b.inputs['Roughness'].default_value = .95; me.materials.append(m)
    cam = bpy.data.cameras.new('cam'); co = bpy.data.objects.new('cam', cam); sc.collection.objects.link(co); sc.camera = co; cam.clip_start = .02
    sc.render.resolution_x = res; sc.render.resolution_y = int(res * .72); sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
    for v in views:
        eye, tgt, lens = VIEWS[v]; co.location = g(*eye); co.rotation_euler = (g(*tgt) - g(*eye)).to_track_quat('-Z', 'Y').to_euler(); cam.lens = lens
        sc.render.filepath = os.path.join(out, f'{tag}{v}.jpg'); sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 90
        bpy.ops.render.render(write_still=True)
