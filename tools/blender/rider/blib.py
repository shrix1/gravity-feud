"""Blender-side helpers: mesh creation, preview lighting, rendering."""
import math
import os
import sys
import bpy
import numpy as np
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_obj(name, v, f, mat=None, uv=None, smooth=True):
    """v in game space. f: (n,3)/(n,4) or list of index lists; uv: per-loop (n_loops,2)."""
    me = bpy.data.meshes.new(name)
    if isinstance(f, np.ndarray):
        f = [list(dict.fromkeys(q)) for q in f.tolist()]
    me.from_pydata(L.g2b(v).tolist(), [], f)
    if uv is not None:
        lay = me.uv_layers.new(name="UVMap")
        lay.data.foreach_set("uv", np.asarray(uv, np.float32).ravel())
    if smooth:
        me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if mat is not None:
        me.materials.append(mat)
    return ob


def get_mesh(ob, evaluated=False):
    """Returns game-space verts, list of polys (triangulated array if possible)."""
    me = ob.data
    if evaluated:
        me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    v = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", v)
    v = v.reshape(-1, 3).astype(float)
    mw = np.array(ob.matrix_world)
    v = v @ mw[:3, :3].T + mw[:3, 3]
    me.calc_loop_triangles()
    t = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", t)
    return L.b2g(v), t.reshape(-1, 3)


def flat_mat(name, col, rough=0.7, metal=0.0, **kw):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    for k, x in kw.items():
        b.inputs[k].default_value = x
    return m


def setup_render(res=(1000, 1000), engine="BLENDER_EEVEE", samples=32, ground=True, sun=3.2, sky=0.75):
    sc = bpy.context.scene
    sc.render.engine = engine
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"
    if engine == "CYCLES":
        sc.cycles.samples = samples
        sc.cycles.use_denoising = True
        sc.cycles.device = "CPU"
    else:
        sc.eevee.taa_render_samples = samples
        try:
            sc.eevee.use_raytracing = True
        except Exception:
            pass
    w = bpy.data.worlds.new("W")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes["Background"]
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.42
    ramp.color_ramp.elements[0].color = (0.10, 0.085, 0.06, 1)
    e = ramp.color_ramp.elements.new(0.5)
    e.color = (0.62, 0.68, 0.72, 1)
    ramp.color_ramp.elements[-1].position = 1.0
    ramp.color_ramp.elements[-1].color = (0.22, 0.38, 0.75, 1)
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs[1].default_value = -1
    mr.inputs[2].default_value = 1
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs[2], mr.inputs[0])
    nt.links.new(mr.outputs[0], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = sky
    s = bpy.data.lights.new("Sun", "SUN")
    s.energy = sun
    s.angle = 0.02
    s.color = (1.0, 0.94, 0.85)
    so = bpy.data.objects.new("Sun", s)
    sc.collection.objects.link(so)
    # from the rider's rear-left, high
    so.rotation_euler = Vector(L.g2b(np.array([-0.55, -1.0, 0.55]))).to_track_quat("-Z", "Y").to_euler()
    if ground:
        gm = flat_mat("ground", (0.16, 0.13, 0.10), 0.95)
        s2 = 6.0
        mesh_obj("ground", np.array([[-s2, 0, -s2], [-s2, 0, s2], [s2, 0, s2], [s2, 0, -s2]]), np.array([[0, 1, 2, 3]]), gm)


def camera(pos, look, fov=35):
    sc = bpy.context.scene
    c = bpy.data.cameras.new("cam")
    c.lens_unit = "FOV"
    c.angle = math.radians(fov)
    c.clip_start = 0.01
    o = bpy.data.objects.new("cam", c)
    sc.collection.objects.link(o)
    p, l = Vector(L.g2b(np.array(pos, float))), Vector(L.g2b(np.array(look, float)))
    o.location = p
    o.rotation_euler = (l - p).to_track_quat("-Z", "Y").to_euler()
    sc.camera = o
    return o


def shot(path, pos, look, fov=35, res=None):
    camera(pos, look, fov)
    sc = bpy.context.scene
    if res:
        sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.filepath = path
    sc.render.image_settings.file_format = "PNG" if path.endswith(".png") else "JPEG"
    bpy.ops.render.render(write_still=True)


def montage(paths, out, cols=None):
    """Side by side PNG montage with numpy only."""
    ims = []
    for p in paths:
        im = bpy.data.images.load(p)
        w, h = im.size
        a = np.empty(w * h * 4, np.float32)
        im.pixels.foreach_get(a)
        ims.append(a.reshape(h, w, 4))
        bpy.data.images.remove(im)
    cols = cols or len(ims)
    rows = []
    for i in range(0, len(ims), cols):
        r = ims[i:i + cols]
        while len(r) < cols:
            r.append(np.zeros_like(ims[0]))
        rows.append(np.concatenate(r, 1))
    a = np.concatenate(rows[::-1], 0)
    save_png(out, a)


def save_png(path, a, colorspace="sRGB", depth="8"):
    """a: (h, w, 3|4) float, row 0 = bottom. Values are written as given (no colour transform)."""
    h, w = a.shape[:2]
    if a.shape[2] == 3:
        a = np.concatenate([a, np.ones((h, w, 1), a.dtype)], 2)
    im = bpy.data.images.new("tmp_save", w, h, alpha=False, float_buffer=False)
    im.pixels.foreach_set(np.clip(a, 0, 1).astype(np.float32).ravel())
    im.filepath_raw = path
    im.file_format = "PNG" if path.endswith(".png") else "JPEG"
    im.save()
    bpy.data.images.remove(im)


def tube(p0, p1, r, mat, seg=16):
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=float(np.linalg.norm(d)), vertices=seg)
    o = bpy.context.object
    o.location = Vector(L.g2b((p0 + p1) / 2))
    o.rotation_euler = Vector(L.g2b(d)).to_track_quat("Z", "Y").to_euler()
    o.data.materials.append(mat)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def proxy_bike(mat=None):
    """Stand-in bike with the contract's contact points, for pose previews only."""
    m = mat or flat_mat("bike_dark", (0.03, 0.03, 0.035), 0.5)
    fr = flat_mat("bike_frame", (0.35, 0.36, 0.38), 0.35)
    for z in (-0.63, 0.63):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.34, minor_radius=0.03, major_segments=48, minor_segments=12)
        o = bpy.context.object
        o.location = Vector(L.g2b(np.array([0, 0.37, z])))
        o.rotation_euler = (0, math.pi / 2, 0)
        o.data.materials.append(m)
    bb = (0, 0.345, -0.19)
    hd, hd2 = (0, 0.86, 0.33), (0, 0.98, 0.27)
    tube((0, 0.37, -0.63), bb, 0.018, fr)
    tube(bb, hd, 0.03, fr)
    tube((0, 0.72, -0.30), hd2, 0.022, fr)
    tube(bb, (0, 0.72, -0.30), 0.02, fr)
    tube((0, 0.76, -0.42), (0, 0.80, -0.20), 0.035, m)
    for sg in (1, -1):
        tube((sg * 0.07, 0.37, 0.63), (sg * 0.07, 0.95, 0.31), 0.018, m)
        c = np.array([0, 0.345, -0.190])
        pz = c + np.array([sg * 0.135, 0, sg * 0.165])
        tube(c + np.array([sg * 0.07, 0, 0]), c + np.array([sg * 0.07, 0, sg * 0.165]), 0.012, m)
        tube(pz + np.array([0, 0, -0.05]), pz + np.array([0, 0, 0.05]), 0.012, m)
        tube(pz + np.array([-0.05, 0, 0.0]), pz + np.array([0.05, 0, 0.0]), 0.012, m)
        s = np.radians(8)
        X = np.array([sg * np.cos(s), 0.05, -np.sin(s)])
        g = np.array([sg * 0.345, 1.03, 0.25])
        tube(g - X * 0.07, g + X * 0.055, 0.016, m)
        tube(g - X * 0.07, (sg * 0.03, 0.985, 0.285), 0.013, m)


VIEWS = {  # name: (pos, look, fov)
    "back": ((0.0, 1.75, -3.6), (0, 0.98, 0), 32),
    "backq": ((1.9, 1.7, -3.0), (0, 0.98, 0), 32),
    "side": ((3.9, 1.15, 0.0), (0, 0.95, 0), 32),
    "front": ((-1.9, 1.45, 3.0), (0, 0.98, 0), 32),
}
