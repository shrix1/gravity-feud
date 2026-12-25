import { describe, expect, it } from 'vitest';
import { newBikeState, RiderMode, Surf, SURF_COUNT, Weapon, type GameEvent } from '../../shared/types.ts';
import { GameAudio, type Ear, type Surroundings } from './audio.ts';
import { createBank, EP, FAMILIES, HEAD, masterCore, RN, RP, TEXTURES, workletSource } from './dsp.ts';
import {
  airCut, airCutoff, ambienceLevels, bigAir, clipLayers, comboRate, crashLayers, distanceGain, fadeIn, fadeOut, hitLayers, hubTeeth, landLayers, musicCutoff, panic, panOf,
  riderSound, screenSide, SURFACES, tickRate, windLevel, withSide, type Motion,
} from './map.ts';
import { AMBIENCE, BYTES, LOOPS, MUSIC, TAKES } from './samples.ts';
import { Scene } from './scene.ts';
import { fit, makeAll, makeSpace } from './synth.ts';

const still = (): Motion => ({ omega: 0, dF: 0, dR: 0, rough: 0, howl: 0, boostT: 0 });
const env: Surroundings = { canopy: 0.5, water: 0, crowd: 0, altitude: 0.5, biome: 'evergreen' };
const sum = (l: { gain: number }[]) => l.reduce((s, x) => s + x.gain, 0);

/** the numbers for one rider in some state */
function sound(change: Partial<ReturnType<typeof newBikeState>>, m: Partial<Motion> = {}) {
  const s = Object.assign(newBikeState(0), { mode: RiderMode.RIDE }, change);
  const out = new Float32Array(RN);
  riderSound(out, 0, s, { ...still(), omega: s.speed / 0.37, ...m }, 0);
  return out;
}

describe('space', () => {
  it('knows left from right: +x is left when looking along +z', () => {
    expect(panOf(5, 0, 0)).toBeLessThan(-0.7);
    expect(panOf(-5, 0, 0)).toBeGreaterThan(0.7);
    expect(Math.abs(panOf(0, 9, 0))).toBeLessThan(1e-6);
    // looking along +x, +z is on the right
    expect(panOf(0, 5, Math.PI / 2)).toBeGreaterThan(0.7);
    expect(panOf(0, -5, Math.PI / 2)).toBeLessThan(-0.7);
  });
  it('fades with distance and loses treble', () => {
    let last = 2;
    for (let d = 0; d < 100; d += 2) {
      const g = distanceGain(d);
      expect(g).toBeLessThanOrEqual(last);
      last = g;
    }
    expect(distanceGain(0)).toBe(1);
    expect(distanceGain(90)).toBe(0);
    expect(distanceGain(NaN)).toBe(0);
    expect(airCutoff(40, 1)).toBeLessThan(airCutoff(5, 1));
    expect(airCutoff(5, -1)).toBeLessThan(airCutoff(5, 1));
  });
  it('keeps split-screen players on their side', () => {
    expect(screenSide(0, 1)).toBe(0);
    expect(screenSide(0, 2)).toBeLessThan(0);
    expect(screenSide(3, 4)).toBeGreaterThan(0);
    for (const p of [-1, -0.3, 0, 1]) for (const s of [-0.4, 0, 0.4]) expect(Math.abs(withSide(p, s))).toBeLessThanOrEqual(1);
  });
});

describe('the bike', () => {
  it('has a sound for every surface, all different', () => {
    expect(SURFACES).toHaveLength(SURF_COUNT);
    expect(new Set(SURFACES.map((s) => JSON.stringify(s))).size).toBe(SURF_COUNT);
  });
  it('is silent at rest, louder with speed, silent in the air', () => {
    expect(sound({ speed: 0 })[RP.rollGain]).toBe(0);
    expect(sound({ speed: 25 })[RP.rollGain]).toBeGreaterThan(sound({ speed: 8 })[RP.rollGain] * 1.8);
    const up = sound({ speed: 25, onF: false, onR: false, mode: RiderMode.AIR });
    for (const k of ['rollGain', 'nzGain', 'rumble', 'grainRate', 'buzzGain', 'skidGain', 'slapRate'] as const) expect(up[RP[k]]).toBe(0);
    expect(up[RP.tickGain]).toBeGreaterThan(0.1);
  });
  it('ticks only when coasting, at the ratchet rate', () => {
    expect(sound({ speed: 10, pedal: 1 })[RP.tickGain]).toBe(0);
    expect(sound({ speed: 10, pedal: 0 })[RP.tickGain]).toBeGreaterThan(0.1);
    expect(tickRate(Math.PI * 2, hubTeeth(0))).toBeCloseTo(hubTeeth(0));
    expect(sound({ speed: 10 }, { omega: 0 })[RP.tickGain]).toBe(0);
  });
  it('rattles on planks and skids when sliding', () => {
    expect(sound({ speed: 12, surface: Surf.WOOD })[RP.plankGain]).toBeGreaterThan(0);
    expect(sound({ speed: 12, surface: Surf.DIRT })[RP.plankGain]).toBe(0);
    expect(sound({ speed: 12, slip: 0.9 })[RP.skidGain]).toBeGreaterThan(sound({ speed: 12, slip: 0.05 })[RP.skidGain] + 0.2);
  });
  it('survives rubbish', () => {
    for (const x of sound({ speed: NaN, compF: Infinity, surface: 99 as never, slip: NaN, wheelR: NaN, pedal: NaN }, { omega: 0 })) expect(Number.isFinite(x)).toBe(true);
  });
});

describe('moments', () => {
  it('lands harder when it is harder and uglier', () => {
    expect(sum(landLayers(12, 'good', 1))).toBeGreaterThan(sum(landLayers(3, 'good', 1)));
    expect(sum(landLayers(9, 'sketchy', 1))).toBeGreaterThan(sum(landLayers(9, 'perfect', 0.2)));
    expect(landLayers(14, 'crash', 2).some((l) => l.fam === 'slam')).toBe(true);
    expect(landLayers(2, 'good', 0.2).some((l) => l.fam === 'slam')).toBe(false);
  });
  it('crashes into what it hits', () => {
    expect(crashLayers(15, 'tree').some((l) => l.fam === 'wood')).toBe(true);
    expect(crashLayers(15, 'water').some((l) => l.fam === 'splash')).toBe(true);
    expect(sum(crashLayers(10, 'reset'))).toBeLessThan(0.5);
  });
  it('gives every weapon and material its own voice', () => {
    expect(new Set(Object.values(Weapon).map((w) => JSON.stringify(hitLayers(w, false)))).size).toBe(5);
    expect(sum(hitLayers(Weapon.FIST, true))).toBeGreaterThan(sum(hitLayers(Weapon.FIST, false)));
    expect(new Set((['wood', 'rock', 'metal', 'bush'] as const).map((m) => clipLayers(m, 5)[0].fam)).size).toBe(4);
  });
  it('climbs with the combo and never falls off the ladder', () => {
    expect(comboRate(1)).toBe(1);
    for (let c = 1; c < 11; c++) expect(comboRate(c + 1)).toBeGreaterThan(comboRate(c));
    expect(comboRate(500)).toBe(4);
    expect(comboRate(NaN)).toBe(1);
  });
});

describe('listener and music', () => {
  it('has wind that grows with the square of speed', () => {
    expect(windLevel(20) / windLevel(10)).toBeCloseTo(4);
    expect(windLevel(500)).toBeLessThanOrEqual(1.6);
  });
  it('goes quiet only in very big air, and panics only when unsteady', () => {
    expect(bigAir(0.6, true)).toBe(0);
    expect(bigAir(2, true)).toBe(1);
    expect(bigAir(2, false)).toBe(0);
    expect(panic(1)).toBe(0);
    expect(panic(0.05)).toBe(1);
  });
  it('fades with constant power', () => {
    for (let t = 0; t <= 1; t += 0.1) expect(fadeIn(t) ** 2 + fadeOut(t) ** 2).toBeCloseTo(1);
    expect(musicCutoff(1)).toBeCloseTo(20000, -1);
    expect(musicCutoff(0)).toBeCloseTo(900, 0);
    expect(airCut(1)).toBeCloseTo(360, 0);
  });
  it('keeps places apart', () => {
    const a = new Float32Array(5), b = new Float32Array(5);
    ambienceLevels(a, 'evergreen', 1, 0, 0, 0.5, 0, 0);
    ambienceLevels(b, 'canyon', 0, 1, 1, 0.5, 0, 0);
    expect(a[0]).toBeGreaterThan(0.5);
    expect(b[0]).toBe(0);
    expect(b[2]).toBeGreaterThan(0.5);
    expect(b[3]).toBeGreaterThan(1);
  });
  it('lets the birds sleep at night', () => {
    const day = new Float32Array(6), night = new Float32Array(6);
    ambienceLevels(day, 'evergreen', 1, 0.5, 0.5, 0.5, 0, 0);
    ambienceLevels(night, 'evergreen', 1, 0.5, 0.5, 0.5, 0, 0, 'night');
    expect(night[0]).toBeLessThan(day[0] * 0.1);
    // the creek and the people are as loud as ever, and it does not rain
    expect([night[3], night[4], night[5]]).toEqual([day[3], day[4], 0]);
  });
});

describe('files', () => {
  it('stay inside the budget and name known families', () => {
    const { sfx, forest, wind, canyon, creek, crowd } = BYTES;
    expect(sfx + forest + wind + canyon + creek + crowd).toBeLessThan(3e6);
    expect(Object.values(BYTES).reduce((a, b) => a + b, 0)).toBeLessThan(9e6);
    for (const f of Object.keys(TAKES)) expect(FAMILIES).toContain(f);
    expect(Object.keys(LOOPS).sort()).toEqual([...TEXTURES].sort());
    expect(Object.keys(AMBIENCE)).toHaveLength(5);
    // a loop has to be a whole number of bars
    for (const m of Object.values(MUSIC)) {
      const beats = (m.len * m.bpm) / 60;
      expect(Math.abs(beats / 4 - Math.round(beats / 4))).toBeLessThan(0.002);
    }
  });
});

describe('the generator', () => {
  const ears: Ear[] = [{ x: 0, y: 1, z: 0, yaw: 0, rider: -1 }];
  let made: Promise<unknown[]> | null = null;
  const sounds = async () => {
    const list: unknown[] = [];
    await makeAll((f, data) => list.push({ k: 'take', id: FAMILIES.indexOf(f), data, synth: true }), (id, data) => list.push({ k: 'loop', id: TEXTURES.indexOf(id), data }), async () => {});
    return list;
  };
  /** play `sec` seconds and return the six channels */
  async function play(sec: number, each: (t: number, s: Scene, riders: ReturnType<typeof newBikeState>[], voices: () => number) => void, count = 1) {
    const bank = createBank(48000);
    for (const m of await (made ??= sounds())) bank.msg(m);
    const scene = new Scene((s) => bank.msg(s));
    const riders = Array.from({ length: count }, (_, i) => Object.assign(newBikeState(i), { mode: RiderMode.RIDE }));
    const out = Array.from({ length: 6 }, () => new Float32Array(sec * 48000));
    for (let i = 0; i < sec * 60; i++) {
      each(i / 60, scene, riders, bank.voices);
      bank.msg(scene.frame);
      bank.process(out.map((c) => c.subarray(i * 800, i * 800 + 800)), 800);
    }
    return { out, bank };
  }
  const rms = (x: Float32Array, a = 0, b = x.length) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));

  it('puts a rider on the left in the left ear', async () => {
    const { out } = await play(1, (_, s, r) => {
      Object.assign(r[0], { x: 5, speed: 15 });
      r[0].wheelR += 0.6;
      s.update(1 / 60, r, ears, env);
    });
    expect(rms(out[0])).toBeGreaterThan(rms(out[1]) * 3);
  });

  it('takes the wind out of the ears behind somebody else', () => {
    const wind = (lee: number) => {
      const s = new Scene(() => {});
      s.update(1 / 60, [Object.assign(newBikeState(0), { mode: RiderMode.RIDE, vz: 24, speed: 24, lee })], [{ ...ears[0], rider: 0 }], env);
      const at = HEAD + RN;
      return { low: s.frame[at + EP.low], mid: s.frame[at + EP.mid], high: s.frame[at + EP.high], pitch: s.frame[at + EP.midFreq] };
    };
    const [out, half, deep] = [wind(0), wind(0.5), wind(1)];
    expect(deep.low).toBeCloseTo(out.low * 0.42, 3);
    expect(deep.mid).toBeLessThan(half.mid);
    expect(half.mid).toBeLessThan(out.mid);
    // the shrill part goes first
    expect(deep.high / out.high).toBeLessThan(deep.low / out.low);
    expect(deep.pitch).toBeLessThan(out.pitch);
  });

  it('answers good riding with the next note of the chain, for whoever did it and nobody else', () => {
    const shots: { fam: number; left: number; right: number; rate: number }[] = [];
    const s = new Scene((q) => shots.push({ fam: q[1], left: q[3], right: q[4], rate: q[5] }));
    const riders = [0, 1].map((i) => Object.assign(newBikeState(i), { mode: RiderMode.RIDE }));
    const flow = (id: number, combo: number, side = 0) => s.event({ t: 'flow', id, kind: 'close', points: 100, combo, side, time: 0 }, riders, [{ ...ears[0], rider: 0 }]);
    flow(1, 1);
    expect(shots).toHaveLength(0);
    flow(0, 1, 1);
    flow(0, 3, -1);
    const notes = shots.filter((q) => q.fam === FAMILIES.indexOf('trick'));
    const air = shots.filter((q) => q.fam === FAMILIES.indexOf('whoosh'));
    expect(notes[1].rate).toBeGreaterThan(notes[0].rate);
    expect(air[0].right).toBeGreaterThan(air[0].left * 1.5);
    expect(air[1].left).toBeGreaterThan(air[1].right * 1.5);
  });

  it('falls silent when the game stops calling', async () => {
    const { out } = await play(2, (t, s, r) => {
      r[0].speed = 20;
      if (t < 1) s.update(1 / 60, r, [{ ...ears[0], rider: 0 }], env);
      else s.frame[0] = 0;
    });
    expect(rms(out[0], 24000, 48000)).toBeGreaterThan(0.01);
    expect(rms(out[0], 86400)).toBeLessThan(1e-4);
  });

  it('caps the voices and never passes the ceiling with eight crashes at once', async () => {
    const { out, bank } = await play(1, (t, s, r, voices) => {
      r.forEach((q, i) => (q.x = i - 3.5));
      s.update(1 / 60, r, ears, env);
      if (t > 0.2 && t < 0.4) for (const q of r) s.event({ t: 'crash', id: q.id, impact: 25, cause: 'tree', by: -1 } as GameEvent, r, ears);
      expect(voices()).toBeLessThanOrEqual(40);
    }, 8);
    const m = masterCore(48000);
    m.process(out[0], out[1], out[0].length);
    let top = 0;
    for (const c of [out[0], out[1]]) for (const v of c) top = Math.max(top, Math.abs(v));
    expect(top).toBeLessThan(0.89);
    expect(top).toBeGreaterThan(0.3);
    expect(bank.steals()).toBeGreaterThan(0);
  });

  it('swallows NaN', async () => {
    const { out } = await play(0.5, (_, s, r) => {
      r[0].speed = NaN;
      r[0].x = NaN;
      r[0].wheelR = NaN;
      s.update(NaN, r, ears, env);
      s.event({ t: 'land', id: 0, impact: NaN, quality: 'good', airTime: NaN }, r, ears);
    });
    for (const c of out) expect(c.every(Number.isFinite)).toBe(true);
    const l = new Float32Array(512).fill(NaN), r = new Float32Array(512).fill(1e9);
    masterCore(48000).process(l, r, 512);
    expect([...l, ...r].every((v) => Math.abs(v) <= 1)).toBe(true);
  });

  it('stands on its own as worklet source', () => {
    const made: string[] = [];
    // the globals of an AudioWorklet, and nothing else
    new Function('registerProcessor', 'AudioWorkletProcessor', 'sampleRate', workletSource())(
      (n: string, C: new () => { process(i: unknown, o: unknown): boolean }) => {
        const p = new C();
        const two = () => [new Float32Array(128), new Float32Array(128)];
        expect(p.process([[]], [two(), two(), two()])).toBe(true);
        made.push(n);
      },
      class { port = { postMessage() {} }; },
      48000,
    );
    expect(made).toEqual(['gf-bank', 'gf-master']);
  });
});

describe('without Web Audio', () => {
  it('is silent and harmless', async () => {
    const a = new GameAudio();
    const s = [newBikeState(0)];
    await a.unlock();
    a.setVolumes({ master: 1, sfx: 1, music: 1, ambience: 1 });
    a.startRace(1, 'canyon');
    a.update(0.016, s, [], env);
    a.event({ t: 'go' }, s, []);
    a.ui('ok');
    a.music('race', 0.4);
    a.pause(true);
    a.stopRace();
    expect(await a.probe()).toBe(null);
  });
  it('makes short sounds that do not clip, and rooms of equal energy', () => {
    const x = fit(new Float32Array(4800).map((_, i) => 9 * Math.sin(i * 0.1)), -6);
    expect(Math.max(...x)).toBeLessThanOrEqual(0.951);
    for (const k of ['closed', 'open', 'canyon'] as const) for (const c of makeSpace(k)) expect(c.reduce((s, v) => s + v * v, 0)).toBeCloseTo(1, 2);
  });
});
