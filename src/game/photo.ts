/** Photo mode: the world stands still, a camera hangs in the air, and what it sees can be kept as a picture. */
import * as THREE from 'three/webgpu';
import type { BikeState } from '../../shared/types.ts';
import { clamp, lerp } from '../../shared/math.ts';
import type { InputManager } from '../input/input.ts';
import { PhotoCamera } from '../render/camera.ts';
import type { Grade, View } from '../render/view.ts';
import type { PhotoLook, PhotoSettings } from '../ui/api.ts';
import { logoSvg } from '../ui/logo.ts';
import type { Race3D } from './race3d.ts';
import type { Stage } from './stage.ts';

/** twice the window, but no more than the memory of a small graphics card can take */
const MOST = 16e6;
/** the filter that smooths the edges needs so many pictures of the same thing until it has seen it all */
const SETTLE = 36;

export const plain = (sign = true): PhotoSettings => ({ lens: 35, tilt: 0, focus: 0, light: 0, look: 'plain', sign });

/** what a look does to the light of the course; `light` in stops */
export function graded(g: Grade, look: PhotoLook, light: number): Grade {
  const o = { ...g, exposure: g.exposure * 2 ** light };
  if (look === 'film') Object.assign(o, { contrast: g.contrast + 0.1, saturation: g.saturation * 0.84, cool: 0x0a1c20, warm: 0xffe6bd, vignette: g.vignette + 0.12, grain: 0.075 });
  else if (look === 'warm') Object.assign(o, { saturation: g.saturation * 1.06, cool: 0x160a02, warm: 0xffc987 });
  else if (look === 'cold') Object.assign(o, { contrast: g.contrast + 0.03, saturation: g.saturation * 0.8, cool: 0x081c38, warm: 0xbfdcff });
  else if (look === 'mono') Object.assign(o, { contrast: g.contrast + 0.16, saturation: 0, cool: 0x000000, warm: 0xffffff, vignette: g.vignette + 0.08, grain: 0.06 });
  return o;
}
/**
 * How far the light of something endlessly far away spreads, as a share of the picture's height: like a fast lens, and a wide one gets
 * more help than physics would give it, or the slider would do nothing there.
 */
export const softness = (focus: number, lens: number, metres: number) => focus * (0.0055 * clamp(5 / metres, 0.2, 1.6) + Math.min(0.03, (lens * lens) / 1.4 / Math.max(300, metres * 1000 - lens) / 48));

export const fileName = (track: string, n: number) => `gravity-feud-${track}-${n}.png`;

export class Photo {
  on = false;
  readonly set = plain();
  private cam: PhotoCamera | null = null;
  private race: Race3D | null = null;
  private stage: Stage | null = null;
  private view: View | null = null;
  private who = 0;
  private near = 5;
  /** pictures to go until the one that is kept; 0 = nobody has asked for one */
  private left = 0;
  private keep: { done: (c: HTMLCanvasElement) => void; failed: (e: Error) => void } | null = null;
  private quick = true;
  private readonly input: InputManager;
  private readonly renderer: { frameAutoUpdate: boolean; updateFrame(d?: number): void };
  /** the window's usual sharpness again */
  private readonly restore: () => void;

  constructor(input: InputManager, renderer: unknown, restore: () => void) {
    this.input = input;
    this.renderer = renderer as Photo['renderer'];
    this.restore = restore;
  }

  /** `who`: the rider it is about */
  begin(race: Race3D, stage: Stage, view: View, who: number) {
    this.race = race;
    this.stage = stage;
    this.view = view;
    this.who = who;
    this.on = true;
    this.cam = new PhotoCamera(stage.ground);
    Object.assign(this.set, plain(this.set.sign));
    this.home();
    this.input.roam = true;
    // clouds, water and flags have clocks of their own: from now on none of them moves on
    this.renderer.frameAutoUpdate = false;
  }
  end() {
    if (!this.on) return;
    this.on = false;
    this.input.roam = false;
    this.renderer.frameAutoUpdate = true;
    if (this.view && this.stage) {
      this.view.u.soft.value = 0;
      this.view.apply(this.stage.look.grade);
    }
    this.keep?.failed(new Error('The picture was not finished'));
    this.keep = null;
    if (this.left) this.restore();
    this.left = 0;
    this.race = this.stage = this.view = this.cam = null;
  }
  private readonly start = new THREE.PerspectiveCamera();
  private home() {
    const s = this.race!.shown[this.who];
    this.start.copy(this.view!.camera);
    this.reset(s);
  }
  private reset(s: BikeState) {
    this.cam!.begin(this.start, new THREE.Vector3(s.x, s.y + 0.95, s.z), s.yaw);
    this.set.lens = Math.round(this.cam!.lens);
    this.set.tilt = 0;
    this.quick = true;
  }
  /** back to where it began, with everything as it was */
  again() {
    if (!this.on || this.left) return;
    Object.assign(this.set, plain(this.set.sign));
    this.reset(this.race!.shown[this.who]);
  }
  turn(yaw: number, pitch: number) {
    if (!this.left) this.cam?.turn(yaw, pitch);
  }
  closer(k: number) {
    if (!this.left) this.cam?.closer(k);
  }

  /** Where the camera is in this picture, and what it sees of whom. Takes the place of the cameras that ride along. */
  frame(dt: number) {
    const { cam, race, view, set } = this;
    if (!cam || !race || !view) return;
    this.renderer.updateFrame(0);
    if (!this.left) {
      const f = this.input.fly();
      const c = view.camera;
      // a long lens needs a steady hand
      const calm = clamp(c.fov / 45, 0.25, 1.2);
      const v = 3.4 * dt * lerp(0.5, 1, calm);
      cam.turn(-f.yaw * 2.1 * dt * calm, f.pitch * 1.5 * dt * calm);
      cam.move(f.right * v, f.up * v * 0.8, f.ahead * v);
    }
    cam.lens = set.lens;
    cam.tilt = set.tilt;
    cam.update(view.camera, race.shown, dt, this.quick || this.left > 0);
    race.cuts[0] = this.quick;
    const c = view.camera;
    const sharp = cam.sharpAt(c, race.shown);
    // the lens finds its distance like a good motor: fast, but not in one jump
    this.near = this.quick || this.left ? sharp : this.near * (sharp / this.near) ** (1 - Math.exp(-dt * 9));
    this.quick = false;
    view.u.focus.value = this.near;
    view.u.soft.value = softness(set.focus, set.lens, this.near);
    view.apply(graded(this.stage!.look.grade, set.look, set.light));
    const zoom = Math.tan((c.fov * Math.PI) / 360) / Math.tan((60 * Math.PI) / 360);
    race.riders.forEach((r, i) => {
      const s = race.shown[i];
      const d = Math.hypot(s.x - c.position.x, s.y - c.position.y, s.z - c.position.z) * zoom;
      r.setLod(d < 12 ? 0 : d < 34 ? 1 : 2);
    });
  }

  // ------------------------------------------------------------------ keeping it
  get busy() {
    return this.left > 0;
  }
  /** The picture as it is, twice as large as the window. */
  take(): Promise<HTMLCanvasElement> {
    const v = this.view;
    if (!v || this.left) return Promise.reject(new Error('One moment, the last picture is not finished'));
    const W = innerWidth;
    const H = innerHeight;
    v.size(W, H, Math.min(2, Math.sqrt(MOST / (W * H))));
    this.left = SETTLE;
    return new Promise((done, failed) => (this.keep = { done, failed }));
  }
  /** Right after a picture has been drawn: the canvas forgets it as soon as this task is over. */
  drawn() {
    if (!this.left || --this.left > 0) return;
    const from = this.view!.canvas;
    const c = document.createElement('canvas');
    c.width = from.width;
    c.height = from.height;
    c.getContext('2d')!.drawImage(from, 0, 0);
    const k = this.keep;
    this.keep = null;
    this.restore();
    k?.done(c);
  }
}

/** Our name, small, in the lower left corner. */
export async function signed(c: HTMLCanvasElement) {
  const h = c.height * SIGN.high;
  const w = (h * 3010) / 2330;
  const css = '.logo-back,.logo-cut{fill:#0d0e0c;stroke:#0d0e0c;stroke-linejoin:round}.logo-back{stroke-width:142}.logo-cut{stroke-width:56}.logo-a,.logo-b{fill:#eceae1}.logo-w{fill:#ff4a1c}';
  const svg = logoSvg().replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" `).replace('<g ', `<style>${css}</style><g `);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  c.getContext('2d')!.drawImage(img, c.height * SIGN.left, c.height * (1 - SIGN.bottom) - h, w, h);
}
/** shares of the picture's height; ui.css shows it in the same place */
export const SIGN = { high: 0.085, left: 0.035, bottom: 0.035 };

export async function download(c: HTMLCanvasElement, name: string) {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('The picture could not be saved');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
