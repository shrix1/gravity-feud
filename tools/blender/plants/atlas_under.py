"""Step 3b: undergrowth atlas. Fern fronds are cut straight out of the Poly Haven fern atlas and straightened,
everything else comes from bake_models.py / bake_boughs.py cells.   run: venv/bin/python atlas_under.py under|meadow"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from atlas import *

FROND = {'frond0': (150, 500), 'frond1': (350, 400), 'frond2': (540, 300), 'frond3': (705, 400), 'frond4': (515, 650)}
SETS = {   # cell -> (source, scale)
    'under': dict(size=(2048, 2048), fronds=dict(frond0=.52, frond1=.52, frond2=.52, frond3=.52, frond4=.52), cells=dict(grass0=1., grass1=1., grass2=.9, shrub0=1., shrub1=1., peri0=.9, peri1=.9, sorrel_top=.9, sorrel_side=.8, litter=1., twig0=1., twig1=1.)),
    'meadow': dict(size=(2048, 1024), fronds={}, cells=dict(dand0=1., dand_top=1., ursi0=.95, ursi_top=.95, dry0=1., shr3=1., grass0=.8, grass1=.8)),
    'desert': dict(size=(2048, 1024), fronds={}, cells=dict(sear0=1., sear1=1., shrub0=.8, dry0=.9)),
}


def frond(seed, k):
    d = f'{SRC}/fern_02/textures/fern_02_'; L = lambda n, m: np.asarray(Image.open(d + n).convert(m)).astype(np.float32) / 255
    col, al, nor = L('diff_2k.jpg', 'RGB'), L('alpha_2k.png', 'L'), L('nor_gl_2k.jpg', 'RGB') * 2 - 1; s = al.shape[0] / 900
    lab, _ = ndi.label(al > .3); y, x = int(seed[1] * s), int(seed[0] * s); w = lab[y - 30:y + 30, x - 30:x + 30]; m = ndi.binary_dilation(lab == np.bincount(w[w > 0]).argmax(), iterations=2)
    ys, xs = np.where(m); y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1; pad = 60; x0 -= pad; x1 += pad
    A = np.dstack([col, al * m, nor])[y0:y1, max(x0, 0):x1]; a = A[..., 3]
    # straighten: follow the middle of the outline, smoothed, and shift every row onto the centre line
    mid = np.array([(np.where(r > .5)[0].min() + np.where(r > .5)[0].max()) / 2 if (r > .5).any() else np.nan for r in a]); i = np.arange(len(mid)); mid = np.interp(i, i[~np.isnan(mid)], mid[~np.isnan(mid)]); mid = ndi.gaussian_filter1d(mid, 60, mode='nearest')
    W = A.shape[1]; gy, gx = np.mgrid[0:len(mid), 0:W].astype(np.float32); gx = gx + (mid - W / 2)[:, None]; B = np.dstack([ndi.map_coordinates(A[..., c] * (a if c != 3 else 1), [gy, gx], order=1) for c in range(7)])
    B = np.rot90(B, -1).copy(); n = B[..., 4:7].copy(); B[..., 4], B[..., 5] = n[..., 1], -n[..., 0]   # base left, tip right
    h, w = int(B.shape[0] * k), int(B.shape[1] * k); B = np.dstack([np.asarray(Image.fromarray(B[..., c]).resize((w, h), Image.BOX)) for c in range(7)]); q = np.maximum(B[..., 3:4], 1e-3)
    mpp = .00046 / k; return np.dstack([B[..., :3] / q, B[..., 3:4], B[..., 4:] / q, np.ones((h, w))]), mpp, 0., h / 2 * mpp, 'top'


if __name__ == '__main__':
    fam = sys.argv[1]; S = SETS[fam]; info = json.load(open(f'{WORK}/under_cells.json')); fir = json.load(open(f'{WORK}/fir_cells.json')); src = {}
    for n, k in S['fronds'].items(): src[n] = frond(FROND[n], k)
    raw = {}
    for n, k in S['cells'].items():
        f, c = (f'fir_{n}', fir[n]) if n == 'litter' else ('fir_dead' + n[-1], fir['dead' + n[-1]]) if n.startswith('twig') else (f'under_{n}', info[n]); raw[n] = (np.load(f'{WORK}/{f}.npy'), c, k)
    for g in [1., .95, .9, .85, .8, .75, .7]:
        cells = dict(src)
        for n, (a, c, k) in raw.items():
            k2 = k * g * .5; p = np.dstack([a[..., :3] * a[..., 3:4], a[..., 3:4], a[..., 4:] * a[..., 3:4]]); nh, nw = int(p.shape[0] * k2), int(p.shape[1] * k2)
            p = np.dstack([np.asarray(Image.fromarray(p[..., j]).resize((nw, nh), Image.BOX)) for j in range(8)]); q = np.maximum(p[..., 3:4], 1e-3); a2 = np.dstack([p[..., :3] / q, p[..., 3:4], p[..., 4:] / q]); a2[..., 7] = np.clip(a2[..., 7], .35, 1.3)
            if n.startswith('shrub') and fam == 'desert':   # leached, half dead
                l = a2[..., :3].mean(-1, keepdims=True); a2[..., :3] = np.clip(a2[..., :3] * .35 + l * np.array([1.25, 1.02, .66]) * .75, 0, 1)
            elif n.startswith('shrub'): a2[..., :3] = np.clip(a2[..., :3] * (.80, .92, .62), 0, 1)   # grey willow -> fresh wet green
            if n.startswith(('sorrel', 'peri')):   # garden pink -> the pale flowers of the forest floor, yellow leaves -> green
                R, G, B = a2[..., 0], a2[..., 1], a2[..., 2]; pk = np.clip((np.minimum(R, B) - G) * 6, 0, 1)[..., None]; l = a2[..., :3].max(-1, keepdims=True); a2[..., :3] = a2[..., :3] * (1 - .72 * pk) + l * np.array([.93, .90, .96]) * .72 * pk
                yl = np.clip((np.minimum(R, G * 1.2) - B * 2.2) * 5, 0, 1)[..., None] * (R > .5)[..., None]; a2[..., :3] = a2[..., :3] * (1 - .8 * yl) + a2[..., 1:2] * np.array([.42, .62, .14]) * .8 * yl
            cells[n] = (a2, c['px'] / k2, c['x0'], c['y0'] + c['H'] * c['px'], c['view'])
        if build(fam, *S['size'], cells): print('scale', g); break
