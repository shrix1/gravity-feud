"""Stage 2: clean A-pose with closed fists, contract skeleton and body weights on the contract bones."""
import os
import sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib as L
import rig as RG
from lib import unit, rot, BI

BAR_R = 0.016
ARM_DOWN = np.radians(45)
ELBOW = np.radians(10)

d = np.load(L.WORK + "/body.npz")
v, f, W, bones = d["v"], d["f"], d["W"].astype(float), list(d["bones"])
heads, tails, par = d["heads"].copy(), d["tails"].copy(), d["par"]
jn = {n[6:]: p for n, p in zip(d["jn"], d["jp"])}
W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
IB = {b: i for i, b in enumerate(bones)}
kids = {i: [j for j in range(len(bones)) if par[j] == i] for i in range(len(bones))}


def subtree(i):
    out = [i]
    for k in kids[i]:
        out += subtree(k)
    return out


A = np.tile(np.eye(3), (len(bones), 1, 1))
T = np.zeros((len(bones), 3))


def apply(b, R, pivot):
    """Rotate bone b (current pose) with all its children about a world pivot."""
    for i in subtree(IB[b]):
        T[i] = R @ (T[i] - pivot) + pivot
        A[i] = R @ A[i]


def cur(p, b):
    return A[IB[b]] @ p + T[IB[b]]


def align(a, b):
    a, b = unit(a), unit(b)
    c = np.cross(a, b)
    s = np.linalg.norm(c)
    return np.eye(3) if s < 1e-9 else rot(c / s, np.arctan2(s, a @ b))


BAR = {}
for side, sg in (("L", 1),):                             # solved for the left arm, mirrored to the right below
    s = side.lower()
    sh, el, wr = jn[f"{s}-shoulder"], jn[f"{s}-elbow"], jn[f"{s}-hand"]
    Y = np.array([sg * np.cos(ARM_DOWN), -np.sin(ARM_DOWN), 0])
    apply(f"upperarm01.{side}", align(el - sh, Y), sh)
    el2 = cur(el, f"upperarm01.{side}")
    wr2 = cur(wr, f"lowerarm01.{side}")
    # roll the arm so that the elbow flexes towards +Z
    fd = unit(wr2 - el2)
    perp = unit(fd - Y * (fd @ Y))
    Zf = np.array([0, 0, 1.0])
    ang = np.arctan2(np.cross(perp, Zf) @ Y, perp @ Zf)
    print(side, "arm roll to bring the hinge forward (deg)", np.degrees(ang).round(1))
    apply(f"upperarm01.{side}", rot(Y, ang * 0.9), sh)
    el2 = cur(el, f"upperarm01.{side}")
    wr2 = cur(wr, f"lowerarm01.{side}")
    want = rot(np.cross(Y, Zf), ELBOW) @ Y
    apply(f"lowerarm01.{side}", align(wr2 - el2, want), el2)
    wr2 = cur(wr, f"lowerarm01.{side}")

    # hand frame: Yh wrist->middle knuckle, Xh little->index knuckle, Nh towards the palm
    def J(n, k):
        """joint k (0..3) of finger n (1..5) in the current pose; k=3 is the tip"""
        if k < 3:
            return cur(heads[IB[f"finger{n}-{k+1}.{side}"]], f"finger{n}-{k+1}.{side}")
        return cur(tails[IB[f"finger{n}-3.{side}"]], f"finger{n}-3.{side}")
    def hand_frame():
        yh = unit(J(3, 0) - wr2)
        xh = J(2, 0) - J(5, 0)
        xh = unit(xh - yh * (xh @ yh))
        nh = np.cross(xh, yh) * -sg
        # palm side: the fingertips hang towards the palm
        if nh @ (J(3, 3) - J(3, 0)) < 0:
            nh = -nh
        return xh, yh, nh
    # straighten the wrist, then roll so that the thumb/index side points forward
    xh, yh, nh = hand_frame()
    apply(f"wrist.{side}", align(yh, want), wr2)
    xh, yh, nh = hand_frame()
    fwd = unit(Zf - want * (Zf @ want))
    ang = np.arctan2(np.cross(xh, fwd) @ want, xh @ fwd)
    print(side, "hand roll needed (deg)", np.degrees(ang).round(1))
    # share it: lower half of the forearm takes most of it, as pronation does
    apply(f"lowerarm02.{side}", rot(want, ang * 0.55), wr2)
    apply(f"wrist.{side}", rot(want, ang * 0.45), wr2)
    xh, yh, nh = hand_frame()

    # --- close the fist round the bar -------------------------------------------------
    mc = np.array([J(n, 0) for n in range(2, 6)])
    axis = J(2, 0) - J(5, 0)                              # the bar follows the knuckle line
    axis = unit(axis - nh * (axis @ nh) * 0.5)
    print("knuckle line tilt (deg)", np.degrees(np.arcsin(axis @ yh)).round(1), "seg", [np.linalg.norm(J(3, k + 1) - J(3, k)).round(3) for k in range(3)])
    mid = (J(2, 0) + J(3, 0) + J(4, 0) + J(5, 0)) / 4
    centre = mid + nh * 0.0275 + yh * 0.002
    BAR[s] = (centre, axis, yh, nh)

    def dist(p):
        r = p - centre
        r = r - axis * (r @ axis)
        return np.linalg.norm(r)
    rng = np.random.default_rng(3)
    for n, thick in ((2, .0098), (3, .0098), (4, .0094), (5, .0085)):
        tgt = BAR_R + thick
        p0, p1, p2, p3 = (J(n, k) for k in range(4))
        ax = unit(np.cross(p1 - p0, nh))
        ax = unit(0.25 * ax + 0.75 * np.sign(ax @ axis) * axis)
        def fk(a):
            q1 = p0 + rot(ax, a[0]) @ (p1 - p0)
            q2 = q1 + rot(ax, a[0] + a[1]) @ (p2 - p1)
            q3 = q2 + rot(ax, a[0] + a[1] + a[2]) @ (p3 - p2)
            return q1, q2, q3
        def cost(a):
            q1, q2, q3 = fk(a)
            c = 0
            for u, w in ((p0, q1), (q1, q2), (q2, q3)):
                for t in (0.35, 0.65, 1.0):
                    e = dist(u + (w - u) * t) - tgt
                    c += e * e * (6 if e < 0 else 1)
            return c + 2e-6 * ((a[1] - 1.1) ** 2 + (a[2] - 0.7) ** 2)
        best, bc = None, 9
        for start in ([0.3, 1.2, 0.8], [0.6, 1.0, 0.8], [0.9, 1.1, 0.7]):
            b1 = np.array(start); c1 = cost(b1); st = 0.25
            for it in range(700):
                c = np.clip(b1 + rng.normal(0, st, 3), [0.05, 0.5, 0.4], [1.3, 1.7, 1.2])
                cc = cost(c)
                if cc < c1:
                    b1, c1 = c, cc
                st = max(st * 0.993, 0.004)
            if c1 < bc:
                best, bc = b1, c1
        for k in range(3):
            apply(f"finger{n}-{k+1}.{side}", rot(ax, best[k]), J(n, k))
        print(side, "finger", n, np.degrees(best).round(0), "rms mm", (np.sqrt(bc / 9) * 1000).round(2))
    # thumb: wraps the bar from the other side and rests on the index/middle finger
    tgt = BAR_R + 0.0125
    lead = unit(np.cross(axis, nh))
    if lead @ yh < 0:
        lead = -lead
    aim = centre + nh * 0.031 + lead * 0.010 + axis * 0.004  # below the bar
    t0, t1, t2, t3 = (J(1, k) for k in range(4))
    def fk(a):
        R0 = rot(axis, a[0]) @ rot(yh, a[1]) @ rot(nh, a[2])
        q1 = t0 + R0 @ (t1 - t0)
        ha = unit(R0 @ np.cross(t1 - t0, t2 - t1) + 1e-9)
        R1 = rot(ha, a[3]) @ R0
        q2 = q1 + R1 @ (t2 - t1)
        R2 = rot(ha, a[4]) @ R1
        q3 = q2 + R2 @ (t3 - t2)
        return R0, R1, R2, q1, q2, q3
    def cost(a):
        *_, q1, q2, q3 = fk(a)
        c = 0
        for u, w in ((t0, q1), (q1, q2), (q2, q3)):
            for t in (0.4, 0.7, 1.0):
                e = dist(u + (w - u) * t) - tgt
                c += e * e * (8 if e < 0 else 0.6)
        c += 0.8 * ((q3 - aim) ** 2).sum()
        # stay on the index side of the hand
        c += 3e-5 * (a ** 2).sum()
        return c
    best = np.zeros(5); bc = cost(best); st = 0.5
    for it in range(4000):
        c = np.clip(best + rng.normal(0, st, 5), [-1.0, -1.0, -1.0, -0.2, -0.1], [1.0, 1.0, 1.0, 1.0, 1.2])
        cc = cost(c)
        if cc < bc:
            best, bc = c, cc
        st = max(st * 0.9985, 0.004)
    R0, R1, R2, *_ = fk(best)
    A1 = R0; A2 = R1 @ R0.T; A3 = R2 @ R1.T
    apply(f"finger1-1.{side}", A1, J(1, 0))
    apply(f"finger1-2.{side}", A2, J(1, 1))
    apply(f"finger1-3.{side}", A3, J(1, 2))
    print(side, "thumb", np.degrees(best).round(0), "cost", bc)

Sx = np.diag([-1.0, 1, 1])
for b in bones:                                           # mirror the solved arm
    if b.endswith(".R"):
        i, j = IB[b], IB[b[:-1] + "L"]
        A[i], T[i] = Sx @ A[j] @ Sx, Sx @ T[j]
c, ax, yh, nh = BAR["l"]
BAR["r"] = (Sx @ c, Sx @ ax, Sx @ yh, Sx @ nh)
nv = RG.lbs(v, W, A, T)
# keep MakeHuman's symmetric mesh symmetric: use the left arm only later on (garments are mirrored explicitly)

# --- contract skeleton ----------------------------------------------------------------
P = np.zeros((20, 3)); R = np.tile(np.eye(3), (20, 1, 1))
P[BI["hips"]] = [0, jn["l-upper-leg"][1], jn["l-upper-leg"][2]]
P[BI["spine"]] = [0, 1.115, -0.018]
P[BI["chest"]] = [0, 1.275, -0.030]
P[BI["neck"]] = [0, 1.518, -0.008]
P[BI["head"]] = [0, 1.655, 0.022]
soles, hR, hP = [], [], []
for side, sg in (("L", 1), ("R", -1)):
    s = side.lower()
    P[BI["clavicle_" + s]] = jn[f"{s}-clavicle"]
    sh = jn[f"{s}-shoulder"]
    el = cur(jn[f"{s}-elbow"], f"upperarm01.{side}")
    wr = cur(jn[f"{s}-hand"], f"lowerarm01.{side}")
    P[BI["upperarm_" + s]], P[BI["forearm_" + s]], P[BI["hand_" + s]] = sh, el, wr
    P[BI["thigh_" + s]], P[BI["shin_" + s]], P[BI["foot_" + s]] = jn[f"{s}-upper-leg"], jn[f"{s}-knee"], jn[f"{s}-ankle"]
    z = np.array([0, 0, 1.0])
    R[BI["clavicle_" + s]] = RG.frame(sh - jn[f"{s}-clavicle"], z)
    R[BI["upperarm_" + s]] = RG.frame(el - sh, z)
    R[BI["forearm_" + s]] = RG.frame(wr - el, z)
    c, ax, yh, nh = BAR[s]
    R[BI["hand_" + s]] = RG.frame(yh, z)
    R[BI["thigh_" + s]] = RG.frame(jn[f"{s}-knee"] - jn[f"{s}-upper-leg"], z)
    R[BI["shin_" + s]] = RG.frame(jn[f"{s}-ankle"] - jn[f"{s}-knee"], z)
    R[BI["foot_" + s]] = RG.frame([0, 0, 1.0], [0, 1.0, 0])
    # hold frame: X along the bar away from the body (the little finger side), Y = back of the hand side
    X = -ax if (ax @ z) > 0 else ax                       # thumb/index points forward at rest and inwards on the bar
    Yh = unit(-nh - X * (-nh @ X))
    hR.append(np.stack([X, Yh, np.cross(X, Yh)], 1)); hP.append(c)
    b1 = jn[f"{s}-foot-1"]
    soles.append([b1[0], 0.0, b1[2] + 0.012])
eye = (jn["l-eye"] + jn["r-eye"]) / 2 + np.array([0, 0, 0.012])
np.savez(L.WORK + "/rig.npz", R=R, P=P, hold_R=np.array(hR), hold_P=np.array(hP), sole_P=np.array(soles),
         eye_P=eye, back_P=np.array([0, 1.33, -0.155]))
for i, b in enumerate(L.BONES):
    print(f"{b:12s} head {P[i].round(3)}  Y {R[i][:, 1].round(2)}  X {R[i][:, 0].round(2)}")
print("hold", np.array(hP).round(3), "X", np.array(hR)[:, :, 0].round(2))

# --- weights: MakeHuman bones merged onto the contract bones ---------------------------
M = {}
for b in bones:
    n, s = (b.split(".") + [""])[:2]
    s = s.lower()
    if n in ("root", "pelvis"): t = "hips"
    elif n in ("spine05",): t = "hips*spine"
    elif n in ("spine04",): t = "spine"
    elif n in ("spine03",): t = "spine*chest"
    elif n in ("spine02", "spine01", "breast"): t = "chest"
    elif n.startswith("neck"): t = "neck"
    elif n in ("clavicle", "shoulder01"): t = "clavicle_" + s
    elif n.startswith("upperarm"): t = "upperarm_" + s
    elif n.startswith("lowerarm"): t = "forearm_" + s
    elif n.startswith(("wrist", "metacarpal", "finger")): t = "hand_" + s
    elif n.startswith("upperleg"): t = "thigh_" + s
    elif n.startswith("lowerleg"): t = "shin_" + s
    elif n.startswith(("foot", "toe")): t = "foot_" + s
    else: t = "head"
    M[b] = t
W2 = np.zeros((len(v), 20))
for i, b in enumerate(bones):
    ts = M[b].split("*")
    for t in ts:
        W2[:, BI[t]] += W[:, i] / len(ts)
# the spine column is re-split by height so that the bend spreads over the whole back
col = W2[:, [BI["hips"], BI["spine"], BI["chest"]]].sum(1)
y = v[:, 1]
c1 = L.smoothstep(1.03, 1.20, y); c2 = L.smoothstep(1.17, 1.38, y)
legs = np.array([BI["thigh_l"], BI["thigh_r"]])
W2[:, BI["hips"]] = col * (1 - c1)
W2[:, BI["spine"]] = col * c1 * (1 - c2)
W2[:, BI["chest"]] = col * c1 * c2
W2 /= np.maximum(W2.sum(1, keepdims=True), 1e-9)
np.savez(L.WORK + "/rest.npz", v=nv, f=f, g=d["g"], names=d["names"], W=W2, v0=v)
print("ok")
