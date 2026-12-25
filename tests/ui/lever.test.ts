/** Things that call themselves controllers: a throttle lever that rests at one end, and a cross with another job. */
import { expect, it } from 'vitest';
import { emptyInput } from '../../shared/types.ts';
import { BTN, defaultControls, InputManager } from '../../src/input/input.ts';

const setup = () => {
  const pad = { id: 'xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const im = new InputManager(defaultControls(), null);
  im.source = () => [pad as unknown as Gamepad];
  let t = 1;
  const read = () => {
    const out = emptyInput();
    im.poll((t += 1 / 60));
    im.read('pad:0', out, false);
    return out;
  };
  return { pad, im, read };
};

it('ignores an axis until it has been near its middle once', () => {
  const { pad, im, read } = setup();
  pad.axes[1] = -1;
  for (let i = 0; i < 60; i++) expect(Math.abs(read().lean)).toBe(0);
  expect(im.takeMenu()).toEqual([]);
  pad.axes[1] = 0.1;
  read();
  pad.axes[1] = -1;
  expect(read().lean).toBeGreaterThan(0.9);
});

it('steers with the cross, unless that direction does something else', () => {
  const { pad, im, read } = setup();
  pad.buttons[BTN.RIGHT].value = 1;
  expect(read().steer).toBeGreaterThan(0.9);
  im.bindPad('hop', BTN.RIGHT);
  const out = read();
  expect(out.steer).toBe(0);
  expect(out.hop).toBe(true);
});
