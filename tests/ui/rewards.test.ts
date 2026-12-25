import { expect, test, vi } from 'vitest';
import { cleanLook } from '../../shared/protocol.ts';
import { FRAMES, nextFrame, nextShell, openFrames, openShells } from '../../src/ui/rewards.ts';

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
test('every eighth challenge earns a helmet', () => {
  expect([0, 7, 8, 15, 16, 23, 24].map((n) => openShells(n).at(-1)!.name)).toEqual(['Paint', 'Paint', 'Racing stripe', 'Racing stripe', 'Carbon', 'Carbon', 'Chrome']);
  expect([nextShell(0)!.need, nextShell(8)!.need, nextShell(24)]).toEqual([8, 16, null]);
  expect(cleanLook({ shell: 2 }).shell).toBe(2);
  for (const bad of [4, -1, 0.5, 'x', undefined]) expect(cleanLook({ shell: bad }).shell).toBe(0);
});
test('challenges, sectors and new settings survive a reload, and a save from before they existed still works', async () => {
  const box = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) });
  const { loadSave, writeSave } = await import('../../src/game/store.ts');
  const key = 'gravity-feud:1';
  box.set(key, JSON.stringify({ version: 2, best: { blackpine: 151 }, settings: { graphics: { fov: 70, units: 'mph' } }, profile: { wins: 3, look: { name: 'Old', frame: 1 } } }));
  const s = loadSave();
  expect([s.best.blackpine, s.settings.graphics.fov, s.profile.wins, s.profile.look.name, s.profile.look.frame]).toEqual([151, 70, 3, 'Old', 1]);
  expect([s.done, s.sectors, s.photos, s.profile.look.shell]).toEqual([{}, {}, 0, 0]);
  expect([s.settings.graphics.camera, s.settings.graphics.hud, s.settings.graphics.hudSize]).toEqual(['normal', 'all', 1]);
  Object.assign(s.done, { clean: 1.7e12 });
  s.sectors.blackpine = [30, 31.5];
  Object.assign(s.settings.graphics, { camera: 'far', hud: 'few', hudSize: 1.2 });
  s.profile.look.shell = 1;
  writeSave(s);
  const t = loadSave();
  expect([t.done, t.sectors, t.settings.graphics.camera, t.settings.graphics.hud, t.settings.graphics.hudSize, t.profile.look.shell]).toEqual([{ clean: 1.7e12 }, { blackpine: [30, 31.5] }, 'far', 'few', 1.2, 1]);
  // damaged by hand
  box.set(key, JSON.stringify({ version: 2, done: [1, 2], sectors: { a: 'x', b: [1, null], c: [3] } }));
  expect([loadSave().done, loadSave().sectors]).toEqual([{}, { c: [3] }]);
});
