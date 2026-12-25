"""Stage 3: hand the finished parts, the node tree and the linkage table to assemble.mjs."""
import json, math, os
import numpy as np
from dims import *
from atlas import corner_normals, tri_split
import preview, textures


def grip_nodes():
    import part_cockpit as pc
    out = {}
    for s, k in ((1, 'grip_l'), (-1, 'grip_r')):
        m = np.array([s, 1, 1]); X = pc.D * m; Y = np.array([0, 1., 0]); Y = Y - X * (X @ Y); Y /= np.linalg.norm(Y); R = np.stack([X, Y, np.cross(X, Y)], 1)
        w = math.sqrt(max(0, 1 + np.trace(R))) / 2
        q = [(R[2, 1] - R[1, 2]) / (4 * w), (R[0, 2] - R[2, 0]) / (4 * w), (R[1, 0] - R[0, 1]) / (4 * w), w] if w > .1 else None
        if q is None:  # half turn: read the axis from the diagonal
            y = math.sqrt(max(0, (1 + R[1, 1] - R[0, 0] - R[2, 2]))) / 2; q = [(R[0, 1] + R[1, 0]) / (4 * y), y, (R[1, 2] + R[2, 1]) / (4 * y), (R[0, 2] - R[2, 0]) / (4 * y)]
        p = pc.GRIP_C * m - [0, STEER_S, 0]; out[k] = dict(parent='steer', t=[float(v) for v in p], r=[float(v) for v in q])
    return out


def rig():
    """Linkage table: what every rear suspension node does for a given wheel travel."""
    from part_drive import CHAIN_LOW_E, CHAIN_LOW_P, CHAIN_LOW_L, CHAIN_LOW_A
    from build import nodes
    nd = nodes(); L0 = float(np.linalg.norm(SHOCK_EYE - R2_REST)); zc = L0 - .064 - .0265; rows = []
    for t in np.linspace(0, .2, 11):
        k = linkage(swing_for_travel(t)); d = SHOCK_EYE - k['R2']; P = rotx(CHAIN_LOW_P, PIVOT, k['swingarm']); e = CHAIN_LOW_E - P; comp = L0 - k['shock_len']
        rows.append(dict(travel=t, swingarm=k['swingarm'], link=k['link'] - k['swingarm'], rocker=k['rocker'], shock=math.atan2(-d[1], d[2]), shock_shaft_z=comp, shock_coil_sz=1 - comp / zc,
                         chain_lower=math.atan2(-e[1], e[2]) - k['swingarm'], chain_lower_sz=float(np.linalg.norm(e)) / CHAIN_LOW_L, axle_y=k['axle'][1], axle_z=k['axle'][2]))
    cols = list(rows[0]); return dict(note='rows run from 0 to 0.20 m of rear wheel travel; angles are absolute rotation.x values, *_sz are scale.z, shock_shaft_z is position.z', columns=cols, rows=[[round(float(r[c]), 5) for c in cols] for r in rows])


def run(out):
    from build import nodes, collect
    import part_drive, part_wheels
    from build import world_of
    os.makedirs(out, exist_ok=True); parts = textures.load(); nd = nodes(); wm = world_of(nd)
    N = {k: dict(parent=p, t=[float(v) for v in t], r=[math.sin(r / 2), 0, 0, math.cos(r / 2)]) for k, (p, t, r) in nd.items()}
    N.update(grip_nodes())
    import part_saddle; N['seat'] = dict(parent='bike', t=[float(v) for v in part_saddle.SAD], r=[0, 0, 0, 1])
    import lowparts
    low = lowparts.build(parts, wm); own = {(d['node'], d['replaces'], d['lods'][0]) for d in low}
    lods = lambda k, m: [0] if m.mat in ('rubber', 'chain') else [0] + [l for l in (1, 2) if (k, 'grip' if m.mat == 'grip' else m.name, l) not in own]
    items = [dict(node=k, m=m, lods=lods(k, m)) for k, m in parts] + low
    for lod in (1, 2):
        items += [dict(node=n, m=part_wheels.tyre(lod), lods=[lod], fixed=1) for n in ('wheel_front', 'wheel_rear')]
        for k, sp, m in part_drive.chain_strip(lod):
            if sp == 'world': A = np.linalg.inv(wm[k]); m = m.xf(A[:3, :3], A[:3, 3])
            items.append(dict(node=k, m=m, lods=[lod], fixed=1))
    meta = []; blob = []; off = 0
    for it in items:
        m = tri_split(it['m']); F = np.array(m.f); n = len(F) * 3
        a = np.hstack([m.v[F].reshape(-1, 3), corner_normals(m).reshape(-1, 3), np.array(m.uv, float).reshape(-1, 2) * [1, -1] + [0, 1]]).astype(np.float32)
        meta.append(dict(node=it['node'], name=m.name or m.mat, mat=preview.ALIAS.get(m.mat, m.mat), lods=it['lods'], fixed=it.get('fixed', 0), offset=off, count=n)); blob.append(a.tobytes()); off += len(blob[-1])
    mats = {k: dict(color=list(preview.PRIMARY if k == 'paint' else c), roughness=r, metallic=me) for k, (c, r, me) in preview.PBR.items()}
    json.dump(dict(nodes=N, parts=meta, materials=mats), open(f'{out}/src.json', 'w')); open(f'{out}/src.bin', 'wb').write(b''.join(blob)); json.dump(rig(), open(f'{out}/bike_rig.json', 'w'), indent=1)
    print('exported', len(meta), 'parts', off // 1024, 'KiB')
