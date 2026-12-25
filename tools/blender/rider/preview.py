"""Preview: skinned light meshes in any pose, flat or textured. args: poses views lod [tex] [out]"""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import lib as L, blib as B, rig as RG
from s07_uv import RIGID
MAT = {**{k: v[0] for k, v in RIGID.items()}, "jersey": "jersey", "pants": "pants"}
FLAT = {"jersey": ((0.36, 0.10, 0.07), .8, 0), "pants": ((0.06, 0.07, 0.09), .85, 0), "helmet": ((0.62, 0.10, 0.03), .3, 0), "visor": ((0.03, 0.03, 0.035), .4, 0),
        "goggle_lens": ((0.9, 0.35, 0.08), .06, 1), "goggle_frame": ((0.5, 0.5, 0.48), .5, 0), "pads": ((0.02, 0.02, 0.022), .95, 0), "gloves": ((0.05, 0.06, 0.08), .7, 0),
        "shoes": ((0.25, 0.25, 0.27), .7, 0), "skin": ((0.5, 0.3, 0.22), .5, 0)}


def textured(name, tint):
    """Previews the masks the way the game does: base * mix(1, colour, mask)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = False
    nt = m.node_tree
    bs = nt.nodes["Principled BSDF"]
    def img(f, data):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(L.WORK + "/tex/" + f, check_existing=True)
        if data: n.image.colorspace_settings.name = "Non-Color"
        return n
    base, mask, orm, nrm = img("rider_base.png", 0), img("rider_mask.png", 1), img("rider_orm.png", 1), img("rider_normal.png", 1)
    sep = nt.nodes.new("ShaderNodeSeparateColor"); nt.links.new(mask.outputs[0], sep.inputs[0])
    prev = None
    one = (1, 1, 1, 1)
    for k in range(3):
        mx = nt.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"
        nt.links.new(sep.outputs[k], mx.inputs[0])
        if prev is None: mx.inputs[6].default_value = one
        else: nt.links.new(prev, mx.inputs[6])
        mx.inputs[7].default_value = (*tint[k], 1)
        prev = mx.outputs[2]
    ao = nt.nodes.new("ShaderNodeSeparateColor"); nt.links.new(orm.outputs[0], ao.inputs[0])
    mul = nt.nodes.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs[0].default_value = 1
    nt.links.new(prev, mul.inputs[6]); nt.links.new(base.outputs[0], mul.inputs[7])
    aom = nt.nodes.new("ShaderNodeMix"); aom.data_type = "RGBA"; aom.blend_type = "MULTIPLY"; aom.inputs[0].default_value = 0.75
    nt.links.new(mul.outputs[2], aom.inputs[6]); nt.links.new(ao.outputs[0], aom.inputs[7])
    nt.links.new(aom.outputs[2], bs.inputs["Base Color"])
    nt.links.new(ao.outputs[1], bs.inputs["Roughness"]); nt.links.new(ao.outputs[2], bs.inputs["Metallic"])
    nm = nt.nodes.new("ShaderNodeNormalMap"); nt.links.new(nrm.outputs[0], nm.inputs[1]); nt.links.new(nm.outputs[0], bs.inputs["Normal"])
    if name in ("helmet",):
        bs.inputs["Coat Weight"].default_value = 0.5; bs.inputs["Coat Roughness"].default_value = 0.06
    if name in ("jersey", "pants"):
        bs.inputs["Sheen Weight"].default_value = 0.15; bs.inputs["Sheen Roughness"].default_value = 0.5
    return m


TINTS = {"a": ((0.012, 0.16, 0.30), (0.75, 0.74, 0.70), (0.85, 0.20, 0.02)), "b": ((0.55, 0.03, 0.02), (0.03, 0.03, 0.035), (0.80, 0.62, 0.05)),
         "c": ((0.70, 0.70, 0.67), (0.02, 0.12, 0.09), (0.75, 0.10, 0.30)), "d": ((0.05, 0.05, 0.055), (0.60, 0.30, 0.02), (0.70, 0.70, 0.66))}


def build(pose, lod, tex=False, tint="a", bike=True, R=None):
    P = np.load(L.WORK + "/parts.npz")
    r = RG.Rig.load()
    A, t = r.skin(*(R or RG.poses(r)[pose]))
    mats = {}
    for key in [k for k in P.files if k.startswith(f"{lod}/") and k.endswith("/f")]:
        n = key.split("/")[1]
        g = lambda k: P[f"{lod}/{n}/{k}"].astype(float) if k != "f" else P[key]
        v = RG.lbs(g("rest"), g("W"), A, t)
        nn = L.unit(np.einsum("nb,bij,nj->ni", g("W"), A, g("rn")))
        m = MAT[n]
        if m not in mats:
            mats[m] = textured(m, TINTS[tint]) if tex else B.flat_mat(m, *FLAT[m])
        f = P[key]
        o = B.mesh_obj(n, v, f, mats[m], g("uv")[f].reshape(-1, 2))
        o.data.normals_split_custom_set_from_vertices(L.g2b(nn).tolist())
    if bike:
        B.proxy_bike()


if __name__ == "__main__":
    a = L.argv()
    poses = a[0].split(","); views = a[1].split(","); lod = int(a[2]) if len(a) > 2 else 0
    tex = len(a) > 3 and a[3] != "0"; out = a[4] if len(a) > 4 else "lod"; tint = a[5] if len(a) > 5 else "a"
    res = int(a[6]) if len(a) > 6 else 560
    V = dict(B.VIEWS)
    V.update(hipr=((-1.1, 1.35, -0.9), (-0.12, 1.02, -0.32), 24), hipl=((1.1, 1.35, -0.9), (0.12, 1.02, -0.32), 24), up=((0, 2.2, -1.3), (0, 1.25, -0.1), 30), backc=((0.0, 1.75, -2.4), (0, 1.12, -0.1), 32), bq=((-1.35, 1.75, -2.0), (0, 1.05, -0.12), 32), head=((-0.45, 1.75, -1.0), (0, 1.52, 0.02), 26),
             legs=((1.6, 0.9, -1.9), (0, 0.72, -0.2), 28), arm=((1.7, 1.6, -0.9), (0.25, 1.25, 0.0), 28), chase=((0.0, 1.95, -3.7), (0, 1.05, 0.2), 40), fq=((-1.5, 1.35, 1.9), (0, 1.1, 0), 34), headf=((-0.75, 1.50, 1.05), (0, 1.5, 0.12), 26))
    rows = []
    for p in poses:
        B.clear(); B.setup_render((res, res), samples=32)
        build(p, lod, tex, tint, bike=p not in ("rest", "tumble"))
        for vn in views:
            rows.append(L.OUT + f"/_l_{out}_{p}_{vn}.png"); B.shot(rows[-1], *V[vn])
    B.montage(rows, L.OUT + f"/{out}.png", len(views) if len(poses) > 1 else min(len(views), 3 if len(views) != 4 else 2))
