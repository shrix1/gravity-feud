/** Changing keys: one key, one job. */
import { expect, it } from 'vitest';
import { defaultControls, InputManager } from '../../src/input/input.ts';

it('takes a key away from whatever it did before, in both halves of the keyboard', () => {
  const c = defaultControls();
  const im = new InputManager(c, null);
  im.bindKey('kb1', 'pause', 'KeyP');
  expect(c.kb1.pause).toEqual(['KeyP']);
  expect(c.kb2.camera).toEqual([]);
  im.bindKey('kb2', 'slide', 'KeyD');
  expect(c.kb1.right).toEqual([]);
  // pedalling and leaning forward share a key on purpose, but only within one half
  im.bindKey('kb1', 'pedal', 'KeyW');
  expect(c.kb1.up).toEqual(['KeyW']);
  im.bindKey('kb1', 'pedal', 'ArrowUp');
  expect([c.kb1.pedal, c.kb1.up, c.kb2.pedal, c.kb2.up]).toEqual([['ArrowUp'], ['KeyW'], [], []]);
});
