"""Step 6: masters -> KTX2 with hand-made mip chains, then decode and compare.
usage: encode.py name [name ...]; the kind follows from the name and from the RULES table."""
import sys, os, json, subprocess, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from paths import *
from imgutil import *

KTX = '/private/tmp/claude-501/s/528686449658/scratchpad/tools/bin/ktx'
# suffix -> (kind, codec, options)
UA = lambda l, q=2: ['--encode', 'uastc', '--uastc-quality', str(q), '--uastc-rdo', '--uastc-rdo-l', str(l), '--uastc-rdo-m', '--zstd', '19']
ET = lambda q: ['--encode', 'basis-lz', '--clevel', '3', '--qlevel', str(q)]
RULES = [('under_leaf_color', 'rgba', ET(255)), ('meadow_leaf_color', 'rgba', ET(255)), ('desert_leaf_color', 'rgba', ET(255)), ('_leaf_color', 'rgba', UA(1.5)), ('_leaf_normal', 'normal', UA(2.5)), ('_imp_color', 'imp', ET(255)), ('_imp_normal', 'normal4', UA(2.5)),
         ('_bark_color', 'rgb', ET(200)), ('_bark_normal', 'normal', UA(2.0)), ('_bark_orm', 'data', ET(160)), ('_dead_color', 'rgb', ET(220)), ('_dead_normal', 'normal', UA(2.5)), ('_dead_orm', 'data', ET(160))]


def chain(name, kind):
    im = np.asarray(Image.open(f'{MASTERS}/{name}.png')).astype(np.float32) / 255
    if kind in ('rgba', 'imp'):
        fam = name.split('_leaf')[0].split('_imp')[0]; H, W = im.shape[:2]
        if kind == 'imp': cells = [(k * W // 8, 0, (k + 1) * W // 8, H) for k in range(8)]
        else: j = json.load(open(f'{WORK}/{fam}_atlas.json')); cells = [(c['x'], c['y'], c['x'] + c['w'], c['y'] + c['h']) for c in j['cells'].values()]
        lin = im.copy(); lin[..., :3] = im[..., :3] ** 2.2; m = mips_rgba(lin, .4, cells)
        for a in m: a[..., :3] = np.clip(a[..., :3], 0, 1) ** (1 / 2.2)
        return m, 'R8G8B8A8_SRGB', 'srgb'
    if kind == 'rgb':
        m = [im[..., :3] ** 2.2]
        while min(m[-1].shape[:2]) > 1: m.append(half(m[-1]))
        return [a ** (1 / 2.2) for a in m], 'R8G8B8_SRGB', 'srgb'
    if kind == 'normal' and name.endswith(('_leaf_normal', 'dead_bark_normal')): im = half(im[..., :3] * 2 - 1); im = im / np.maximum(np.linalg.norm(im, axis=-1, keepdims=True), 1e-6) * .5 + .5   # half the colour resolution is plenty
    if kind == 'normal': return [a * .5 + .5 for a in mips_normal(im[..., :3] * 2 - 1)], 'R8G8B8_UNORM', 'linear'
    if kind == 'normal4': im = np.dstack([half(im[..., :3] * 2 - 1) * .5 + .5, half(im[..., 3:])])   # half resolution, lighting only
    if kind == 'normal4': return [np.dstack([a[..., :3] * .5 + .5, a[..., 3:]]) for a in mips_normal(np.dstack([im[..., :3] * 2 - 1, im[..., 3:]]))], 'R8G8B8A8_UNORM', 'linear'
    m = [half(im[..., :3]) if name.startswith('dead') else im[..., :3]]
    while min(m[-1].shape[:2]) > 1: m.append(half(m[-1]))
    return m, 'R8G8B8_UNORM', 'linear'


def run(name, out=None, opts=None):
    kind, o = next((k, o) for s, k, o in RULES if name.endswith(s)); o = opts or o
    dst = out or f"{OUT_TREES if '_imp_' in name else OUT_PLANTS}/{name}.ktx2"; os.makedirs(os.path.dirname(dst), exist_ok=True)
    m, fmt, tf = chain(name, kind); d = f'{WORK}/mip_{name}'; shutil.rmtree(d, ignore_errors=True); os.makedirs(d); fs = []
    for i, a in enumerate(m): f = f'{d}/{i:02d}.png'; Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f); fs.append(f)
    if 'uastc' not in o and kind == 'data': pass
    r = subprocess.run(['nice', '-n', '10', KTX, 'create', '--format', fmt, '--assign-tf', tf, '--levels', str(len(fs)), *o, *fs, dst], capture_output=True, text=True)
    if r.returncode: sys.exit(f'{name}: {r.stdout} {r.stderr}')
    dec = f'{d}/dec.png'; r = subprocess.run([KTX, 'extract', '--transcode', 'rgba8', '--level', '0', dst, dec], capture_output=True, text=True)
    if r.returncode: sys.exit(r.stderr)
    A = np.asarray(Image.open(dec).convert('RGBA')).astype(np.float32) / 255; B = m[0]; C = B.shape[2]; w = (B[..., 3:] > .4) if kind in ('rgba', 'imp') else np.ones(B.shape[:2] + (1,))
    ps = lambda a, b, w=1: round(float(-10 * np.log10(max((((a - b) ** 2) * w).sum() / max((np.broadcast_to(w, a.shape)).sum(), 1), 1e-9))), 1)
    rep = dict(bytes=os.path.getsize(dst), rgb=ps(A[..., :3], B[..., :3], w)); 
    if C == 4: rep['alpha'] = ps(A[..., 3:], B[..., 3:]); rep['cov'] = [round(float((x[..., 3] > .4).mean()), 4) for x in (B, A)]
    if kind in ('rgba', 'imp'): rep['mipcov'] = [round(float((a[..., 3] > .4).mean()), 3) for a in m[:7]]
    shutil.rmtree(d); print(name, B.shape[1], 'x', B.shape[0], 'KB', rep['bytes'] // 1024, rep, flush=True); return rep


if __name__ == '__main__':
    for n in sys.argv[1:]: run(n)
