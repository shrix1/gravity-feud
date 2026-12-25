"""Later mountain (desert): quiver tree from the photoscan, decimated by scan_lods.py.  run: venv/bin/python quiver.py"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *
D = np.load(f'{WORK}/scan_quiver_1.npz'); S = 2.7; lods = []; tris = []
for n, k, m in (('diff', 'color', 'RGB'), ('nor_gl', 'normal', 'RGB'), ('arm', 'orm', 'RGB')):
    a = np.asarray(Image.open(f'{SRC}/quiver_tree_02/textures/quiver_tree_02_{n}_2k.jpg').convert(m).resize((1024, 1024), Image.BOX)).copy()
    if k == 'orm': a[..., 2] = 0
    Image.fromarray(a).save(f'{MASTERS}/desert_bark_{k}.png')
H = None
for l in range(3):
    P, U, N = D[f'p{l}'].astype(float) * S, D[f'u{l}'].astype(float), D[f'n{l}'].astype(float)
    if l == 0: low = P[(P[:, 1] > .15) & (P[:, 1] < .5)]; c = np.array([low[:, 0].mean(), .04, low[:, 2].mean()]); r = float(np.percentile(np.linalg.norm((low - c)[:, [0, 2]], axis=1), 80))
    P = P - c; H = H or P[:, 1].max(); key = np.round(np.c_[P, U] * 8192).astype(np.int64); _, f, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); P, N, uv = P[f], nrm(N[f]), np.c_[U[f][:, 0], 1 - U[f][:, 1]]; T = inv.reshape(-1, 3); T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
    h = np.clip(P[:, 1] / H, 0, 1); lods.append({'bark': [P, N, uv, np.c_[.25 * h ** 3, np.zeros(len(P)), np.clip(.45 + .7 * h, .4, 1), np.zeros(len(P))], T]}); tris.append(len(T))
write_glb(f'{WORK}/glb/quiver_1.glb', lods, dict(bark=dict(rough=.85, extras=dict(family='desert', color='plants/desert_bark_color.ktx2', normal='plants/desert_bark_normal.ktx2', orm='plants/desert_bark_orm.ktx2'))))
P = lods[0]['bark'][0]; jp = f'{WORK}/dead.json'; J = json.load(open(jp)); J['quiver_1'] = dict(fam='desert', tris=tris, height=float(P[:, 1].max()), radius=float(np.linalg.norm(P[:, [0, 2]], axis=1).max()), trunk=round(r, 3)); json.dump(J, open(jp, 'w'), indent=1); print(J['quiver_1'])
