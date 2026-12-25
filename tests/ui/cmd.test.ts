/** A Mac says nothing about keys that are let go while Cmd is down. */
import { expect, it } from 'vitest';
import { emptyInput } from '../../shared/types.ts';
import { defaultControls, InputManager } from '../../src/input/input.ts';

it('no key sticks after Cmd, and whoever only touched it rides on', () => {
  const page = new EventTarget();
  const im = new InputManager(defaultControls(), page as unknown as Window);
  im.source = () => [];
  let t = 1;
  const key = (type: 'keydown' | 'keyup', code: string, repeat = false) => page.dispatchEvent(Object.assign(new Event(type), { code, repeat }));
  const rides = () => {
    const out = emptyInput();
    for (let i = 0; i < 40; i++) {
      im.poll((t += 1 / 60));
      im.read('kb1', out, false);
    }
    return { throttle: out.throttle, steer: Math.round(out.steer), drift: out.drift };
  };
  key('keydown', 'KeyW');
  key('keydown', 'KeyD');
  key('keydown', 'MetaLeft');
  key('keydown', 'KeyC');
  key('keyup', 'MetaLeft');
  expect(rides()).toEqual({ throttle: 1, steer: 0, drift: 0 });
  key('keydown', 'KeyD', true);
  expect(rides()).toEqual({ throttle: 1, steer: 1, drift: 0 });
  key('keyup', 'KeyD');
  key('keyup', 'KeyW');
  expect(rides()).toEqual({ throttle: 0, steer: 0, drift: 0 });
});
