import { describe, expect, it } from 'vitest';
import { stretch } from '../../src/render/motion.ts';

describe('motion blur', () => {
  // pixels something moves on the screen in a picture, times the share of it that is blurred
  const streak = (hz: number) => (1200 / hz) * stretch(1 / hz);
  it('is as long on a fast screen as on a slow one', () => {
    for (const hz of [30, 50, 60, 75, 120, 144, 150]) expect(streak(hz)).toBeCloseTo(streak(60), 6);
  });
  it('does not reach further than two and a half pictures', () => expect(stretch(1 / 500)).toBe(2.5));
  it('is nothing when no time has passed', () => expect(stretch(0)).toBe(0));
});
