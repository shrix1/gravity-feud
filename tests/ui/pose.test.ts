/** The trick button of a controller, wherever the player has put it. */
import { expect, it } from 'vitest';
import { emptyInput, Trick } from '../../shared/types.ts';
import { BTN, defaultControls, InputManager } from '../../src/input/input.ts';

it.each([BTN.RB, BTN.Y, BTN.R3])('does a trick in the air on button %i, but not when it was held since the ground', (button) => {
  const pad = { id: 'xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const im = new InputManager(defaultControls(), null);
  im.source = () => [pad as unknown as Gamepad];
  im.bindPad('pose', button);
  let t = 1;
  const trick = (value: number, air: boolean) => {
    pad.buttons[button].value = value;
    const out = emptyInput();
    im.poll((t += 1 / 60));
    im.read('pad:0', out, air);
    return out.trick;
  };
  expect([trick(1, false), trick(1, true), trick(1, true)]).toEqual([Trick.NONE, Trick.NONE, Trick.NONE]);
  expect([trick(0, true), trick(1, true), trick(0, true)]).toEqual([Trick.NONE, Trick.ONE_HANDER, Trick.NONE]);
});
