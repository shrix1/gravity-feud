/** Photographed sky, the sun that belongs to it, light from the sky, and haze coloured by it. */
import * as THREE from 'three/webgpu';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { SunLightShadow as SunLightShadow3 } from './lib/SunLightShadow3.js';
import { type N, rgb, T, v3 } from './tsl.ts';
import type { Gfx, Level } from './gfx.ts';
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
}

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

  static async load(look: SkyLook): Promise<Sky> {
    const img = await fetch(look.image).then((r) => r.blob()).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', imageOrientation: 'none' }));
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
    mat.colorNode = c.mul(lit).add(rgb(look.sunColour).mul(disc.mul(clear)));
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
    const l = c.dot(T.vec3(0.2126, 0.7152, 0.0722));
    // the film look takes colour out of bright things; put some blue back in first
    const v = T.mix(T.vec3(l), c, this.look.skySat ?? 1.3).max(0).mul(rgb(this.look.skyTint ?? 0xffffff)).toVar();
    const m = T.max(v.r, T.max(v.g, v.b)).toVar();
    // towards the sun the sky gets brighter and loses its colour: blue, pale gold, white
    const hot = T.smoothstep(1.8, 8, m);
    return T.mix(v, T.vec3(m).mul(this.sunDir.y < 0.42 ? T.vec3(1, 0.9, 0.7) : T.vec3(1, 0.98, 0.93)), hot.mul(0.4)).mul(T.float(0.85).div(m.mul(0.29).add(1)));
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
    scene.environment = this.environment;
    scene.environmentIntensity = this.look.fill ?? 1;
    (scene as unknown as { fogNode: N }).fogNode = T.fog(this.fogNode.rgb, this.fogNode.a);
  }
}
