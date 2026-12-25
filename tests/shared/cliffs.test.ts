import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { noise2 } from '../../shared/math.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { buildWorld } from '../../shared/world.ts';
import { closed, fitCliffs, shapeOf } from '../../src/render/cliffs.ts';
import { plain } from '../../src/render/models.ts';

/** a leaning shell with a lively surface, like the photographed ones: 8 m wide, 6 m high, without a back */
function shell() {
  const nx = 16;
  const ny = 12;
  const P: number[] = [];
  const U: number[] = [];
  const I: number[] = [];
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const v = j / ny;
      const d = 0.7 * noise2(i * 0.7, j * 0.7, 3) + 1.1 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
      P.push((u - 0.5) * 8, v * 5.2 + d * 0.5, (0.5 - v) * 3 + d * 0.86);
      U.push(u, v);
      if (i && j) {
        const a = j * (nx + 1) + i;
        I.push(a - nx - 2, a - nx - 1, a, a - nx - 2, a, a - 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

describe('rock faces', () => {
  it('keep their shape when packed coordinates are scaled', () => {
    // corners at ±1 packed into 16 bits, as the files store them, on a node that makes them 9 m wide
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([-32767, 0, 0, 32767, 0, 0, 0, 32767, 0]), 3, true));
    const big = plain(g).applyMatrix4(new THREE.Matrix4().makeScale(4.5, 4.5, 4.5));
    big.computeBoundingBox();
    expect(big.boundingBox!.min.x).toBeCloseTo(-4.5, 2);
    expect(big.boundingBox!.max.x).toBeCloseTo(4.5, 2);
    expect(big.boundingBox!.max.y).toBeCloseTo(4.5, 2);
    // and the original is still the original
    expect(g.attributes.position.array).toBeInstanceOf(Int16Array);
  });

  it('are closed all round, without a side that looks inwards', () => {
    const g = shell();
    const c = closed(g);
    const rim = 2 * (16 + 12);
    expect(c.index!.count - g.index!.count).toBe(rim * 6);
    // every new side looks away from the middle of the piece
    const p = c.attributes.position;
    const at = new THREE.Vector3();
    const [A, B, C] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let wrong = 0;
    for (let t = g.index!.count; t < c.index!.count; t += 3) {
      A.fromBufferAttribute(p, c.index!.getX(t));
      B.fromBufferAttribute(p, c.index!.getX(t + 1));
      C.fromBufferAttribute(p, c.index!.getX(t + 2));
      at.copy(A).add(B).add(C).divideScalar(3);
      const n = B.clone().sub(A).cross(C.clone().sub(A));
      // seen from the axis of the piece
      const out = new THREE.Vector3(at.x, at.y - 2.6, at.z - 0.5);
      if (n.dot(out) < 0) wrong++;
    }
    expect(wrong / (rim * 2)).toBeLessThan(0.08);
  });

  for (const id of ['highline', 'rustback', 'blackpine'])
    it(`stand in the walls of ${id} and never reach into the trail`, async () => {
      const w = buildWorld((Object.values(TRACKS) as { id: string }[]).find((t) => t.id === id) as never);
      const set = w.scatter.find((s) => s.kind === 'cliff')!;
      const g = shell();
      const q = shapeOf(g);
      expect(q.lean).toBeGreaterThan(0.6);
      expect(Math.abs(q.turn)).toBeLessThan(0.3);
      const list = (await fitCliffs(w, set.data, [q]))[0];
      expect(list.length / 8).toBeGreaterThan(id === 'blackpine' ? 20 : 80);
      const pts = [...q.rim, ...q.face];
      let high = 0;
      let seen = 0;
      let n = 0;
      for (let i = 0; i < list.length; i += 8) {
        const [X, Y, Z, yaw, size, tx, tz] = list.slice(i, i + 7);
        for (let k = 0; k < pts.length; k += 3) {
          const [a, y, b] = [pts[k] * size, pts[k + 1] * size, pts[k + 2] * size];
          const x = a * Math.cos(yaw) + b * Math.sin(yaw);
          const z = b * Math.cos(yaw) - a * Math.sin(yaw);
          const wx = X + x + tx * y;
          const wy = Y + y - tx * x - tz * z;
          const wz = Z + z + tz * y;
          const above = wy - w.hf.h(wx, wz);
          n++;
          if (above > 0.05) seen++;
          const e = w.edge[Math.round(wz - w.hf.z0) * w.nx1 + Math.round(wx - w.hf.x0)];
          // on the trail and a hand's breadth beside it
          if (e > 128 - 0.4 * 32) high = Math.max(high, above);
        }
      }
      expect(high).toBeLessThan(0.12);
      // and they are not simply buried
      expect(seen / n).toBeGreaterThan(0.25);
    }, 60_000);
});
