"""Every hard point of the bike, in glTF model space: metres, +Y up, +Z forward, +X = rider's left.

Fork parts are modelled in "fork space" (x, s, z): s runs up the steering axis (s = 0 level with the front axle),
z points forward, square to the axis. The `steer` node sits at s = STEER_S.
"""
import math
import numpy as np

# contract
AXLE_R = np.array([0, .370, -.630])
AXLE_F = np.array([0, .370, .630])
TYRE_R = .370
BB = np.array([0, .345, -.190])
CRANK = .165
HEAD = math.radians(63)

# steering axis
FORK_OFFSET = .050          # axle ahead of the steering axis
STANCHION_Z = .036          # stanchions ahead of the steering axis, the dropouts add the rest
STANCHION_X = .0800
TRAVEL_F = .200
AX_UP = np.array([0, math.sin(HEAD), -math.cos(HEAD)])
AX_FW = np.array([0, math.cos(HEAD), math.sin(HEAD)])
AX_P0 = AXLE_F - FORK_OFFSET * AX_FW
STEER_S = .650
STEER_POS = AX_P0 + STEER_S * AX_UP
HT_BOT, HT_TOP = .608, .690  # head tube along s


def fork_to_world(p):
    p = np.asarray(p, float)
    return AX_P0 + p[..., 0:1] * np.array([1, 0, 0]) + p[..., 1:2] * AX_UP + p[..., 2:3] * AX_FW


# rear end: high single pivot, link and rocker driving the shock (y, z)
PIVOT = np.array([0, .470, -.200])     # main pivot, idler is concentric with it
T_REST = np.array([0, .525, -.345])    # top of the seatstays -> link
R1_REST = np.array([0, .600, -.310])   # link -> rocker
ROCK = np.array([0, .560, -.186])      # rocker pivot on the frame
R2_REST = np.array([0, .690, -.172])   # rocker -> shock
SHOCK_EYE = np.array([0, .736, .066])  # front shock eye on the down tube
CHAIN_X = -.058
N_RING, N_IDLER = 34, 16
R_RING = .0127 / (2 * math.sin(math.pi / N_RING))
R_IDLER = .0127 / (2 * math.sin(math.pi / N_IDLER))
COGS = [24, 21, 18, 16, 14, 12, 11]
COG_X0, COG_DX = -.0435, -.0040        # largest cog is inboard
ROTOR_XF, ROTOR_XR = .0480, .0565      # rotor planes
COG_ON = 5                             # chain rests on this cog (12T)


def seat_tube(y):
    """Centre line z of the seat tube at height y."""
    return -.182 - .300 * (y - .5)


def rotx(p, c, a):
    """Rotate p about the X axis through c by a (right-handed)."""
    p = np.asarray(p, float); d = p - c
    ca, sa = math.cos(a), math.sin(a)
    o = d.copy()
    o[..., 1] = ca * d[..., 1] - sa * d[..., 2]
    o[..., 2] = sa * d[..., 1] + ca * d[..., 2]
    return o + c


def linkage(a):
    """State of the rear linkage for swingarm.rotation.x = a. Returns node angles relative to the rest pose."""
    T = rotx(T_REST, PIVOT, a)
    L = np.linalg.norm(R1_REST - T_REST)
    lo, hi = -.2, 1.2
    f = lambda b: np.linalg.norm(rotx(R1_REST, ROCK, b) - T) - L
    # walk from 0 to the nearest root
    b, step = 0., 1e-4
    for _ in range(60):
        d = (f(b + step) - f(b - step)) / (2 * step)
        nb = b - f(b) / d
        if abs(nb - b) < 1e-10: b = nb; break
        b = nb
    R1 = rotx(R1_REST, ROCK, b); R2 = rotx(R2_REST, ROCK, b)
    ang = lambda v: math.atan2(-v[1], v[2])  # angle about +X of a vector in the YZ plane
    link = ang(R1 - T) - ang(R1_REST - T_REST)
    shock = ang(SHOCK_EYE - R2) - ang(SHOCK_EYE - R2_REST)
    length = np.linalg.norm(SHOCK_EYE - R2)
    axle = rotx(AXLE_R, PIVOT, a)
    return dict(swingarm=a, axle=axle, rocker=b, link=link, shock=shock, shock_len=length, T=T, R1=R1, R2=R2)


def swing_for_travel(t):
    """swingarm angle that lifts the rear axle by t metres."""
    lo, hi = 0., .8
    for _ in range(60):
        m = (lo + hi) / 2
        if rotx(AXLE_R, PIVOT, m)[1] - AXLE_R[1] < t: lo = m
        else: hi = m
    return lo


if __name__ == '__main__':
    for t in np.linspace(0, .2, 9):
        k = linkage(swing_for_travel(t))
        print(f"{t:.3f} a={k['swingarm']:.3f} axle z={k['axle'][2]:.4f} rocker={k['rocker']:.3f} link={k['link']:.3f} "
              f"shock={k['shock']:.3f} len={k['shock_len']:.4f} R1={k['R1'][1:].round(3)} gap={np.linalg.norm(k['R1']-k['axle'])-.37:.3f} R2={k['R2'][1:].round(3)}"
              f" tyre-to-seattube={(seat_tube(.62)-.024)-(k['axle'][2]+math.sqrt(max(0,.37**2-(.62-k['axle'][1])**2))):.3f}")
