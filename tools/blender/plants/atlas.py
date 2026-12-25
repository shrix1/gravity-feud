"""Step 3: pack baked cells into the leaf atlas of one family.
Out: masters/<fam>_leaf_color.png (RGBA), <fam>_leaf_normal.png and work/<fam>_atlas.json, where every cell knows
its metric frame (origin = stem base, +x along the bough) and its outline, so that the card builder can hug the picture.
run: venv/bin/python atlas.py fir 2048 2048"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from paths import *
from imgutil import dilate, half, coverage_scale

CUT = .4   # recommended alphaTest
REL = dict(big=.56, leader=.62, dead=.8)   # pictures that are only used from 15 m on need fewer texels


def maxrects(sizes, W, H, tries=400):
    """rectangle packing without rotation: best-short-side-fit over many random orders; returns positions or None"""
    rnd = np.random.default_rng(0); base = sorted(range(len(sizes)), key=lambda i: -sizes[i][0] * sizes[i][1])
    for t in range(tries):
        order = base if t == 0 else sorted(base, key=lambda i: -(sizes[i][0] * sizes[i][1]) * rnd.uniform(.4, 1.6)); free = [(0, 0, W, H)]; pos = [None] * len(sizes)
        for i in order:
            w, h = sizes[i]; best = None
            for x, y, fw, fh in free:
                if w <= fw and h <= fh:
                    sc = (min(fw - w, fh - h), max(fw - w, fh - h)) if t % 2 else (y + h, x)
                    if best is None or sc < best[0]: best = (sc, x, y)
            if best is None: break
            _, x, y = best; pos[i] = (x, y); nf = []
            for a, b, fw, fh in free:
                if x >= a + fw or x + w <= a or y >= b + fh or y + h <= b: nf.append((a, b, fw, fh)); continue
                if x > a: nf.append((a, b, x - a, fh))
                if x + w < a + fw: nf.append((x + w, b, a + fw - x - w, fh))
                if y > b: nf.append((a, b, fw, y - b))
                if y + h < b + fh: nf.append((a, y + h, fw, b + fh - y - h))
            nf = list(set(nf)); free = [r for r in nf if not any(q != r and q[0] <= r[0] and q[1] <= r[1] and q[0] + q[2] >= r[0] + r[2] and q[1] + q[3] >= r[1] + r[3] for q in nf)]
        else: return pos
    return None


GRADE = dict(fir=(.80, .95, .62), pine=(.86, .96, .66))   # photographed needles are greyer than a wet forest


def finish_cell(a, ao_mix=.6):
    """[H,W,8] premade cell -> albedo with a little baked occlusion, coverage-true alpha, normal"""
    al = a[..., 3]; ao = np.clip(a[..., 7], 0, 1.2); m = al > .5; ao = ao / max(ao[m].mean(), .1)
    rgb = np.clip(a[..., :3] * (1 - ao_mix + ao_mix * ao)[..., None], 0, 1)
    t = al.mean(); al = np.clip(al + .9 * (al - ndi.gaussian_filter(al, 1.3)), 0, 1)   # keep the gaps between needles open
    k = coverage_scale(al, CUT, min(t * 1.0, .98)); al = np.clip(al * k, 0, 1)
    return rgb, al, a[..., 4:7]


def outline(al, bx, by, n=48):
    """extent of the picture above / below the stem axis for n stations along the bough (pixels)"""
    H, W = al.shape; up = np.zeros(n); dn = np.zeros(n); m = al > .3
    for i in range(n):
        c = m[:, int(i * W / n):max(int((i + 1) * W / n), int(i * W / n) + 1)]; r = np.where(c.sum(1) > 0)[0]
        if len(r): up[i] = max(by - r.min(), 0); dn[i] = max(r.max() + 1 - by, 0)
    return up.tolist(), dn.tolist()


def build(fam, W, H, cells, shrink=1.0):
    PAD = 8; out = {}; ims = {}
    for name, (a, mpp, x0, ytop, view) in cells.items():
        rgb, al, n = finish_cell(a)
        if fam in GRADE: gm = np.clip((rgb[..., 1:2] - rgb[..., 0:1]) * 14 + .6, 0, 1); rgb = rgb * (1 - gm + gm * np.array(GRADE[fam]))
        ys, xs = np.where(al > .12); l, r, t, b = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        w = (r - l + 2 * PAD + 7) // 8 * 8; h = (b - t + 2 * PAD + 7) // 8 * 8
        R = np.zeros((h, w, 7), np.float32); R[PAD:PAD + b - t, PAD:PAD + r - l] = np.dstack([rgb, al, n])[t:b, l:r]
        ims[name] = R; bx = (0 - x0) / mpp - l + PAD; by = ytop / mpp - t + PAD   # stem base in cell pixels
        up, dn = outline(R[..., 3], bx, by); out[name] = dict(w=int(w), h=int(h), bx=float(bx), by=float(by), mpp=mpp, view=view, up=up, dn=dn, cov=float((R[..., 3] > CUT).mean()))
    names = list(ims); pos = maxrects([(out[n]['w'], out[n]['h']) for n in names], W, H)
    used = sum(o['w'] * o['h'] for o in out.values()) / (W * H)
    if pos is None: print('does not fit, area share', used); return None
    A = np.zeros((H, W, 7), np.float32)
    for n, (x, y) in zip(names, pos): out[n].update(x=int(x), y=int(y)); A[y:y + out[n]['h'], x:x + out[n]['w']] = ims[n]
    solid = A[..., 3] > .6; rgb = dilate(A[..., :3], solid); nn = dilate(A[..., 4:7], solid); nn /= np.maximum(np.linalg.norm(nn, axis=-1, keepdims=True), 1e-6)
    Image.fromarray((np.dstack([np.clip(rgb, 0, 1), A[..., 3]]) * 255 + .5).astype(np.uint8), 'RGBA').save(f'{MASTERS}/{fam}_leaf_color.png')
    Image.fromarray(((nn * .5 + .5) * 255 + .5).astype(np.uint8)).save(f'{MASTERS}/{fam}_leaf_normal.png')
    json.dump(dict(W=W, H=H, cut=CUT, cells=out), open(f'{WORK}/{fam}_atlas.json', 'w'))
    lum = rgb[solid] ** 2.2 @ np.array([.2126, .7152, .0722]); print(fam, 'area used %.2f' % used, 'mean linear albedo %.3f' % lum.mean(), {k: (v['w'], v['h'], round(v['cov'], 2)) for k, v in out.items()})
    return out


if __name__ == '__main__':
    fam, W, H = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); info = json.load(open(f'{WORK}/{fam}_cells.json'))
    gl = float(sys.argv[4]) if len(sys.argv) > 4 else 1.; cells = {}
    skip = sys.argv[5].split(',') if len(sys.argv) > 5 else []
    for n, c in info.items():
        if n in skip: continue
        a = np.load(f'{WORK}/{fam}_{n}.npy'); h, w = a.shape[0] // 2 * 2, a.shape[1] // 2 * 2; a = a[:h, :w]
        p = np.dstack([a[..., :3] * a[..., 3:4], a[..., 3:4], a[..., 4:] * a[..., 3:4]]); p = half(p); mpp = c['mpp']; shr = gl * next((v for k, v in REL.items() if n.startswith(k)), 1.)
        if shr != 1:
            nh, nw = int(p.shape[0] * shr), int(p.shape[1] * shr)
            p = np.dstack([np.asarray(Image.fromarray(p[..., k]).resize((nw, nh), Image.BOX if shr < .8 else Image.HAMMING)) for k in range(8)]); mpp /= shr
        q = np.maximum(p[..., 3:4], 1e-3); a = np.dstack([p[..., :3] / q, p[..., 3:4], p[..., 4:] / q])
        cells[n] = (a, mpp, c['x0'], c['y0'] + c['H'] * c['px'], c['view'])
    if not build(fam, W, H, cells): sys.exit(2)
