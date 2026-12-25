"""Skeleton, skinning maths and the test poses. Pure numpy, game space.

Bone axes (rest): local +Y runs down the bone, local +Z faces the rider's front, local X = Y x Z,
so a POSITIVE rotation about local X always swings the bone's tip towards the front.
Spine bones, root, neck and head have an identity rest rotation. Feet: +Y to the toes, +Z up.
"""
import numpy as np
import lib as L
from lib import BONES, BI, PARENT, unit, rot


def frame(y, zhint):
    y = unit(y)
    x = unit(np.cross(y, zhint))
    z = np.cross(x, y)
    return np.stack([x, y, z], 1)


def load_rest():
    d = np.load(L.WORK + "/rest.npz")
    return d


class Rig:
    def __init__(self, R, P):
        """R: (20,3,3) rest world rotations, P: (20,3) rest heads."""
        self.R, self.P = np.array(R), np.array(P)

    @staticmethod
    def load():
        d = np.load(L.WORK + "/rig.npz")
        r = Rig(d["R"], d["P"])
        r.hold_R, r.hold_P = d["hold_R"], d["hold_P"]      # [l, r] rest world frames
        r.sole_P, r.eye_P, r.back_P = d["sole_P"], d["eye_P"], d["back_P"]
        return r

    def skin(self, R, P):
        """World pose -> 4x3 skin matrices (A, t) with x' = A x + t."""
        A = np.einsum("bij,bkj->bik", R, self.R)
        t = P - np.einsum("bij,bj->bi", A, self.P)
        return A, t

    def local(self, R, P):
        """World pose -> local quaternions (x, y, z, w) and translations as glTF nodes."""
        q, t = [], []
        for i, b in enumerate(BONES):
            p = PARENT[b]
            if p is None:
                q.append(mat2quat(R[i]))
                t.append(P[i])
            else:
                j = BI[p]
                q.append(mat2quat(R[j].T @ R[i]))
                t.append(R[j].T @ (P[i] - P[j]))
        return np.array(q), np.array(t)


def mat2quat(m):
    t = np.trace(m)
    if t > 0:
        s = np.sqrt(t + 1) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m)))
        j, k = (i + 1) % 3, (i + 2) % 3
        s = np.sqrt(max(1 + m[i, i] - m[j, j] - m[k, k], 1e-12)) * 2
        q = [0, 0, 0, (m[k, j] - m[j, k]) / s]
        q[i], q[j], q[k] = s / 4, (m[j, i] + m[i, j]) / s, (m[k, i] + m[i, k]) / s
    q = np.array(q)
    return q / np.linalg.norm(q) * (1 if q[3] >= 0 else -1)


def quat2mat(q):
    x, y, z, w = np.moveaxis(np.asarray(q, float), -1, 0)
    return np.stack([np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], -1),
                     np.stack([2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], -1),
                     np.stack([2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], -1)], -2)


def lbs(v, W, A, t):
    Ab = np.einsum("nb,bij->nij", W, A)
    tb = W @ t
    return np.einsum("nij,nj->ni", Ab, v) + tb


def lbs_inv(vp, W, A, t):
    Ab = np.einsum("nb,bij->nij", W, A)
    tb = W @ t
    return np.linalg.solve(Ab, (vp - tb)[..., None])[..., 0]


def dqs(v, W, A, t):
    """Dual quaternion skinning (used for collision bodies: keeps volume)."""
    q = np.array([mat2quat(a) for a in A])
    d = 0.5 * qmul(np.concatenate([t, np.zeros((len(t), 1))], 1), q)
    ref = q[np.argmax(W, 1)]
    s = np.sign(np.einsum("ni,bi->nb", ref, q))
    s[s == 0] = 1
    qb = (W * s) @ q
    db = (W * s) @ d
    n = np.linalg.norm(qb, axis=1, keepdims=True)
    qb, db = qb / n, db / n
    M = quat2mat(qb)
    qc = qb * np.array([-1, -1, -1, 1])
    tr = 2 * qmul(db, qc)[:, :3]
    return np.einsum("nij,nj->ni", M, v) + tr


def qmul(a, b):
    ax, ay, az, aw = np.moveaxis(np.broadcast_arrays(a, b)[0], -1, 0)
    bx, by, bz, bw = np.moveaxis(np.broadcast_arrays(a, b)[1], -1, 0)
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)


def two_bone(S, T, l1, l2, pole):
    """Middle joint position for a chain S -> T with the joint pushed towards pole (direction)."""
    d = T - S
    n = np.linalg.norm(d)
    n2 = min(max(n, abs(l1 - l2) * 1.001), (l1 + l2) * 0.9995)
    dirv = d / n
    a = (l1 * l1 - l2 * l2 + n2 * n2) / (2 * n2)
    h = np.sqrt(max(l1 * l1 - a * a, 0))
    p = np.asarray(pole, float)
    p = unit(p - dirv * (p @ dirv))
    return S + dirv * a + p * h, S + dirv * n2


def solve(rig, hips_p, pitch, spine=0.0, chest=0.0, neck=0.0, head=0.0, roll=0.0, yaw=0.0, hands=None, feet=None,
          elbow=((1, 0.1, -0.35), (-1, 0.1, -0.35)), knee=((0.35, 0, 1), (-0.35, 0, 1)), clav=((0, 0), (0, 0)),
          chest_twist=0.0, chest_lean=0.0, head_yaw=0.0):
    """Angles in degrees. pitch = whole pelvis forward lean, spine/chest/neck/head = extra forward lean (+) per bone.
    hands[i]: dict(R=3x3 hold frame, P=xyz) or dict(q=...) see poses(); feet[i]: dict(R, P) sole frame.
    clav[i] = (forward, up) degrees."""
    D = np.radians
    R, P = np.zeros((20, 3, 3)), np.zeros((20, 3))
    R[0], P[0] = np.eye(3), np.zeros(3)

    def child(b, Rl, parent=None):
        j = BI[parent or PARENT[b]]
        i = BI[b]
        P[i] = P[j] + R[j] @ rig.R[j].T @ (rig.P[i] - rig.P[j])
        R[i] = R[j] @ rig.R[j].T @ Rl @ rig.R[i]
    X, Y, Z = np.eye(3)
    h = BI["hips"]
    P[h] = hips_p
    R[h] = rot(Y, D(yaw)) @ rot(X, D(pitch)) @ rot(Z, D(roll)) @ rig.R[h]
    child("spine", rot(Y, D(chest_twist) * .4) @ rot(Z, D(chest_lean) * .5) @ rot(X, D(spine)))
    child("chest", rot(Y, D(chest_twist) * .6) @ rot(Z, D(chest_lean) * .5) @ rot(X, D(chest)))
    child("neck", rot(Y, D(head_yaw) * .4) @ rot(X, D(neck)))
    child("head", rot(Y, D(head_yaw) * .6) @ rot(X, D(head)))
    for k, s in enumerate("lr"):
        sg = 1 if s == "l" else -1
        fw, up = clav[k]
        child("clavicle_" + s, rot(Y, -sg * D(fw)) @ rot(Z, sg * D(up)))
        iu, il, ih = BI["upperarm_" + s], BI["forearm_" + s], BI["hand_" + s]
        jc = BI["clavicle_" + s]
        P[iu] = P[jc] + R[jc] @ rig.R[jc].T @ (rig.P[iu] - rig.P[jc])
        l1 = np.linalg.norm(rig.P[il] - rig.P[iu])
        l2 = np.linalg.norm(rig.P[ih] - rig.P[il])
        H = hands[k]
        if "R" in H:
            # hold frame -> hand frame (rigid offset taken from the rest pose)
            Rh = H["R"] @ rig.hold_R[k].T @ rig.R[ih]
            Ph = H["P"] + H["R"] @ rig.hold_R[k].T @ (rig.P[ih] - rig.hold_P[k])
        else:
            Rh, Ph = None, H["P"]
        E, W = two_bone(P[iu], Ph, l1, l2, elbow[k])
        yu, yf = unit(E - P[iu]), unit(W - E)
        zu = yf - yu * (yf @ yu)
        if np.linalg.norm(zu) < 0.05:
            zu = -np.asarray(elbow[k], float)
        zu = unit(zu - yu * (zu @ yu))
        R[iu] = np.stack([np.cross(yu, zu), yu, zu], 1)
        zf = unit(zu - yf * (zu @ yf)) if abs(zu @ yf) < 0.999 else -yu
        xh = np.cross(yu, zu)
        zf = np.cross(xh, yf)
        P[il], P[ih] = E, W
        R[il] = np.stack([xh, yf, zf], 1)
        if Rh is None:
            Rh = R[il] @ rig.R[il].T @ rig.R[ih]
            if "twist" in H:
                Rh = rot(yf, D(H["twist"])) @ Rh
        R[ih] = Rh
        it, isn, ifo = BI["thigh_" + s], BI["shin_" + s], BI["foot_" + s]
        P[it] = P[h] + R[h] @ rig.R[h].T @ (rig.P[it] - rig.P[h])
        l1 = np.linalg.norm(rig.P[isn] - rig.P[it])
        l2 = np.linalg.norm(rig.P[ifo] - rig.P[isn])
        F = feet[k]
        Rf = F["R"] @ rig.R[ifo]                      # F["R"]: world rotation applied to the rest foot
        Pf = F["P"] + F["R"] @ (rig.P[ifo] - rig.sole_P[k])
        Kn, An = two_bone(P[it], Pf, l1, l2, knee[k])
        yt, ys = unit(Kn - P[it]), unit(An - Kn)
        zt = -(ys - yt * (ys @ yt))
        if np.linalg.norm(zt) < 0.05:
            zt = np.asarray(knee[k], float)
        zt = unit(zt - yt * (zt @ yt))
        xh = np.cross(yt, zt)
        R[it] = np.stack([xh, yt, zt], 1)
        P[isn], P[ifo] = Kn, An
        R[isn] = np.stack([xh, ys, np.cross(xh, ys)], 1)
        R[ifo] = Rf
    return R, P


def grip_frames(tilt=0.0, sweep=9.4, y=1.0444, z=0.2531, x=0.3325, rise=0.014):
    """Bike grips as hold frames: X outwards along the bar, Y up, Z = X x Y. tilt = wrist roll about the bar (deg)."""
    out = []
    for sg in (1, -1):
        s = np.radians(sweep)
        X = unit(np.array([sg * np.cos(s), rise, -np.sin(s)]))
        Y0 = unit(np.array([0, 1, 0]) - X * X[1])
        Rm = np.stack([X, Y0, np.cross(X, Y0)], 1)
        t = np.radians(tilt)
        Rm = rot(X, sg * t) @ Rm                     # + tilt: knuckles roll forward/down on both sides
        out.append(dict(R=Rm, P=np.array([sg * x, y, z])))
    return out


def pedal_feet(crank=0.0, heel=8.0, toe_out=6.0, half=0.150):
    """Level pedals, left foot forward. crank deg from level; heel drop deg."""
    out = []
    for sg in (1, -1):
        a = np.radians(crank)
        c = np.array([sg * half, 0.345 - sg * 0.165 * np.sin(a) + 0.012, -0.190 + sg * 0.165 * np.cos(a)])
        Rm = rot([0, 1, 0], sg * np.radians(toe_out)) @ rot([1, 0, 0], -np.radians(heel))
        out.append(dict(R=Rm, P=c))
    return out


def poses(rig):
    """The six test poses. Returns name -> (R, P)."""
    g = grip_frames
    out = {}
    out["rest"] = (rig.R.copy(), rig.P.copy())
    out["attack"] = solve(rig, (0, 1.085, -0.40), 46, spine=6, chest=8, neck=-24, head=-24,
                          hands=g(tilt=48), feet=pedal_feet(heel=9),
                          elbow=((1, 0.30, -0.35), (-1, 0.30, -0.35)), knee=((0.30, 0, 1), (-0.30, 0, 1)),
                          clav=((14, 4), (14, 4)))
    # the cloth is draped in a left-right symmetric version of the attack position (both feet at mid crank)
    # (numbers frozen: the cloth simulation was run with exactly this pose)
    fm = pedal_feet(heel=9, half=0.135)
    for q in fm:
        q["P"] = q["P"] + np.array([0, 0.001, 0])
    for q in fm:
        q["P"] = q["P"] * np.array([1, 1, 0]) + np.array([0, 0, -0.190])
    out["drape"] = solve(rig, (0, 1.085, -0.40), 46, spine=6, chest=8, neck=-24, head=-24,
                         hands=g(tilt=48, sweep=8.0, y=1.03, z=0.25, x=0.345, rise=0.05), feet=fm, elbow=((1, 0.30, -0.35), (-1, 0.30, -0.35)),
                         knee=((0.30, 0, 1), (-0.30, 0, 1)), clav=((14, 4), (14, 4)))
    out["crouch"] = solve(rig, (0, 0.90, -0.52), 58, spine=8, chest=8, neck=-28, head=-24,
                          hands=g(tilt=20), feet=pedal_feet(heel=12),
                          elbow=((1, 0.55, -0.2), (-1, 0.55, -0.2)), knee=((0.45, 0, 1), (-0.45, 0, 1)),
                          clav=((14, 8), (14, 8)))
    out["stand"] = solve(rig, (0, 1.285, -0.33), 44, spine=6, chest=10, neck=-22, head=-20,
                         hands=g(tilt=62), feet=pedal_feet(heel=2),
                         elbow=((1, 0.0, -0.6), (-1, 0.0, -0.6)), knee=((0.1, 0, 1), (-0.1, 0, 1)),
                         clav=((8, 0), (8, 0)))
    gs = g(tilt=60, y=1.20, z=0.30)
    ft = []
    for sg in (1, -1):
        Rm = rot([1, 0, 0], np.radians(140))
        ft.append(dict(R=Rm, P=np.array([sg * 0.15, 1.50 + sg * 0.03, -1.74])))
    out["superman"] = solve(rig, (0, 1.42, -0.62), 84, spine=-4, chest=-6, neck=-28, head=-26,
                            hands=gs, feet=ft, elbow=((1, 0.2, 0), (-1, 0.2, 0)), knee=((0.2, -1, 0.1), (-0.2, -1, 0.1)),
                            clav=((10, 22), (10, 22)))
    gp = g(tilt=48)
    out["punch"] = solve(rig, (0.02, 1.10, -0.40), 40, spine=4, chest=6, neck=-20, head=-18,
                         hands=[dict(P=np.array([0.74, 1.33, 0.02])), gp[1]], feet=pedal_feet(heel=9),
                         elbow=((0.1, 0.35, -1), (-1, 0.35, -0.35)), knee=((0.30, 0, 1), (-0.30, 0, 1)),
                         clav=((4, 6), (14, 4)), chest_twist=14, chest_lean=-8, head_yaw=30)
    Rt = rot([0, 0, 1], np.radians(28)) @ rot([1, 0, 0], np.radians(-52))
    f1 = dict(R=rot([1, 0, 0], np.radians(-85)), P=np.array([0.24, 1.05, 0.74]))
    f2 = dict(R=rot([1, 0, 0], np.radians(65)), P=np.array([-0.30, 0.52, -0.25]))
    out["tumble"] = solve(rig, (0, 0.95, 0.0), 18, spine=14, chest=16, neck=14, head=14, roll=16,
                          hands=[dict(P=np.array([0.56, 1.62, 0.22])), dict(P=np.array([-0.50, 1.02, 0.36]))],
                          feet=[f1, f2], elbow=((0.3, -0.4, -1), (-1, -0.2, -0.4)),
                          knee=((0.3, 0.6, 1), (-0.5, 0, 1)), clav=((0, 24), (10, 0)), chest_twist=-18, head_yaw=-22)
    return out
