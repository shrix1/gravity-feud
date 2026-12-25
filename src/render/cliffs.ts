/**
 * Photographed rock faces, fitted into the walls of the course. Each one is a shell without a back: it has to lie in the slope the
 * way a stone lies in a wall. So the shells are closed into blocks, and every place tries a few of them, turned and tilted like the
 * ground there, sinks each until most of its rim is under the surface, and keeps the one that shows most and stays out of the way.
 */
import type * as THREE from 'three/webgpu';
import { clamp, mulberry32 } from '../../shared/math.ts';
import { SCATTER_STRIDE, type World } from '../../shared/world.ts';

/** What has to be known about a piece: points along its rim, a little behind it and on its face, how far it leans back and which way it looks. */
export type Shape = { rim: Float32Array; back: Float32Array; face: Float32Array; lean: number; turn: number };

/** how far a rim may stand out of a wall, apart from a few corners: metres, for a piece in its own size */
const PROUD = 0.75;
const TRIES = 14;

type Net = { first: number[]; id: Int32Array; tri: number[][]; rim: number[]; sides: [number, number][]; n: [number, number, number] };

/** The surface without its seams (the same corner is stored several times where the picture on the rock has one) and its outer rim. */
function netOf(g: THREE.BufferGeometry): Net {
  const p = g.attributes.position;
  const ix = g.index;
  const n = ix ? ix.count : p.count;
  const ids = new Map<string, number>();
  const first: number[] = [];
  const id = new Int32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 400)},${Math.round(p.getY(i) * 400)},${Math.round(p.getZ(i) * 400)}`;
    let q = ids.get(k);
    if (q === undefined) {
      ids.set(k, (q = first.length));
      first.push(i);
    }
    id[i] = q;
  }
  const m = first.length;
  const count = new Map<number, number>();
  const tri: number[][] = [];
  const N: [number, number, number] = [0, 0, 0];
  for (let t = 0; t < n; t += 3) {
    const raw = [0, 1, 2].map((c) => (ix ? ix.getX(t + c) : t + c));
    const v = raw.map((q) => id[q]);
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    tri.push(raw);
    for (let c = 0; c < 3; c++) {
      const k = Math.min(v[c], v[(c + 1) % 3]) * m + Math.max(v[c], v[(c + 1) % 3]);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    const [a, b, c] = raw;
    const ux = p.getX(b) - p.getX(a), uy = p.getY(b) - p.getY(a), uz = p.getZ(b) - p.getZ(a);
    const wx = p.getX(c) - p.getX(a), wy = p.getY(c) - p.getY(a), wz = p.getZ(c) - p.getZ(a);
    N[0] += uy * wz - uz * wy;
    N[1] += uz * wx - ux * wz;
    N[2] += ux * wy - uy * wx;
  }
  const l = Math.hypot(...N) || 1;
  // sides that belong to one triangle only, joined into loops; the longest loop is the rim, the others are small holes in cracks
  const root = new Int32Array(m).map((_, i) => i);
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const open: [number, number][] = [];
  for (const v of tri)
    for (let c = 0; c < 3; c++) {
      const a = id[v[c]];
      const b = id[v[(c + 1) % 3]];
      if (count.get(Math.min(a, b) * m + Math.max(a, b)) !== 1) continue;
      open.push([v[c], v[(c + 1) % 3]]);
      root[find(a)] = find(b);
    }
  const long = new Map<number, number>();
  for (const [a] of open) long.set(find(id[a]), (long.get(find(id[a])) ?? 0) + 1);
  const outer = [...long].sort((a, b) => b[1] - a[1])[0]?.[0];
  const sides = open.filter(([a]) => find(id[a]) === outer);
  return { first, id, tri, rim: [...new Set(sides.flatMap(([a, b]) => [id[a], id[b]]))], sides, n: [N[0] / l, N[1] / l, N[2] / l] };
}

/** Close a shell into a block: its rim is drawn `deep` metres back into the wall. */
export function closed(g: THREE.BufferGeometry, deep = 2.6): THREE.BufferGeometry {
  const { id, tri, sides, n } = netOf(g);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  const no = g.attributes.normal;
  if (!sides.length || !uv || !no) return g;
  // the picture carries on over the sides, mirrored: from the rim back towards its middle, at the scale it has on the face
  const mid = [0, 0];
  let flat = 0;
  let real = 0;
  for (const v of tri) {
    const [a, b, q] = v;
    const ux = uv.getX(b) - uv.getX(a), uy = uv.getY(b) - uv.getY(a), wx = uv.getX(q) - uv.getX(a), wy = uv.getY(q) - uv.getY(a);
    const f = Math.abs(ux * wy - uy * wx);
    flat += f;
    for (const k of v) {
      mid[0] += (uv.getX(k) * f) / 3;
      mid[1] += (uv.getY(k) * f) / 3;
    }
    const e = [0, 1, 2].map((k) => p.getComponent(b, k) - p.getComponent(a, k));
    const g2 = [0, 1, 2].map((k) => p.getComponent(q, k) - p.getComponent(a, k));
    real += Math.hypot(e[1] * g2[2] - e[2] * g2[1], e[2] * g2[0] - e[0] * g2[2], e[0] * g2[1] - e[1] * g2[0]);
  }
  mid[0] /= flat || 1;
  mid[1] /= flat || 1;
  const perMetre = Math.sqrt(flat / (real || 1));
  const P: number[] = [];
  const U: number[] = [];
  const M: number[] = [];
  const I: number[] = [];
  const base = p.count;
  for (const [a, b] of sides) {
    // away from the piece, across its rim
    const ex = p.getX(b) - p.getX(a), ey = p.getY(b) - p.getY(a), ez = p.getZ(b) - p.getZ(a);
    let nx = ey * n[2] - ez * n[1], ny = ez * n[0] - ex * n[2], nz = ex * n[1] - ey * n[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const at = base + P.length / 3;
    for (const [q, back] of [[a, 0], [b, 0], [a, 1], [b, 1]] as const) {
      const w = [mid[0] - uv.getX(q), mid[1] - uv.getY(q)];
      const k = back ? (deep * perMetre) / Math.max(1e-4, Math.hypot(w[0], w[1])) : 0;
      P.push(p.getX(q) - n[0] * deep * back, p.getY(q) - n[1] * deep * back, p.getZ(q) - n[2] * deep * back);
      U.push(uv.getX(q) + w[0] * k, uv.getY(q) + w[1] * k);
      // soft at the rim, so that it reads as a rounded edge
      const s = back ? 0 : 0.7;
      const v = [nx * (1 - s) + no.getX(q) * s, ny * (1 - s) + no.getY(q) * s, nz * (1 - s) + no.getZ(q) * s];
      const r = Math.hypot(...v) || 1;
      M.push(v[0] / r, v[1] / r, v[2] / r);
    }
    I.push(at, at + 2, at + 1, at + 1, at + 2, at + 3);
  }
  void id;
  const c = g.clone();
  const join = (name: string, more: number[], size: number) => {
    const old = g.attributes[name];
    const f = new Float32Array(old.count * size + more.length);
    for (let i = 0; i < old.count; i++) for (let k = 0; k < size; k++) f[i * size + k] = old.getComponent(i, k);
    f.set(more, old.count * size);
    const a = old.clone() as THREE.BufferAttribute;
    a.array = f;
    (a as { count: number }).count = f.length / size;
    a.normalized = false;
    c.setAttribute(name, a);
  };
  join('position', P, 3);
  join('normal', M, 3);
  join('uv', U, 2);
  for (const k of Object.keys(c.attributes)) if (!['position', 'normal', 'uv'].includes(k)) c.deleteAttribute(k);
  const old = g.index ? Array.from(g.index.array as ArrayLike<number>) : Array.from({ length: p.count }, (_, i) => i);
  c.setIndex([...old, ...I]);
  return c;
}

export function shapeOf(g: THREE.BufferGeometry): Shape {
  const { first, rim, n } = netOf(g);
  const p = g.attributes.position;
  const onRim = new Set(rim);
  const pick = (list: number[], most: number) => {
    const step = Math.max(1, list.length / most);
    const out: number[] = [];
    for (let i = 0; i < list.length; i += step) {
      const q = first[list[Math.floor(i)]];
      out.push(p.getX(q), p.getY(q), p.getZ(q));
    }
    return new Float32Array(out);
  };
  const edge = pick(rim, 72);
  return { rim: edge, back: edge.map((v, i) => v - 0.9 * n[i % 3]), face: pick(first.map((_, i) => i).filter((i) => !onRim.has(i)), 110), lean: Math.atan2(Math.hypot(n[0], n[2]), n[1]), turn: Math.atan2(n[0], n[2]) };
}

/**
 * Places (x, y, z, facing, –, below the trail?, height of the trail, dice) in, one list of fitted instances per piece out. Half a million looks at
 * the ground: it takes a breath now and then, so that the loading screen keeps moving.
 */
export async function fitCliffs(w: World, places: Float32Array, shapes: Shape[], breathe: () => Promise<unknown> = async () => {}): Promise<number[][]> {
  const out: number[][] = shapes.map(() => []);
  const { hf, edge, nx1 } = w;
  // how much of every square metre is covered already
  const done = new Uint8Array(edge.length);
  const cellOf = (x: number, z: number) => clamp(Math.round(z - hf.z0), 0, w.nz1 - 1) * nx1 + clamp(Math.round(x - hf.x0), 0, nx1 - 1);
  /** how far rock may stand out at a place: nothing on the trail, a hand's breadth where shoulders brush past, then freely */
  const room = (x: number, z: number) => {
    const e = (128 - edge[cellOf(x, z)]) / 32;
    return e < 0.45 ? 0.02 : e < 1.5 ? 0.1 + (e - 0.45) * 0.95 : 9;
  };
  /** metres from the surface, measured across it: a wall is close beside you even where the ground is far below */
  const away = (x: number, y: number, z: number) => {
    const h = hf.h(x, z);
    const d = y - h;
    if (d < -1.5) return -1;
    const a = (hf.h(x + 0.6, z) - h) / 0.6;
    const b = (hf.h(x, z + 0.6) - h) / 0.6;
    return d / Math.sqrt(1 + a * a + b * b);
  };
  const rnd = mulberry32(w.def.seed + 77);
  const S = SCATTER_STRIDE;
  type Try = { v: number; x: number; y: number; z: number; yaw: number; size: number; tx: number; tz: number; fx: number; fz: number; slope: number; worth: number };
  const each = (now: Try, pts: Float32Array, step: number, f: (x: number, y: number, z: number) => void) => {
    const c = Math.cos(now.yaw);
    const s = Math.sin(now.yaw);
    for (let i = 0; i < pts.length; i += 3 * step) {
      const a = pts[i] * now.size;
      const y = pts[i + 1] * now.size;
      const b = pts[i + 2] * now.size;
      const x = a * c + b * s;
      const z = b * c - a * s;
      // exactly what the plant shader does with an instance
      f(now.x + x + now.tx * y, now.y + y - now.tx * x - now.tz * z, now.z + z + now.tz * y);
    }
  };
  /** Sink it, look again, sink it further: the wall is not a plane. False if there is no depth at which it fits. */
  const settle = (t: Try, top: number, step: number) => {
    const below = top < 1e8;
    const up = Math.cos(t.slope);
    const across = Math.sin(t.slope);
    const q = shapes[t.v];
    for (let r = 0; r < 5; r++) {
      const rims: number[] = [];
      let over = -9;
      const look = (rim: boolean) => (a: number, b: number, c: number) => {
        const d = away(a, b, c);
        if (rim) rims.push(d);
        // beside a drop one looks down on the piece: it ends where the trail begins
        over = Math.max(over, d - room(a, c), b - top);
      };
      each(t, q.rim, step, look(true));
      each(t, q.face, step, look(false));
      // the sides are there to be hidden: a little way back they are inside the mountain
      each(t, q.back, step, (a, b, c) => (over = Math.max(over, away(a, b, c) - (below ? 0 : 0.3))));
      rims.sort((a, b) => a - b);
      const rim = (q: number) => rims[Math.min(rims.length - 1, Math.floor(rims.length * q))];
      const high = below ? Math.max(rim(0.7) + 0.05, rim(0.9), rim(1) - 0.14, over) : Math.max(rim(0.58), rim(0.88) - PROUD * t.size, rim(1) - 1.9 * PROUD * t.size, over);
      // at first sight it may also come out, after that it only goes deeper
      if (r > 0 && high <= 0.03) return true;
      const by = r === 0 ? high : high * 1.15;
      t.x -= across * t.fx * by;
      t.y -= up * by;
      t.z -= across * t.fz * by;
    }
    return false;
  };
  /** What shows of it, counted less where other pieces stand already. */
  const measure = (t: Try, step: number) => {
    let shows = 0;
    let n = 0;
    const cells: number[] = [];
    each(t, shapes[t.v].face, step, (a, b, c) => {
      n++;
      const h = away(a, b, c);
      if (h < 0.04) return;
      const k = cellOf(a, c);
      shows += Math.min(1.2, 0.35 + h) * (done[k] ? 0.12 : 1);
      cells.push(k);
    });
    // big pieces are worth more than small ones that show as much of themselves
    t.worth = (shows / n) * t.size;
    return cells;
  };
  for (let i = 0; i < places.length; i += S) {
    if (i % (S * 12) === 0) await breathe();
    const top = places[i + 5] > 0 ? places[i + 6] + 0.1 : 1e9;
    const tries: Try[] = [];
    for (let k = 0; k < TRIES; k++) {
      const v = Math.floor(rnd() * shapes.length);
      const face = places[i + 3] + (rnd() - 0.5) * 0.7;
      const fx = Math.sin(face);
      const fz = Math.cos(face);
      const x = places[i] + (rnd() - 0.5) * 3;
      const z = places[i + 2] + (rnd() - 0.5) * 3;
      const size = 0.36 + rnd() * 0.9;
      // the slope over the length of the piece, not of the single metre below it
      const slope = Math.atan2(hf.h(x - 2.6 * fx, z - 2.6 * fz) - hf.h(x + 2.6 * fx, z + 2.6 * fz), 5.2);
      if (slope < 0.6) continue;
      const lean = Math.tan(clamp(slope - shapes[v].lean, -0.6, 0.6));
      const t = { v, x, y: hf.h(x, z), z, yaw: face - shapes[v].turn, size, tx: lean * fx, tz: lean * fz, fx, fz, slope, worth: 0 };
      // a rough look first
      if (!settle(t, top, 3)) continue;
      measure(t, 3);
      if (t.worth > 0.13) tries.push(t);
    }
    tries.sort((a, b) => b.worth - a.worth);
    for (const t of tries.slice(0, 3)) {
      if (!settle(t, top, 1)) continue;
      const cells = measure(t, 1);
      if (t.worth < 0.15) continue;
      out[t.v].push(t.x, t.y, t.z, t.yaw, t.size, t.tx, t.tz, places[i + 7]);
      for (const k of cells) done[k] = 1;
      break;
    }
  }
  return out;
}
