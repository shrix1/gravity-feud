"""Step 7: turn the raw float bakes of preview/main.js into impostor masters.
<id>_imp_color.png  : albedo sRGB, A = coverage;  <id>_imp_normal.png : RGB = view-space normal * .5 + .5 (x right, y up, z to the viewer), A = occlusion.
usage: impostors.py bake|finish [id ...]"""
import sys, os, json, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from paths import *
from imgutil import dilate, coverage_scale
W, H, V = 256, 512, 8
ids = sys.argv[2:] or [f'tree{c}_{v}' for c in 'ABC' for v in (1, 2)]; os.makedirs(f'{WORK}/imp', exist_ok=True)
if sys.argv[1] == 'bake':
    j = dict(view=dict(w=64, h=64, dsf=1), jobs=[[dict(bake=f'/scr/work/glb/{i}.glb', lod=int(os.environ.get('IMP_LOD', 1))), f'{WORK}/imp/{i}.bin'] for i in ids]); json.dump(j, open(f'{WORK}/imp/jobs.json', 'w'))
    sys.exit(subprocess.run(['nice', '-n', '10', 'node', os.path.dirname(os.path.abspath(__file__)) + '/preview/run.mjs', f'{WORK}/imp/jobs.json']).returncode)
info = {}; jp = f'{WORK}/imp.json'
if os.path.exists(jp): info = json.load(open(jp))
for i in ids:
    m = json.load(open(f'{WORK}/imp/{i}.bin.json')); a = np.fromfile(f'{WORK}/imp/{i}.bin', np.float32).reshape(H, W * V, 8); n = np.maximum(a[..., 3:4], 1); cov = a[..., 3] / m['ss']; rgb = np.clip(a[..., :3] / n, 0, 1) ** (1 / 2.2)
    nn = a[..., 4:7] / np.maximum(np.linalg.norm(a[..., 4:7], axis=-1, keepdims=True), 1e-6); ao = a[..., 7:8] / n; C = np.zeros((H, W * V, 4), np.float32); N = C.copy()
    for k in range(V):
        s = np.s_[:, k * W:(k + 1) * W]; al = cov[s]; sol = al > .45; q = coverage_scale(al, .4, al.mean()); C[s] = np.dstack([dilate(rgb[s], sol), np.clip(al * q, 0, 1)]); x = dilate(np.dstack([nn[s], ao[s]]), al > .3, False); N[s] = np.dstack([x[..., :3] * .5 + .5, x[..., 3:]])
    sv = lambda x, t: Image.fromarray((np.clip(x, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA').save(f'{MASTERS}/{i}_imp_{t}.png'); sv(C, 'color'); sv(N, 'normal'); info[i] = dict(w=round(m['w'], 3), h=round(m['h'], 3), views=V); print(i, info[i], 'coverage %.3f' % cov.mean())
json.dump(info, open(jp, 'w'), indent=1)
