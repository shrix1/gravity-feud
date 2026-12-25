/**
 * Motion blur that knows what moves. After McGuire, Hennessy, Bukowski and Osman, "A reconstruction filter for plausible motion
 * blur": a pixel first looks along its own path. A second look goes along the strongest movement of its surroundings, because a
 * branch rushing past the lens also covers pixels that hardly move themselves, such as the sky behind it.
 *
 * All paths are in pixels and as long as the shutter is open. The movement buffer carries the distance to the camera in z.
 */
import * as THREE from 'three/webgpu';
import { falloff, type N, T } from './tsl.ts';

/**
 * What passes by leaves a streak as long as a stretch of time, not as long as a picture: with more pictures a second each one shows more
 * of its own way. By this much, compared with 60 a second.
 */
export const stretch = (dt: number): number => (dt > 0 ? Math.min(2.5, 1 / 60 / dt) : 0);

/** movement on the screen (y up, -1 to 1) in pixels (y down) */
const paths = (vel: N, shutter: N): N => T.vec2(vel.size()).mul(T.vec2(0.5, -0.5)).mul(shutter);
const short = (v: N, most: N): N => v.mul(T.min(1, most.div(v.length().max(0.001))));
/** share of the picture's size that half the longest smear and a tile take up: a wheel right at the lens must not wipe out everything */
const TILE = 1 / 37.5;
const longest = (size: N): N => size.x.mul(size.y).sqrt().mul(TILE * 2);

/** looks per tile, across and down */
const LOOKS = 16;

/**
 * The strongest movement per tile and around it. A tile is as wide as half the longest smear, so that looking one tile further
 * is enough. First along the rows, then down the columns: a picture of fifty by thirty points alone would keep two of the card's
 * cores busy and let the others wait.
 */
export class Rush {
  private readonly rows: N;
  /** strongest movement per tile */
  private readonly tiles: N;
  /** strongest movement that gets as far as this tile */
  readonly around: N;

  constructor(vel: N, shutter: N) {
    const small = { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const strongest = (n: number, look: (k: N) => N): N => {
      const best = T.vec2(0).toVar();
      const most = T.float(0).toVar();
      T.Loop(n, ({ i }: { i: N }) => {
        const v = look(i).toVar();
        const l = v.dot(v).toVar();
        T.If(l.greaterThan(most), () => {
          most.assign(l);
          best.assign(v);
        });
      });
      return best;
    };
    this.rows = T.rtt(T.Fn(() => {
      const cell = T.vec2(vel.size()).div(T.screenSize).toVar();
      const from = T.screenCoordinate.xy.floor().toVar();
      const scale = paths(vel, shutter).toVar();
      // every other row shifted by half a step, or a thin upright branch could stand exactly between two looks
      const odd = from.y.mod(2).mul(0.5).add(0.25).toVar();
      const v = strongest(LOOKS, (k) => vel.load(T.ivec2(from.add(T.vec2(T.float(k).add(odd).div(LOOKS), 0.5)).mul(cell))).xy);
      return T.vec4(short(v.mul(scale), longest(T.vec2(vel.size()))), 0, 1);
    })(), 1, LOOKS, small);
    this.rows.name = 'rushRows';
    this.tiles = T.rtt(T.Fn(() => {
      const at = T.ivec2(T.screenCoordinate.xy).mul(T.ivec2(1, LOOKS)).toVar();
      return T.vec4(strongest(LOOKS, (k) => this.rows.load(at.add(T.ivec2(0, k))).xy), 0, 1);
    })(), 1, 1, small);
    this.tiles.name = 'rushTiles';
    this.around = T.rtt(T.Fn(() => {
      const at = T.ivec2(T.screenCoordinate.xy).toVar();
      const last = T.ivec2(T.screenSize).sub(1).toVar();
      const tile = T.vec2(vel.size()).div(T.screenSize).toVar();
      const best = this.tiles.load(at).xy.toVar();
      const most = best.length().toVar();
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (x || y) {
        const v = this.tiles.load(at.add(T.ivec2(x, y)).clamp(T.ivec2(0), last)).xy.toVar();
        const l = v.length().toVar();
        const u = v.div(l.max(0.001)).toVar();
        const d = tile.mul(T.vec2(x, y)).toVar();
        // something in that tile moving along u touches this one only if it does not pass beside it or stop before it
        const wide = tile.x.max(tile.y).mul(u.x.abs().add(u.y.abs())).toVar();
        const beside = d.x.mul(u.y).sub(d.y.mul(u.x)).abs();
        const before = d.dot(u).abs().sub(wide);
        T.If(l.greaterThan(most).and(beside.lessThan(wide.sub(0.5))).and(before.lessThan(l.mul(0.5))), () => {
          most.assign(l);
          best.assign(v);
        });
      }
      return T.vec4(best, 0, 1);
    })(), 1, 1, small);
    this.around.name = 'rushAround';
  }

  size(w: number, h: number) {
    const tile = Math.sqrt(w * h) * TILE;
    const x = Math.max(1, Math.round(w / tile));
    const y = Math.max(1, Math.round(h / tile));
    if (this.tiles.renderTarget.width === x && this.tiles.renderTarget.height === y) return;
    this.rows.setSize(x, y * LOOKS);
    this.tiles.setSize(x, y);
    this.around.setSize(x, y);
  }

  dispose() {
    this.rows.dispose();
    this.tiles.dispose();
    this.around.dispose();
  }
}

/** The blurred picture. `open` turns what `tex` holds into light, `shut` is the way back. */
export function smear(tex: N, vel: N, rush: Rush, shutter: N, taps: number, open: (c: N) => N, shut: (c: N) => N): N {
  return T.Fn(() => {
    const p = T.screenCoordinate.xy.toVar();
    const size = T.vec2(vel.size()).toVar();
    const last = size.sub(0.5).toVar();
    const scale = paths(vel, shutter).toVar();
    const me = vel.load(T.ivec2(p)).toVar();
    const raw = me.xy.mul(scale).toVar();
    const len = raw.length().toVar();
    const most = longest(size).toVar();
    const plain = tex.load(T.ivec2(p)).rgb.toVar();
    const out = open(plain).toVar();
    const noise = (k: number) => T.interleavedGradientNoise(p.add(T.frameId.mod(16).mul(3.777)).add(k));
    // a short way needs few looks
    const looks = (l: N, max: number): N => T.int(l.div(3.5)).add(2).min(max).toVar();
    const along = (n: N, look: (i: N) => void) => T.Loop({ start: T.int(0), end: n, type: 'int', condition: '<' }, ({ i }: { i: N }) => look(i));

    // the strongest movement around here. The tiles must not show, so now and then look into the next one
    const cell = T.vec2(rush.around.size()).toVar();
    const shift = T.vec2(noise(17.3), noise(41.9)).sub(0.5).mul(0.6);
    const dom = rush.around.load(T.ivec2(p.div(size).mul(cell).add(shift).clamp(T.vec2(0), cell.sub(0.5)))).xy.toVar();
    const far = dom.length().toVar();
    const other = far.greaterThan(1.5).and(dom.sub(raw).length().greaterThan(far.mul(0.25))).toVar();

    // whatever comes by in front while the shutter is open: its light, and the share of the time it is here
    const front = T.vec3(0).toVar();
    const cover = T.float(0).toVar();
    /** `o` moves as written there, `t` of the path `v` away from here: how much of it lands on this pixel? */
    const lands = (o: N, t: N, v: N, l: N): N => {
      // clearly nearer: the ground in front of a wheel is not, it never gets past it
      const near = falloff(0.75, 0.92, o.z.div(me.z));
      const way = o.xy.mul(scale).dot(v).div(l).abs().min(most).toVar();
      return near.mul(way.mul(0.5).sub(t.abs().mul(l)).div(2).add(0.5).clamp(0, 1)).mul(l.div(way.max(1)).min(1.6));
    };

    T.If(len.greaterThan(1), () => {
      const v = short(raw, most).toVar();
      const l = v.length().toVar();
      const j = noise(0).toVar();
      const w = T.mix(1, 0.3, T.smoothstep(3, 12, l)).toVar();
      const sum = out.mul(w).toVar();
      // a rider who hardly moves keeps his outline; whatever rushes past becomes see-through at its edges
      const back = T.mix(0.35, 1, T.smoothstep(2, 8, l)).toVar();
      const n = looks(l, taps);
      along(n, (i) => {
        const t = T.float(i).add(j).div(T.float(n)).sub(0.5).toVar();
        const at = p.add(v.mul(t)).clamp(T.vec2(0.5), last).toVar();
        const o = vel.load(T.ivec2(at)).toVar();
        const c = open(tex.sample(at.div(size))).toVar();
        // same movement, or lying behind: belongs into the trail of this pixel
        const alike = falloff(0.25, 0.8, o.xy.mul(scale).sub(raw).length().div(len)).toVar();
        const k = alike.max(T.smoothstep(1.02, 1.12, o.z.div(me.z)).mul(back)).toVar();
        sum.addAssign(c.mul(k));
        w.addAssign(k);
        const h = other.select(0, lands(o, t, v, l).mul(alike.oneMinus())).div(T.float(n)).toVar();
        front.addAssign(c.mul(h));
        cover.addAssign(h);
      });
      out.assign(sum.div(w));
    });
    T.If(other, () => {
      const j = noise(71.7).toVar();
      // a thin post has to be hit a few times, or its smear is a scatter of dots
      const n = looks(far, Math.round(taps * 1.4));
      along(n, (i) => {
        const t = T.float(i).add(j).div(T.float(n)).sub(0.5).toVar();
        const at = p.add(dom.mul(t)).clamp(T.vec2(0.5), last).toVar();
        const h = lands(vel.load(T.ivec2(at)).toVar(), t, dom, far).div(T.float(n)).toVar();
        front.addAssign(open(tex.sample(at.div(size))).mul(h));
        cover.addAssign(h);
      });
    });
    out.assign(out.mul(cover.oneMinus().max(0)).add(front.div(cover.max(1))));

    // The last pixel before the outline of a rider holds a bit of him and a bit of the ground. How much of him, tell the colours; the
    // rest is the blurred ground. Otherwise the blur would cut him out along whole pixels.
    T.If(len.greaterThan(2), () => {
      const edge = me.z.mul(0.92).toVar();
      const near = edge.toVar();
      const from = T.ivec2(0).toVar();
      const pace = T.vec2(0).toVar();
      for (const [x, y] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
        const at = T.ivec2(p.add(T.vec2(x, y)).clamp(T.vec2(0.5), last)).toVar();
        const o = vel.load(at).toVar();
        T.If(o.z.lessThan(near), () => {
          near.assign(o.z);
          from.assign(at);
          pace.assign(o.xy);
        });
      }
      T.If(near.lessThan(edge), () => {
        const ground = shut(out).toVar();
        const him = tex.load(from).rgb.sub(ground).toVar();
        const share = plain.sub(ground).dot(him).div(him.dot(him).max(0.0001)).clamp(0, 1);
        const his = pace.mul(scale).toVar();
        // where he is blurred across his outline himself there is no such pixel any more, and between leaves flying past together none at all
        const kept = falloff(3, 8, his.length()).max(cover.mul(-2).add(1).clamp(0, 1)).mul(T.smoothstep(0.35, 0.7, his.sub(raw).length().div(len)));
        out.assign(open(ground.add(him.mul(share).mul(kept))));
      });
    });
    return T.vec4(out, 1);
  })();
}
