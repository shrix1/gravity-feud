import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { big, split } from '../../tools/assets/split.mjs';
import { Loaders } from '../../src/render/loaders.ts';

const root = new URL('../../public/assets/', import.meta.url).pathname;
/** where the sizes of a KTX2 file are, largest first */
const sizes = (f: Buffer) =>
  Array.from({ length: f.readUInt32LE(40) }, (_, i) => {
    const [at, size, raw] = [0, 8, 16].map((o) => Number(f.readBigUInt64LE(80 + i * 24 + o)));
    return { data: f.subarray(at, at + size), raw };
  });

describe('pictures in two parts', () => {
  it('nothing is lost: both parts together hold every size of the file, byte for byte', () => {
    const list = big(root);
    expect(list).toContain('ground/evergreen_n.ktx2');
    expect(list).toContain('ground/evergreen_a.ktx2');
    for (const f of list) {
      const whole = readFileSync(root + f);
      const { rest, top } = split(whole);
      const want = sizes(whole);
      const got = [...sizes(top), ...sizes(rest)];
      expect(got.length, f).toBe(want.length);
      expect(got.every((q, i) => q.raw === want[i].raw && q.data.equals(want[i].data)), f).toBe(true);
      expect([top.readUInt32LE(20), top.readUInt32LE(24), rest.readUInt32LE(20) * 2, rest.readUInt32LE(24) * 2], f).toEqual([whole.readUInt32LE(20), whole.readUInt32LE(24), whole.readUInt32LE(20), whole.readUInt32LE(24)]);
      // the title waits for a third of it at most
      expect(rest.length, f).toBeLessThan(whole.length * 0.36);
      expect(rest.length + top.length, f).toBeLessThan(whole.length * 1.1);
    }
  });
  it('no file of ours has a name that is meant for a second part', () => {
    for (const f of big(root)) expect(existsSync(root + f.replace('.ktx2', '.top.ktx2'))).toBe(false);
  });
});

/** a line that hands out pictures of the right sizes and loses what it is told to */
function line(lose: Record<string, number> = {}) {
  const l = new Loaders({ renderer: { isWebGPURenderer: true, hasFeature: () => false } } as never, '/');
  const asked: string[] = [];
  const level = (n: number) => ({ data: new Uint8Array(8), width: n, height: n });
  l.ktx2.loadAsync = (async (url: string) => {
    asked.push(url);
    if ((lose[url] ?? 0) > 0) {
      lose[url]--;
      throw new Error('lost');
    }
    const t = url.includes('.top.') ? new THREE.CompressedArrayTexture([level(1024)] as never, 1024, 1024, 8) : new THREE.CompressedArrayTexture([level(512), level(256)] as never, 512, 512, 8);
    t.needsUpdate = true;
    return t;
  }) as never;
  return { l, asked };
}
const N = 'assets/ground/evergreen_n.ktx2';
const TOP = '/assets/ground/evergreen_n.top.ktx2';

describe('the largest size follows', () => {
  it('not before it is sent for, then once, and the picture stays the same object', async () => {
    const { l, asked } = line();
    const t = await l.picture('/', N);
    await new Promise((r) => setTimeout(r));
    expect(asked).toEqual([`/${N}`]);
    expect(l.blunt).toBe(true);
    const was = t.version;
    const gone = vi.fn();
    t.addEventListener('dispose', gone);
    // the menu and a race that starts in the middle of it
    await Promise.all([l.sharp(true), l.sharp()]);
    expect(asked).toEqual([`/${N}`, TOP]);
    expect(t.mipmaps!.map((m) => m.width)).toEqual([1024, 512, 256]);
    expect(t.image).toMatchObject({ width: 1024, height: 1024, depth: 8 });
    // made anew on the graphics card: there a picture keeps the size it was made with
    expect(gone).toHaveBeenCalledTimes(1);
    expect(t.version).toBeGreaterThan(was);
    expect(l.blunt).toBe(false);
  });
  it('lost once: asked for again; lost for good: the race starts all the same and the next one asks again', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lose = { [TOP]: 1 };
    const { l, asked } = line(lose);
    const t = await l.picture('/', N);
    const all = async () => {
      const p = l.sharp();
      await vi.advanceTimersByTimeAsync(1500);
      await p;
    };
    await all();
    expect(asked.filter((u) => u === TOP).length).toBe(2);
    expect(t.mipmaps!.length).toBe(3);

    const other = line({ [TOP]: 2 });
    const u = await other.l.picture('/', N);
    const p = other.l.sharp();
    await vi.advanceTimersByTimeAsync(1500);
    await p;
    expect(other.l.blunt).toBe(true);
    expect(u.mipmaps!.map((m) => m.width)).toEqual([512, 256]);
    await other.l.sharp();
    expect(u.mipmaps!.length).toBe(3);
    warn.mockRestore();
    vi.useRealTimers();
  });
  it('off to another mountain in the middle of it: the rest of the old one is not fetched any more', async () => {
    const { l, asked } = line();
    for (const f of big(root).slice(0, 12)) await l.picture('/', `assets/${f}`);
    const menu = l.sharp(true);
    l.fresh();
    await menu;
    expect(asked.filter((u) => u.includes('.top.')).length).toBe(4);
  });
  it('nobody waits for a mountain that has been left, and what comes back is wanted again', async () => {
    const { l, asked } = line();
    const ground = await l.picture('/', N);
    const stone = await l.picture('/', 'assets/rocks/boulder_01_normal.ktx2');
    ground.dispose();
    l.fresh();
    expect(l.blunt).toBe(false);
    await l.sharp();
    expect(asked.filter((u) => u.includes('.top.'))).toEqual([]);
    // from now on they are sent for as soon as somebody uses them
    l.want(ground, stone);
    await l.sharp();
    expect(asked.filter((u) => u.includes('.top.'))).toEqual(['/assets/rocks/boulder_01_normal.top.ktx2']);
    expect(ground.mipmaps!.length).toBe(2);
    expect(stone.mipmaps!.length).toBe(3);
  });
});
