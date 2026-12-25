"""Step 5b: mossy atlas for logs and stumps, their GLBs, and the standing dead snags.   run: venv/bin/python deadwood.py"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *
from imgutil import dilate
SC = {   # id: (source, quadrant, scale, sink, moss amount, brightness)
    'stump_1': ('tree_stump_01', (0, 0), 1.3, -.02, .22, .95), 'stump_2': ('tree_stump_02', (1, 0), 1.3, .02, .34, .95), 'log_1': ('dead_tree_trunk', (0, 1), 1.85, -.05, .62, .95), 'log_2': ('dead_tree_trunk_02', (1, 1), 1.22, -.22, .62, .95)}
Q = 1024


def texgrid(D, scale):
    """object-space normal y, height and position per texel of the scan's own UV layout, by splatting surface samples"""
    p, u, n = D['hp'], D['hu'], D['hn']; r = np.random.default_rng(0); T = len(p) // 3; p, u, n = p.reshape(T, 3, 3), u.reshape(T, 3, 2), n.reshape(T, 3, 3)
    e, f = u[:, 1] - u[:, 0], u[:, 2] - u[:, 0]; a = np.abs(e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]) / 2 * Q * Q; c = np.clip(np.ceil(a * 2.5), 3, 400).astype(int); i = np.repeat(np.arange(T), c); r1, r2 = np.sqrt(r.random(len(i))), r.random(len(i)); w = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], -1)[..., None]
    P, U, N = (p[i] * w).sum(1), (u[i] * w).sum(1), (n[i] * w).sum(1); x = np.clip((U[:, 0] % 1 * Q).astype(int), 0, Q - 1); y = np.clip(((1 - U[:, 1] % 1) * Q).astype(int), 0, Q - 1)
    g = np.zeros((Q, Q, 6), np.float32); m = np.zeros((Q, Q), bool); g[y, x] = np.c_[N, P * scale]; m[y, x] = 1; j = ndi.distance_transform_edt(~m, return_distances=False, return_indices=True); return g[j[0], j[1]], m


def noise3(p, f, seed):
    r = np.random.default_rng(seed); G = r.random((32, 32, 32)); return ndi.map_coordinates(G, ((p * f) % 32).reshape(-1, 3).T, order=1, mode='grid-wrap').reshape(p.shape[:-1])


if __name__ == '__main__':
    os.makedirs(f'{WORK}/glb', exist_ok=True); C = np.zeros((2 * Q, 2 * Q, 3), np.float32); NM = np.zeros_like(C); O = np.zeros_like(C); J = {}
    ms = np.asarray(Image.open(f'{SRC}/forrest_ground_01/diffuse.jpg').convert('RGB').resize((Q, Q), Image.BOX)).astype(np.float32) / 255; msn = np.asarray(Image.open(f'{SRC}/forrest_ground_01/normal_gl.jpg').convert('RGB').resize((Q, Q), Image.BOX)).astype(np.float32) / 255 * 2 - 1
    ex = dict(family='dead', color='plants/dead_bark_color.ktx2', normal='plants/dead_bark_normal.ktx2', orm='plants/dead_bark_orm.ktx2')
    for i, (src, (qx, qy), sc, sink, moss, br) in SC.items():
        D = np.load(f'{WORK}/scan_{i}.npz'); L = lambda k, m='RGB': np.asarray(Image.open(f'{SRC}/{src}/textures/{src}_{k}_2k.jpg').convert(m).resize((Q, Q), Image.BOX)).astype(np.float32) / 255
        col, nor, arm = L('diff') * br, L('nor_gl') * 2 - 1, L('arm'); g, m = texgrid(D, sc); n, p = g[..., :3], g[..., 3:]; n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
        up = n[..., 1] + .55 * nor[..., 1] * 0 + .95 * (noise3(p, 2.4, 1) - .5) + .8 * (noise3(p, 6.5, 2) - .5) + .5 * (noise3(p, 21, 3) - .5) + .3 * (noise3(p, 60, 4) - .5) + .8 * (1 - arm[..., 0]); edge = 1.02 - .62 * moss; k = np.clip((up - edge) / .34, 0, 1); k = k * k * (3 - 2 * k)
        lum = ms @ np.array([.3, .6, .1]); d = np.clip(lum / lum.mean(), .4, 1.9)[..., None]; hue = noise3(p, 3.1, 5)[..., None]; mc = (np.array([.165, .195, .075]) * (1 - hue) + np.array([.27, .275, .10]) * hue) * (d ** .8) * (.8 + .4 * noise3(p, 40, 6)[..., None])
        col = col * (1 - k[..., None]) * (1 - .25 * np.clip(.35 - k, 0, .35)[..., None]) + mc * k[..., None]; nn = nor * (1 - k[..., None] * .75) + msn * k[..., None] * .75; nn /= np.maximum(np.linalg.norm(nn, axis=-1, keepdims=True), 1e-6)
        orm = np.dstack([arm[..., 0] * (1 - .15 * k), arm[..., 1] * (1 - k) + .95 * k, arm[..., 0] * 0]); sl = np.s_[qy * Q:(qy + 1) * Q, qx * Q:(qx + 1) * Q]; solid = ndi.binary_dilation(m, iterations=1); C[sl] = dilate(col, solid, False); NM[sl] = nn; O[sl] = orm
        lods = []; tris = []
        for l in range(3):
            P, U, N = D[f'p{l}'].astype(float) * sc, D[f'u{l}'].astype(float), D[f'n{l}'].astype(float); mid = [(P[:, 0].min() + P[:, 0].max()) / 2, 0, (P[:, 2].min() + P[:, 2].max()) / 2] if l == 0 else mid
            if l == 0: y0 = np.percentile(P[:, 1], 2) if i.startswith('log') else 0
            P = P - mid - [0, y0 - sink * 1, 0]; uv = np.c_[(U[:, 0] % 1 + qx) / 2, (1 - U[:, 1] % 1 + qy) / 2]; key = np.round(np.c_[P, uv] * 8192).astype(np.int64); _, f, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
            P, uv, N = P[f], uv[f], nrm(N[f]); ao = np.clip(.45 + P[:, 1] / .25 * .55, .4, 1) * np.clip(.8 + .2 * N[:, 1], .5, 1); T = inv.reshape(-1, 3); T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
            lods.append({'bark': [P, N, uv, np.c_[np.zeros(len(P)), np.zeros(len(P)), ao, np.zeros(len(P))], T]}); tris.append(len(T))
        write_glb(f'{WORK}/glb/{i}.glb', lods, dict(bark=dict(rough=.9, extras=ex))); P = lods[0]['bark'][0]; J[i] = dict(fam='dead', tris=tris, height=float(P[:, 1].max()), radius=float(np.linalg.norm(P[:, [0, 2]], axis=1).max()), size=(P.max(0) - P.min(0)).round(3).tolist(), box=[P.min(0).round(3).tolist(), P.max(0).round(3).tolist()]); print(i, J[i], flush=True)
    S = lambda a, n: Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{MASTERS}/dead_bark_{n}.png'); S(C, 'color'); S(NM * .5 + .5, 'normal'); S(O, 'orm')

    # ---- standing dead trunks: fir bark, ragged broken top, bare stubs
    at = Atlas('fir'); TILE = 1.15
    for i, seed, H, lean in (('snag_1', 5, 8.3, .35), ('snag_2', 17, 5.6, -.2)):
        r = np.random.default_rng(seed); ph = r.uniform(0, 6.28, 6); ax = lambda h: np.array([lean * (h / H) ** 1.6, h, .12 * math.sin(h * .7 + ph[0]) - .12 * math.sin(ph[0])]); R = .20
        rad0 = lambda h: R * (1.04 - .42 * h / H) * (1 + .55 * math.exp(-max(h, 0) / .3)); stubs = [(H * r.uniform(.22, .95), r.uniform(0, 6.28), r.uniform(.12, .6) if r.random() < .6 else r.uniform(.6, 1.3), r.uniform(-20, 25)) for _ in range(20)]
        col = lambda p: np.c_[np.zeros(len(p)), np.zeros(len(p)), np.clip(.35 + p[:, 1] / .8, .35, 1), np.clip(1.15 - p[:, 1] / 2.6, 0, 1)]; lods = []; tris = []
        spike = lambda th: .40 * np.abs(np.sin(1.5 * th + ph[1])) ** 1.2 * (.6 + .4 * np.sin(5 * th + ph[2])) + .16 * np.sin(9 * th + ph[3]) ** 2 + .5 * np.clip(np.cos(th - ph[4]), 0, 1) ** 2
        for l, (sd, hs, ns) in enumerate(((22, [0, .12, .3, .6, 1.1, 1.9, 2.9, 4, 5.2, 6.5, 7.6], 20), (12, [0, .3, 1.1, 2.9, 5.2], 10), (6, [0, .8], 3))):
            b, lf = Buf(), Buf(); hs = [h for h in hs if h < H - .7] + [H - .55]; lob = lambda th, h: 1 + .10 * np.sin(3 * th + ph[1] + h * .3) * math.exp(-h / 1.5) + .035 * np.sin(5 * th + h) + .02 * np.sin(2 * th - h * 1.7)
            tube(b, [ax(h) - UP * (.3 if h == 0 else 0) for h in hs], lambda q, th: rad0(hs[q]) * lob(th, hs[q]), sd, TILE, col, twist=.17)
            # splintered crown: outer wall runs up into spikes, an inner wall closes the hollow
            th = np.linspace(0, 2 * math.pi, sd + 1); h0 = H - .55; k0 = rad0(h0) * lob(th, h0); d = np.c_[np.cos(th), th * 0, np.sin(th)]; T = nrm(ax(h0 + .05) - ax(h0)); base = b.p[0].reshape(-1, sd + 1, 3)[-1]; cc = base[:-1].mean(0); out = base - cc; up = spike(th); up[-1] = up[0]
            jag = np.where(np.arange(sd + 1) % 2 == 0, 1., .62) if l < 2 else np.ones(sd + 1); jag[-1] = jag[0]; top = cc + out * .86 + T * (.08 + up * jag)[:, None]; inn = cc + out * .45 + T * (.02 + up * .25)[:, None]; n1 = nrm(nrm(out) + T * .06); uv0 = b.uv[0].reshape(-1, sd + 1, 2)[-1]
            V = np.concatenate([base, top, top, inn, np.tile(cc - T * .12, (sd + 1, 1))]); N = np.concatenate([n1, n1, nrm(T * .5 - out / k0.mean() * .6), nrm(T * .7 - out / k0.mean() * .5), np.tile(T, (sd + 1, 1))]); uu = uv0[:, 0]; vv = uv0[:, 1]
            uv = np.concatenate([uv0, np.c_[uu, vv - (up * jag) / TILE], np.c_[uu * .6 + .37, vv - .3], np.c_[uu * .6 + .37, vv - .1], np.c_[uu * .6 + .37, vv]]); F = []; m = sd + 1
            for a in (0, 2, 3):
                for j in range(sd): q = a * m + j; F += [(q, q + m, q + m + 1), (q, q + m + 1, q + 1)]
            F = np.array(F); e = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]); fl = (e * N[F].sum(1)).sum(1) < 0; F[fl] = F[fl][:, ::-1]; cl = col(V); cl[2 * m:, 2] *= .55; b.add(V, N, uv, cl, F)
            for h, az, L, pt in stubs[:ns]:
                if h > H - .7: continue
                dd = np.array([math.cos(az), 0, math.sin(az)]); o = ax(h) + dd * rad0(h) * .6; q = [0, .5, 1] if l == 0 and L > .35 else [0, 1]; rr = .012 + .02 * min(L, 1); P2 = lambda t: o + dd * L * t * math.cos(math.radians(pt)) + UP * (L * t * math.sin(math.radians(pt)) - .12 * L * t * t)
                tube(b, [P2(t) for t in q], [rr * (1 - .6 * t) for t in q], 4 if l == 0 else 3, .5, col, urep=1)
                if L > .75 and l < 2: roof(lf, at, f'dead{int(h * 10) % 2}', lambda x: P2(x / L), UP, 1, L / at.length('dead0') * 1.3, 0, 1.2, lambda p: np.c_[np.full(len(p), .3), np.full(len(p), h % 1), np.ones(len(p)), np.ones(len(p))], lambda p, U, S: nrm(U + S * .2))
            x = {'bark': b}; 
            if lf.p: x['leaf'] = lf
            lods.append(x); tris.append(b.tris + lf.tris)
        write_glb(f'{WORK}/glb/{i}.glb', lods, dict(bark=dict(rough=.92, extras=dict(family='fir', color='plants/fir_bark_color.ktx2', normal='plants/fir_bark_normal.ktx2', orm='plants/fir_bark_orm.ktx2')), leaf=dict(leaf=1, rough=.8, extras=dict(family='fir', color='plants/fir_leaf_color.ktx2', normal='plants/fir_leaf_normal.ktx2'))))
        P = b.arr()[0] if 0 else lods[0]['bark'].arr()[0]; J[i] = dict(fam='fir', tris=tris, height=float(P[:, 1].max()), radius=float(np.linalg.norm(P[:, [0, 2]], axis=1).max()), trunk=R); print(i, J[i], flush=True)
    jp = f'{WORK}/dead.json'; json.dump({**(json.load(open(jp)) if os.path.exists(jp) else {}), **J}, open(jp, 'w'), indent=1)
