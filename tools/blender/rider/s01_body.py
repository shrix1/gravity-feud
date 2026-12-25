"""Stage 1: athletic adult body from the CC0 MakeHuman base mesh. Plain numpy, runs inside Blender's Python."""
import json
import os
import sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L

HEIGHT = 1.785          # barefoot height
SOLE = 0.026            # shoe sole under the bare foot


def load_obj(path):
    v, faces, groups, g = [], [], [], None
    names = []
    for line in open(path):
        if line.startswith("v "):
            v.append([float(t) for t in line.split()[1:4]])
        elif line.startswith("g "):
            n = line.split()[1]
            if n not in names:
                names.append(n)
            g = names.index(n)
        elif line.startswith("f "):
            idx = [int(t.split("/")[0]) - 1 for t in line.split()[1:]]
            if len(idx) == 3:
                idx.append(idx[2])
            faces.append(idx)
            groups.append(g)
    return np.array(v), np.array(faces), np.array(groups), names


def target(v, name, w):
    if abs(w) < 1e-6:
        return
    n = 0
    for line in open(L.MH + "/targets/" + name + ".target"):
        if line[0] in "#\n":
            continue
        p = line.split()
        if len(p) == 4:
            v[int(p[0])] += w * np.array([float(p[1]), float(p[2]), float(p[3])])
            n += 1
    print("target", name, w, n)


def main():
    v, f, g, names = load_obj(L.MH + "/3dobjs/base.obj")
    mus = 0.62
    target(v, "macrodetails/caucasian-male-young", 1.0)
    for m, wm in (("averagemuscle", 1 - mus), ("maxmuscle", mus)):
        target(v, f"macrodetails/universal-male-young-{m}-averageweight", wm * 0.75)
        target(v, f"macrodetails/universal-male-young-{m}-minweight", wm * 0.25)
        target(v, f"macrodetails/height/male-young-{m}-averageweight-maxheight", wm * 0.35)
        target(v, f"macrodetails/proportions/male-young-{m}-averageweight-idealproportions", wm * 0.6)
    target(v, "torso/torso-vshape-incr", 0.25)

    body_f = f[g == names.index("body")]
    bv = np.unique(body_f)
    lo, hi = v[bv].min(0), v[bv].max(0)
    s = HEIGHT / (hi[1] - lo[1])
    v = v * s
    v[:, 1] += SOLE - lo[1] * s
    print("scale", s, "bbox", v[bv].min(0), v[bv].max(0))

    d = json.load(open(L.MH + "/rigs/default.mhskel"))
    joints = {k: v[np.array(i)].mean(0) for k, i in d["joints"].items()}
    w = json.load(open(L.MH + "/rigs/default_weights.mhw"))["weights"]
    bones = list(d["bones"].keys())
    W = np.zeros((len(v), len(bones)), np.float32)
    for k, lst in w.items():
        if k in bones:
            for i, x in lst:
                W[i, bones.index(k)] = x
    heads = np.array([joints[d["bones"][b]["head"]] for b in bones])
    tails = np.array([joints[d["bones"][b]["tail"]] for b in bones])
    par = np.array([bones.index(d["bones"][b]["parent"]) if d["bones"][b]["parent"] else -1 for b in bones])
    # the ankle/knee/hip etc. joint cubes are more reliable than bone heads
    jg = {n: v[np.unique(f[g == i])].mean(0) for i, n in enumerate(names) if n.startswith("joint-")}
    np.savez(L.WORK + "/body.npz", v=v, f=f, g=g, names=np.array(names), W=W, bones=np.array(bones),
             heads=heads, tails=tails, par=par, jn=np.array(list(jg.keys())), jp=np.array(list(jg.values())))
    for n in ["pelvis", "spine-4", "spine-3", "spine-2", "spine-1", "neck", "head", "l-clavicle", "l-scapula", "l-shoulder",
              "l-elbow", "l-hand", "l-hand-2", "l-hand-3", "l-upper-leg", "l-knee", "l-ankle", "l-foot-1", "l-foot-2", "l-eye"]:
        print(n, jg["joint-" + n].round(3))
    print("weight sum body min", W[bv].sum(1).min(), W[bv].sum(1).max())


main()
