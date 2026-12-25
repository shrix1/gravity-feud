/**
 * Smooth edges out of many pictures. three's temporal filter does the bookkeeping (moving the camera by parts of a pixel, keeping the last
 * picture and its depth); how the old and the new picture are mixed is decided here.
 *
 * It works on colours squeezed by `squeeze`: the middle between a dark needle and the bright sky has to look like the middle, or every
 * edge against the sky stays a staircase.
 */
import * as THREE from 'three/webgpu';
import TRAANode from 'three/addons/tsl/display/TRAANode.js';
import { haltonSequence } from 'three/addons/math/Halton.js';
import { type N, T } from './tsl.ts';

const MID = 0.25;
const bright = (c: N): N => c.dot(T.vec3(0.25, 0.5, 0.25));
/**
 * Light, however bright, to a brightness between 0 and 1. Brightness, not the strongest colour: that one sinks between a yellow leaf and
 * blue haze, and every sunlit tree would get a dark outline.
 */
export const squeeze = (c: N): N => c.div(bright(c).add(MID));
export const unsqueeze = (c: N): N => c.mul(MID).div(bright(c).oneMinus().max(0.002));

const toY = (c: N): N => T.vec3(bright(c), c.r.sub(c.b).mul(0.5), c.dot(T.vec3(-0.25, 0.5, -0.25)));
const fromY = (c: N): N => T.vec3(c.x.add(c.y).sub(c.z), c.x.add(c.z), c.x.sub(c.y).sub(c.z));

/** the same places as in TRAANode */
const PLACES: number[][] = haltonSequence(2, 3, 32) as never;

export class Steady extends (TRAANode as unknown as new (...a: N[]) => N) {
  static get type() {
    return 'Steady';
  }
  /** how far the camera stands beside its place in this picture, in pixels */
  private readonly aside = T.uniform(new THREE.Vector2());

  updateBefore(frame: N) {
    const at = PLACES[this._jitterIndex];
    this.aside.value.set(at[0] - 0.5, at[1] - 0.5);
    super.updateBefore(frame);
  }

  setup(builder: N) {
    const out = super.setup(builder);
    this._resolveMaterial.fragmentNode = this.mixed();
    return out;
  }

  private mixed(): N {
    const { beautyNode, depthNode } = this;
    const range = this._cameraNearFar;
    const metres = (d: N): N => range.x.mul(range.y).div(range.y.sub(d.mul(range.y.sub(range.x))));
    return T.Fn(() => {
      const size = T.vec2(beautyNode.size()).toVar();
      const p = T.screenCoordinate.xy.toVar();
      const here = T.ivec2(p).toVar();
      const last = T.ivec2(size).sub(1).toVar();
      const near = T.float(2).toVar();
      const far = T.float(-1).toVar();
      const nearAt = here.toVar();
      const sum = T.vec3(0).toVar();
      const squares = T.vec3(0).toVar();
      const now = T.vec3(0).toVar();
      const w = T.float(0).toVar();
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const at = here.add(T.ivec2(x, y)).clamp(T.ivec2(0), last).toVar();
        const d = depthNode.load(at).r.toVar();
        T.If(d.lessThan(near), () => {
          near.assign(d);
          nearAt.assign(at);
        });
        far.assign(far.max(d));
        const c = toY(T.safeHalfFloat(beautyNode.load(at)).rgb).toVar();
        sum.addAssign(c);
        squares.addAssign(c.mul(c));
        // where this point really lies, seen from the middle of the pixel
        const o = this.aside.add(T.vec2(x, y));
        const k = o.dot(o).mul(-3.2).exp().toVar();
        now.addAssign(c.mul(k));
        w.addAssign(k);
      }
      now.divAssign(w);

      const uv = p.div(size).toVar();
      const was = this._reprojection.getHistoryUV(uv, nearAt).toVar();
      const speed = uv.sub(was).mul(size).length().toVar();
      const inside = was.greaterThanEqual(0).all().and(was.lessThanEqual(1).all());
      // was something else in front of it a moment ago? At an edge that is always so, there the colours have to tell
      const z = metres(near).toVar();
      const before = metres(this._reprojection.getPreviousDepth(was, range));
      const edge = metres(far).greaterThan(z.mul(1.1));
      const known = inside.and(edge.or(before.greaterThan(z.mul(0.9))));

      const old = toY(this.sharp(was, size)).toVar();
      const mid = sum.div(9).toVar();
      const wide = squares.div(9).sub(mid.mul(mid)).max(0).sqrt().mul(T.mix(1.25, 0.9, speed.div(30).min(1))).add(0.0005).toVar();
      const off = old.sub(mid).toVar();
      const over = off.abs().div(wide).toVar();
      old.assign(mid.add(off.div(over.x.max(over.y).max(over.z).max(1))));

      const fresh = known.select(speed.div(160).min(0.14).add(0.06), 1);
      return T.vec4(fromY(T.mix(old, now, fresh)).max(0), 1);
    })();
  }

  /** The last picture between its pixels, without the softness that plain mixing adds every time (Catmull-Rom in five looks). */
  private sharp(uv: N, size: N): N {
    const at = uv.mul(size).toVar();
    const one = at.sub(0.5).floor().add(0.5).toVar();
    const f = at.sub(one).toVar();
    const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5)).toVar();
    const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1).toVar();
    const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5)).toVar();
    const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)).toVar();
    const w12 = w1.add(w2).toVar();
    const a = one.sub(1).div(size).toVar();
    const b = one.add(w2.div(w12)).div(size).toVar();
    const c = one.add(2).div(size).toVar();
    const look = (x: N, y: N, k: N): N => T.vec4(this._historyTextureNode.sample(T.vec2(x, y)).rgb, 1).mul(k);
    const all = look(b.x, b.y, w12.x.mul(w12.y)).add(look(b.x, a.y, w12.x.mul(w0.y))).add(look(a.x, b.y, w0.x.mul(w12.y))).add(look(c.x, b.y, w3.x.mul(w12.y))).add(look(b.x, c.y, w12.x.mul(w3.y))).toVar();
    return all.rgb.div(all.a).max(0);
  }
}

export const steady = (colour: N, depth: N, vel: N, cam: THREE.Camera): N => new Steady(colour, depth, vel, cam);

/**
 * Fine detail back in: contrast-adaptive sharpening (after AMD's CAS) of the brightness alone. Gravel and bark get most of it, outlines hardly
 * any, and nothing ever gets brighter or darker than its neighbours, so no line is drawn around a rider.
 */
export function crisp(tex: N, power: number): N {
  return T.Fn(() => {
    const p = T.ivec2(T.screenCoordinate.xy).toVar();
    const last = T.ivec2(tex.size()).sub(1).toVar();
    const me = tex.load(p).rgb.toVar();
    const l = bright(me).toVar();
    const low = l.toVar();
    const high = l.toVar();
    const sum = T.float(0).toVar();
    for (const [x, y] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
      const q = bright(tex.load(p.add(T.ivec2(x, y)).clamp(T.ivec2(0), last)).rgb).toVar();
      low.assign(low.min(q));
      high.assign(high.max(q));
      sum.addAssign(q);
    }
    // the soft shades of a sky hold nothing but noise
    const some = T.smoothstep(0.012, 0.06, high.sub(low));
    const k = low.min(high.oneMinus()).div(high.max(0.001)).clamp(0, 1).sqrt().add(1).mul(-0.5 * power).mul(some).toVar();
    const to = sum.mul(k).add(l).div(k.mul(4).add(1)).clamp(low, high);
    return T.vec4(me.mul(to.div(l.max(0.001))), 1);
  })();
}
