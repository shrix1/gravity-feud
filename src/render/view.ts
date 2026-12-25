/** One player's picture: a canvas, a camera and the chain of effects between the raw scene and the screen. */
import * as THREE from 'three/webgpu';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { cascadedShafts, cascadesOfSun } from './lib/shafts.js';
import type { Gfx, Level } from './gfx.ts';
import { uMud } from './dress.ts';
import { Lens } from './lens.ts';
import type { Sky } from './sky.ts';
import { lens } from './focus.ts';
import { Rush, smear } from './motion.ts';
import { crisp, squeeze, steady, unsqueeze } from './steady.ts';
import { falloff, type N, rgb, T } from './tsl.ts';

export interface Grade {
  exposure: number;
  contrast: number;
  saturation: number;
  /** colour pushed into shadows and highlights */
  cool: number;
  warm: number;
  vignette: number;
  grain: number;
}

let shared: N | null = null;
/**
 * What the scene is drawn into: colour and movement, and with the movement the distance to the camera. One description for all views, or
 * every player's view would build every shader again.
 * Dust and snowflakes are see-through, and so is the movement they write down: otherwise whatever is behind the empty corners of a flake
 * would be smeared along with it. That needs an alpha channel.
 */
function targets(): N {
  if (shared) return shared;
  shared = T.mrt({ output: T.output, velocity: T.vec4(T.velocity.xy, T.positionView.z.negate(), T.output.a) });
  shared.setBlendMode('velocity', new (THREE as unknown as { BlendMode: new (b: number) => unknown }).BlendMode((THREE as unknown as { MaterialBlending: number }).MaterialBlending));
  return shared;
}

export class View {
  readonly canvas: HTMLCanvasElement;
  readonly target: THREE.CanvasTarget;
  readonly camera: THREE.PerspectiveCamera;
  private pipeline!: THREE.RenderPipeline;
  /** everything of the present chain that owns memory on the graphics card */
  private owned: N[] = [];
  private rush: Rush | null = null;
  private readonly gfx: Gfx;
  readonly u = {
    shutter: T.uniform(0.5),
    fade: T.uniform(0),
    flash: T.uniform(0),
    hurt: T.uniform(0),
    rush: T.uniform(0),
    exposure: T.uniform(1),
    contrast: T.uniform(1.06),
    saturation: T.uniform(1.06),
    cool: T.uniform(new THREE.Color(0x0a1420)),
    warm: T.uniform(new THREE.Color(0xfff2dd)),
    vignette: T.uniform(0.28),
    grain: T.uniform(0.028),
    /** photo mode only: metres to what is sharp, and how soft everything else gets (0 = off), see focus.ts */
    focus: T.uniform(5),
    soft: T.uniform(0),
  };
  /** drops on the glass in front of this picture */
  readonly lens = new Lens();
  shafts: { density: { value: number }; anisotropy: { value: number }; falloff: { value: number } } | null = null;

  constructor(gfx: Gfx, canvas: HTMLCanvasElement) {
    this.gfx = gfx;
    this.canvas = canvas;
    this.target = new THREE.CanvasTarget(canvas);
    this.camera = new THREE.PerspectiveCamera(66, 1, 0.12, 12000);
  }

  size(w: number, h: number, scale: number) {
    // the renderer only refreshes the buffers of the canvas that is active while its size changes
    this.gfx.renderer.setCanvasTarget(this.target);
    this.target.setPixelRatio(scale);
    this.target.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.tile();
  }
  private tile() {
    const s = this.target.getDrawingBufferSize(this.pixels);
    this.rush?.size(s.x, s.y);
  }
  private readonly pixels = new THREE.Vector2();

  /** Build the effect chain. Run once per scene and quality level, behind the loading screen. */
  async build(scene: THREE.Scene, sky: Sky, l: Level, shafts = 1) {
    // drawing with a chain that has been given back would quietly make all its buffers again, and nobody would free them
    this.building = true;
    try {
      await this.chain(scene, sky, l, shafts);
    } finally {
      this.building = false;
    }
  }
  private building = false;
  private async chain(scene: THREE.Scene, sky: Sky, l: Level, shafts: number) {
    const { renderer } = this.gfx;
    renderer.setCanvasTarget(this.target);
    this.release();
    const own = <X>(n: X): X => (this.owned.push(n), n);
    const cam = this.camera;
    const u = this.u;
    const scenePass = own(T.pass(scene, cam));
    const useAo = l.aoSamples > 0;
    scenePass.setMRT(targets());
    const vt = scenePass.getTexture('velocity');
    vt.format = THREE.RGBAFormat;
    vt.type = THREE.HalfFloatType;
    const colour = scenePass.getTextureNode();
    const depth = scenePass.getTextureNode('depth');
    const vel = scenePass.getTextureNode('velocity');
    await scenePass.compileAsync(renderer);

    let c: N = colour.rgb;
    if (useAo) {
      // normals come from depth: a normal target would also be written by dust and water, which must not shade anything
      const a = own(ao(depth, null as never, cam) as N);
      a.resolutionScale = 0.5;
      a.samples.value = l.aoSamples;
      a.radius.value = 0.55;
      a.scale.value = 1.25;
      a.useTemporalFiltering = l.aa;
      // contact shading is a close-range thing; far away it only turns to noise
      const far = scenePass.getViewZNode().negate();
      const near = falloff(40, 120, far);
      // Dust, or the film of a spinning wheel: see-through things leave no depth, so the shading is that of the leaves behind them, and would be
      // drawn over them as dark specks. The movement buffer holds a distance that is nearer the more of them there is.
      const veil = far.sub(vel.sample(T.screenUV).z).div(far).mul(3).clamp(0, 1);
      c = c.mul(T.mix(T.float(1), a.getTextureNode().sample(T.screenUV).r, near.mul(veil.oneMinus())));
    }
    // under a closed cloud cover there are no beams to look for
    if (l.shaftSteps > 0 && shafts > 0) {
      const s = cascadedShafts({ depth, camera: cam, light: sky.sun, cascades: cascadesOfSun(sky.sun), steps: l.shaftSteps, maxDistance: Math.min(180, l.shadowFar) });
      for (const n of [s.wide, s.small, s.node, s.raw]) own(n);
      this.shafts = s;
      s.density.value = 0.006;
      s.anisotropy.value = 0.62;
      s.falloff.value = 0.01;
      const tint = rgb(sky.look.sunColour).mul(sky.look.sunPower);
      // the haze in the materials already takes care of what distance swallows; here come the beams, and the shadows between them
      c = c.mul(T.mix(T.float(1), s.node.g, 0.22)).toVar();
      c = c.sub(tint.mul(s.dark).mul(0.7).min(c.mul(0.35))).add(tint.mul(s.light));
    }
    if (sky.lamps) c = c.add(sky.lamps.air(depth, cam).mul(0.0062));
    // from here to the blur the picture holds squeezed light, see steady.ts
    const open = (q: N): N => (l.aa ? unsqueeze(q.rgb) : q.rgb);
    const shut = (q: N): N => (l.aa ? squeeze(q.rgb) : q.rgb);
    let out: N = own(T.convertToTexture(T.vec4(shut(c.max(0).min(6e4)), 1)));
    out.name = 'compose';
    if (l.aa) {
      const aa = own(steady(out, depth, vel, cam));
      out = own(T.convertToTexture(crisp(aa.getTextureNode(), 0.18)));
      out.name = 'crisp';
    }
    if (l.blurTaps > 0) {
      this.rush = own(new Rush(vel, u.shutter));
      this.tile();
      out = smear(out, vel, this.rush, u.shutter, l.blurTaps, open, shut);
    } else out = T.vec4(open(out), 1);
    const hdr = own(T.convertToTexture(out));
    hdr.name = 'smear';
    const glow = own(bloom(hdr, 0.16 as never, 0.62 as never, 2.6 as never) as N);
    const sharp = lens(hdr, depth, (d) => T.float(cam.near * cam.far).div(T.float(cam.far).sub(d.mul(cam.far - cam.near))), u.focus, u.soft);

    const grade = T.Fn(() => {
      const uv = T.screenUV;
      const q = uv.sub(0.5).toVar();
      const glass = this.lens.bend(uv).toVar();
      // (photo mode wipes the glass: what is out of focus and what a drop bends never meet)
      const seen = T.select(u.soft.greaterThan(0.0001), sharp.rgb, hdr.sample(glass.xy).level(0).rgb);
      const v = seen.add(glow.rgb).mul(u.exposure).mul(glass.z).toVar();
      // (named here: while this is being built the pipeline has set the renderer's own curve to none)
      const shown = T.renderOutput(T.vec4(v, 1), THREE.AgXToneMapping, THREE.SRGBColorSpace).rgb.toVar();
      // film-like S curve around middle grey, then colour in shadows and highlights
      // (with a toe and a shoulder: a straight line would cut off the bark in the shade and the edges of the clouds)
      shown.assign(shown.clamp(0, 1));
      shown.assign(T.mix(shown, shown.mul(shown).mul(T.float(3).sub(shown.mul(2))), u.contrast.sub(1).mul(1.8)));
      const l0 = shown.dot(T.vec3(0.2126, 0.7152, 0.0722)).toVar();
      shown.assign(T.mix(T.vec3(l0), shown, u.saturation));
      shown.addAssign(u.cool.mul(l0.oneMinus().pow(3)));
      // warmth belongs in the upper mid-tones; white stays white
      shown.mulAssign(T.mix(T.vec3(1), u.warm, l0.mul(l0.oneMinus()).mul(2.4)));
      // mud on the glass has the light behind it
      shown.assign(T.mix(shown, uMud.mul(0.42).pow(T.vec3(1 / 2.2)).mul(l0.mul(0.45).add(0.4)), glass.w));
      const r = q.mul(T.vec2(1, 0.86)).length();
      shown.mulAssign(T.float(1).sub(T.smoothstep(0.32, 0.78, r).mul(u.vignette.add(u.rush.mul(0.22)))));
      // knocked about: edges flush red
      shown.assign(T.mix(shown, T.vec3(0.45, 0.02, 0.01), T.smoothstep(0.25, 0.75, r).mul(u.hurt)));
      // real grain has no pattern: two dice for every pixel and every picture. It also hides the steps in a smooth sky
      const seed = T.uint(T.screenCoordinate.x).add(T.uint(T.screenCoordinate.y).mul(8192)).add(T.uint(T.frameId.mod(64)).mul(67108864)).toVar();
      const g = T.hash(seed).add(T.hash(seed.add(33554432))).sub(1).mul(0.7);
      shown.addAssign(g.mul(u.grain).mul(T.float(1).sub(l0.mul(0.6))));
      shown.assign(T.mix(shown, T.vec3(1), u.flash));
      shown.mulAssign(u.fade.oneMinus());
      return T.vec4(shown.clamp(0, 1), 1);
    });
    this.pipeline = new THREE.RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    this.pipeline.outputNode = grade();
  }

  /** Give back all buffers of the effect chain. The next build() makes new ones. */
  release() {
    for (const n of this.owned) {
      n.dispose?.();
      n.renderTarget?.dispose?.();
      // the texture buffers behind effects that pass their input through one
      n.textureNode?.renderTarget?.dispose?.();
      n.beautyNode?.dispose?.();
      n.beautyNode?.renderTarget?.dispose?.();
    }
    this.owned.length = 0;
    this.shafts = null;
    this.rush = null;
    if (this.pipeline) {
      this.pipeline.dispose();
      this.pipeline.outputNode = null as never;
    }
  }

  apply(g: Grade) {
    const u = this.u;
    u.exposure.value = g.exposure;
    u.contrast.value = g.contrast;
    u.saturation.value = g.saturation;
    u.cool.value.set(g.cool);
    u.warm.value.set(g.warm);
    u.vignette.value = g.vignette;
    u.grain.value = g.grain;
  }

  render() {
    if (this.building) return;
    this.gfx.renderer.setCanvasTarget(this.target);
    this.pipeline.render();
  }
}
