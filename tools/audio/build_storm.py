"""Rain and thunder, made from noise. Nothing recorded.

  python tools/audio/build_storm.py <scratch folder>   (with numpy and scipy installed)

Writes public/assets/audio/rain.m4a, thunder.m4a and src/audio/storm.ts. Needs macOS afconvert.
"""
import os, subprocess, sys
import numpy as np
import scipy.signal as S
from scipy.io import wavfile

TMP = sys.argv[1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public/assets/audio')
SR = 48000
ROLL = 0.15
rng = np.random.default_rng(23)
os.makedirs(TMP, exist_ok=True)


def shaped(n, curve):
    """noise with a given spectrum that repeats seamlessly after n samples; curve: (Hz, dB) points"""
    f = np.fft.rfftfreq(n, 1 / SR)
    g = np.interp(np.log10(np.maximum(f, 1)), np.log10([c[0] for c in curve]), [c[1] for c in curve])
    spec = 10 ** (g / 20) * np.exp(2j * np.pi * rng.random(len(f)))
    spec[0] = 0
    x = np.fft.irfft(spec, n)
    return x / np.sqrt(np.mean(x ** 2))


def ring(n, points):
    """slow curve through random points, closed in a circle"""
    k = np.linspace(0, len(points), n, endpoint=False)
    p = np.concatenate([points, points[:1]])
    i = k.astype(int)
    t = (1 - np.cos((k - i) * np.pi)) / 2
    return p[i] * (1 - t) + p[i + 1] * t


def encode(name, x, rate):
    wav, out = os.path.join(TMP, name + '.wav'), os.path.join(OUT, name + '.m4a')
    wavfile.write(wav, SR, np.clip(x * 32767, -32768, 32767).astype(np.int16))
    subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', '-b', str(rate * 1000), '-q', '127', '-s', '2', wav, out], check=True)
    return os.path.getsize(out)


# ---------------------------------------------------------------- rain
LEN = 17.0
n = int(LEN * SR)
sides = []
swell = ring(n, 0.82 + 0.36 * rng.random(9))
for ch in range(2):
    # the sheet: thousands of drops too far away to tell apart
    x = shaped(n, [(20, -40), (120, -22), (400, -12), (1200, -6), (3000, -3), (6000, -5), (10000, -10), (16000, -22), (24000, -50)]) * 0.17 * swell
    x += shaped(n, [(20, -8), (90, 0), (220, -10), (600, -40), (24000, -80)]) * 0.07
    sides.append(x)
out = np.stack(sides, 1)


def drop(freq, dur, noise):
    m = int(dur * SR)
    t = np.arange(m) / SR
    e = np.exp(-t / (dur / 5)) * (1 - np.exp(-t / 0.0002))
    tone = np.sin(2 * np.pi * freq * t * (1 + t * 6))
    return e * (tone * (1 - noise) + rng.standard_normal(m) * noise)


def scatter(count, freqs, durs, noise, loud):
    for _ in range(count):
        d = drop(np.exp(rng.uniform(*np.log(freqs))), rng.uniform(*durs), noise)
        a = loud * np.exp(rng.normal(0, 0.75))
        at = rng.integers(0, n)
        pan = rng.random()
        idx = (at + np.arange(len(d))) % n
        late = (idx + rng.integers(0, 24)) % n
        out[idx, 0] += d * a * np.cos(pan * np.pi / 2)
        out[late, 1] += d * a * np.sin(pan * np.pi / 2)


scatter(int(420 * LEN), (2200, 7500), (0.003, 0.012), 0.75, 0.4)  # on leaves
scatter(int(42 * LEN), (700, 2100), (0.012, 0.035), 0.18, 0.46)  # in puddles
scatter(int(9 * LEN), (260, 620), (0.03, 0.07), 0.25, 0.6)  # fat ones from the branches
band = S.sosfilt(S.butter(2, [1000, 9000], 'band', fs=SR, output='sos'), out[:, 0])
print('patter (3 = plain hiss, real rain 4 to 10): %.1f' % (np.mean(band ** 4) / np.mean(band ** 2) ** 2))
# as loud as the other places
out = np.tanh(out / np.sqrt(np.mean(out ** 2)) * 0.048 * 2) / 2
r = int(ROLL * SR)
rolled = np.concatenate([out[-r:], out, out[:r]])
size_rain = encode('rain', rolled, 96)

# ---------------------------------------------------------------- thunder
takes = []
track = [np.zeros((int(0.1 * SR), 2))]
for near in (1.0, 0.35):
    dur = 7.5
    m = int(dur * SR)
    t = np.arange(m) / SR
    y = np.zeros((m, 2))
    # the rumble: a chain of blows along the length of the flash, each rounder and lower than the one before
    blows = [(0.0, 1.0)] + sorted((float(rng.uniform(0.15, 4.6)), float(rng.uniform(0.25, 0.8))) for _ in range(13))
    for at, a in blows:
        rise, fall = 0.012 + at * 0.05 + (1 - near) * 0.12, rng.uniform(0.35, 1.1)
        u = np.maximum(t - at, 0)
        env = (1 - np.exp(-u / rise)) * np.exp(-u / fall) * (t >= at) * a * np.exp(-at * 0.33)
        cut = 1500 * near + 260 - min(at, 4) * (200 * near + 25)
        for ch in range(2):
            b = S.sosfilt(S.butter(2, [28, max(cut, 110)], 'band', fs=SR, output='sos'), rng.standard_normal(m))
            y[:, ch] += b / np.sqrt(np.mean(b ** 2)) * env
    if near > 0.8:
        # the crack: cloth being torn, very close
        for k in range(26):
            at = 0.02 + rng.exponential(0.09)
            i = int(at * SR)
            l = int(rng.uniform(0.004, 0.03) * SR)
            b = rng.standard_normal(l) * np.exp(-np.arange(l) / (l / 4)) * rng.uniform(0.5, 1.9)
            for ch in range(2):
                y[i:i + l, ch] += b * rng.uniform(0.5, 1)
    y *= np.minimum(1, (dur - t) / 1.6)[:, None]
    # small speakers cannot play 50 Hz: let it growl a little
    y = np.tanh(y / np.abs(y).max() * 2.6) * 0.8
    takes.append([sum(len(q) for q in track) / SR, dur])
    track += [y, np.zeros((int(0.3 * SR), 2))]
size_thunder = encode('thunder', np.concatenate(track), 80)

with open(os.path.join(ROOT, 'src/audio/storm.ts'), 'w') as f:
    f.write(f"""// Written by tools/audio/build_storm.py. Do not edit.

/** Seamless loop, seconds */
export const RAIN = {{ start: {ROLL * 0.6:.2f}, len: {LEN:g} }};
/** [offset, length] in seconds: right above, and far away */
export const THUNDER: [number, number][] = [{', '.join(f'[{a:.3f}, {b:g}]' for a, b in takes)}];
export const STORM_BYTES = {{ rain: {size_rain}, thunder: {size_thunder} }};
""")
print('rain', size_rain, 'thunder', size_thunder)
