"""Tiling bark sets at 1K: colour, normal, ORM (R occlusion from the height map, G roughness, B metal = 0)."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from paths import *

for fam, src, gain, rough in (('fir', 'bark_brown_02', .92, .95), ('pine', 'pine_bark', 1.0, .95)):
    L = lambda m, c='RGB': np.asarray(Image.open(f'{SRC}/{src}/{m}.jpg').convert(c).resize((1024, 1024), Image.BOX)).astype(np.float32) / 255
    col, n, r, h = L('diff'), L('nor_gl') * 2 - 1, L('rough', 'L'), L('disp', 'L')
    wrap = dict(mode='wrap'); cav = h - ndi.gaussian_filter(h, 14, **wrap); cav2 = h - ndi.gaussian_filter(h, 50, **wrap)
    ao = np.clip(1 + 2.4 * np.minimum(cav, 0) + 1.3 * np.minimum(cav2, 0), .15, 1)
    # even out the very low frequencies so that the repeat does not show up as bands on a 28 m trunk
    low = np.stack([ndi.gaussian_filter(col[..., c], 120, **wrap) for c in range(3)], -1); col = col * (1 - .6 + .6 * col.mean((0, 1)) / np.maximum(low, .02))
    col = np.clip(col * gain * (.72 + .28 * ao)[..., None], 0, 1)
    n[..., :2] *= 1.25; n /= np.linalg.norm(n, axis=-1, keepdims=True)
    S = lambda a, nm: Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{MASTERS}/{fam}_bark_{nm}.png')
    S(col, 'color'); S(n * .5 + .5, 'normal'); S(np.dstack([ao, np.clip(r * rough, 0, 1), r * 0]), 'orm')
    print(fam, 'albedo', (col ** 2.2).mean((0, 1)).round(3), 'rough', r.mean().round(2), 'ao', ao.mean().round(2))
