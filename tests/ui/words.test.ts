import { describe, expect, it } from 'vitest';
import { clock, inkOn, listed, ordinal, thousands, wrap } from '../../src/ui/dom.ts';
import { courseMap, courseProfile } from '../../src/ui/course.ts';
import { padGlyph } from '../../src/ui/glyphs.ts';
import { ACTIONS, KEY_PRESETS, PAD_PRESETS } from '../../src/input/input.ts';
import { keyDrawing, padDrawing } from '../../src/ui/padart.ts';
import { defaultControls } from '../../src/input/input.ts';
import { KITS, PARTS } from '../../src/ui/data.ts';
import { before } from '../../src/ui/cup.ts';
import { signed } from '../../src/ui/hud.ts';
import { SUSPENSION, TYRES } from '../../shared/types.ts';

describe('interface words and drawings', () => {
  it('writes times', () => {
    expect(clock(83.456)).toBe('1:23.46');
    expect(clock(59.999)).toBe('1:00.00');
    expect(clock(754.31, 1)).toBe('12:34.3');
    expect(clock(0)).toBe('0:00.00');
  });
  it('counts places', () => expect([1, 2, 3, 4, 11, 21].map((n) => n + ordinal(n))).toEqual(['1st', '2nd', '3rd', '4th', '11th', '21st']));
  it('groups and lists', () => {
    expect(thousands(1234567)).toBe('1 234 567');
    expect(listed(['a', 'b', 'c'])).toBe('a, b and c');
    expect(wrap(-1, 100)).toBe(99);
    expect(inkOn('#ffc914')).toBe('#0f100e');
    expect(inkOn('#1b1c1e')).toBe('#f1efe7');
  });
  it('has a glyph for every button of every family', () => {
    for (const k of ['xbox', 'ps', 'switch', 'generic'] as const) for (let b = 0; b < 16; b++) expect(padGlyph(k, b)).toMatch(/^<svg[^]*<\/svg>$/);
  });
  it('labels every bound action on both drawings', () => {
    for (const p of ['modern', 'classic'] as const) {
      const c = { ...defaultControls(), preset: p, pad: structuredClone(PAD_PRESETS[p].map) };
      const art = padDrawing('ps', c);
      for (const w of ['Pedal', 'Brake', 'Hop', 'Sprint', 'Hit left', 'Hit right', 'Slide', 'In the air: flip', 'In the air: trick', 'Look back', 'Camera', 'Respawn', 'Pause']) expect(art, `${p} ${w}`).toContain(w);
    }
    const keys = keyDrawing(defaultControls());
    expect(ACTIONS.every((a) => KEY_PRESETS.kb1[a].length > 0)).toBe(true);
    expect(keys.match(/class="key k1"/g)!.length).toBe(15);
  });
  it('paints every part in every kit, and says what each set-up does', () => {
    for (const k of KITS) for (const p of PARTS) expect(k[p.key], `${k.name} ${p.key}`).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(KITS.map((k) => k.primary)).size).toBe(KITS.length);
    expect([TYRES, SUSPENSION].every((a) => a.length === 3 && a.every((o) => o.note.length > 0 && o.note.length < 60))).toBe(true);
  });
  it('keeps the bends of a narrow course in proportion and centred', () => {
    const t = { id: 'n', name: '', place: '', blurb: '', lengthM: 1, dropM: 1, path: [[0, 0], [0.2, 0.5], [0, 1]] as [number, number][], profile: [1, 0] };
    const [, x, y] = /class="rt" pathLength="1" d="M([\d.]+) ([\d.]+)/.exec(courseMap(t, 200, 200))!.map(Number);
    // 168 px high, so 0.2 of it wide: from 83.2 to 116.8
    expect([Math.round(x), Math.round(y)]).toEqual([83, 16]);
  });
  it('writes the gap to the ghost', () => expect([-1.24, 0.8, 0, -0.004, 12.345].map(signed)).toEqual(['−1.24', '+0.80', '0.00', '0.00', '+12.35']));
  it('knows the cup table before the last race', () => {
    const row = (id: number, points: number, gained: number) => ({ id, name: String(id), colour: '#fff', me: false, human: false, points, gained });
    // 3 had 15, 1 had 12, 2 had 10 before this race
    expect(before([row(1, 24, 12), row(2, 25 - 2, 13), row(3, 16, 1)]).map((r) => r.id)).toEqual([3, 1, 2]);
  });
  it('survives odd tracks', () => {
    const t = { id: 'x', name: '', place: '', blurb: '', lengthM: 0, dropM: 0, path: [[0.5, 0]] as [number, number][], profile: [1, 0] };
    expect(courseMap(t, 100, 100)).not.toContain('NaN');
    expect(courseProfile(t, 100, 20)).not.toContain('NaN');
  });
});
