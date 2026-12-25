/**
 * The sound generator: everything that makes noise except music and ambience, in one place, sample by sample.
 *
 * `bankCore` and `masterCore` are SELF-CONTAINED: they may not use anything from outside their own body, because their source
 * text is what runs inside the AudioWorklet (see workletSource). The same functions run in a ScriptProcessor where worklets
 * are not allowed (plain http), and directly in the tests.
 */

/** Per rider numbers sent every frame. The order is the wire format between the game thread and the audio thread. */
export const RP = {
  gain: 0, pan: 1, lp: 2, delay: 3, send: 4, width: 5,
  tex: 6, rollGain: 7, rollRate: 8, rollLp: 9,
  nzGain: 10, nzFreq: 11, nzQ: 12, rumble: 13,
  grainFam: 14, grainRate: 15, grainGain: 16, grainPitch: 17,
  buzzGain: 18, buzzFreq: 19,
  tickGain: 20, tickRate: 21, tickPhase: 22, tickPitch: 23,
  driveGain: 24, driveRate: 25,
  skidGain: 26, skidFreq: 27, skidQ: 28,
  squealGain: 29, squealRate: 30,
  dampGain: 31, dampFreq: 32,
  boost: 33, boostPitch: 34,
  plankGain: 35, plankRate: 36,
  slapGain: 37, slapRate: 38,
} as const;
export const RN = 39;

/** Per listener numbers. */
export const EP = {
  gain: 0, pan: 1, width: 2,
  low: 3, lowFreq: 4, mid: 5, midFreq: 6, high: 7, gust: 8,
  passRate: 9, passGain: 10, passTime: 11,
  heart: 12, heartRate: 13,
} as const;
export const EN = 14;

export const HEAD = 4;
export const MAX_R = 8;
export const MAX_E = 4;
export const MAX_SHOTS = 40;

/** Take families and loop textures, by number on the wire. */
export const FAMILIES = [
  'click', 'land', 'body', 'metal', 'chain', 'punch', 'whoosh', 'slam', 'horn', 'cheer',
  'stone', 'twig', 'mud', 'drip', 'snow', 'plank', 'slap',
  'thud', 'puff', 'spring', 'debris', 'wood', 'rock', 'bush', 'glass', 'splash', 'flutter',
  'boostOn', 'boostOff', 'respawn', 'sweet',
  'energy', 'rush', 'upgrade', 'mount', 'points', 'checkpoint', 'trick', 'fail', 'fanfare',
  'beep', 'go', 'uiMove', 'uiOk', 'uiBack', 'uiError', 'uiStart', 'uiTick',
] as const;
export type Family = (typeof FAMILIES)[number];
export const TEXTURES = ['dirt', 'gravel', 'road', 'squeal'] as const;
export type Texture = (typeof TEXTURES)[number];

const LAYOUT = { RP, EP, RN, EN, HEAD, MAX_R, MAX_E, MAX_SHOTS, click: 0, slap: 16, plank: 15, fams: FAMILIES.length };
export type Layout = typeof LAYOUT;

export interface Bank {
  msg(d: unknown): void;
  /** out = [dryL, dryR, sendL, sendR, uiL, uiR], all of length n, overwritten */
  process(out: Float32Array[], n: number): void;
  voices(): number;
  steals(): number;
}

export function bankCore(sr: number, L: Layout): Bank {
  const { RP, EP, RN, EN, HEAD, MAX_R, MAX_E, MAX_SHOTS } = L;
  const PI = Math.PI;
  const BLK = 128;

  // ---- noise, once, read from different places by everybody
  const NB = 1 << 17;
  const NM = NB - 1;
  const white = new Float32Array(NB);
  const pink = new Float32Array(NB);
  let seed = 0x2f6e2b1;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  {
    let b0 = 0, b1 = 0, b2 = 0;
    // run in first so that the filters are settled where the table wraps
    for (let i = -4096; i < NB; i++) {
      const w = rnd() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      if (i >= 0) {
        white[i] = w;
        pink[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
      }
    }
    // no offset, or the low bands would carry it to the speakers
    for (const t of [white, pink]) {
      let m = 0;
      for (let i = 0; i < NB; i++) m += t[i];
      m /= NB;
      for (let i = 0; i < NB; i++) t[i] -= m;
    }
  }

  // ---- sounds sent from the game thread
  interface Loop { d: Float32Array; n: number }
  const takes: Float32Array[][] = [];
  const real: boolean[] = [];
  const last: number[] = [];
  for (let i = 0; i < L.fams; i++) {
    takes.push([]);
    real.push(false);
    last.push(-1);
  }
  const loops: (Loop | null)[] = [null, null, null, null];
  const choose = (f: number) => {
    const c = takes[f].length;
    if (c < 2) return 0;
    let k = (rnd() * (c - 1)) | 0;
    if (k >= last[f]) k++;
    if (k >= c) k = 0;
    last[f] = k;
    return k;
  };

  // ---- state variable filter: low pass and band pass, coefficients per block
  const svf = () => ({ a: 0, b: 0, k: 1, a1: 0, a2: 0, a3: 0 });
  type Svf = ReturnType<typeof svf>;
  const tune = (f: Svf, hz: number, q: number) => {
    const g = Math.tan(PI * Math.min(0.45, Math.max(10, hz) / sr));
    f.k = 1 / q;
    f.a1 = 1 / (1 + g * (g + f.k));
    f.a2 = g * f.a1;
    f.a3 = g * f.a2;
  };
  const flush = (f: Svf) => {
    if (f.a < 1e-12 && f.a > -1e-12) f.a = 0;
    if (f.b < 1e-12 && f.b > -1e-12) f.b = 0;
  };
  const clean = (f: Svf) => {
    f.a = 0;
    f.b = 0;
  };

  // ---- riders
  const RING = 8192;
  const RM = RING - 1;
  const DLY = 16384;
  const DM = DLY - 1;
  const discrete = new Uint8Array(RN);
  discrete[RP.tex] = 1;
  discrete[RP.grainFam] = 1;
  discrete[RP.tickPhase] = 1;
  const mkRider = (i: number) => ({
    t: new Float32Array(RN), a: new Float32Array(RN), b: new Float32Array(RN),
    asleep: true, fresh: true,
    tex: -1, pos: 0, pos2: 0, old: -1, oldPos: 0, oldPos2: 0, xf: 1,
    sqPos: 0, ni: (i * 15013) & NM,
    fRoll: svf(), fSide: svf(), fNz: svf(), fSkid: svf(), fDamp: svf(), fBoost: svf(), fAir: svf(),
    r1: 0, r2: 0, r3: 0, am: 0, amT: 0, bz: 0, bzA: 0.8, bzS: 1, bs: 0,
    ringL: new Float32Array(RING), ringR: new Float32Array(RING), rp: 0,
    dly: new Float32Array(DLY), dp: 0, dNow: 0, dip: 1,
    grain: 1, slap: 1, tick: rnd(), tooth: 0, drive: 0, plank: 0, tickErr: 0,
    teeth: new Float32Array(24),
  });
  type RV = ReturnType<typeof mkRider>;
  const R: RV[] = [];
  for (let i = 0; i < MAX_R; i++) {
    const v = mkRider(i);
    for (let k = 0; k < 24; k++) v.teeth[k] = 0.72 + 0.28 * rnd();
    R.push(v);
  }
  let nR = 0;

  // ---- listeners
  const PASS = 6;
  const mkEar = (i: number) => ({
    t: new Float32Array(EN), a: new Float32Array(EN), b: new Float32Array(EN), asleep: true, fresh: true,
    nl: (i * 21001 + 1000) & NM, nr: (i * 21001 + 70000) & NM,
    l1: 0, l2: 0, r1: 0, r2: 0, h1: 0, h2: 0,
    mL: svf(), mR: svf(), pL: svf(), pR: svf(),
    g1: 0, g2: 0, gt: 0, fl: 0, flT: 0,
    next: 1, pt: new Float32Array(PASS).fill(9), pd: new Float32Array(PASS).fill(1), pg: new Float32Array(PASS), ps: new Float32Array(PASS), pi: 0,
    hp: 0,
  });
  const E: ReturnType<typeof mkEar>[] = [];
  for (let i = 0; i < MAX_E; i++) E.push(mkEar(i));
  let nE = 0;

  // ---- one-shots: 40 that count plus 8 that are on their way out
  const SLOTS = MAX_SHOTS + 8;
  const shots = Array.from({ length: SLOTS }, () => ({
    d: null as Float32Array | null, pos: 0, rate: 1, gl: 0, gr: 0, sl: 0, sr: 0, c: 1, z1: 0, z2: 0, wait: 0, ui: false, env: 0, die: 0,
  }));
  let stolen = 0;

  let age = 1e9;
  let live = 0;
  // heavy blows push tyres and wind down for a moment, which is what makes them feel heavy
  let bed = 1, bedTo = 1, bedHold = 0;
  const mix = new Float32Array(BLK);
  const side = new Float32Array(BLK);

  /** lay a short take into the rider's ring, `at` samples from now */
  const lay = (v: RV, fam: number, gain: number, pitch: number, at: number, wide: number) => {
    const list = takes[fam];
    if (!list.length || gain < 1e-4) return;
    const d = list[choose(fam)];
    const m = Math.min(RING - BLK - at, Math.floor((d.length - 2) / pitch)) | 0;
    let w = (v.rp + at) & RM;
    const p = wide * (rnd() * 2 - 1);
    const gl = gain * (1 + p), gr = gain * (1 - p);
    const { ringL, ringR } = v;
    let x = 0;
    for (let i = 0; i < m; i++) {
      const k = x | 0;
      const s = d[k] + (d[k + 1] - d[k]) * (x - k);
      ringL[w] += s * gl;
      ringR[w] += s * gr;
      w = (w + 1) & RM;
      x += pitch;
    }
  };

  const shoot = (d: Float32Array) => {
    const fam = d[1] | 0;
    const list = takes[fam];
    if (!list || !list.length) return;
    const k = d[2] >= 0 ? Math.min(list.length - 1, d[2] | 0) : choose(fam);
    const level = Math.max(d[3], d[4]);
    if (!(level > 1e-4)) return;
    let free = -1, busy = 0, quiet = -1, q = 1e9, dying = -1, dq = 1e9;
    for (let i = 0; i < SLOTS; i++) {
      const s = shots[i];
      if (!s.d) free = i;
      else if (s.die > 0) {
        if (s.env < dq) {
          dq = s.env;
          dying = i;
        }
      } else {
        busy++;
        if (!s.ui && s.env < q) {
          q = s.env;
          quiet = i;
        }
      }
    }
    if (busy >= MAX_SHOTS) {
      // steal the quietest, unless the newcomer is quieter still
      if (quiet < 0 || (q > level && d[9] < 0.5)) return;
      shots[quiet].die = 240;
      stolen++;
    }
    if (free < 0) free = dying;
    if (free < 0) return;
    const s = shots[free];
    s.d = list[k];
    s.pos = 0;
    s.rate = Math.min(4, Math.max(0.2, d[5]));
    s.gl = d[3];
    s.gr = d[4];
    s.sl = d[3] * d[7];
    s.sr = d[4] * d[7];
    s.c = d[6] >= 18000 ? 1 : 1 - Math.exp((-2 * PI * Math.max(80, d[6]) * 1.5) / sr);
    s.z1 = 0;
    s.z2 = 0;
    s.wait = Math.max(0, Math.round(d[8] * sr));
    s.ui = d[9] > 0.5;
    s.env = level * 0.5;
    s.die = 0;
    if (!s.ui && level > 0.35) {
      const to = 1 - Math.min(0.55, 0.6 * (level - 0.3));
      if (to < bedTo) bedTo = to;
      bedHold = Math.max(bedHold, sr * 0.12);
    }
  };

  const frame = (d: Float32Array) => {
    nR = Math.min(MAX_R, d[1] | 0);
    nE = Math.min(MAX_E, d[2] | 0);
    let o = HEAD;
    for (let i = 0; i < nR; i++) {
      const v = R[i];
      for (let k = 0; k < RN; k++) {
        const x = d[o + k];
        if (x - x === 0) v.t[k] = x;
      }
      if (v.fresh) {
        v.b.set(v.t);
        v.b[RP.gain] = 0;
        v.dNow = v.t[RP.delay] * sr;
        v.fresh = false;
      }
      // hold the ticks to the real wheel while single ticks can be told apart; above that only the rate can be heard
      if (v.t[RP.tickRate] < 40) {
        let e = v.t[RP.tickPhase] - v.tick;
        e -= Math.round(e);
        v.tickErr = e;
      } else v.tickErr = 0;
      o += RN;
    }
    for (let i = 0; i < nE; i++) {
      const v = E[i];
      for (let k = 0; k < EN; k++) {
        const x = d[o + k];
        if (x - x === 0) v.t[k] = x;
      }
      if (v.fresh) {
        v.b.set(v.t);
        v.b[EP.gain] = 0;
        v.fresh = false;
      }
      o += EN;
    }
    age = 0;
  };

  const rider = (v: RV, out: Float32Array[], o: number, n: number, on: boolean) => {
    const { t, a, b } = v;
    const c = 1 - Math.exp(-n / (sr * 0.022));
    const target = on ? t[RP.gain] * live * bed : 0;
    if (target < 2e-4 && b[RP.gain] < 2e-4) {
      if (!v.asleep) {
        v.asleep = true;
        v.ringL.fill(0);
        v.ringR.fill(0);
        v.dly.fill(0);
        clean(v.fRoll);
        clean(v.fSide);
        clean(v.fNz);
        clean(v.fSkid);
        clean(v.fDamp);
        clean(v.fBoost);
        clean(v.fAir);
        v.r1 = v.r2 = v.r3 = 0;
      }
      if (!on) v.fresh = true;
      b[RP.gain] = 0;
      return;
    }
    v.asleep = false;
    for (let k = 0; k < RN; k++) {
      a[k] = b[k];
      b[k] = discrete[k] ? t[k] : b[k] + ((k === RP.gain ? target : t[k]) - b[k]) * c;
    }
    const inv = 1 / n;
    mix.fill(0);
    side.fill(0);
    const wide = b[RP.width];
    const ni = v.ni;
    v.ni = (v.ni + n) & NM;

    // rolling texture, from recordings of real mountain-bike tyres
    const want = b[RP.tex] | 0;
    if (want !== v.tex && v.xf >= 1) {
      v.old = v.tex;
      v.oldPos = v.pos;
      v.oldPos2 = v.pos2;
      v.tex = want;
      const l = want >= 0 ? loops[want] : null;
      v.pos = l ? rnd() * l.n : 0;
      v.pos2 = l ? (v.pos + l.n * 0.43) % l.n : 0;
      v.xf = 0;
    }
    if (a[RP.rollGain] + b[RP.rollGain] > 1e-4) {
      tune(v.fRoll, b[RP.rollLp], 0.6);
      tune(v.fSide, b[RP.rollLp], 0.6);
      const xf0 = v.xf;
      const xf1 = Math.min(1, v.xf + n / (sr * 0.08));
      for (let pass = 0; pass < 2; pass++) {
        const id = pass ? v.old : v.tex;
        const l = id >= 0 ? loops[id] : null;
        if (!l || (pass && xf0 >= 1)) continue;
        const { d, n: ln } = l;
        const rate = b[RP.rollRate];
        let p = pass ? v.oldPos : v.pos;
        let q = pass ? v.oldPos2 : v.pos2;
        // positions may belong to a shorter recording that arrived meanwhile
        if (p >= ln) p %= ln;
        if (q >= ln) q %= ln;
        let g = a[RP.rollGain] * (pass ? 1 - xf0 : xf0);
        const dg = (b[RP.rollGain] * (pass ? 1 - xf1 : xf1) - g) * inv;
        const sw = wide * 0.55;
        for (let i = 0; i < n; i++) {
          let k = p | 0;
          mix[i] += (d[k] + (d[k + 1] - d[k]) * (p - k)) * g;
          p += rate;
          if (p >= ln) p -= ln;
          if (sw > 0.01) {
            k = q | 0;
            side[i] += (d[k] + (d[k + 1] - d[k]) * (q - k)) * g * sw;
            q += rate;
            if (q >= ln) q -= ln;
          }
          g += dg;
        }
        if (pass) {
          v.oldPos = p;
          v.oldPos2 = q;
        } else {
          v.pos = p;
          v.pos2 = q;
        }
      }
    }
    v.xf = Math.min(1, v.xf + n / (sr * 0.08));

    // knobs slapping the ground one after another: a buzz whose pitch is speed over knob spacing
    if (a[RP.buzzGain] + b[RP.buzzGain] > 1e-4) {
      let g = a[RP.buzzGain];
      const dg = (b[RP.buzzGain] - g) * inv;
      const dp = b[RP.buzzFreq] / sr;
      let p = v.bz;
      for (let i = 0; i < n; i++) {
        p += dp * v.bzS;
        if (p >= 1) {
          p -= 1;
          v.bzA = 0.35 + 0.65 * rnd();
          // tread is laid out unevenly, exactly so that it does not whistle
          v.bzS = 0.82 + 0.36 * rnd();
        }
        const e = 1 - p;
        const e2 = e * e;
        mix[i] += (e2 * e2 * Math.min(1, p * 7) * 2.4 - 0.36) * v.bzA * g;
        g += dg;
      }
      v.bz = p;
    }

    // everything so far goes through the tyre's low pass
    if (a[RP.rollGain] + b[RP.rollGain] + a[RP.buzzGain] + b[RP.buzzGain] > 1e-4) {
      const f = v.fRoll, h = v.fSide;
      if (b[RP.rollGain] <= 1e-4) tune(f, b[RP.rollLp], 0.6);
      for (let i = 0; i < n; i++) {
        let v3 = mix[i] - f.b;
        let v1 = f.a1 * f.a + f.a2 * v3;
        let v2 = f.b + f.a2 * f.a + f.a3 * v3;
        f.a = 2 * v1 - f.a;
        f.b = 2 * v2 - f.b;
        mix[i] = v2;
        if (wide > 0.01) {
          v3 = side[i] - h.b;
          v1 = h.a1 * h.a + h.a2 * v3;
          v2 = h.b + h.a2 * h.a + h.a3 * v3;
          h.a = 2 * v1 - h.a;
          h.b = 2 * v2 - h.b;
          side[i] = v2;
        }
      }
      flush(f);
      flush(h);
    }

    // surface hiss: a band of noise
    if (a[RP.nzGain] + b[RP.nzGain] > 1e-4) {
      const f = v.fNz;
      tune(f, b[RP.nzFreq], b[RP.nzQ]);
      let g = a[RP.nzGain] * f.k;
      const dg = (b[RP.nzGain] * f.k - g) * inv;
      for (let i = 0; i < n; i++) {
        const v3 = white[(ni + i) & NM] - f.b;
        const v1 = f.a1 * f.a + f.a2 * v3;
        const v2 = f.b + f.a2 * f.a + f.a3 * v3;
        f.a = 2 * v1 - f.a;
        f.b = 2 * v2 - f.b;
        mix[i] += v1 * g;
        g += dg;
      }
      flush(f);
    }

    // the part you feel: ground shake under 110 Hz, irregular like the ground
    if (a[RP.rumble] + b[RP.rumble] > 1e-4) {
      if (rnd() < 0.16) v.amT = 0.25 + 0.75 * rnd();
      let g = a[RP.rumble];
      const dg = (b[RP.rumble] - g) * inv;
      const k = 1 - Math.exp((-2 * PI * 95) / sr);
      const kh = 1 - Math.exp((-2 * PI * 32) / sr);
      const ka = 1 - Math.exp((-2 * PI * 9) / sr);
      let { r1, r2, r3, am } = v;
      for (let i = 0; i < n; i++) {
        am += (v.amT - am) * ka;
        r1 += (pink[(ni + i + 40000) & NM] - r1) * k;
        r2 += (r1 - r2) * k;
        r3 += (r2 - r3) * kh;
        mix[i] += (r2 - r3) * am * g;
        g += dg;
      }
      v.r1 = r1;
      v.r2 = r2;
      v.r3 = r3;
      v.am = am;
    }

    // sliding tyre
    if (a[RP.skidGain] + b[RP.skidGain] > 1e-4) {
      const f = v.fSkid;
      tune(f, b[RP.skidFreq] * (1 + 0.12 * (v.am - 0.6)), b[RP.skidQ]);
      if (rnd() < 0.3) v.amT = 0.3 + 0.7 * rnd();
      let g = a[RP.skidGain] * f.k;
      const dg = (b[RP.skidGain] * f.k - g) * inv;
      for (let i = 0; i < n; i++) {
        const w = white[(ni + i + 9000) & NM];
        const v3 = w - f.b;
        const v1 = f.a1 * f.a + f.a2 * v3;
        const v2 = f.b + f.a2 * f.a + f.a3 * v3;
        f.a = 2 * v1 - f.a;
        f.b = 2 * v2 - f.b;
        // the slow noise tears the sound open the way a tyre lets go and grips again
        mix[i] += (v1 + w * 0.08) * g * (0.75 + 1.1 * pink[((ni + i) >> 5) & NM]);
        g += dg;
      }
      flush(f);
    }

    // brake howl
    if (a[RP.squealGain] + b[RP.squealGain] > 1e-4) {
      const l = loops[3];
      if (l) {
        let g = a[RP.squealGain];
        const dg = (b[RP.squealGain] - g) * inv;
        const rate = b[RP.squealRate];
        let p = v.sqPos < l.n ? v.sqPos : 0;
        for (let i = 0; i < n; i++) {
          const k = p | 0;
          mix[i] += (l.d[k] + (l.d[k + 1] - l.d[k]) * (p - k)) * g;
          p += rate;
          if (p >= l.n) p -= l.n;
          g += dg;
        }
        v.sqPos = p;
      }
    }

    // oil through the damper, pads on the disc
    if (a[RP.dampGain] + b[RP.dampGain] > 1e-4) {
      const f = v.fDamp;
      tune(f, b[RP.dampFreq], 1.1);
      let g = a[RP.dampGain] * f.k;
      const dg = (b[RP.dampGain] * f.k - g) * inv;
      for (let i = 0; i < n; i++) {
        const v3 = white[(ni + i + 23000) & NM] - f.b;
        const v1 = f.a1 * f.a + f.a2 * v3;
        const v2 = f.b + f.a2 * f.a + f.a3 * v3;
        f.a = 2 * v1 - f.a;
        f.b = 2 * v2 - f.b;
        mix[i] += v1 * g;
        g += dg;
      }
      flush(f);
    }

    // boost: a rush of air with a throb under it
    if (a[RP.boost] + b[RP.boost] > 1e-4) {
      const f = v.fBoost;
      const bp = b[RP.boostPitch];
      tune(f, 620 * bp, 1.3);
      let g = a[RP.boost];
      const dg = (b[RP.boost] - g) * inv;
      const dp = (46 * bp) / sr;
      let p = v.bs;
      for (let i = 0; i < n; i++) {
        p += dp;
        if (p >= 1) p -= 1;
        const s = 1 - 2 * p;
        const throb = s * (1.5 - 0.5 * s * s);
        const v3 = pink[(ni + i + 51000) & NM] * (1.6 + 0.8 * throb) + throb * 0.22 - f.b;
        const v1 = f.a1 * f.a + f.a2 * v3;
        const v2 = f.b + f.a2 * f.a + f.a3 * v3;
        f.a = 2 * v1 - f.a;
        f.b = 2 * v2 - f.b;
        const y = (v1 * 0.9 + v2 * 0.55 + white[(ni + i + 77000) & NM] * 0.05) * g;
        mix[i] += y;
        side[i] += white[(ni + i + 88000) & NM] * 0.06 * g * wide;
        g += dg;
      }
      v.bs = p;
      flush(f);
    }

    // stones, twigs, splashes: random moments, never the same twice
    const gr = b[RP.grainRate];
    if (gr > 0.05 && b[RP.grainGain] > 1e-4) {
      v.grain -= (gr * n) / sr;
      let guard = 6;
      while (v.grain <= 0 && guard-- > 0) {
        const q = rnd();
        lay(v, b[RP.grainFam] | 0, b[RP.grainGain] * (0.12 + 1.5 * q * q * q), b[RP.grainPitch] * (0.72 + 0.56 * rnd()), (rnd() * n) | 0, wide * 0.8);
        v.grain -= Math.log(1 - rnd() * 0.9999);
      }
      if (v.grain < 0) v.grain = 0;
    }
    const slr = b[RP.slapRate];
    if (slr > 0.05 && b[RP.slapGain] > 1e-4) {
      v.slap -= (slr * n) / sr;
      if (v.slap <= 0) {
        lay(v, L.slap, b[RP.slapGain] * (0.35 + 0.8 * rnd()), 0.85 + 0.35 * rnd(), (rnd() * n) | 0, wide * 0.4);
        v.slap = -Math.log(1 - rnd() * 0.9999) * 0.8 + 0.2;
      }
    }
    // planks come at the board spacing, once per wheel
    const pr = b[RP.plankRate];
    if (pr > 0.5 && b[RP.plankGain] > 1e-4) {
      v.plank += (pr * n) / sr;
      let guard = 3;
      while (v.plank >= 1 && guard-- > 0) {
        v.plank -= 1;
        const g = b[RP.plankGain] * (0.45 + 0.75 * rnd());
        const at = Math.max(0, n - (v.plank * sr) / pr) | 0;
        const pitch = 0.82 + 0.36 * rnd();
        lay(v, L.plank, g, pitch, at, wide * 0.3);
        // the boards are 0.16 m apart, the axles 1.26 m
        const gap = ((1.26 / 0.16 - 7) * sr) / pr;
        lay(v, L.plank, g * 0.7, pitch * 1.07, Math.min(4000, at + gap) | 0, wide * 0.3);
      }
      if (v.plank > 1) v.plank = 0;
    }
    // freewheel: pawls falling into the ratchet, in step with the real wheel
    {
      const err = v.tickErr * (1 - Math.exp(-n / (sr * 0.06)));
      v.tickErr -= err;
      v.tick += (b[RP.tickRate] * n) / sr + err;
      const tg = b[RP.tickGain];
      const tr = Math.max(1, b[RP.tickRate]);
      let guard = 6;
      while (v.tick >= 1 && guard-- > 0) {
        v.tick -= 1;
        v.tooth = v.tooth >= 23 ? 0 : v.tooth + 1;
        if (tg > 1e-4) {
          const at = Math.min(BLK, Math.max(0, n - (v.tick * sr) / tr + rnd() * Math.min(40, (0.07 * sr) / tr)));
          lay(v, L.click, tg * v.teeth[v.tooth] * (0.85 + 0.3 * rnd()), b[RP.tickPitch] * (0.95 + 0.1 * rnd()), at | 0, wide * 0.12);
        }
      }
      if (v.tick >= 1 || v.tick < -1) v.tick = 0;
    }
    // chain links meeting the teeth
    if (b[RP.driveGain] > 1e-4) {
      v.drive += (b[RP.driveRate] * n) / sr;
      let guard = 3;
      while (v.drive >= 1 && guard-- > 0) {
        v.drive -= 1;
        lay(v, L.click, b[RP.driveGain] * (0.4 + 0.6 * rnd()), 0.42 + 0.1 * rnd(), (rnd() * n) | 0, 0);
      }
    }

    // out of the ring, through the distance: delay (its drift is the doppler shift), air, position
    const { ringL, ringR, dly } = v;
    let rp = v.rp, dp = v.dp;
    const f = v.fAir;
    tune(f, b[RP.lp], 0.65);
    const airOn = b[RP.lp] < 17000;
    const dt = Math.min(DLY - 300, t[RP.delay] * sr);
    if (Math.abs(dt - v.dNow) > 2600) {
      // teleported or heard by another ear: fade, jump, come back
      v.dip = Math.max(0, v.dip - n / (sr * 0.02));
      if (v.dip === 0) v.dNow = dt;
    } else v.dip = Math.min(1, v.dip + n / (sr * 0.02));
    const step = Math.max(-0.05, Math.min(0.05, (dt - v.dNow) / (sr * 0.06)));
    const own = v.dNow < 1 && dt < 1;
    const angA = (a[RP.pan] + 1) * PI * 0.25, angB = (b[RP.pan] + 1) * PI * 0.25;
    const ga = a[RP.gain], gb = b[RP.gain] * v.dip;
    let gl = Math.cos(angA) * ga, gR = Math.sin(angA) * ga;
    const dl = (Math.cos(angB) * gb - gl) * inv, dr = (Math.sin(angB) * gb - gR) * inv;
    b[RP.gain] = gb;
    const send = b[RP.send];
    const oL = out[0], oR = out[1], sL = out[2], sR = out[3];
    let dn = v.dNow;
    for (let i = 0; i < n; i++) {
      const rl = ringL[rp], rr = ringR[rp];
      ringL[rp] = 0;
      ringR[rp] = 0;
      rp = (rp + 1) & RM;
      let x = mix[i] + (rl + rr) * 0.5;
      const w = side[i] + (rl - rr) * 0.5;
      if (!own) {
        dly[dp] = x;
        dn += step;
        const at = dp - dn + DLY;
        const k = Math.floor(at);
        const s0 = dly[k & DM];
        x = s0 + (dly[(k + 1) & DM] - s0) * (at - k);
        dp = (dp + 1) & DM;
      }
      if (airOn) {
        const v3 = x - f.b;
        const v1 = f.a1 * f.a + f.a2 * v3;
        const v2 = f.b + f.a2 * f.a + f.a3 * v3;
        f.a = 2 * v1 - f.a;
        f.b = 2 * v2 - f.b;
        x = v2;
      }
      const yl = (x + w) * gl, yr = (x - w) * gR;
      oL[o + i] += yl;
      oR[o + i] += yr;
      sL[o + i] += yl * send;
      sR[o + i] += yr * send;
      gl += dl;
      gR += dr;
    }
    v.dNow = own ? 0 : Math.max(0, dn);
    v.rp = rp;
    v.dp = dp;
    flush(f);
  };

  const ear = (v: (typeof E)[number], out: Float32Array[], o: number, n: number, on: boolean) => {
    const { t, a, b } = v;
    const target = on ? t[EP.gain] * live * bed : 0;
    if (target < 2e-4 && b[EP.gain] < 2e-4) {
      b[EP.gain] = 0;
      if (!on) v.fresh = true;
      return;
    }
    const c = 1 - Math.exp(-n / (sr * 0.05));
    for (let k = 0; k < EN; k++) {
      a[k] = b[k];
      b[k] += ((k === EP.gain ? target : t[k]) - b[k]) * c;
    }
    const inv = 1 / n;
    // gusts: two slow wanderers and a fast flutter, the helmet shaking the air
    if (rnd() < 0.012) v.gt = rnd() * 2 - 1;
    if (rnd() < 0.09) v.flT = rnd() * 2 - 1;
    const kl = 1 - Math.exp((-2 * PI * b[EP.lowFreq]) / sr);
    const kh = 1 - Math.exp((-2 * PI * 3800) / sr);
    const kf = 1 - Math.exp((-2 * PI * 7) / sr);
    const ks = 1 - Math.exp((-2 * PI * 0.8) / sr);
    const f = v.mL, h = v.mR, pf = v.pL, pg = v.pR;
    tune(f, b[EP.midFreq] * (1 + 0.16 * v.g1), 0.7);
    tune(h, b[EP.midFreq] * (1 + 0.13 * v.g1) * 1.06, 0.7);
    // trees, posts and riders going by
    const pr = b[EP.passRate];
    if (pr > 0.02 && b[EP.passGain] > 1e-4) {
      v.next -= (pr * n) / sr;
      if (v.next <= 0) {
        v.next = -Math.log(1 - rnd() * 0.9999) * 0.75 + 0.25;
        const k = v.pi;
        v.pi = (v.pi + 1) % PASS;
        v.pt[k] = 0;
        v.pd[k] = b[EP.passTime] * (0.7 + 0.8 * rnd());
        const q = rnd();
        v.pg[k] = 0.25 + 0.95 * q * q;
        v.ps[k] = rnd() < 0.5 ? -1 : 1;
      }
    }
    let evL = 0, evR = 0;
    let evL1 = 0, evR1 = 0;
    for (let k = 0; k < PASS; k++) {
      if (v.pt[k] > 1.6) continue;
      // rises as the thing comes up, falls away behind
      const e0 = (v.pt[k] - 0.6) / 0.24;
      v.pt[k] += n / (sr * v.pd[k]);
      const e1 = (v.pt[k] - 0.6) / 0.24;
      const g0 = Math.exp(-e0 * e0) * v.pg[k], g1 = Math.exp(-e1 * e1) * v.pg[k];
      const nearL = v.ps[k] < 0 ? 1 : 0.25, nearR = v.ps[k] < 0 ? 0.25 : 1;
      evL += g0 * nearL;
      evR += g0 * nearR;
      evL1 += g1 * nearL;
      evR1 += g1 * nearR;
    }
    const passing = evL + evR + evL1 + evR1 > 1e-3;
    if (passing) {
      tune(pf, 1150, 0.8);
      tune(pg, 1240, 0.8);
    }
    const pgain = b[EP.passGain];
    const nl = v.nl, nr = v.nr;
    v.nl = (v.nl + n) & NM;
    v.nr = (v.nr + n) & NM;
    const ang = (b[EP.pan] + 1) * PI * 0.25;
    const w = b[EP.width];
    let g = a[EP.gain];
    const dg = (b[EP.gain] - g) * inv;
    const pl = Math.cos(ang) * 1.4142, prr = Math.sin(ang) * 1.4142;
    const oL = out[0], oR = out[1];
    let low = a[EP.low], mid = a[EP.mid], hi = a[EP.high];
    const dLow = (b[EP.low] - low) * inv, dMid = (b[EP.mid] - mid) * inv, dHi = (b[EP.high] - hi) * inv;
    const gust = b[EP.gust];
    const hr = b[EP.heartRate] / sr, hg = b[EP.heart];
    let { l1, l2, r1, r2, h1, h2, g1, g2, fl, hp } = v;
    for (let i = 0; i < n; i++) {
      g1 += (v.gt - g1) * ks;
      g2 += (g1 - g2) * ks;
      fl += (v.flT - fl) * kf;
      const wl = white[(nl + i) & NM], wr = white[(nr + i) & NM];
      l1 += (wl - l1) * kl;
      l2 += (l1 - l2) * kl;
      r1 += (wr - r1) * kl;
      r2 += (r1 - r2) * kl;
      h1 += (wl - h1) * kh;
      h2 += (wr - h2) * kh;
      const buff = 1 + gust * (fl * 0.75 + g2 * 1.1);
      let v3 = pink[(nl + i) & NM] - f.b;
      let v1 = f.a1 * f.a + f.a2 * v3;
      let v2 = f.b + f.a2 * f.a + f.a3 * v3;
      f.a = 2 * v1 - f.a;
      f.b = 2 * v2 - f.b;
      const ml = v1;
      v3 = pink[(nr + i) & NM] - h.b;
      v1 = h.a1 * h.a + h.a2 * v3;
      v2 = h.b + h.a2 * h.a + h.a3 * v3;
      h.a = 2 * v1 - h.a;
      h.b = 2 * v2 - h.b;
      const mr = v1;
      let xl = (l2 * low * 9 * buff + ml * mid * (1 + gust * g2 * 0.9)) + (wl - h1) * hi;
      let xr = (r2 * low * 9 * buff + mr * mid * (1 + gust * g2 * 0.7)) + (wr - h2) * hi;
      if (passing) {
        const q = i * inv;
        v3 = wl - pf.b;
        v1 = pf.a1 * pf.a + pf.a2 * v3;
        v2 = pf.b + pf.a2 * pf.a + pf.a3 * v3;
        pf.a = 2 * v1 - pf.a;
        pf.b = 2 * v2 - pf.b;
        xl += (v1 + v2 * 0.6) * (evL + (evL1 - evL) * q) * pgain;
        v3 = wr - pg.b;
        v1 = pg.a1 * pg.a + pg.a2 * v3;
        v2 = pg.b + pg.a2 * pg.a + pg.a3 * v3;
        pg.a = 2 * v1 - pg.a;
        pg.b = 2 * v2 - pg.b;
        xr += (v1 + v2 * 0.6) * (evR + (evR1 - evR) * q) * pgain;
      }
      const m = (xl + xr) * 0.5;
      const s = (xl - xr) * 0.5 * w;
      let beat = 0;
      if (hg > 1e-3) {
        hp += hr;
        if (hp >= 1) hp -= 1;
        // lub, dub
        const u = hp < 0.28 ? hp : hp - 0.28;
        const secs = u / hr / sr;
        const e = Math.exp(-secs * 17) * Math.min(1, secs * 260) * (hp < 0.28 ? 1 : 0.7);
        beat = Math.sin(2 * PI * (50 * secs + 1.1 * (1 - Math.exp(-secs * 34)))) * e * hg;
      }
      oL[o + i] += ((m + s) * pl + beat * pl) * g;
      oR[o + i] += ((m - s) * prr + beat * prr) * g;
      g += dg;
      low += dLow;
      mid += dMid;
      hi += dHi;
    }
    v.l1 = l1;
    v.l2 = l2;
    v.r1 = r1;
    v.r2 = r2;
    v.h1 = h1;
    v.h2 = h2;
    v.g1 = g1;
    v.g2 = g2;
    v.fl = fl;
    v.hp = hp;
    flush(f);
    flush(h);
  };

  const oneShots = (out: Float32Array[], o: number, n: number) => {
    for (let j = 0; j < SLOTS; j++) {
      const s = shots[j];
      if (!s.d) continue;
      let i = 0;
      if (s.wait > 0) {
        if (s.wait >= n) {
          s.wait -= n;
          continue;
        }
        i = s.wait;
        s.wait = 0;
      }
      const d = s.d;
      const end = d.length - 1;
      const oL = s.ui ? out[4] : out[0], oR = s.ui ? out[5] : out[1], sL = out[2], sR = out[3];
      let { pos, z1, z2, die } = s;
      const { rate, gl, gr, sl, sr: srr, c } = s;
      let peak = 0;
      for (; i < n; i++) {
        if (pos >= end) {
          s.d = null;
          break;
        }
        const k = pos | 0;
        let x = d[k] + (d[k + 1] - d[k]) * (pos - k);
        pos += rate;
        if (c < 1) {
          z1 += (x - z1) * c;
          z2 += (z1 - z2) * c;
          x = z2;
        }
        if (die > 0) {
          x *= die / 240;
          if (--die === 0) {
            s.d = null;
            break;
          }
        }
        if (x > peak) peak = x;
        else if (-x > peak) peak = -x;
        oL[o + i] += x * gl;
        oR[o + i] += x * gr;
        if (!s.ui) {
          sL[o + i] += x * sl;
          sR[o + i] += x * srr;
        }
      }
      s.pos = pos;
      s.z1 = z1;
      s.z2 = z2;
      s.die = die;
      s.env = Math.max(peak * Math.max(gl, gr), s.env * Math.exp(-n / (sr * 0.06)));
    }
  };

  return {
    msg(d) {
      if (d instanceof Float32Array) {
        if (d[0] === 1) frame(d);
        else if (d[0] === 2) shoot(d);
        return;
      }
      const m = d as { k: string; id: number; data: Float32Array; synth?: boolean };
      if (m.k === 'take') {
        if (!m.synth && !real[m.id]) {
          real[m.id] = true;
          takes[m.id] = [];
        }
        if (!m.synth || !real[m.id]) takes[m.id].push(m.data);
      } else if (m.k === 'loop') {
        // one guard sample at the end for interpolation
        const n = m.data.length;
        const g = new Float32Array(n + 1);
        g.set(m.data);
        g[n] = m.data[0];
        loops[m.id] = { d: g, n };
      } else if (m.k === 'reset') {
        for (const s of shots) if (s.d && !s.ui && s.die === 0) s.die = 240;
        nR = 0;
        nE = 0;
      }
    },
    process(out, n) {
      for (let k = 0; k < 6; k++) out[k].fill(0, 0, n);
      for (let o = 0; o < n; o += BLK) {
        const m = Math.min(BLK, n - o);
        // the game stopped drawing (paused, hidden tab, crashed): do not leave a tyre droning
        age += m;
        const want = age < sr * 0.35 ? 1 : 0;
        live += Math.max(-m / (sr * 0.25), Math.min(m / (sr * 0.05), want - live));
        if (bedHold > 0) bedHold -= m;
        else bedTo = 1;
        bed += (bedTo - bed) * (1 - Math.exp(-m / (sr * (bedTo < bed ? 0.006 : 0.28))));
        for (let i = 0; i < MAX_R; i++) rider(R[i], out, o, m, i < nR);
        for (let i = 0; i < MAX_E; i++) ear(E[i], out, o, m, i < nE);
        oneShots(out, o, m);
      }
      // a broken number must never reach the speakers or stay in a filter
      let sum = 0;
      for (let i = 0; i < n; i++) sum += out[0][i] + out[1][i] + out[2][i] + out[3][i] + out[4][i] + out[5][i];
      if (sum - sum !== 0) {
        for (let k = 0; k < 6; k++) out[k].fill(0, 0, n);
        for (let i = 0; i < MAX_R; i++) {
          const teeth = R[i].teeth;
          R[i] = mkRider(i);
          R[i].teeth = teeth;
        }
        for (let i = 0; i < MAX_E; i++) E[i] = mkEar(i);
        for (const s of shots) s.d = null;
      }
    },
    voices() {
      let c = 0;
      for (const s of shots) if (s.d && s.die === 0) c++;
      return c;
    },
    steals: () => stolen,
  };
}

export interface Master {
  /** in place, stereo */
  process(l: Float32Array, r: Float32Array, n: number): void;
}

/** Glue compression, then a look-ahead limiter that cannot overshoot, judged on the wave between the samples as well. */
export function masterCore(sr: number): Master {
  const CEIL = 0.82; // -1.7 dBFS
  const LOOK = 144; // 3 ms
  const HOLD = 12;
  const N = 256;
  const M = N - 1;
  const bl = new Float32Array(N), br = new Float32Array(N);
  const pk = new Float32Array(N);
  const box = new Float32Array(N).fill(1);
  let w = 0;
  let env = 1;
  let sum = LOOK;
  let rms = 0;
  let comp = 1;
  const rel = 1 - Math.exp(-1 / (sr * 0.12));
  const cR = 1 - Math.exp(-1 / (sr * 0.02));
  const cA = 1 - Math.exp(-1 / (sr * 0.012));
  const cD = 1 - Math.exp(-1 / (sr * 0.22));
  // nothing below 16 Hz: it moves no speaker, it only eats headroom
  const kDc = 1 - Math.exp((-2 * Math.PI * 16) / sr);
  let dl = 0, dr = 0;
  // 4x interpolation, 16 taps per phase
  const TAPS = 16;
  const fir: Float32Array[] = [];
  for (let p = 1; p < 4; p++) {
    const h = new Float32Array(TAPS);
    let s = 0;
    for (let i = 0; i < TAPS; i++) {
      const x = i - TAPS / 2 + 1 - p / 4;
      h[i] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS / 2 + 0.25)));
      s += h[i];
    }
    for (let i = 0; i < TAPS; i++) h[i] /= s;
    fir.push(h);
  }
  // sliding maximum of the peaks in the look-ahead window
  const dq = new Int32Array(N * 2);
  let head = 0, tail = 0, time = 0;
  const QM = N * 2 - 1;
  return {
    process(l, r, n) {
      for (let i = 0; i < n; i++) {
        let x = l[i], y = r[i];
        if (!(x - x === 0)) x = 0;
        if (!(y - y === 0)) y = 0;
        dl += (x - dl) * kDc;
        dr += (y - dr) * kDc;
        x -= dl;
        y -= dr;
        // glue: slow, 2:1 above about -17 dBFS, never more than a few dB
        const e = (x * x + y * y) * 0.5;
        rms += (e - rms) * cR;
        const over = rms > 0.02 ? Math.pow(0.02 / rms, 0.25) : 1;
        comp += (over - comp) * (over < comp ? cA : cD);
        x *= comp * 1.12;
        y *= comp * 1.12;
        bl[w] = x;
        br[w] = y;
        let p = Math.max(Math.abs(x), Math.abs(y));
        if (p > CEIL * 0.5) {
          for (let k = 0; k < 3; k++) {
            const h = fir[k];
            let a = 0, b = 0;
            for (let j = 0; j < TAPS; j++) {
              const q = (w - TAPS + 1 + j) & M;
              a += bl[q] * h[j];
              b += br[q] * h[j];
            }
            if (a < 0) a = -a;
            if (b < 0) b = -b;
            if (a > p) p = a;
            if (b > p) p = b;
          }
        }
        pk[w] = p;
        // keep the biggest peak of the last LOOK + HOLD samples (the interpolator is 8 samples late) at the front
        while (tail !== head && pk[dq[(tail - 1) & QM] & M] <= p) tail = (tail - 1) & QM;
        dq[tail] = time;
        tail = (tail + 1) & QM;
        while (((time - dq[head]) & 0x3fffffff) > LOOK + HOLD) head = (head + 1) & QM;
        const top = pk[dq[head] & M];
        const need = top > CEIL ? CEIL / top : 1;
        env = need < env ? need : env + (need - env) * rel;
        // the average of the last LOOK gains is a straight ramp that is always finished when the peak comes out
        sum += env - box[(w - LOOK) & M];
        box[w] = env;
        const g = Math.min(1, sum / LOOK);
        const o = (w - LOOK) & M;
        l[i] = bl[o] * g;
        r[i] = br[o] * g;
        w = (w + 1) & M;
        time = (time + 1) & 0x3fffffff;
      }
    },
  };
}

export const createBank = (sr: number) => bankCore(sr, LAYOUT);

/** The worklet module as text: works from a blob URL, needs no extra file and no bundler support. */
export function workletSource() {
  return `const bankCore = ${bankCore.toString()};
const masterCore = ${masterCore.toString()};
registerProcessor('gf-bank', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bank = bankCore(sampleRate, ${JSON.stringify(LAYOUT)});
    this.spare = new Float32Array(128);
    this.out = [null, null, null, null, null, null];
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d && d.k === 'ping') this.port.postMessage({ k: 'pong', id: d.id, voices: this.bank.voices(), steals: this.bank.steals() });
      else this.bank.msg(d);
    };
  }
  process(_, o) {
    for (let i = 0; i < 6; i++) this.out[i] = o[i >> 1][i & 1] || this.spare;
    this.bank.process(this.out, this.out[0].length);
    return true;
  }
});
registerProcessor('gf-master', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.m = masterCore(sampleRate);
  }
  process(i, o) {
    const [l, r] = o[0];
    const x = i[0];
    if (x.length) {
      l.set(x[0]);
      r.set(x[1] || x[0]);
    }
    this.m.process(l, r, l.length);
    return true;
  }
});
`;
}
