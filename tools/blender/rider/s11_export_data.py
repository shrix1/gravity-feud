"""Stage 11a: hand the final meshes and the skeleton to the glTF writer (export.mjs)."""
import json
import os
import sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
import rig as RG
from s07_uv import RIGID

MAT = {**{k: v[0] for k, v in RIGID.items()}, "jersey": "jersey", "pants": "pants"}
rg = RG.Rig.load()
P = np.load(L.WORK + "/parts.npz")
q, t = rg.local(rg.R, rg.P)
bones = [dict(name=b, parent=L.PARENT[b], t=t[i].tolist(), q=q[i].tolist(), world=np.vstack([np.hstack([rg.R[i], rg.P[i][:, None]]), [0, 0, 0, 1]]).T.ravel().tolist())
         for i, b in enumerate(L.BONES)]


def empty(name, bone, R, p):
    i = L.BI[bone]
    return dict(name=name, parent=bone, t=(rg.R[i].T @ (p - rg.P[i])).tolist(), q=RG.mat2quat(rg.R[i].T @ R).tolist())


E = np.eye(3)
empties = [empty("hold_l", "hand_l", rg.hold_R[0], rg.hold_P[0]), empty("hold_r", "hand_r", rg.hold_R[1], rg.hold_P[1]),
           empty("sole_l", "foot_l", E, rg.sole_P[0]), empty("sole_r", "foot_r", E, rg.sole_P[1]),
           empty("eye", "head", E, rg.eye_P), empty("back", "chest", E, rg.back_P)]
blob, off = [], 0


def put(a):
    global off
    b = np.ascontiguousarray(a).tobytes()
    b += b"\0" * (-len(b) % 4)
    blob.append(b)
    o = off
    off += len(b)
    return o


lods = []
for l in range(3):
    prim = {}
    for k in P.files:
        if k.startswith(f"{l}/") and k.endswith("/f"):
            prim.setdefault(MAT[k.split("/")[1]], []).append(k.split("/")[1])
    out = []
    for mat, names in prim.items():
        F, A, o = [], {k: [] for k in ("rest", "rn", "rt", "uv", "W")}, 0
        for n in names:
            F.append(P[f"{l}/{n}/f"] + o)
            for k in A:
                A[k].append(P[f"{l}/{n}/{k}"])
            o += len(P[f"{l}/{n}/uv"])
        F = np.concatenate(F).astype(np.uint32)
        A = {k: np.concatenate(v) for k, v in A.items()}
        ji = np.argsort(-A["W"], 1)[:, :4]
        jw = np.take_along_axis(A["W"], ji, 1)
        jw = jw / jw.sum(1, keepdims=True)
        w8 = np.floor(jw * 255 + 0.5).astype(int)          # exact 255 sum
        w8[:, 0] += 255 - w8.sum(1)
        ji = np.where(w8 > 0, ji, 0)
        uv = A["uv"].copy()
        uv[:, 1] = 1 - uv[:, 1]
        out.append(dict(mat=mat, nv=len(uv), ni=int(F.size), idx=put(F), pos=put(A["rest"].astype(np.float32)), nrm=put(A["rn"].astype(np.float32)),
                        tan=put(A["rt"].astype(np.float32)), uv=put(uv.astype(np.float32)), joints=put(ji.astype(np.uint8)), weights=put(w8.astype(np.uint8))))
    lods.append(out)
json.dump(dict(bones=bones, empties=empties, lods=lods), open(L.WORK + "/export.json", "w"))
open(L.WORK + "/export.bin", "wb").write(b"".join(blob))
# poses for the three.js check: local quaternions and hip positions
PO = RG.poses(rg)
poses = {}
for n, (R, Pp) in PO.items():
    ql, tl = rg.local(R, Pp)
    poses[n] = dict(q={b: ql[i].tolist() for i, b in enumerate(L.BONES)}, hips=tl[L.BI["hips"]].tolist())
json.dump(poses, open(L.WORK + "/poses.json", "w"))
# what the game code wants to know, in glTF conventions (uv origin top left)
num = json.load(open(L.WORK + "/number.json"))
ln = lambda a, b: round(float(np.linalg.norm(rg.P[L.BI[a]] - rg.P[L.BI[b]])), 4)
g = np.load(L.WORK + "/jersey_sim.npz")                    # stretch of the print area: pattern metres per uv metre
x = np.load(L.WORK + "/jersey_uvxf.npy")
k = json.load(open(L.WORK + "/uvinfo.json"))
fu, fv, isl = g["uv"], g["rest"][g["f"]], g["isl"]
m = isl == k["back_island"]
c = x[k["back_island"]]
z = fu[m].mean(1) - c[2:4]
uvc = np.stack([z[:, 0] * c[0] - z[:, 1] * c[1] + c[4], z[:, 0] * c[1] + z[:, 1] * c[0] + c[5]], 1)
inr = (uvc[:, 0] > num["u0"]) & (uvc[:, 0] < num["u1"]) & (uvc[:, 1] > num["v0_bottom"]) & (uvc[:, 1] < num["v1_top"])
U, V3 = fu[m][inr], fv[m][inr]
Du = np.stack([U[:, 1] - U[:, 0], U[:, 3] - U[:, 0]], 2)
Dx = np.stack([V3[:, 1] - V3[:, 0], V3[:, 3] - V3[:, 0]], 2)
sv = np.linalg.svd(Dx @ np.linalg.inv(Du), compute_uv=False)
print("print area stretch, singular values p2/p50/p98:", np.percentile(sv[:, 0], [2, 50, 98]).round(3), np.percentile(sv[:, 1], [2, 50, 98]).round(3))
info = dict(
    numberRect=dict(u0=num["u0"], u1=num["u1"], v0=round(1 - num["v1_top"], 4), v1=round(1 - num["v0_bottom"], 4), widthM=num["width_m"], heightM=num["height_m"]),
    maskGrey=0.84,
    lengths=dict(upperarm=ln("upperarm_l", "forearm_l"), forearm=ln("forearm_l", "hand_l"), thigh=ln("thigh_l", "shin_l"), shin=ln("shin_l", "foot_l"),
                 handToHold=round(float(np.linalg.norm(rg.hold_P[0] - rg.P[L.BI["hand_l"]])), 4), footToSole=round(float(np.linalg.norm(rg.sole_P[0] - rg.P[L.BI["foot_l"]])), 4)),
    poses={n: dict(hips=[round(v, 4) for v in p["hips"]], q={b: [round(v, 5) for v in q] for b, q in p["q"].items()}) for n, p in poses.items() if n not in ("rest", "drape")})
json.dump(info, open(L.WORK + "/rider_info.json", "w"), separators=(",", ":"))
print("lengths", info["lengths"], "number", info["numberRect"])
print("export data", off, "bytes")
