"""Preview: rest pose, fists with the bar."""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B, rig as RG
B.clear()
d = np.load(L.WORK + "/rest.npz"); r = RG.Rig.load()
names = list(d["names"])
B.setup_render((700, 700))
m = B.flat_mat("s", (0.55, 0.38, 0.3)); mb = B.flat_mat("b", (0.05, 0.05, 0.05), 0.4)
f = d["f"][d["g"] == names.index("body")]
v, f, _ = L.compact(d["v"], f)
B.mesh_obj("body", v, f, m)
def cyl(c, ax, r0, l):
    bpy.ops.mesh.primitive_cylinder_add(radius=r0, depth=l, vertices=32)
    o = bpy.context.object
    from mathutils import Vector
    o.location = Vector(L.g2b(np.array(c))); o.rotation_euler = Vector(L.g2b(np.array(ax))).to_track_quat("Z", "Y").to_euler()
    o.data.materials.append(mb)
for k in range(2):
    cyl(r.hold_P[k], r.hold_R[k][:, 0], 0.016, 0.22)
c = r.hold_P[0]; H = r.hold_R[0]
ps = []
vs = [((0, 1.2, 4.6), (0, 0.95, 0), 24)]
for dirv in (H[:, 1] , -H[:, 1], H[:, 2], -H[:, 2], -H[:, 0]*.9 + H[:,1]*.5):
    vs.append((c + L.unit(dirv) * 0.55, c, 22))
for i, (p, l, fov) in enumerate(vs):
    ps.append(L.OUT + f"/_r{i}.png"); B.shot(ps[-1], p, l, fov)
B.montage(ps, L.OUT + "/rest.png", 3)
