"""Numbers for docs/AUDIO.md.  python tools/audio/analyse.py <folder with full.wav sfx.wav bed.wav mus.wav amb.wav ...>"""
import re, sys, os
import numpy as np, scipy.signal as S
from scipy.io import wavfile
D = sys.argv[1]; SR = 48000
def load(n):
    sr, x = wavfile.read(os.path.join(D, n + '.wav')); assert sr == SR; return x.astype(np.float64)
def kw(x):
    x = S.lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0)
    return S.lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], x, axis=0)
def blocks(x, win, hop):
    p = (kw(x) ** 2).sum(1); n, h = int(win * SR), int(hop * SR); c = np.r_[0, np.cumsum(p)]; s = np.arange(0, len(p) - n, h)
    return s / SR, -0.691 + 10 * np.log10((c[s + n] - c[s]) / n + 1e-12)
def lufs(x):
    _, L = blocks(x, .4, .1); g = L[L > -70]
    if not len(g): return -99
    t = 10 * np.log10(np.mean(10 ** (g / 10))) - 10; g = g[g > t]; return 10 * np.log10(np.mean(10 ** (g / 10)))
def tp(x): return 20 * np.log10(max(np.abs(S.resample_poly(x[:, c], 8, 1)).max() for c in (0, 1)) + 1e-9)
print('%-10s %8s %9s %9s %10s %s' % ('file', 'LUFS', 'true peak', 'max 0.4 s', 'DC', 'bad samples'))
for f in sorted(os.listdir(D)):
    if f.endswith('.wav'):
        x = load(f[:-4]); _, L = blocks(x, .4, .1)
        print('%-10s %8.1f %9.2f %9.1f %10.6f %d' % (f[:-4], lufs(x), tp(x), L.max(), np.abs(x.mean(0)).max(), (~np.isfinite(x)).sum()))
if os.path.exists(os.path.join(D, 'bed.wav')):
    a, b = load('full'), load('bed'); n = min(len(a), len(b))
    script = open(os.path.join(os.path.dirname(__file__), 'ride.ts')).read()
    bands = [(40, 120), (120, 400), (400, 1200), (1200, 3500), (3500, 9000), (9000, 18000)]
    def band(x, t):
        i = int(t * SR); y = x[i:i + int(.25 * SR)]; n2 = 2048; w = np.hanning(n2)
        P = [sum((np.abs(np.fft.rfft(y[k:k + n2, c] * w)) ** 2 for c in (0, 1))) for k in range(0, len(y) - n2, n2 // 2)]
        P = np.max([[q[int(lo * n2 / SR):int(hi * n2 / SR) + 1].sum() for lo, hi in bands] for q in P], axis=0); return 10 * np.log10(P + 1e-9)
    print('\nevent                 level above the bed in its best band (dB), all bands', [f'{h}' for _, h in bands])
    for t, e in re.findall(r"\{ t: ([\d.]+), e: \{ t: '(\w+)'", script):
        d = band(a, float(t) + .005) - band(b, float(t) + .005)
        print('%6.2f %-12s %5.1f   %s' % (float(t), e, d.max(), np.round(d, 0).astype(int)))
