/** Down is the brake as long as there is ground under the wheels, so on the keyboard the trick key puts the weight back there. */
import { expect, it } from 'vitest';
import { emptyInput, Trick } from '../../shared/types.ts';
import { defaultControls, InputManager } from '../../src/input/input.ts';

const keys = () => {
  const page = new EventTarget();
  const im = new InputManager(defaultControls(), page as unknown as Window);
  im.source = () => [];
  let t = 1;
  return {
    press: (code: string, down = true) => page.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { code, repeat: false })),
    /** so many pictures on the ground or in the air */
    ride(frames: number, air: boolean) {
      let out = emptyInput();
      for (let i = 0; i < frames; i++) {
        out = emptyInput();
        im.poll((t += 1 / 60));
        im.read('kb1', out, air);
      }
      return out;
    },
  };
};

it('F on the ground leans back without braking', () => {
  const k = keys();
  k.press('KeyW');
  k.press('KeyF');
  expect(k.ride(30, false)).toMatchObject({ lean: -1, throttle: 1, brake: 0, trick: Trick.NONE });
  k.press('KeyF', false);
  expect(k.ride(2, false).lean).toBe(0);
});
it('a manual that ends at a lip is no trick, a press right before the lip is one', () => {
  const long = keys();
  long.press('KeyF');
  long.ride(60, false);
  expect(long.ride(20, true).trick).toBe(Trick.NONE);
  long.press('KeyF', false);
  long.ride(2, true);
  long.press('KeyF');
  expect(long.ride(5, true).trick).toBe(Trick.ONE_HANDER);
  const short = keys();
  short.press('KeyF');
  short.ride(6, false);
  expect(short.ride(20, true).trick).toBe(Trick.ONE_HANDER);
});
it('the same key does nothing to the weight in the air', () => {
  const k = keys();
  k.ride(2, true);
  k.press('KeyF');
  expect(k.ride(5, true).lean).toBe(0);
});
