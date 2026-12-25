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
    keep = np.zeros_like(a, bool); info = []
    for (ix, iy), b, t in seeds:
        y, x = int(iy * k), int(ix * k)
        win = lab[y - 25:y + 25, x - 25:x + 25]; ids = win[win > 0]
        l = np.bincount(ids).argmax()
        m = lab == l; ys, xs = np.where(m)
        info.append(dict(box=[int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1], base=[b[0] * k, b[1] * k], tip=[t[0] * k, t[1] * k], area=int((a * m).sum())))
        keep |= m
    a = a * keep
    if kind == 'pine':  # fewer dead orange needles: a wet forest is greener
        r, g, b = col[..., 0], col[..., 1], col[..., 2]
        dead = np.clip((r - g * 1.02) * 9, 0, 1) * (np.maximum(r, g) > .25)
        lum = col @ np.array([.3, .59, .11], np.float32)
        green = np.stack([lum * .82, lum * 1.12, lum * .55], -1)
        col = col * (1 - .75 * dead[..., None]) + green * .75 * dead[..., None]
    rgb = dilate(col, a > .75)
    Image.fromarray((np.dstack([rgb, a]) * 255 + .5).astype(np.uint8), 'RGBA').save(f'{WORK}/{kind}_spray.png')
    Image.fromarray(nor).save(f'{WORK}/{kind}_spray_n.png')
    json.dump(dict(size=a.shape[0], sprays=info), open(f'{WORK}/{kind}_spray.json', 'w'), indent=1)
    print(kind, [(i['box'], i['area']) for i in info])
