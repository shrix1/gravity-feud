/** The tips on the screen have to work for somebody who never lets go of W, because that is how people ride with keys. */
import { expect, it } from 'vitest';
import { emptyInput, Trick } from '../../shared/types.ts';
import { defaultControls, InputManager } from '../../src/input/input.ts';

const ride = (...steps: { air: boolean; down?: string[]; up?: string[] }[]) => {
  const page = new EventTarget();
  const im = new InputManager(defaultControls(), page as unknown as Window);
  im.source = () => [];
  const key = (type: string, code: string) => page.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
  let t = 1;
  let out = emptyInput();
  for (const s of steps) {
    s.down?.forEach((c) => key('keydown', c));
    s.up?.forEach((c) => key('keyup', c));
    for (let i = 0; i < 20; i++) {
      out = emptyInput();
      im.poll((t += 1 / 60));
      im.read('kb1', out, s.air);
    }
  }
  return out;
};
const pedalling = { air: false, down: ['KeyW'] };

it('R + S is a backflip, with W still down', () => expect(ride(pedalling, { air: true, down: ['KeyR', 'KeyS'] }).trick).toBe(Trick.BACKFLIP));
it('F + A is the trick with one leg, not another one', () => expect(ride(pedalling, { air: true, down: ['KeyF', 'KeyA'] }).trick).toBe(Trick.CAN_CAN));
it('a new press of space with S flips, the one from the ground does not', () => {
  expect(ride(pedalling, { air: false, down: ['Space'] }, { air: true, down: ['KeyA'] }).trick).toBe(Trick.NONE);
  expect(ride(pedalling, { air: false, down: ['Space'] }, { air: true, up: ['Space'] }, { air: true, down: ['Space', 'KeyS'] }).trick).toBe(Trick.BACKFLIP);
});
it('W leans forward only when it is pressed again in the air', () => {
  expect(ride(pedalling, { air: true }).lean).toBe(0);
  expect(ride(pedalling, { air: true, up: ['KeyW'] }, { air: true, down: ['KeyW'] }).lean).toBe(1);
});
