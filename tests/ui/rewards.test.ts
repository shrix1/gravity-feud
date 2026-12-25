import { expect, test, vi } from 'vitest';
import { cleanLook } from '../../shared/protocol.ts';
import { FRAMES, nextFrame, openFrames } from '../../src/ui/rewards.ts';

const goals = [100, 110, 120] as [number, number, number];
const with_ = (...times: (number | undefined)[]) => Array.from({ length: 6 }, (_, i) => ({ medals: goals, bestTime: times[i] }));
const names = (t: ReturnType<typeof with_>) => openFrames(t).map((f) => f.name).join();

test('metal frames are earned with medals', () => {
  expect(names(with_())).toBe('Paint');
  expect(nextFrame(with_(119, 200))).toEqual({ frame: FRAMES[1], have: 1 });
  expect(names(with_(119, 119, 119))).toBe('Paint,Bronze');
  // silver counts for bronze, gold for both
  expect(names(with_(109, 99, 105, 110))).toBe('Paint,Bronze,Silver');
  expect(names(with_(99, 99, 99, 99, 99, 101))).toBe('Paint,Bronze,Silver');
  expect(names(with_(99, 99, 99, 99, 99, 100))).toBe('Paint,Bronze,Silver,Gold');
  expect(nextFrame(with_(99, 99, 99, 99, 99, 100))).toBe(null);
});
test('a look from the network carries its frame, and nothing odd', () => {
  expect(cleanLook({ frame: 3 }).frame).toBe(3);
  for (const bad of [4, -1, 1.5, '2', null, undefined, {}]) expect(cleanLook({ frame: bad }).frame).toBe(0);
});
test('a frame that has been put on is still there after a reload', async () => {
  const box = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) });
  const { loadSave, writeSave } = await import('../../src/game/store.ts');
  const s = loadSave();
  expect(s.profile.look.frame).toBe(0);
  s.profile.look.frame = 3;
  writeSave(s);
  expect(loadSave().profile.look.frame).toBe(3);
});
