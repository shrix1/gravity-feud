"""Step 1: isolate the photographed needle sprays of the Poly Haven fir / pine atlases.
Writes <kind>_spray.png (RGBA, colour dilated under the alpha), <kind>_spray_n.png and <kind>_spray.json
(pixel box, stem base, stem tip per spray). run: venv/bin/python sprays.py"""
import json, sys, os
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from paths import *
from imgutil import dilate

# seeds are points inside each spray, in 900 px atlas coordinates: (inside, stem base, stem tip)
SEEDS = {
    'fir': [((275, 200), (275, 280), (260, 45)), ((504, 150), (503, 205), (505, 92)), ((735, 220), (728, 330), (748, 40)),
            ((391, 320), (392, 340), (398, 262)), ((490, 330), (487, 357), (459, 236)), ((430, 560), (434, 697), (447, 362)),
            ((710, 640), (710, 745), (755, 410))],
    'pine': [((116, 200), (124, 398), (110, 60)), ((700, 390), (590, 428), (838, 350))],
}
for kind, seeds in SEEDS.items():
    d = f'{SRC}/{kind}_tree_01_cards/'
    col = np.asarray(Image.open(d + 'twig_diffuse.jpg').convert('RGB')).astype(np.float32) / 255
    a = np.asarray(Image.open(d + 'twig_alpha.jpg').convert('L')).astype(np.float32) / 255
    nor = np.asarray(Image.open(d + 'twig_normal_gl.jpg').convert('RGB'))
    lab, n = ndi.label(ndi.binary_dilation(a > .35, iterations=3))
    k = a.shape[0] / 900
    if kind == 'pine':  # fewer dead orange needles: a wet forest is greener
        r, g, b = col[..., 0], col[..., 1], col[..., 2]
        dead = np.clip((r - g * 1.02) * 9, 0, 1) * (np.maximum(r, g) > .25)
        lum = col @ np.array([.3, .59, .11], np.float32)
        green = np.stack([lum * .82, lum * 1.12, lum * .55], -1)
        col = col * (1 - .75 * dead[..., None]) + green * .75 * dead[..., None]
    # every spray gets its own cell on a new sheet, so that no neighbour leaks into its box
    S = 2048; sheet = np.zeros((S, S, 4), np.float32); sheet[..., :3] = (.2, .25, .12); shn = np.full((S, S, 3), (128, 128, 255), np.uint8)
    info = []; cx = cy = rowh = 0; pad = 12
    for (ix, iy), b, t in seeds:
        y, x = int(iy * k), int(ix * k)
        win = lab[y - 25:y + 25, x - 25:x + 25]; ids = win[win > 0]
        m = lab == np.bincount(ids).argmax(); ys, xs = np.where(m)
        x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1; w, h = x1 - x0, y1 - y0
        if cx + w + 2 * pad > S: cx = 0; cy += rowh; rowh = 0
        sl = np.s_[y0:y1, x0:x1]; al = a[sl] * m[sl]; rgb = dilate(col[sl], al > .75)
        dst = np.s_[cy + pad:cy + pad + h, cx + pad:cx + pad + w]
        sheet[dst] = np.dstack([rgb, al]); shn[dst] = nor[sl]
        ox, oy = cx + pad - x0, cy + pad - y0
        info.append(dict(box=[int(cx + pad), int(cy + pad), int(cx + pad + w), int(cy + pad + h)], base=[b[0] * k + ox, b[1] * k + oy], tip=[t[0] * k + ox, t[1] * k + oy], area=int(al.sum())))
        cx += w + 2 * pad; rowh = max(rowh, h + 2 * pad); assert cy + rowh <= S
    Image.fromarray((np.clip(sheet, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA').save(f'{WORK}/{kind}_spray.png')
    Image.fromarray(shn).save(f'{WORK}/{kind}_spray_n.png')
    json.dump(dict(size=S, sprays=info), open(f'{WORK}/{kind}_spray.json', 'w'), indent=1)
    print(kind, [(i['box'], i['area']) for i in info])
