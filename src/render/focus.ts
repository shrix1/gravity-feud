/**
 * A lens that is sharp at one distance only. For photo mode: while it is off it costs one comparison.
 *
 * Two looks round every pixel, both along a spiral. The first stays inside the pixel's own disc and mixes what lies there. The second finds
 * things in front that are so much out of focus that their light spreads as far as here, and lays them over it.
 */
import { type N, T } from './tsl.ts';

/** no disc is wider than this share of the picture's height, in radius */
const WIDEST = 0.034;
const LOOKS = 112;

/** `metres`: distance to the camera from what the depth buffer holds. `soft`: radius of the disc of something endlessly far away, as a share of the height */
export function lens(tex: N, depth: N, metres: (d: N) => N, focus: N, soft: N): N {
  return T.Fn(() => {
    const out = tex.sample(T.screenUV).rgb.toVar();
    T.If(soft.greaterThan(0.0001), () => {
      const size = T.vec2(tex.size()).toVar();
      const last = size.sub(0.5).toVar();
      const deep = T.vec2(depth.size()).toVar();
      const p = T.screenCoordinate.xy.toVar();
      const most = size.y.mul(WIDEST).toVar();
      const far = (q: N): N => metres(depth.load(T.ivec2(q.div(size).mul(deep))).r);
      const disc = (z: N): N => z.sub(focus).abs().div(z.max(0.05)).mul(soft).mul(size.y).min(most);
      const z0 = far(p).toVar();
      const r0 = disc(z0).toVar();
      const turn = T.interleavedGradientNoise(p).mul(6.2832).toVar();
      const spot = (i: N, r: N): N => {
        const a = T.float(i).mul(2.399963).add(turn).toVar();
        return p.add(T.vec2(a.cos(), a.sin()).mul(T.float(i).add(0.5).div(LOOKS).sqrt().mul(r))).clamp(T.vec2(0.5), last);
      };

      T.If(r0.greaterThan(0.6), () => {
        const sum = out.toVar();
        const w = T.float(1).toVar();
        T.Loop(LOOKS, ({ i }: { i: N }) => {
          const q = spot(i, r0).toVar();
          const z = far(q).toVar();
          // whoever stands sharp in front of it keeps his colours to himself
          const k = T.select(z.greaterThan(z0.mul(0.94)), T.float(1), T.smoothstep(0, 1, disc(z).sub(q.sub(p).length()).add(1))).toVar();
          sum.addAssign(tex.sample(q.div(size)).rgb.mul(k));
          w.addAssign(k);
        });
        out.assign(sum.div(w));
      });

      const front = T.vec3(0).toVar();
      const cover = T.float(0).toVar();
      const share = most.mul(most).div(LOOKS).toVar();
      T.Loop(LOOKS, ({ i }: { i: N }) => {
        const q = spot(i, most).toVar();
        const z = far(q).toVar();
        T.If(z.lessThan(z0.mul(0.94)).and(z.lessThan(focus)), () => {
          const r = disc(z).toVar();
          // a small disc is hit by one look or by none: that would only be noise along every edge
          const big = T.smoothstep(most.mul(0.14), most.mul(0.3), r);
          const k = T.smoothstep(0, 1.5, r.sub(q.sub(p).length()).add(0.75)).mul(share).div(r.mul(r).max(1)).mul(big).toVar();
          front.addAssign(tex.sample(q.div(size)).rgb.mul(k));
          cover.addAssign(k);
        });
      });
      out.assign(T.mix(out, front.div(cover.max(0.0001)), cover.min(1)));
    });
    return T.vec4(out, 1);
  })();
}
