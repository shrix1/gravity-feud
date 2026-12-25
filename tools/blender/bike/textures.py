"""Stage 2: atlas, ambient occlusion, dust, paint graphics, tyre and chain tiles."""
import os, math, pickle, time
import numpy as np
import bpy
import atlas
from atlas import *
from dims import *

STATE = os.path.join(os.environ.get('BIKE_CACHE', '/private/tmp/claude-501/s/528686449658/scratchpad/bike/cache'), 'state.pkl')


def save_img(path, rgb, fmt='PNG', q=90):
    """rgb [H,W,C] 0..1, row 0 = bottom (v = 0), data as is (no colour transform)."""
    h, w, c = rgb.shape; im = bpy.data.images.new('o', w, h, alpha=c == 4); im.colorspace_settings.name = 'Non-Color'
    a = np.ones((h, w, 4), np.float32); a[..., :c] = np.clip(rgb, 0, 1); im.pixels.foreach_set(a.ravel()); im.filepath_raw = path; im.file_format = fmt
    s = bpy.context.scene; s.render.image_settings.file_format = fmt; s.render.image_settings.quality = q; s.render.image_settings.color_mode = 'RGBA' if c == 4 else 'RGB'; s.render.image_settings.compression = 95 if fmt == 'PNG' else 15
    s.view_settings.view_transform = 'Raw'; im.save(filepath=path, quality=q); bpy.data.images.remove(im)


def load(): return pickle.load(open(STATE, 'rb'))['parts']


# ---------------------------------------------------------------- graphics on the paint
def edge(d, w=.0006): return 1 - sst(-w, w, d)          # antialiased inside of a distance


def band(x, a, b, w=.0006): return edge(a - x, w) * edge(x - b, w)


def graphics(P, N, part_name, node, px=.0008):
    """Two-tone race livery, original shapes only. Returns secondary, accent (primary = the rest)."""
    x, y, z = P[:, 0], P[:, 1], P[:, 2]; ax = np.abs(x); sec = np.zeros(len(P), np.float32); acc = sec.copy(); w = px
    if part_name == 'frame':
        d = np.array([.454, .398]); L = np.linalg.norm(d); d = d / L       # along the down tube (y, z), 0 at the bottom bracket end
        t = (y - .418) * d[0] + (z + .136) * d[1]; n = (y - .418) * -d[1] + (z + .136) * d[0]; n = -n   # n > 0 towards the front wheel
        n = -((y - .418) * d[1] - (z + .136) * d[0])
        on_dt = n > -.050
        # dark lower frame that climbs the down tube in three slanted shards
        s = t + .55 * n
        dark = edge(s - .115, w)
        dark = np.maximum(dark, band(s, .127, .157, w)); dark = np.maximum(dark, band(s, .172, .185, w))
        sec = np.maximum(sec, dark * on_dt); sec = np.maximum(sec, edge(y - .455 + .30 * (z + .19), w))
        # accent wedge along the side recess
        k = np.abs(n - .001); wedge = edge(k - np.interp(t, [.215, .245, .500, .530], [0, .0085, .0050, 0]), w) * band(t, .215, .530, w) * (ax > .020)
        acc = np.maximum(acc, wedge)
        # top tube: dark spine with an accent pin line, only on faces that look up
        u = (y - .737) * .43 / .488 + (z + .236) * .90; tt = (y > .73) & (z < .235) & (y > .70 + .42 * (z + .26))
        up = N[:, 1] > .35; pt = np.interp(u, [.0, .06, .40, .49], [.0145, .0100, .0125, .0145])
        spine = edge(ax - pt, w) * band(u + .8 * ax, .055, .425, w) * tt * up; sec = np.maximum(sec, spine)
        sec = np.maximum(sec, tt * up * edge(ax - .018, w) * band(u + .8 * ax, .437, .445, w))
        # seat tube collar band
        acc = np.maximum(acc, band(y + .3 * (z + .2), .728, .7335, w) * (z < -.20) * (y < .765) * (y > .70))
        # head tube flash
        sec = np.maximum(sec, edge(.952 - y - .5 * (.27 - z), w) * (z > .20))
    elif part_name == 'swingarm':
        r = np.hypot(y - AXLE_R[1], z - AXLE_R[2]); q = -z
        sec = np.maximum(sec, edge(.115 - r, w) * 0 + edge(r - .105 + .35 * (y - .39), w))
        sec = np.maximum(sec, band(r + .35 * (y - .39), .118, .128, w)); acc = np.maximum(acc, band(r + .35 * (y - .39), .1055, .1105, w))
    elif part_name == 'lowers':
        s = (y - AX_P0[1]) * AX_UP[1] + (z - AX_P0[2]) * AX_UP[2]; f = (y - AX_P0[1]) * AX_FW[1] + (z - AX_P0[2]) * AX_FW[2]
        k = s + .45 * np.abs(f - .038); sec = np.maximum(sec, edge(k - .105, w)); sec = np.maximum(sec, band(k, .118, .136, w)); sec = np.maximum(sec, band(k, .149, .155, w))
        acc = np.maximum(acc, band(k, .166, .172, w))
        acc = np.maximum(acc, edge(np.abs(f - .038) - np.interp(s, [.19, .20, .30, .312], [0, .006, .0035, 0]), w) * band(s, .19, .312, w) * (ax > .088))
    return sec, acc


def rim_decal(P, node, w=.0008):
    """Accent dashes on the rim walls, three groups per wheel."""
    c = AXLE_F if node == 'wheel_front' else AXLE_R; d = P - c; r = np.hypot(d[:, 1], d[:, 2]); a = np.arctan2(d[:, 2], d[:, 1]) * .305; g_ = 2 * math.pi * .305 / 3; q = np.mod(a + np.where(d[:, 0] > 0, 1, -1) * (r - .305) * .9, g_)
    m = band(q, .02, .205, w); m = np.maximum(m, band(q, .213, .235, w)); m = np.maximum(m, band(q, .243, .249, w)); return m * band(r, .3000, .3095, w)


# ---------------------------------------------------------------- tiles
def tyre_tile(out, W=512, H=1024):
    import part_wheels as pw
    per = pw.TILE * 2 * math.pi * .366 / pw.N_PITCH; s = (np.arange(H) + .5) / H * pw.ARC - pw.ARC / 2; l = (np.arange(W) + .5) / W * per; L, S = np.meshgrid(l, s)
    h = np.zeros((H, W)); pit = per / pw.TILE
    for i in range(-1, pw.TILE + 1):
        for (sk, ph, hw, hl, hh, skew, rp) in pw.KNOBS:
            u = L - (i + ph) * pit; v = S - sk; u = u - skew * v * 2.2 * .366 / .366
            d = np.maximum(np.abs(u) - hl * .97, np.abs(v) - hw * .97); k = np.clip(-d / .0011 + .25, 0, 1); k = k * k * (3 - 2 * k)
            sipe = np.exp(-(np.abs(u if abs(sk) < .015 else v) / .00045) ** 2) * (np.abs(v if abs(sk) < .015 else u) < hw * .72) * .0011
            h = np.maximum(h, k * (hh - sipe - rp * .5 * (1 + u / hl)))
    ph = L / per * 2 * math.pi; Q = np.stack([np.cos(ph) * .02, np.sin(ph) * .02, S], -1).reshape(-1, 3)
    grain = (fbm(Q, 900, 3, 3).reshape(H, W) - .5); casing = np.abs(S) > .0365
    # moulded sidewall: fine ribs near the bead, a raised line, no lettering
    a = np.abs(S); hs = .00022 * np.sin(S / .00085 * 2 * math.pi) * band(a, .0520, .0580, .001) + .0007 * np.exp(-((a - .0495) / .0007) ** 2) + .0005 * np.exp(-((a - .0385) / .0005) ** 2)
    hs += .00025 * np.maximum(0, np.sin((L + S * .8) / per * 2 * math.pi * 24)) * band(a, .0405, .0470, .001)
    h = h + grain * .00022 + hs; dx = per / W; dy = pw.ARC / H
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * dx); gy = np.gradient(h, dy, axis=0); g_ = 1.0
    n = np.stack([-gx * g_, -gy * g_, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1)[..., None]
    save_img(f'{out}/tyre_normal.png', n * .5 + .5)
    hb = h.copy()
    for _ in range(26): hb = .25 * (np.roll(hb, 1, 1) + np.roll(hb, -1, 1) + np.vstack([hb[1:], hb[-1:]]) + np.vstack([hb[:1], hb[:-1]]))
    ao = np.clip(1 - np.maximum(0, hb - h) * 190, .25, 1); tread = 1 - sst(.030, .037, a); low = tread * (1 - sst(.0012, .0045, h))
    f = fbm(Q, 160, 4, 5).reshape(H, W); dust = np.clip(low * (.18 + .38 * f) + (1 - low) * tread * .08 * f * 2 + (1 - tread) * (.05 + .22 * sst(.45, .75, f)) + .25 * np.exp(-((a - .0495) / .0016) ** 2), 0, 1)
    save_img(f'{out}/tyre_surface.png', np.stack([ao, dust, np.clip(h / .008, 0, 1)], -1))


def chain_tile(out, W=256, H=256):
    """u: outer link then inner link, 25.4 mm. v 0..0.5: side view, 10 mm high. v 0.5..1: view from above, 10 mm wide."""
    X, Y = np.meshgrid((np.arange(W) + .5) / W * 25.4, (np.arange(H) + .5) / H * 20.); g_ = np.zeros((H, W)); al = np.zeros((H, W)); e = lambda d, w=.09: 1 - sst(-w, w, d)
    def link(cx, y):  # figure-eight plate from pin cx to cx + 12.7
        d = 1e9
        for o in (-25.4, 0, 25.4):
            u = X - cx - o; wst = 3.05 + 1.05 * np.clip(np.abs(u - 6.35) / 6.35, 0, 1) ** 2; mid = np.where((u > 0) & (u < 12.7), np.abs(y) - wst, 1e9)
            d = np.minimum(d, np.minimum(mid, np.minimum(np.hypot(u, y), np.hypot(u - 12.7, y)) - 4.1))
        return d
    side = Y < 10; y = Y - 5
    di, do = link(12.7, y), link(0., y); body = e(np.minimum(di, do)); g_ = np.where(side, .62 * e(di), g_); shade = e(do + .0) ; g_ = np.where(side, np.where(do < .55, .30, g_), g_); g_ = np.where(side, g_ * (1 - shade) + shade * (.95 - .25 * e(-do - .5)), g_)
    for c in (0, 12.7, 25.4):
        r = np.hypot(X - c, y); g_ = np.where(side, np.where(r < 1.75, .25, g_), g_); g_ = np.where(side, np.where(r < 1.45, 1.0, g_), g_)
    al = np.where(side, body, al)
    x = np.abs(Y - 15)                                        # from above
    g2 = np.full((H, W), .06); roll = np.zeros((H, W))
    for c in (0, 12.7, 25.4): roll = np.maximum(roll, e(np.abs(X - c) - 3.7) * np.sqrt(np.clip(1 - ((X - c) / 3.9) ** 2, 0, 1)))
    g2 = np.where(x < 1.45, .08 + .75 * roll, g2); inner = (X > 9.4) & (X < 28.7) | (X < 3.3); g2 = np.where((x > 1.55) & (x < 2.5) & inner, .55, g2); outer = (X < 16) | (X > 22); g2 = np.where((x > 2.7) & (x < 3.9) & outer, .85, g2); g2 = np.where((x > 2.7) & ~outer, .04, g2)
    g_ = np.where(side, g_, g2); al = np.where(side, al, 1 - sst(4.2, 4.5, x)); f = noise(np.stack([X, Y, X * 0], -1).reshape(-1, 3), 1.1, 3).reshape(H, W); g_ = g_ * (.86 + .28 * f)
    c = np.stack([g_, g_ * .97, g_ * .92, al], -1); save_img(f'{out}/bike_chain.png', c)


# ---------------------------------------------------------------- driver
def run(out, paint_only=False):
    from build import collect, report, world_of, nodes
    os.makedirs(out, exist_ok=True); wm = world_of(nodes())
    if paint_only and os.path.exists(STATE):
        st = pickle.load(open(STATE, 'rb')); parts, pos, nor, idx, ao = (st[k] for k in ('parts', 'pos', 'nor', 'idx', 'ao'))
    else:
        parts = [(k, tri_split(m)) for k, m in collect()]; t = time.time(); parts = cull_hidden(parts); print('cull', time.time() - t); report(parts); t = time.time(); unwrap(parts); print('unwrap', time.time() - t, flush=True); t = time.time()
        pos, nor, idx = raster(parts, wm); print('raster', time.time() - t, flush=True); t = time.time(); ao = bake_ao(parts, wm); print('ao', time.time() - t, flush=True)
        pickle.dump(dict(parts=parts, pos=pos, nor=nor, idx=idx, ao=ao), open(STATE, 'wb'), protocol=4)
    H = W = idx.shape[0]; cov = idx >= 0; P, N, I = pos[cov], nor[cov], idx[cov]
    # soften the AO noise inside islands
    a = ao.copy(); a3 = dilate(a[..., None], cov, 8)[..., 0]
    for _ in range(2): a3 = (a3 * 4 + np.roll(a3, 1, 0) + np.roll(a3, -1, 0) + np.roll(a3, 1, 1) + np.roll(a3, -1, 1)) / 8
    A = np.clip(a3[cov] * 1.04, 0, 1)
    names = [(m.name, m.mat, k) for k, m in parts]; mat = np.array([hash(0)] * len(names), dtype=object); mat[:] = [n[1] for n in names]; node = np.array([n[2] for n in names], dtype=object)
    # dust: fine film low on the bike and on faces that look up, packed into corners, broken up by noise, plus thrown specks
    big = fbm(P, 14, 4, 1); fine = fbm(P, 160, 3, 7); hgt = 1 - sst(.30, .86, P[:, 1]); is_wheel = np.isin(node[I], ['wheel_front', 'wheel_rear']); hgt = np.where(is_wheel, .38, hgt)
    is_drive = np.isin(node[I], ['crank', 'chain_lower']); up = np.clip(N[:, 1], 0, 1); cav = np.clip(1 - A, 0, 1)
    film = (.02 + .16 * hgt) * (.35 + 1.1 * sst(.30, .72, big)) * (.65 + .7 * fine); film += .26 * hgt * up * sst(.35, .7, big); pack = sst(.35, .80, cav + .25 * (fine - .5)) * (.12 + .52 * hgt)
    sp = noise(P, 330, 21); sz = noise(P, 25, 23); specks = sst(.86, .92, sp + .10 * (sz - .5)) * (.10 + .75 * hgt) * sst(.30, .6, sz)
    dust = np.clip(film + pack + specks * .8 , 0, .95)
    low_mat = np.isin(mat[I], ['cable', 'saddle', 'grip', 'carbon']); dust = np.where(low_mat, dust * .7, dust); dust = np.where(np.isin(mat[I], ['stanchion', 'disc']), dust * .30, dust)
    # wear: convex edges found from the spread of the normals in texture space
    nn = dilate(nor, cov, 3); av = nn.copy()
    for _ in range(3): av = (np.roll(av, 1, 0) + np.roll(av, -1, 0) + np.roll(av, 1, 1) + np.roll(av, -1, 1) + av) / 5
    curv = 1 - np.linalg.norm(av, axis=2); wear = sst(.004, .035, curv[cov]) * sst(.45, .72, fbm(P, 60, 3, 31)) * (.4 + .6 * hgt)
    cog = (node[I] == 'wheel_rear') & (mat[I] == 'metal_light'); A = np.where(cog, .35 + .65 * A ** .7, A)      # cogs sit so close together that raw AO turns them black
    s = np.zeros((H, W, 3), np.float32); s[cov] = np.stack([A, dust, wear], 1); s = dilate(s, cov, 8); g_ = s.sum(2) == 0; s[g_] = (.85, .2, 0); k = int(.0095 * SIZE); s[:k, :k] = (.85, .22, 0)
    save_img(f'{out}/bike_surface.webp', s, 'WEBP', 90)
    # paint mask
    sec = np.zeros(len(P), np.float32); acc = sec.copy(); pri = sec.copy()
    for i, (nm, mt, nd) in enumerate(names):
        k = I == i
        if not k.any(): continue
        if mt.startswith('paint'):
            if mt == 'paint': sec[k], acc[k] = graphics(P[k], N[k], nm, nd)
            pri[k] = 1
        elif mt == 'rim': acc[k] = rim_decal(P[k], nd)
    acc = np.clip(acc, 0, 1); sec = np.clip(sec, 0, 1) * (1 - acc); pri = pri * (1 - sec) * (1 - acc)
    m = np.zeros((H, W, 3), np.float32); m[cov] = np.stack([pri, sec, acc], 1); m = dilate(m, cov, 8); save_img(f'{out}/bike_mask.png', m)
    tyre_tile(out); chain_tile(out)
    for f in sorted(os.listdir(out)): print(f, os.path.getsize(os.path.join(out, f)))
