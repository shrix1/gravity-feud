/**
 * Listens to the race: turns rider states, ears and events into the numbers the sound generator plays.
 * Knows nothing about Web Audio, so it runs in tests too. update() allocates nothing.
 */
import { RiderMode, type BikeState, type GameEvent } from '../../shared/types.ts';
import type { Ear, Surroundings } from './audio.ts';
import { EN, EP, HEAD, MAX_E, MAX_R, RN, RP, type Family } from './dsp.ts';
import {
  airCutoff, bigAir, bumpLayers, clamp, clipLayers, comboRate, crashLayers, distanceGain, famId, frontOf, hitLayers, landLayers, panic, panOf, passRate,
  passSeconds, PICKUP, riderSound, screenSide, shareGain, smooth, SOUND_SPEED, swingLayers, WHEEL, windLevel, withSide, type Layer, type Motion,
} from './map.ts';

const TAU = Math.PI * 2;
/** events against tyres and wind */
const EVENT = 1.55;
const fin = (x: number) => (x - x === 0 ? x : 0);

interface Track extends Motion {
  seen: boolean;
  wheel: number;
  compF: number;
  compR: number;
  turned: number;
  time: number;
  braked: boolean;
  howlTo: number;
  boostAt: number;
  dist: number;
  near: number;
  earOf: number;
}

export class Scene {
  /** one frame for the generator, reused */
  readonly frame = new Float32Array(HEAD + MAX_R * RN + MAX_E * EN);
  /** 0..1: how deep the local players are in a huge jump */
  air = 0;
  canopy = 0.5;
  /** wind across the trail, on top of the wind of riding */
  private gale = 0;
  /** -1..1 per listener; NaN = by the usual split-screen layout */
  readonly sides = new Float32Array(MAX_E).fill(NaN);

  private readonly shot = new Float32Array(10);
  private readonly tracks: Track[] = [];
  private readonly earAir = new Float32Array(MAX_E);
  private clock = 0;
  private rng = 0x1a2b3c;
  /** where the current event is heard */
  private pGain = 0;
  private pPan = 0;
  private pLp = 20000;
  private pAt = 0;
  private pSend = 0;
  private readonly send: (shot: Float32Array) => void;

  constructor(send: (shot: Float32Array) => void) {
    this.send = send;
    this.shot[0] = 2;
    this.frame[0] = 1;
    for (let i = 0; i < MAX_R; i++) this.tracks.push({ seen: false, wheel: 0, compF: 0, compR: 0, turned: 0, time: 0, braked: false, howlTo: 0, boostAt: -9, dist: 1e9, near: 0, earOf: -1, omega: 0, dF: 0, dR: 0, rough: 0, howl: 0, boostT: 0 });
  }

  reset() {
    for (const t of this.tracks) {
      t.seen = false;
      t.omega = t.dF = t.dR = t.rough = t.howl = t.howlTo = t.boostT = 0;
      t.boostAt = -9;
      t.dist = 1e9;
    }
    this.earAir.fill(0);
    this.air = 0;
  }

  private rand() {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  private side(i: number, n: number) {
    const s = this.sides[i];
    return s === s ? s : screenSide(i, n);
  }

  private nearest(x: number, y: number, z: number, ears: Ear[]) {
    const n = Math.min(ears.length, MAX_E);
    // a broken position still belongs to somebody
    let best = n ? 0 : -1, b = 1e18;
    for (let i = 0; i < n; i++) {
      const e = ears[i];
      const d = (x - e.x) ** 2 + (y - e.y) ** 2 + (z - e.z) ** 2;
      if (d < b) {
        b = d;
        best = i;
      }
    }
    return best;
  }

  private owner(id: number, ears: Ear[]) {
    const n = Math.min(ears.length, MAX_E);
    for (let i = 0; i < n; i++) if (ears[i].rider === id) return i;
    return -1;
  }

  update(dt: number, riders: BikeState[], ears: Ear[], env: Surroundings) {
    dt = clamp(fin(dt), 0.0005, 0.25);
    this.clock += dt;
    const f = this.frame;
    const nR = Math.min(riders.length, MAX_R);
    const nE = Math.min(ears.length, MAX_E);
    const share = shareGain(nE);
    const canopy = clamp(fin(env.canopy), 0, 1);
    this.canopy += (canopy - this.canopy) * (1 - Math.exp(-dt / 0.5));
    this.gale += (clamp(fin(env.gust ?? 0), 0, 1.2) - this.gale) * (1 - Math.exp(-dt / 0.18));
    f[1] = nE ? nR : 0;
    f[2] = nE;
    f[3] = dt;
    for (let i = 0; i < nR; i++) {
      const s = riders[i];
      const t = this.tracks[i];
      const o = HEAD + i * RN;
      this.follow(s, t, dt);
      riderSound(f, o, s, t, i);
      if (!nE) continue;
      const own = this.owner(i, ears);
      if (own >= 0) {
        f[o + RP.gain] = 0.9 * share;
        f[o + RP.pan] = withSide(0, this.side(own, nE));
        f[o + RP.lp] = 20000;
        f[o + RP.delay] = 0;
        f[o + RP.send] = 0.05 + 0.09 * this.canopy;
        f[o + RP.width] = nE === 1 ? 1 : 0.4;
        continue;
      }
      const k = this.nearest(s.x, s.y, s.z, ears);
      const e = ears[k];
      const dx = fin(s.x - e.x), dy = fin(s.y - e.y), dz = fin(s.z - e.z);
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      f[o + RP.gain] = 0.95 * share * distanceGain(d);
      f[o + RP.pan] = withSide(panOf(dx, dz, e.yaw), this.side(k, nE));
      f[o + RP.lp] = airCutoff(d, frontOf(dx, dz, e.yaw));
      f[o + RP.delay] = Math.min(0.33, d / SOUND_SPEED);
      f[o + RP.send] = (0.12 + 0.3 * this.canopy) * (0.5 + 0.8 * Math.min(1, d / 30));
      f[o + RP.width] = 0;
      this.passing(s, t, d, k, e, riders, ears, dt);
    }
    let air = 0;
    for (let i = 0; i < nE; i++) {
      const e = ears[i];
      const o = HEAD + nR * RN + i * EN;
      const s = e.rider >= 0 && e.rider < nR ? riders[e.rider] : undefined;
      let v = 0, up = 0, big = 0, calm = 0, lateral = 1, balance = 1, lee = 0;
      if (s) {
        v = Math.min(60, Math.sqrt(fin(s.vx) ** 2 + fin(s.vy) ** 2 + fin(s.vz) ** 2));
        const flying = s.mode === RiderMode.AIR || (s.mode === RiderMode.RIDE && !s.onF && !s.onR && s.airTime > 0.15);
        up = flying ? 1 : 0;
        big = bigAir(s.airTime, flying);
        calm = s.mode === RiderMode.CRASH || s.mode === RiderMode.RESPAWN ? 1 : 0;
        lateral = s.lateral;
        lee = clamp(fin(s.lee), 0, 1);
        balance = s.mode === RiderMode.RIDE && v > 2 ? s.balance : 1;
      }
      const a = (this.earAir[i] += (up - this.earAir[i]) * (1 - Math.exp(-dt / 0.12)));
      // somebody in front takes the wind out of the ears, the shrill part of it first
      const wind = windLevel(v) * (1 - 0.5 * calm) * (1 - 0.58 * lee) + 0.55 * this.gale;
      const k = Math.min(1.4, v / 27.8);
      f[o + EP.gain] = share * (1 - 0.35 * big);
      f[o + EP.pan] = this.side(i, nE);
      f[o + EP.width] = nE === 1 ? 1 : 0.5;
      // on the ground the helmet shakes the air; off it the roar turns smooth, thinner and brighter
      f[o + EP.low] = wind * (0.3 - 0.13 * a);
      f[o + EP.lowFreq] = 95 + 150 * k;
      f[o + EP.mid] = wind * (0.155 + 0.03 * a);
      f[o + EP.midFreq] = (330 + 560 * k + 380 * a * k) * (1 - 0.3 * lee);
      f[o + EP.high] = wind * k * (0.006 + 0.009 * a) * (1 - 0.6 * lee);
      f[o + EP.gust] = 0.6 - 0.35 * a + 0.6 * this.gale;
      f[o + EP.passRate] = passRate(v, canopy, lateral);
      f[o + EP.passGain] = 0.6 * Math.min(1.3, k) * (1 - 0.7 * a);
      f[o + EP.passTime] = passSeconds(v);
      f[o + EP.heart] = 0.5 * panic(balance);
      f[o + EP.heartRate] = 1.7 + 0.9 * panic(balance);
      if (big > air) air = big;
    }
    this.air = air / Math.max(1, nE * 0.75);
  }

  /** wheel and suspension speeds out of two poses */
  private follow(s: BikeState, t: Track, dt: number) {
    const v = fin(s.speed);
    if (!t.seen) {
      t.seen = true;
      t.wheel = fin(s.wheelR);
      t.compF = fin(s.compF);
      t.compR = fin(s.compR);
      t.turned = (v / WHEEL) * 0.05;
      t.time = 0.05;
    }
    const due = (v / WHEEL) * dt;
    let dw = fin(s.wheelR) - t.wheel;
    t.wheel = fin(s.wheelR);
    // angles that wrap round, or that nobody turns
    if (dw < -1 || dw > due + 6) dw -= TAU * Math.round((dw - due) / TAU);
    if (dw === 0 && v > 2 && s.braking < 0.5 && s.slip < 0.3) dw = due;
    if (Math.abs(dw) > Math.abs(due) * 2 + 4) dw = due;
    // physics runs in fixed steps: a frame holds one, two or three of them, so count over the last 90 ms
    const k = Math.exp(-dt / 0.09);
    t.turned = t.turned * k + dw;
    t.time = t.time * k + dt;
    t.omega = t.turned / t.time;

    const dF = Math.min(25, Math.abs(fin(s.compF) - t.compF) / dt), dR = Math.min(25, Math.abs(fin(s.compR) - t.compR) / dt);
    t.compF = fin(s.compF);
    t.compR = fin(s.compR);
    const r = Math.exp(-dt / 0.05);
    t.dF = Math.max(dF, t.dF * r);
    t.dR = Math.max(dR, t.dR * r);
    const onGround = s.onF || s.onR;
    t.rough += ((onGround ? Math.min(1, (dF + dR) / 6) : 0) - t.rough) * (1 - Math.exp(-dt / 0.14));

    // some braking howls, most does not
    const braking = s.braking > 0.5 && v > 3 && onGround;
    if (braking && !t.braked) t.howlTo = this.rand() < 0.5 ? 0.45 + 0.55 * this.rand() : 0;
    t.braked = braking;
    t.howl += ((braking ? t.howlTo : 0) - t.howl) * (1 - Math.exp(-dt / (braking ? 0.18 : 0.05)));
    t.boostT = s.boosting ? t.boostT + dt : Math.max(0, t.boostT - dt * 3);
  }

  /** somebody shoots past: one rush of air at the closest point */
  private passing(s: BikeState, t: Track, d: number, k: number, e: Ear, riders: BikeState[], ears: Ear[], dt: number) {
    const closing = t.earOf === k ? (t.dist - d) / dt : 0;
    if (closing > 2.5) t.near = Math.min(20, closing);
    else if (closing < -0.5 && t.near > 0) {
      if (d < 7) {
        const me = e.rider >= 0 && e.rider < riders.length ? riders[e.rider] : undefined;
        const rel = me ? Math.hypot(s.vx - me.vx, s.vz - me.vz) : t.near;
        const g = clamp(Math.max(rel, t.near) / 12, 0.2, 1) * (1 - d / 8);
        this.place(s.x, s.y, s.z, ears, k);
        this.play('whoosh', g * 0.8, 0.75 + 0.5 * clamp(rel / 15, 0, 1), 0, 9000);
      }
      t.near = 0;
    }
    t.dist = d;
    t.earOf = k;
  }

  /** sets where the next play() is heard */
  private place(x: number, y: number, z: number, ears: Ear[], k = this.nearest(x, y, z, ears)) {
    if (k < 0) {
      this.pGain = 0;
      return;
    }
    const e = ears[k];
    const n = Math.min(ears.length, MAX_E);
    const dx = fin(x - e.x), dy = fin(y - e.y), dz = fin(z - e.z);
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    this.pGain = shareGain(n) * distanceGain(d);
    this.pPan = withSide(panOf(dx, dz, e.yaw), this.side(k, n));
    this.pLp = airCutoff(d, frontOf(dx, dz, e.yaw));
    this.pAt = Math.min(0.3, d / SOUND_SPEED);
    this.pSend = (0.18 + 0.3 * this.canopy) * (0.5 + 0.8 * Math.min(1, d / 30));
  }

  /** a local player's own sound: full level, on their side of the screen */
  private mine(k: number, n: number, pan = 0) {
    this.pGain = shareGain(n);
    this.pPan = withSide(pan, this.side(k, n));
    this.pLp = 20000;
    this.pAt = 0;
    this.pSend = 0.12 + 0.14 * this.canopy;
  }

  /** gain, playback rate, delay s, low-pass Hz */
  private play(fam: Family, gain: number, rate = 1, at = 0, lp = 20000, exact = false) {
    const g = EVENT * gain * this.pGain * (exact ? 1 : 0.87 + 0.28 * this.rand());
    if (g < 0.0015) return;
    const a = ((this.pPan + 1) * Math.PI) / 4;
    const s = this.shot;
    s[1] = famId(fam);
    s[2] = -1;
    s[3] = g * Math.cos(a);
    s[4] = g * Math.sin(a);
    s[5] = rate * (exact ? 1 : 0.94 + 0.12 * this.rand());
    s[6] = Math.min(lp, this.pLp);
    s[7] = this.pSend;
    s[8] = at + this.pAt;
    s[9] = 0;
    this.send(s);
  }

  private layers(l: Layer[], gain = 1) {
    for (const x of l) this.play(x.fam, x.gain * gain, x.rate, x.at, x.lp);
  }

  /** menu sound: dry, centred, not touched by the pause filter */
  ui(fam: Family, gain = 1) {
    const s = this.shot;
    s[1] = famId(fam);
    s[2] = -1;
    s[3] = s[4] = gain * 0.7071;
    s[5] = 0.98 + 0.04 * this.rand();
    s[6] = 20000;
    s[7] = 0;
    s[8] = 0;
    s[9] = 1;
    this.send(s);
  }

  /** A thing on the course that makes a noise by itself: a stone bouncing past, a log swinging on its ropes. */
  thing(what: 'stone' | 'barrel' | 'log' | 'swing' | 'spark' | 'steam', x: number, y: number, z: number, size: number, ears: Ear[]) {
    if (!ears.length) return;
    this.place(x, y, z, ears);
    if (this.pGain < 0.01) return;
    const big = clamp(size, 0.3, 1.3);
    if (what === 'spark') {
      // steel scratching over stone: short and thin, never as loud as the fall itself
      this.play('metal', 0.1 + 0.12 * big, 1.75, 0, 9000);
      this.play('stone', 0.16 * big, 1.5);
      return;
    }
    if (what === 'steam') return this.play('puff', 0.07 + 0.09 * big, 2.1, 0, 8000);
    if (what === 'stone') {
      this.play('thud', 1.25 * big, 0.95 - 0.3 * big);
      this.play('rock', 0.6 * big, 0.72);
      this.play('debris', 0.4, 0.9, 0.04);
    } else if (what === 'barrel') {
      this.play('wood', 0.5, 0.7);
      this.play('metal', 0.18, 0.7, 0.01);
      this.play('thud', 0.5, 1.2);
    } else if (what === 'log') {
      this.play('wood', 0.75, 0.55);
      this.play('thud', 0.9, 0.9);
      this.play('plank', 0.35, 0.6, 0.02);
    } else {
      this.play('whoosh', 0.8, 0.45, 0, 3200);
      this.play('wood', 0.2, 0.4, 0.05, 1800);
    }
  }

  /** Plays what happened. Returns how far music and ambience should step back, 0..1. */
  event(e: GameEvent, riders: BikeState[], ears: Ear[]): number {
    const n = Math.min(ears.length, MAX_E);
    if (e.t === 'countdown' || e.t === 'go') {
        this.pGain = 1;
      this.pPan = 0;
      this.pLp = 20000;
      this.pAt = 0;
      this.pSend = 0.2;
      if (e.t === 'go') this.play('go', 0.95, 1, 0, 20000, true);
      else if (e.n > 0) this.play('beep', 0.8, 1, 0, 20000, true);
      return e.t === 'go' ? 0.3 : 0;
    }
    if (!n) return 0;
    const s = riders[e.id]?.id === e.id ? riders[e.id] : (riders.find((r) => r.id === e.id) ?? riders[e.id]);
    if (!s) return 0;
    const at = riders.indexOf(s);
    const own = this.owner(at, ears);
    if (own >= 0) this.mine(own, n);
    else this.place(s.x, s.y, s.z, ears);
    const local = own >= 0;
    const near = this.pGain;
    switch (e.t) {
      case 'hop':
        this.play('spring', 0.3 + 0.35 * clamp(e.power, 0, 1), 1.1 - 0.2 * clamp(e.power, 0, 1));
        this.play('slap', 0.14, 1.1, 0.02);
        return 0;
      case 'takeoff': {
        const k = clamp(e.speed / 26, 0, 1.2);
        this.play('puff', 0.12 + 0.25 * k, 1.25);
        if (local && k > 0.5) this.play('whoosh', 0.3 * k, 0.72, 0.02, 7000);
        return 0;
      }
      case 'land': {
        this.layers(landLayers(e.impact, e.quality, e.airTime).filter((l) => local || l.fam !== 'sweet'));
        const big = clamp((e.impact - 5) / 9, 0, 1) * smooth(e.airTime, 0.5, 1.4);
        return local ? big * 0.6 : 0;
      }
      case 'crash':
        this.layers(crashLayers(e.impact, e.cause), local ? 1 : 1.15);
        return e.cause === 'reset' ? 0 : local ? 1 : near * 0.4;
      case 'respawn':
        if (local) this.play('respawn', 1);
        return 0;
      case 'swing':
        if (local) this.mine(own, n, clamp(e.side, -1, 1) * 0.4);
        this.layers(swingLayers(e.weapon));
        return 0;
      case 'throw':
        if (local) this.mine(own, n, clamp(e.side, -1, 1) * 0.4);
        this.play('whoosh', 0.6, 1.4);
        this.play('flutter', 0.4, 1.2, 0.06);
        return 0;
      case 'hit': {
        const by = this.owner(e.by, ears);
        if (!local && by >= 0) {
          // my punch: as close as if it were mine, on the side it landed
          const pan = panOf(s.x - ears[by].x, s.z - ears[by].z, ears[by].yaw);
          this.mine(by, n, clamp(pan, -1, 1) * 0.55);
          this.pGain *= 0.9;
        }
        this.layers(hitLayers(e.weapon, e.down));
        return local || by >= 0 ? (e.down ? 0.55 : 0.25) : 0;
      }
      case 'smash':
        this.play('wood', 0.95, 0.78);
        this.play('plank', 0.8, 0.85, 0.012);
        this.play('debris', 0.65, 0.95, 0.05);
        this.play('thud', 0.45, 1.15);
        return local ? 0.2 : 0;
      case 'bump':
        this.layers(bumpLayers(e.impact));
        return 0;
      case 'clip':
        this.layers(clipLayers(e.material, e.impact));
        return local ? clamp(e.impact / 30, 0, 0.4) : 0;
      case 'boost': {
        const t = this.tracks[at];
        if (!t) return 0;
        if (e.on) {
          // computer riders tap the button: one rush per burst is enough
          if (this.clock - t.boostAt > 0.7) this.play('boostOn', local ? 0.6 : 0.4);
          t.boostAt = this.clock;
        } else if (local && this.clock - t.boostAt > 0.35) this.play('boostOff', 0.95);
        return 0;
      }
      case 'splash': {
        const k = clamp(e.power, 0, 1.5);
        this.play('splash', 0.35 + 0.6 * k, 1.15 - 0.3 * Math.min(1, k));
        if (k > 0.6) this.play('thud', 0.4 * k, 1.1);
        return 0;
      }
      case 'finish':
        if (local) {
          this.play('horn', 0.7, 1, 0, 20000, true);
          this.play('fanfare', e.place <= 3 ? 0.8 : 0.45, e.place === 1 ? 1 : e.place <= 3 ? 0.891 : 0.75, 0.25, 20000, true);
          this.play('cheer', e.place === 1 ? 0.95 : e.place <= 3 ? 0.7 : 0.45, 1, 0.3);
          return 0.5;
        }
        this.play('cheer', 0.5);
        return 0;
      case 'pickup':
        if (local) this.play(PICKUP[e.kind] ?? 'points', 0.85, 1, 0, 20000, true);
        return 0;
      case 'checkpoint':
        if (local) this.play('checkpoint', 0.6, 1, 0, 20000, true);
        return 0;
      case 'trick':
        if (local) {
          this.play('trick', 0.7 + 0.15 * clamp(e.points / 1000, 0, 1), comboRate(e.combo), 0, 20000, true);
          if (e.points > 700) this.play('cheer', 0.18, 1.05, 0.1);
        }
        return 0;
      case 'trickFail':
        if (local) this.play('fail', 0.7, 1, 0, 20000, true);
        return 0;
      case 'flow':
        if (local) {
          // the thing itself, on the side where it was, and then the next note of the chain, softer than after a trick
          if (e.kind === 'close') {
            this.mine(own, n, clamp(e.side, -1, 1) * 0.75);
            this.play('whoosh', 0.6, 1.3, 0, 12000);
            this.mine(own, n);
          } else if (e.kind !== 'manual') this.play('whoosh', e.kind === 'sling' ? 0.5 : 0.4, e.kind === 'sling' ? 0.95 : 0.75, 0, 9000);
          this.play('trick', 0.4, comboRate(e.combo), e.kind === 'manual' ? 0 : 0.07, 20000, true);
        }
        return 0;
    }
    return 0;
  }
}
