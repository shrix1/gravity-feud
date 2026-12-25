"""Turns the raw CC0 recordings into the files the game loads.

  python tools/audio/build_assets.py <folder with the downloads> <scratch folder>

Needs numpy, scipy, ffmpeg (decoding) and macOS afconvert (AAC encoding). Writes public/assets/audio/*.m4a and
src/audio/samples.ts (offsets, loop points, sizes).

Loops: AAC adds an unknown number of padding samples at the front, and browsers disagree about removing them. So every loop is
written as a PERIODIC signal with ROLL seconds of extra material on both sides; any window of exactly `len` seconds loops cleanly
wherever the decoder puts time zero. Sprite offsets need an absolute zero instead, so sfx.m4a opens with a short chirp that the
game finds by correlation.
"""
import hashlib, json, os, subprocess, sys
import numpy as np
import scipy.signal as S
from scipy.io import wavfile

SRC, TMP = sys.argv[1], sys.argv[2]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public/assets/audio')
SR = 48000
ROLL = 0.15
rng = np.random.default_rng(7)
os.makedirs(TMP, exist_ok=True)
os.makedirs(OUT, exist_ok=True)


def load(name, a=0.0, b=None):
    f = next(os.path.join(SRC, n) for n in os.listdir(SRC) if n.startswith(name + '.'))
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-ar', str(SR), '-ac', '2', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)
    return x[int(a * SR): None if b is None else int(b * SR)]


def mono(x):
    return x.mean(1) if x.ndim > 1 else x


def filt(x, kind, f, order=2):
    return S.sosfilt(S.butter(order, f, kind, fs=SR, output='sos'), x, axis=0)


def db(v):
    return 20 * np.log10(max(float(v), 1e-9))


def kweight(x):
    x = S.lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0)
    return S.lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], x, axis=0)


def short_loud(x, win=0.05):
    """loudest `win` seconds, K weighted, in dB"""
    p = kweight(x) ** 2
    if p.ndim > 1:
        p = p.sum(1)
    n = min(len(p), int(win * SR))
    c = np.concatenate([[0], np.cumsum(p)])
    return 10 * np.log10(((c[n:] - c[:-n]) / n).max() + 1e-12)


def soft(x, lim=0.9):
    """transparent below 70 % of lim, rounded above"""
    k = lim * 0.7
    a = np.abs(x)
    return np.where(a <= k, x, np.sign(x) * (k + (lim - k) * np.tanh((a - k) / (lim - k))))


def level(x, target, win=0.05):
    """normalise the loudest moment; at most 6 dB of peak rounding"""
    g = 10 ** ((target - short_loud(x, win)) / 20)
    g = min(g, 2 * 0.9 / np.abs(x).max())
    return soft(x * g)


def shot(x, a, dur, target, attack=0.002, release=0.08, hp=None, lp=None):
    """cut one clean take: from a (just before the onset) for dur seconds"""
    y = mono(x)
    if hp: y = filt(y, 'hp', hp)
    if lp: y = filt(y, 'lp', lp)
    y = y[int(a * SR): int((a + dur) * SR)].copy()
    n, r = int(attack * SR), min(len(y), int(release * SR))
    y[:n] *= np.linspace(0, 1, n)
    y[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return level(y, target)


def even(x, win=0.4, lim=12):
    """slow automatic gain so that a loop has no loud and quiet parts to recognise"""
    m = np.sqrt(S.sosfiltfilt(S.butter(1, 1 / win, fs=SR, output='sos'), mono(x) ** 2).clip(1e-10))
    g = np.clip(np.median(m) / m, 10 ** (-lim / 20), 10 ** (lim / 20))
    return (x.T * g).T


def periodic(x, a, dur, xf):
    """x[a : a+dur] whose end melts into what came before a: one period of a seamless loop"""
    i, n, k = int(round(a * SR)), int(round(dur * SR)), int(round(xf * SR))
    y = x[i: i + n].copy()
    if k:
        t = np.linspace(0, 1, k)
        w = (np.sin(t * np.pi / 2), np.cos(t * np.pi / 2))
        if y.ndim > 1: w = tuple(v[:, None] for v in w)
        y[-k:] = y[-k:] * w[1] + x[i - k: i] * w[0]
    return y


def unroll(y, intro=None):
    r = int(ROLL * SR)
    head = y[-r:] if intro is None else intro
    return np.concatenate([head, y, y[:r]])


def loudness(x):
    p = (kweight(x) ** 2)
    p = p.sum(1) if p.ndim > 1 else p * 2
    n, h = int(.4 * SR), int(.1 * SR)
    c = np.concatenate([[0], np.cumsum(p)])
    st = np.arange(0, len(p) - n, h)
    b = (c[st + n] - c[st]) / n
    L = -0.691 + 10 * np.log10(b + 1e-12)
    g = b[L > -70]
    t = -0.691 + 10 * np.log10(g.mean()) - 10
    return -0.691 + 10 * np.log10(b[(L > -70) & (L > t)].mean())


def to_lufs(x, target):
    return soft(x * 10 ** ((target - loudness(x)) / 20), 0.89)


def encode(name, x, rate):
    x = np.asarray(x, np.float32)
    assert np.isfinite(x).all() and np.abs(x).max() < 1
    wav, out = os.path.join(TMP, name + '.wav'), os.path.join(OUT, name + '.m4a')
    wavfile.write(wav, SR, (x * 32767).round().astype(np.int16))
    subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', '-b', str(rate * 1000), '-q', '127', '-s', '2', wav, out], check=True)
    print('%-12s %7.2f s  %d ch  %6.1f kB  %6.1f LUFS  peak %5.1f' % (name, len(x) / SR, 1 if x.ndim == 1 else 2, os.path.getsize(out) / 1024, loudness(x), db(np.abs(x).max())))
    return os.path.getsize(out)


# ---------------------------------------------------------------------------------------------------- sprite of short sounds

takes = {}


def add(fam, y):
    takes.setdefault(fam, []).append(y)


# real freewheel ticks: the last ten seconds of a rear wheel spinning down
hub = filt(mono(load('bsb_0140')), 'hp', 900)
env = S.sosfiltfilt(S.butter(2, 300, fs=SR, output='sos'), np.abs(hub))
pk, _ = S.find_peaks(env[48 * SR:], height=env[48 * SR:].max() * .3, distance=int(.04 * SR))
pk += 48 * SR
for p in pk[[3, 7, 12, 17, 24, 31, 38, 45]]:
    y = hub[p - 96: p + 624].copy()
    y[:24] *= np.linspace(0, 1, 24)
    y[-240:] *= np.linspace(1, 0, 240) ** 2
    add('click', y / np.abs(y).max() * 0.85)

for n, a in [('bsb_1837', .535), ('bsb_1838', .853), ('bsb_1839', .862)]:
    add('land', shot(load(n), a, .34, -13, .001, .15))
for n, a, d in [('bsb_2452', .245, .5), ('bsb_2452', .872, .42), ('bsb_2453', .31, .62), ('bsb_2456', .82, .7)]:
    add('body', shot(load(n), a, d, -13, .002, .25, lp=5000))
for n, a, d in [('bsb_1771', .035, .5), ('bsb_1774', .09, .9), ('bsb_1776', .04, .9), ('bsb_1778', .07, .8), ('bsb_0247', .0, .95)]:
    add('metal', shot(load(n), a, d, -15, .001, .45, hp=420))
for n, a, d in [('bsb_0619', .55, .5), ('bsb_0619', 1.58, .75), ('bsb_0360', .15, .8), ('bsb_0361', .1, .6), ('bsb_0359', 2.15, .55)]:
    add('chain', shot(load(n), a, d, -18, .003, .2, hp=250))
for n, a in [('bsb_2459', .143), ('bsb_2460', .113), ('bsb_2461', .105), ('bsb_2463', .097)]:
    add('punch', shot(load(n), a, .22, -13, .0005, .16))
for n, a, d in [('bsb_1795', .08, .72), ('bsb_1796', .08, .8), ('bsb_1797', .05, .45), ('bsb_1799', .03, .45)]:
    add('whoosh', shot(load(n), a, d, -16, .03, .2))
add('slam', shot(load('oga_qubodup-crash'), .004, .5, -11, .0005, .3))
add('horn', shot(load('bsb_1829'), .085, .52, -16, .004, .15))
for n, a, d in [('bsb_0236', .05, 3.1), ('bsb_0237', .05, 4.0)]:
    add('cheer', shot(load(n), a, d, -19, .05, .9))

# mono loops played by the tyre model
loops = {}
loops['dirt'] = periodic(even(filt(load('bsb_1283', 6, 28), 'hp', 45)), 1.0, 11.0, .5)
loops['gravel'] = periodic(even(filt(load('bsb_1285', .8, 15.5), 'hp', 45)), 1.0, 11.0, .5)
loops['road'] = periodic(even(filt(load('bsb_1282', 20, 36), 'hp', 45)), 1.0, 7.0, .5)
loops['squeal'] = periodic(even(filt(load('bsb_1088', .15, 2.0), 'hp', 500), .1), .25, 1.4, .1)

chirp_n = 480
t = np.arange(chirp_n) / SR
chirp = .6 * np.hanning(chirp_n) * np.sin(2 * np.pi * (600 * t + (5000 - 600) / (2 * chirp_n / SR) * t * t))
parts, at = [np.zeros(int(.05 * SR)), chirp, np.zeros(int(.1 * SR))], 0
at = sum(map(len, parts))
spr, spr_loops = {}, {}
for fam, ys in takes.items():
    for y in ys:
        spr.setdefault(fam, []).append([at, len(y)])
        parts += [y, np.zeros(int(.06 * SR))]
        at += len(parts[-1]) + len(parts[-2])
for k, y in loops.items():
    y = soft(mono(y) * 10 ** ((-21 - loudness(mono(y))) / 20))
    r = int(ROLL * SR)
    spr_loops[k] = [at + r, len(y)]
    parts += [unroll(y), np.zeros(int(.06 * SR))]
    at += len(parts[-1]) + len(parts[-2])
sizes = {'sfx': encode('sfx', np.concatenate(parts), 112)}

# ---------------------------------------------------------------------------------------------------- ambience

amb = {}


def ambience(name, x, a, dur, xf, target, rate):
    y = to_lufs(periodic(x, a, dur, xf), target)
    amb[name] = {'start': ROLL * .6, 'len': dur}
    sizes[name] = encode(name, unroll(y), rate)


ambience('forest', filt(load('bsb_2749', 98, 134), 'hp', 120), 3, 28, 2.5, -24, 96)
ambience('wind', even(filt(load('bsb_0154', 10, 49), 'hp', 40), 3, 5), 3, 26, 2.5, -22, 96)
dry = filt(load('bsb_0908', 5, 33), 'hp', 900)
whistle = filt(load('bsb_0147', 46, 74), 'hp', 70)
whistle = np.stack([whistle[:, 0], np.roll(whistle[:, 0], int(7.3 * SR))], 1)
ambience('canyon', whistle * 10 ** ((-24 - loudness(whistle)) / 20) + dry * 10 ** ((-29 - loudness(dry)) / 20), 3, 22, 2.5, -23, 80)
ambience('creek', filt(load('bsb_0823', 34, 52), 'hp', 60), 2, 14, 1.5, -22, 96)
clap = filt(load('bsb_0019', 1.5, 22), 'hp', 120)
for n, a, at_s, pan in [('bsb_0236', .1, 3.5, .35), ('bsb_0237', .1, 8.0, .65), ('bsb_0236', .1, 12.2, .7)]:
    c = mono(load(n, a, a + 3.4))
    c *= np.hanning(len(c)) ** .5 * 10 ** ((loudness(clap) - 2 - loudness(c)) / 20)
    i = int(at_s * SR)
    clap[i:i + len(c)] += np.stack([c * np.cos(pan * np.pi / 2), c * np.sin(pan * np.pi / 2)], 1)
ambience('crowd', clap, 1.5, 15, 1.0, -21, 96)

# ---------------------------------------------------------------------------------------------------- music

music = {}


def song(name, src, start, a, dur, xf, bpm, rate=112):
    x = load(src)
    if start is None:  # loop from the first bar
        y = to_lufs(periodic(x, a, dur, xf), -15)
        full, st = unroll(y), ROLL
        music[name] = {'at': ROLL, 'start': ROLL * .6, 'len': dur, 'bpm': bpm}
    else:  # play from `start` once, then loop a .. a+dur
        y = periodic(x, a, dur, xf)
        g = 10 ** ((-15 - loudness(y)) / 20)
        intro = x[int(start * SR): int(round(a * SR))]
        full = soft(unroll(y, intro) * g, .89)
        full[:96] *= np.linspace(0, 1, 96)[:, None]
        music[name] = {'at': 0, 'start': (a - start) + ROLL * .3, 'len': dur, 'bpm': bpm}
    sizes[name] = encode(name, full, rate)


song('menu', 'oga_awake10_megaWall', None, 4 * 60 / 134, 64 * 60 / 134, 0, 134)
song('race_dnb', 'oga_ld47', None, 0, 96, 0, 160)
song('race_punk', 'oga_fastsong_0', 0, 24.9, 43.2, .02, 200)
song('race_break', 'oga_shortcuts', 40 * 60 / 165 * 3, 49.8182, 69.8182 - 16 * 60 / 165 * 0, .03, 165)
song('results', 'oga_death_-_w4ck_punk_rock_metal_heavy_badass_0', None, 61.796, 43.6364, .02, 110)

# ---------------------------------------------------------------------------------------------------- index

h = hashlib.sha256()
for n in sorted(sizes):
    h.update(open(os.path.join(OUT, n + '.m4a'), 'rb').read())
ess = sum(sizes[k] for k in ['sfx', *amb])
print('essentials %.2f MB, total %.2f MB' % (ess / 1e6, sum(sizes.values()) / 1e6))
w = lambda o: json.dumps(o, separators=(', ', ': ')).replace('"', "'")
rnd = lambda d: {k: {a: round(b, 6) for a, b in v.items()} for k, v in d.items()}
lines = ['// Written by tools/audio/build_assets.py. Do not edit.', '',
         '/** Changes when any file changes: used as a cache buster. */', "export const VERSION = '%s';" % h.hexdigest()[:8], '',
         '/** Marker chirp at the start of sfx.m4a: sample where it begins, and its length. All sprite numbers are 48 kHz samples. */',
         'export const MARK = { at: %d, len: %d, f0: 600, f1: 5000 };' % (int(.05 * SR), chirp_n), '',
         '/** One-shot takes: [offset, length] */', 'export const TAKES: Record<string, [number, number][]> = {']
lines += ['  %s: %s,' % (k, w(v)) for k, v in spr.items()]
lines += ['};', '', '/** Seamless mono loops: [offset, period] */', 'export const LOOPS: Record<string, [number, number]> = %s;' % w(spr_loops), '',
          '/** Stereo ambience loops, seconds */', 'export const AMBIENCE = {']
lines += ['  %s: %s,' % (k, w(v)) for k, v in rnd(amb).items()]
lines += ['} as const;', '', '/** Music, seconds: play from `at`, loop from `start` for `len` */', 'export const MUSIC = {']
lines += ['  %s: %s,' % (k, w(v)) for k, v in rnd(music).items()]
lines += ['} as const;', '', 'export const BYTES: Record<string, number> = %s;' % w(sizes), '']
open(os.path.join(ROOT, 'src/audio/samples.ts'), 'w').write('\n'.join(lines))
