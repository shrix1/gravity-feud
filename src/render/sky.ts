/** Photographed sky, the sun that belongs to it, light from the sky, and haze coloured by it. */
import * as THREE from 'three/webgpu';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { SunLightShadow as SunLightShadow3 } from './lib/SunLightShadow3.js';
import { falloff, type N, rgb, T, v3 } from './tsl.ts';
import { mulberry32 } from '../../shared/math.ts';
import { get } from '../net/route.ts';
import type { Gfx, Level } from './gfx.ts';
import type { Lamps } from './lamps.ts';
import type { Weather } from './looks.ts';

THREE.Light && (SunLight as unknown as { registerNode(n: unknown): void }).registerNode(SunLightNode);

export interface SkyLook {
  image: string;
  /** where the sun is in the picture, 0..1 from the left and from the top */
  sunU: number;
  sunV: number;
  /** compass direction the sun should shine from, radians from +Z towards +X */
  azimuth: number;
  /** degrees above the horizon, if it should differ a little from the picture */
  elevation?: number;
  /** degrees by which the picture is raised: a low sun has to clear the mountains */
  lift?: number;
  /** how much colour the sky keeps, and a filter in front of it */
  skySat?: number;
  skyTint?: number;
  sunColour: number;
  sunPower: number;
  /** colour the ground throws back up */
  ground: number;
  hazeDensity: number;
  hazeTint: number;
  /** how much light comes back from everything the sun shines on: walls of a canyon light up its floor */
  fill?: number;
  mistHeight: number;
  mistDensity: number;
  /** how much the haze lights up towards the sun */
  glow?: number;
  /** shadows of clouds drifting over the land: how dark, 0..1 */
  clouds: number;
  weather?: Weather;
  /** no picture but stars, and the moon where the sun would be: colours overhead and above the horizon, and how many stars */
  night?: { zenith: number; horizon: number; stars: number };
}
/** half the width of the moon in radians: larger than life, like in every film */
const MOON = 0.0165;

/**
 * What the haze takes its colour from. A mipmap would do, but its few large pixels show as straight edges in the air as soon as the
 * sun is near; this one is blurred far beyond the size of its pixels.
 */
function hazeOf(img: ImageBitmap): THREE.Texture {
  const W = 128;
  const H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  // in two steps, or most of the picture would be skipped
  const half = document.createElement('canvas');
  half.width = W * 4;
  half.height = H * 4;
  const q = half.getContext('2d')!;
  q.imageSmoothingQuality = 'high';
  q.drawImage(img, 0, 0, W * 4, H * 4);
  g.drawImage(half, 0, 0, W, H);
  let a: Float32Array = Float32Array.from(g.getImageData(0, 0, W, H).data);
  const R = 9;
  const k = Array.from({ length: R * 2 + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * 3.6 * 3.6)));
  const sum = k.reduce((x, y) => x + y, 0);
  for (const across of [true, false]) {
    const b = new Float32Array(a.length);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        for (let d = -R; d <= R; d++) {
          // round the horizon it closes in a circle, up and down it ends
          const i = across ? y * W + ((x + d + W) % W) : Math.max(0, Math.min(H - 1, y + (d >> 1))) * W + x;
          for (let ch = 0; ch < 4; ch++) b[(y * W + x) * 4 + ch] += (a[i * 4 + ch] * k[d + R]) / sum;
        }
    a = b;
  }
  const t = new THREE.DataTexture(Uint8Array.from(a, (v) => Math.round(v)), W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export class Sky {
  readonly sun: SunLight;
  readonly sunDir = new THREE.Vector3();
  readonly dome: THREE.Mesh;
  environment!: THREE.Texture;
  /** haze in the direction of a world position, for scene.fogNode */
  readonly fogNode: N;
  readonly uMist: N = T.uniform(0);
  /** lightning: where, and how bright */
  readonly uBolt: { value: THREE.Vector3 } & N = T.uniform(new THREE.Vector3(0, 1, 0));
  private readonly uFlash: N = T.uniform(0);
  private scene: THREE.Scene | null = null;
  readonly look: SkyLook;
  private readonly map: THREE.Texture;
  /** the same sky, tiny and thoroughly blurred */
  private readonly haze: THREE.Texture;

  /** whatever shines at night, for the materials that show it */
  lamps: Lamps | null = null;
  private stars: THREE.Mesh | null = null;

  static async load(look: SkyLook): Promise<Sky> {
    if (look.night) {
      const none = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
      return new Sky(none(), none(), look);
    }
    const img = await get(look.image, (r) => r.blob()).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', imageOrientation: 'none' }));
    const t = new THREE.Texture(img as unknown as HTMLImageElement);
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.needsUpdate = true;
    return new Sky(t, hazeOf(img), look);
  }

  private constructor(map: THREE.Texture, haze: THREE.Texture, look: SkyLook) {
    this.map = map;
    this.haze = haze;
    this.look = look;
    this.uMist.value = look.mistHeight;
    const el = look.elevation !== undefined ? (look.elevation * Math.PI) / 180 : (0.5 - look.sunV) * Math.PI + ((look.lift ?? 0) * Math.PI) / 180;
    this.sunDir.set(Math.sin(look.azimuth) * Math.cos(el), Math.sin(el), Math.cos(look.azimuth) * Math.cos(el)).normalize();

    this.sun = new SunLight(look.sunColour, look.sunPower);
    this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sun.castShadow = true;
    if (look.clouds > 0) {
      // where the ray to the sun passes the clouds, 1500 m up, drifting with the wind
      const p = T.positionWorld;
      const slant = T.vec2(this.sunDir.x, this.sunDir.z).div(this.sunDir.y);
      const at = p.xz.add(slant.mul(T.float(1500).sub(p.y))).add(T.vec2(11, 7).mul(T.time));
      const n = T.mx_noise_float(at.mul(0.00155)).add(T.mx_noise_float(at.mul(0.0047).add(19)).mul(0.42));
      const shade = T.smoothstep(0.02, 0.34, n).mul(look.clouds);
      (this.sun as unknown as { colorNode: N }).colorNode = rgb(look.sunColour).mul(look.sunPower).mul(shade.oneMinus());
    }

    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    const dir = T.positionWorld.sub(T.cameraPosition).normalize();
    // A clear sky is smooth. Where the picture hardly differs from a blurred one, the difference is only the grain of its compression
    const sharp = this.colour(dir, 0).toVar();
    const soft = this.colour(dir, 3.4).add(this.colour(dir, 5)).mul(0.5).toVar();
    const grey = T.vec3(1 / 3);
    const detail = T.smoothstep(0.07, 0.2, sharp.sub(soft).dot(grey).abs().div(soft.dot(grey).max(0.05)));
    const c = this.shown(T.mix(soft, sharp, detail)).toVar();
    const s = dir.dot(v3(this.sunDir)).clamp(0, 1);
    const low = this.sunDir.y < 0.42;
    // the disc itself, a little larger than life, so that bloom has something to work with
    const disc = T.smoothstep(0.99988, 0.99996, s).mul(90).add(s.pow(1800).mul(5)).add(s.pow(90).mul(0.35)).add(s.pow(11).mul(low ? 0.16 : 0.05));
    // nothing burns through a closed cloud cover
    const clear = look.weather ? 0.02 : 1;
    const lit = look.weather?.lightning ? this.uFlash.mul(T.smoothstep(0.35, 1, dir.dot(this.uBolt)).mul(3.2).add(0.7)).add(1) : T.float(1);
    mat.colorNode = look.night ? T.Fn(() => this.moonlit(dir))() : c.mul(lit).add(rgb(look.sunColour).mul(disc.mul(clear)));
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
    this.dome.scale.setScalar(9000);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    this.dome.onBeforeRender = (_r, _s, cam) => {
      this.dome.position.setFromMatrixPosition(cam.matrixWorld);
      this.dome.updateMatrixWorld();
    };

    // ---- haze: thin blue distance plus a denser layer in the valleys, both lit by the sky behind them
    this.fogNode = T.Fn(() => {
      const p = T.positionWorld;
      const v = p.sub(T.cameraPosition).toVar();
      const d = v.length().toVar();
      const dn = v.div(d.max(0.001)).toVar();
      const flat = T.vec3(dn.x, dn.y.abs().mul(0.35).add(0.05), dn.z).normalize();
      const back = this.shown(this.colour(flat, 0, this.haze)).toVar();
      const toSun = dn.dot(v3(this.sunDir)).max(0).toVar();
      const tint = rgb(look.hazeTint);
      const col = back.min(T.vec3(3)).mul(tint).mul(look.weather ? 1 : 0.86).add(rgb(look.sunColour).mul(toSun.pow(6).mul(look.glow ?? 0.32)));
      const thin = d.mul(look.hazeDensity).toVar();
      // several kilometres of air: the far end of a valley is as pale as the foot of the mountain behind it
      if (!look.weather) thin.addAssign(d.div(6300).pow(3));
      const wx = look.weather;
      if (wx && wx.kind !== 'rain') {
        // walls of it come and go
        const at = p.xz.mul(0.011).sub(T.vec2(wx.wind[0], wx.wind[1]).mul(T.time.mul(0.011)));
        thin.mulAssign(T.mx_noise_float(at).add(T.mx_noise_float(at.mul(2.7).add(7)).mul(0.5)).mul(0.85).add(1).max(0.25));
      }
      // mist sits below mistHeight; integrate its falling density along the ray
      const k = 0.022;
      const y0 = T.cameraPosition.y.sub(this.uMist).mul(k);
      const y1 = p.y.sub(this.uMist).mul(k);
      const dy = y1.sub(y0);
      const avg = T.select(dy.abs().lessThan(0.001), T.exp(y0.negate()), T.exp(y0.negate()).sub(T.exp(y1.negate())).div(dy));
      const low = avg.min(40).mul(d).mul(look.mistDensity);
      const f = T.float(1).sub(T.exp(thin.add(low).negate())).clamp(0, 0.985);
      return T.vec4(col, f);
    })();
  }

  /** Sky colour in a world direction; `level` blurs it. */
  colour(dir: N, level: number, map = this.map): N {
    const L = this.look;
    if (L.night) return this.dark(dir);
    const az = T.atan(dir.x, dir.z);
    const u = T.float(L.sunU).sub(az.sub(L.azimuth).div(Math.PI * 2));
    const v = T.float(0.5 + (L.lift ?? 0) / 180).sub(T.asin(dir.y.clamp(-1, 1)).div(Math.PI)).clamp(0.001, 0.499);
    const t = T.texture(map, T.vec2(u, v)).level(level).rgb;
    const m = T.max(t.r, T.max(t.g, t.b));
    // undo c / (3 + max c), see tools/assets/sky.mjs
    return t.mul(3).div(T.float(1).sub(m).max(0.05));
  }

  /** What a camera set for the ground makes of the sky: the glare rolls off instead of burning out half the picture. */
  private shown(c: N): N {
    if (this.look.night) return c;
    const l = c.dot(T.vec3(0.2126, 0.7152, 0.0722));
    // the film look takes colour out of bright things; put some blue back in first
    const v = T.mix(T.vec3(l), c, this.look.skySat ?? 1.3).max(0).mul(rgb(this.look.skyTint ?? 0xffffff)).toVar();
    const m = T.max(v.r, T.max(v.g, v.b)).toVar();
    // towards the sun the sky gets brighter and loses its colour: blue, pale gold, white
    const hot = T.smoothstep(1.8, 8, m);
    return T.mix(v, T.vec3(m).mul(this.sunDir.y < 0.42 ? T.vec3(1, 0.9, 0.7) : T.vec3(1, 0.98, 0.93)), hot.mul(0.4)).mul(T.float(0.85).div(m.mul(0.29).add(1)));
  }

  /** The night sky without stars: deep blue, paler towards the horizon and around the moon. */
  private dark(dir: N): N {
    const q = this.look.night!;
    const s = dir.dot(v3(this.sunDir)).clamp(0, 1).toVar();
    const c = T.mix(rgb(q.horizon), rgb(q.zenith), dir.y.max(0).mul(1.35).min(1).pow(0.55));
    return c.add(rgb(this.look.sunColour).mul(s.pow(5).mul(0.012).add(s.pow(42).mul(0.035))));
  }
  /** ... and with the Milky Way and the moon itself. */
  private moonlit(dir: N): N {
    const m = this.sunDir;
    const d = dir.toVar();
    const c = this.dark(d).toVar();
    // a band across the sky on the side the moon leaves dark, with a dark cleft in it
    const pole = new THREE.Vector3(m.x > 0 ? -0.72 : 0.72, 0.42, -0.35).normalize();
    const off = d.dot(v3(pole)).toVar();
    T.If(off.abs().lessThan(0.42).and(d.y.greaterThan(0.03)), () => {
      const cloud = T.mx_fractal_noise_float(d.mul(5.2), 4).toVar();
      const band = T.exp(off.add(cloud.mul(0.07)).div(0.15).pow(2).negate()).mul(cloud.mul(0.9).add(0.62).clamp(0, 1.4));
      const cleft = T.exp(off.sub(0.015).add(T.mx_noise_float(d.mul(7.7).add(3)).mul(0.055)).div(0.032).pow(2).negate()).mul(0.62);
      c.addAssign(rgb(0xb9c4ea).mul(band.mul(cleft.oneMinus()).mul(T.smoothstep(0.03, 0.5, d.y)).mul(0.03)));
    });
    const right = new THREE.Vector3(0, 1, 0).cross(m).normalize();
    const up = m.clone().cross(right);
    const at = T.vec2(d.dot(v3(right)), d.dot(v3(up))).div(Math.sin(MOON)).toVar();
    const front = T.step(0, d.dot(v3(m)));
    const r = at.length().toVar();
    const edge = T.fwidth(r).max(0.004).toVar();
    const halo = T.exp(r.sub(1).max(0).mul(-0.42)).mul(0.3).add(T.exp(r.sub(1).max(0).mul(-0.085)).mul(0.055)).mul(front);
    const light = rgb(0xfff6e6);
    c.addAssign(T.mix(light, rgb(this.look.sunColour), 0.6).mul(halo));
    T.If(r.lessThan(1.2).and(front.greaterThan(0.5)), () => {
      // a day or two before it is full: a soft shadow along one edge, and the grey seas everybody knows
      const ball = T.vec3(at, T.float(1).sub(r.mul(r)).max(0).sqrt());
      const phase = T.smoothstep(-0.06, 0.3, ball.dot(v3(new THREE.Vector3(-0.44, 0.17, 0.88).normalize())));
      const seas = T.smoothstep(-0.12, 0.34, T.mx_fractal_noise_float(at.mul(1.15).add(T.vec2(3.7, 1.9)), 3).add(at.x.mul(-0.16)).add(at.y.mul(0.2)));
      const face = T.mix(T.float(1), T.float(0.56), seas).mul(T.mx_noise_float(at.mul(6)).mul(0.07).add(1)).mul(r.mul(r).mul(-0.14).add(1));
      c.assign(T.mix(c, light.mul(face.mul(phase.mul(0.96).add(0.04)).mul(3.6)), T.smoothstep(T.float(1).sub(edge), T.float(1).add(edge), r).oneMinus()));
    });
    return c;
  }
  /** Some thousand stars: a few bright ones, many faint ones, more of them along the Milky Way. Points of light keep their size whatever the lens. */
  private sprinkle(k: number): THREE.Mesh {
    const n = Math.round(3400 * k);
    const rnd = mulberry32(77);
    const at = new Float32Array(n * 4);
    const how = new Float32Array(n * 4);
    const pole = new THREE.Vector3(this.sunDir.x > 0 ? -0.72 : 0.72, 0.42, -0.35).normalize();
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      do {
        v.set(rnd() * 2 - 1, rnd() * 1.02 - 0.02, rnd() * 2 - 1);
        // two out of five belong to the band
        if (i % 5 < 2) v.addScaledVector(pole, -v.dot(pole) * (0.72 + 0.28 * rnd()));
      } while (v.lengthSq() > 1 || v.lengthSq() < 0.05 || v.y < -0.02);
      v.normalize();
      const b = Math.min(1, 0.05 * rnd() ** -0.62);
      at.set([v.x, v.y, v.z, b], i * 4);
      // blue-white, white, a few like embers
      const h = rnd();
      c.set(h < 0.55 ? 0xcfdcff : h < 0.88 ? 0xfff8ee : 0xffd2a0);
      how.set([c.r, c.g, c.b, rnd() * 40], i * 4);
    }
    const g = new THREE.InstancedBufferGeometry();
    const p = new THREE.PlaneGeometry(1, 1);
    g.setIndex(p.index);
    for (const q of ['position', 'normal', 'uv']) g.setAttribute(q, p.attributes[q]);
    g.setAttribute('star', new THREE.InstancedBufferAttribute(at, 4));
    g.setAttribute('hue', new THREE.InstancedBufferAttribute(how, 4));
    g.instanceCount = n;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
    const a = T.attribute('star', 'vec4');
    const h = T.attribute('hue', 'vec4');
    const vHue = T.varyingProperty('vec4', 'starHue');
    m.positionNode = T.Fn(() => {
      // drowned by the haze low down and by the moon
      const seen = T.smoothstep(0.02, 0.3, a.y).mul(falloff(0.93, 0.9995, a.xyz.dot(v3(this.sunDir))).mul(0.8).add(0.2));
      const blink = T.sin(T.time.mul(h.w.mul(0.09).add(2.1)).add(h.w.mul(7))).mul(0.22).mul(falloff(0.1, 0.75, a.y)).add(1);
      vHue.assign(T.vec4(h.xyz, seen.mul(blink).mul(a.w.pow(0.8))));
      return a.xyz;
    })();
    const clip = T.cameraProjectionMatrix.mul(T.modelViewMatrix).mul(T.vec4(a.xyz, 1)).toVar();
    m.vertexNode = T.vec4(clip.xy.add(T.positionGeometry.xy.mul(a.w.mul(2.6).add(2.1)).mul(2).div(T.screenSize).mul(clip.w)), clip.z, clip.w);
    const r = T.uv().sub(0.5).mul(2).length();
    m.colorNode = vHue.rgb.mul(1.5);
    m.opacityNode = falloff(0.15, 1, r).mul(vHue.a).min(1);
    const mesh = new THREE.Mesh(g, m);
    // beyond the furthest mountain, and still in reach of the lens
    mesh.scale.setScalar(11400);
    mesh.frustumCulled = false;
    mesh.renderOrder = -9;
    mesh.name = 'stars';
    mesh.onBeforeRender = this.dome.onBeforeRender = (_r, _s, cam) => {
      for (const o of [this.dome, mesh]) {
        o.position.setFromMatrixPosition(cam.matrixWorld);
        o.updateMatrixWorld();
      }
    };
    return mesh;
  }

  /** what still water shows of the sky in the direction a look is thrown back */
  reflected(dir: N): N {
    return this.shown(this.colour(dir, 0, this.haze));
  }

  setLevel(l: Level) {
    if (!(this.sun.shadow as { isGravity?: boolean }).isGravity) {
      const s = new SunLightShadow3() as unknown as THREE.LightShadow & { isGravity: boolean };
      s.isGravity = true;
      this.sun.shadow = s as never;
    }
    this.sun.shadow.mapSize.setScalar(l.shadow);
    this.sun.shadow.camera.far = l.shadowFar;
    this.sun.shadow.camera.near = 0.5;
    this.sun.shadow.normalBias = 0.024;
    this.sun.shadow.bias = -0.00012;
    this.sun.shadow.radius = 1.6;
  }

  /** Light from the whole sky and the ground below it. Needs an initialised renderer. */
  bake(gfx: Gfx) {
    const scene = new THREE.Scene();
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false });
    const dir = T.positionLocal.normalize();
    // at noon some of the blue of the sky comes back from the clouds and the ground: without that every stone in the shade is blue
    const blue = this.colour(dir, 3).min(T.vec3(5)).toVar();
    const sky = T.mix(blue, T.vec3(blue.dot(T.vec3(0.3, 0.59, 0.11))), this.look.weather || this.sunDir.y < 0.42 ? 0.08 : 0.3);
    const ground = rgb(this.look.ground);
    m.colorNode = T.mix(ground, sky, T.smoothstep(-0.06, 0.05, dir.y));
    const s = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), m);
    scene.add(s);
    const p = new THREE.PMREMGenerator(gfx.renderer as never);
    this.light = p.fromScene(scene as never, 0, 0.1, 100) as unknown as THREE.RenderTarget;
    this.environment = this.light.texture;
    p.dispose();
    s.geometry.dispose();
    m.dispose();
  }

  private light: THREE.RenderTarget | null = null;
  dispose() {
    this.light?.dispose();
    this.lamps?.dispose();
    this.map.dispose();
    this.haze.dispose();
    (this.map.image as ImageBitmap | undefined)?.close?.();
    this.sun.shadow.map?.dispose();
    (this.sun as unknown as { dispose?: () => void }).dispose?.();
  }

  /** light up the clouds and the land, 0..1 */
  flash(k: number) {
    this.uFlash.value = k;
    if (this.scene) this.scene.environmentIntensity = (this.look.fill ?? 1) + k * 2.6;
  }

  addTo(scene: THREE.Scene) {
    this.scene = scene;
    scene.add(this.dome, this.sun);
    if (this.look.night) scene.add((this.stars = this.sprinkle(this.look.night.stars)));
    scene.environment = this.environment;
    scene.environmentIntensity = this.look.fill ?? 1;
    (scene as unknown as { fogNode: N }).fogNode = T.fog(this.fogNode.rgb, this.fogNode.a);
  }
}
