/**
 * Keyboard and gamepads. Every device is turned into the same BikeInput, and into menu navigation.
 * Works with anything Chrome reports as a "standard" pad (Xbox One/Series, DualShock 4, DualSense, Switch Pro, ...) and repairs
 * the raw button order that some browsers report for Sony pads.
 */
import { Trick, type BikeInput, type DeviceId } from '../../shared/types.ts';

export type PadKind = 'xbox' | 'ps' | 'switch' | 'generic';
export type DeviceKind = PadKind | 'keyboard';

/** Everything a player can do. Analog ones read 0..1. */
export const ACTIONS = ['pedal', 'brake', 'hop', 'boost', 'attackL', 'attackR', 'slide', 'flip', 'pose', 'lookBack', 'camera', 'respawn', 'pause'] as const;
export type Action = (typeof ACTIONS)[number];

/** Standard-mapping button numbers */
export const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const;

export type PadMap = Record<Action, number[]>;
export type KeyMap = Record<Action | 'left' | 'right' | 'up' | 'down', string[]>;

export const PAD_PRESETS: Record<'modern' | 'classic', { name: string; note: string; map: PadMap }> = {
  modern: {
    name: 'Modern',
    note: 'Triggers pedal and brake, tricks on the right stick',
    map: { pedal: [BTN.RT], brake: [BTN.LT], hop: [BTN.A], boost: [BTN.Y, BTN.RB], attackL: [BTN.X], attackR: [BTN.B], slide: [BTN.LB], flip: [BTN.LB], pose: [BTN.RB], lookBack: [BTN.R3], camera: [BTN.UP], respawn: [BTN.BACK], pause: [BTN.START] },
  },
  classic: {
    name: 'Classic 2003',
    note: 'Bottom button pedals (double tap to sprint), right trigger hops, shoulders do tricks in the air',
    map: { pedal: [BTN.A], brake: [BTN.Y], hop: [BTN.RT], boost: [BTN.R3], attackL: [BTN.X], attackR: [BTN.B], slide: [BTN.L3], flip: [BTN.RT], pose: [], lookBack: [BTN.DOWN], camera: [BTN.UP], respawn: [BTN.BACK], pause: [BTN.START] },
  },
};

export const KEY_PRESETS: { kb1: KeyMap; kb2: KeyMap } = {
  kb1: {
    left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'],
    pedal: ['KeyW'], brake: ['KeyS'], hop: ['Space'], boost: ['ShiftLeft'], attackL: ['KeyQ'], attackR: ['KeyE'], slide: ['KeyC'], flip: ['KeyR'], pose: ['KeyF'],
    lookBack: ['KeyX'], camera: ['KeyV'], respawn: ['KeyT'], pause: ['Escape'],
  },
  // hop is not on the right Shift key: while the left one is held, neither a Mac nor Windows says properly when it is let go
  kb2: {
    left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'],
    pedal: ['ArrowUp'], brake: ['ArrowDown'], hop: ['KeyM'], boost: ['Enter'], attackL: ['Comma'], attackR: ['Period'], slide: ['Slash'], flip: ['Quote'], pose: ['Semicolon'],
    lookBack: ['KeyL'], camera: ['KeyP'], respawn: ['Backspace'], pause: ['Escape'],
  },
};

/** Classic 2003, with or without buttons changed by hand */
export const isClassic = (c: ControlSettings) => (c.preset === 'custom' ? c.base : c.preset) === 'classic';

export interface ControlSettings {
  pad: PadMap;
  preset: 'modern' | 'classic' | 'custom';
  /** what one's own layout was made from: it decides what the right stick and the shoulders do */
  base: 'modern' | 'classic';
  kb1: KeyMap;
  kb2: KeyMap;
  deadzone: number;
  /** 0.6 gentle … 1.6 twitchy */
  sensitivity: number;
  rumble: number;
  invertLean: boolean;
  /** one's own layout, kept while a ready-made one is in use */
  own: PadMap | null;
}

export const defaultControls = (): ControlSettings => ({
  pad: structuredClone(PAD_PRESETS.modern.map),
  preset: 'modern',
  base: 'modern',
  kb1: structuredClone(KEY_PRESETS.kb1),
  kb2: structuredClone(KEY_PRESETS.kb2),
  deadzone: 0.12,
  sensitivity: 1,
  rumble: 1,
  invertLean: false,
  own: null,
});

export interface DeviceInfo {
  id: DeviceId;
  kind: DeviceKind;
  label: string;
}

export interface MenuPress {
  device: DeviceId;
  /** 'photo' is a key of the keyboard only; on a pad 'alt' does its work */
  key: 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'start' | 'alt' | 'tabL' | 'tabR' | 'photo';
  /** true for auto-repeat while a direction is held */
  repeat: boolean;
}

interface PadState {
  axes: number[];
  btn: number[];
}

/** Which family a pad belongs to, from the id string browsers give. */
export function padKind(id: string): PadKind {
  const s = id.toLowerCase();
  if (/054c|dualshock|dualsense|playstation|wireless controller.*(sony|054c)|sony/.test(s)) return 'ps';
  // Chrome on macOS calls a DualShock 4 plainly "Wireless Controller"
  if (/^wireless controller/.test(s)) return 'ps';
  if (/045e|xbox|xinput|x-box/.test(s)) return 'xbox';
  if (/057e|joy-con|pro controller|nintendo/.test(s)) return 'switch';
  return 'generic';
}

/** Bring any pad into the W3C standard layout: axes [lx, ly, rx, ry], 17 buttons. */
export function normalisePad(p: { id: string; mapping: string; axes: readonly number[]; buttons: readonly { value: number; pressed: boolean }[] }): PadState {
  const btn = p.buttons.map((b) => (b.value > 0 ? b.value : b.pressed ? 1 : 0));
  const ax = p.axes.slice();
  if (p.mapping === 'standard') {
    while (btn.length < 17) btn.push(0);
    return { axes: [ax[0] ?? 0, ax[1] ?? 0, ax[2] ?? 0, ax[3] ?? 0], btn };
  }
  const hat = (v: number | undefined) => {
    // a hat on one axis: -1 = up, then clockwise in steps of 2/7; anything above 1 = released
    const o = { u: 0, d: 0, l: 0, r: 0 };
    if (v === undefined || v > 1.05 || v < -1.05) return o;
    const k = Math.round(((v + 1) * 7) / 2);
    if (k === 7 || k === 0 || k === 1) o.u = 1;
    if (k >= 1 && k <= 3) o.r = 1;
    if (k >= 3 && k <= 5) o.d = 1;
    if (k >= 5 && k <= 7) o.l = 1;
    return o;
  };
  if (padKind(p.id) === 'ps') {
    // raw HID order of DualShock 4 / DualSense: square cross circle triangle L1 R1 L2 R2 share options L3 R3 PS pad
    const h = hat(ax[9]);
    const trig = (a: number | undefined, b: number) => (a === undefined ? b : Math.max(b, (a + 1) / 2));
    const b = (i: number) => btn[i] ?? 0;
    return {
      axes: [ax[0] ?? 0, ax[1] ?? 0, ax[2] ?? 0, ax[5] ?? 0],
      btn: [b(1), b(2), b(0), b(3), b(4), b(5), trig(ax[3], b(6)), trig(ax[4], b(7)), b(8), b(9), b(10), b(11), h.u, h.d, h.l, h.r, b(12)],
    };
  }
  while (btn.length < 17) btn.push(0);
  if (ax.length >= 10) {
    const h = hat(ax[9]);
    btn[12] ||= h.u;
    btn[13] ||= h.d;
    btn[14] ||= h.l;
    btn[15] ||= h.r;
  }
  return { axes: [ax[0] ?? 0, ax[1] ?? 0, ax[2] ?? 0, ax[3] ?? 0], btn };
}

/** Round dead zone with a smooth start, so tiny movements still count. */
export function stick(x: number, y: number, dead: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m <= dead) return [0, 0];
  const k = Math.min(1, (m - dead) / (0.96 - dead)) / m;
  return [x * k, y * k];
}

const POSE_BY_DIR = [
  // right stick, clockwise from up
  Trick.SUPERMAN,
  Trick.BARSPIN,
  Trick.NAC_NAC,
  Trick.X_UP,
  Trick.NO_HANDER,
  Trick.TABLETOP,
  Trick.CAN_CAN,
  Trick.TAILWHIP,
];

/** Shoulder buttons held in the air, classic style: L1=1 R1=2 L2=4 R2=8 */
const POSE_BY_SHOULDERS: Record<number, number> = {
  1: Trick.ONE_HANDER, 2: Trick.NO_FOOTER, 4: Trick.CAN_CAN, 8: Trick.NAC_NAC,
  3: Trick.NO_HANDER, 12: Trick.SUPERMAN, 5: Trick.TABLETOP, 10: Trick.X_UP, 6: Trick.TAILWHIP, 9: Trick.BARSPIN,
  7: Trick.TAILWHIP, 11: Trick.SUPERMAN, 13: Trick.TABLETOP, 14: Trick.BARSPIN, 15: Trick.SUPERMAN,
};

interface Memory {
  /** last press times for double taps */
  pedalUp: number;
  pedalWas: boolean;
  dash: boolean;
  leftT: number;
  rightT: number;
  dirWas: number;
  slideTap: number;
  /** shoulder and trigger state at take-off (keyboard: up and down): held buttons do not count as tricks until pressed again */
  held: number;
  airWas: boolean;
  menu: Record<string, number>;
  camWas: boolean;
  kSteer: number;
  /** hop is still down from the ground: letting go a moment late is not a trick */
  hopHeld: boolean;
  /** the same for a button that slides on the ground and flips in the air, and since when it is down */
  flipHeld: boolean;
  flipAt: number;
  /** and for the key that puts the weight back on the ground and does tricks in the air */
  poseHeld: boolean;
  poseAt: number;
}
const newMemory = (): Memory => ({ pedalUp: -9, pedalWas: false, dash: false, leftT: -9, rightT: -9, dirWas: 0, slideTap: 0, held: 0, airWas: false, menu: {}, camWas: false, kSteer: 0, hopHeld: false, flipHeld: false, flipAt: -9, poseHeld: false, poseAt: -9 });

export interface PlayerExtras {
  lookBack: boolean;
  /** pressed this frame */
  camera: boolean;
  pause: boolean;
}

export class InputManager {
  controls: ControlSettings;
  /** latest pad states by gamepad index */
  private pads = new Map<number, { state: PadState; kind: PadKind; id: string; raw: Gamepad }>();
  private keys = new Set<string>();
  /** pressed since the last poll / before it: a tap shorter than a frame still counts for one */
  private fresh = new Set<string>();
  /** sticks that have been seen near their middle: the lever of a throttle that rests at one end steers nothing */
  private alive = new Map<number, boolean[]>();
  private tapped = new Set<string>();
  private dt = 1 / 60;
  private mem = new Map<string, Memory>();
  private menuQueue: MenuPress[] = [];
  private now = 0;
  private listeners = new Set<() => void>();
  /** set while a rebinding dialog waits for a button */
  private capture: ((c: { device: DeviceId; button?: number; key?: string }) => void) | null = null;
  /** The sticks, W A S D, Q and E move a camera about: only the cross and the arrow keys walk through a menu. */
  roam = false;
  /** keyboard drives the game only when no text field has focus */
  enabled = true;
  lastDevice: DeviceId = 'kb1';
  /** a controller was touched: pads send no events, and for some players this is the only gesture there is */
  onPad: () => void = () => {};
  /** tests can feed pads through this instead of navigator.getGamepads */
  source: () => (Gamepad | null)[] = () => (typeof navigator !== 'undefined' && navigator.getGamepads ? Array.from(navigator.getGamepads()) : []);

  constructor(controls: ControlSettings, target: Window | null = typeof window === 'undefined' ? null : window) {
    this.controls = controls;
    if (!target) return;
    target.addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (this.capture && !typing) {
        e.preventDefault();
        if (e.repeat) return;
        if (e.code === 'Escape') {
          this.capture = null;
          this.changed();
        } else this.finishCapture({ device: 'kb1', key: e.code });
        return;
      }
      if (typing || !this.enabled) return;
      // whatever was missed: a key that repeats is down
      if (e.repeat) this.keys.add(e.code);
      if (/^(Arrow|Space|Tab|Slash|Quote|Backspace|Escape)/.test(e.code) || (e.code === 'Enter' && el === document.body)) e.preventDefault();
      // two Shift keys down and one let go: a Mac reports that as another press of it
      if (!e.repeat && /^Shift/.test(e.code) && this.keys.has(e.code)) return void this.keys.delete(e.code);
      if (!e.repeat) {
        this.keys.add(e.code);
        this.fresh.add(e.code);
      }
      this.keyMenu(e.code, e.repeat);
    });
    target.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (!/^Meta/.test(e.code)) return;
      // a Mac never tells what was let go while Cmd was down. Pedalling is held for long and stays, the rest has to repeat to count again
      const pedals = [...this.controls.kb1.pedal, ...this.controls.kb2.pedal];
      this.keys.forEach((k) => pedals.includes(k) || this.keys.delete(k));
    });
    target.addEventListener('blur', () => this.keys.clear());
    target.addEventListener('gamepadconnected', () => this.changed());
    target.addEventListener('gamepaddisconnected', () => this.changed());
  }

  /** Called when pads come and go. Returns an unsubscribe function. */
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    this.listeners.forEach((f) => f());
  }

  devices(): DeviceInfo[] {
    const out: DeviceInfo[] = [
      { id: 'kb1', kind: 'keyboard', label: 'Keyboard (WASD)' },
      { id: 'kb2', kind: 'keyboard', label: 'Keyboard (arrows)' },
    ];
    for (const [i, p] of this.pads) out.push({ id: `pad:${i}`, kind: p.kind, label: { xbox: 'Xbox controller', ps: 'PlayStation controller', switch: 'Switch controller', generic: 'Controller' }[p.kind] + (this.pads.size > 1 ? ` ${i + 1}` : '') });
    return out;
  }
  kindOf(d: DeviceId): DeviceKind {
    if (!d.startsWith('pad:')) return 'keyboard';
    return this.pads.get(Number(d.slice(4)))?.kind ?? 'generic';
  }
  connected(d: DeviceId) {
    return !d.startsWith('pad:') || this.pads.has(Number(d.slice(4)));
  }

  /** Read all pads. Call once per rendered frame before anything else. */
  poll(now = performance.now() / 1000) {
    this.dt = Math.min(0.05, Math.max(0, now - this.now));
    this.now = now;
    [this.tapped, this.fresh] = [this.fresh, this.tapped];
    this.fresh.clear();
    const seen = new Set<number>();
    let news = false;
    for (const g of this.source()) {
      if (!g || !g.connected) continue;
      seen.add(g.index);
      if (!this.pads.has(g.index)) news = true;
      const state = normalisePad(g);
      const alive = this.alive.get(g.index) ?? [false, false, false, false];
      this.alive.set(g.index, alive);
      state.axes = state.axes.map((v, k) => ((alive[k] ||= Math.abs(v) < 0.5) ? v : 0)) as PadState['axes'];
      this.pads.set(g.index, { state, kind: padKind(g.id), id: g.id, raw: g });
    }
    for (const i of [...this.pads.keys()])
      if (!seen.has(i)) {
        this.pads.delete(i);
        this.alive.delete(i);
        news = true;
      }
    if (news) this.changed();
    for (const [i, p] of this.pads) this.padMenu(i, p.state);
  }

  private memory(d: string): Memory {
    let m = this.mem.get(d);
    if (!m) this.mem.set(d, (m = newMemory()));
    return m;
  }

  // ------------------------------------------------------------------ riding
  /** Fill `out` with what this player wants. `alone` lets one player use both halves of the keyboard and any pad. */
  read(device: DeviceId, out: BikeInput, airborne: boolean, alone = false): PlayerExtras {
    const ex: PlayerExtras = { lookBack: false, camera: false, pause: false };
    out.steer = out.lean = out.throttle = out.brake = out.drift = 0;
    out.hop = out.boost = out.attackL = out.attackR = out.reset = false;
    out.trick = Trick.NONE;
    if (!this.enabled) return ex;
    if (alone) {
      this.keyboard('kb1', out, ex, airborne);
      this.keyboard('kb2', out, ex, airborne);
      for (const i of this.pads.keys()) this.pad(i, out, ex, airborne);
    } else if (device.startsWith('pad:')) this.pad(Number(device.slice(4)), out, ex, airborne);
    else if (device === 'kb1' || device === 'kb2') this.keyboard(device, out, ex, airborne);
    // a device nobody knows (an old saved setting) just rides straight on
    return ex;
  }

  private pad(i: number, out: BikeInput, ex: PlayerExtras, air: boolean) {
    const p = this.pads.get(i);
    if (!p) return;
    const c = this.controls;
    const m = this.memory(`pad:${i}`);
    const b = p.state.btn;
    const val = (a: Action) => c.pad[a].reduce((v, k) => Math.max(v, b[k] ?? 0), 0);
    const on = (a: Action) => val(a) > 0.4;
    let [sx, sy] = stick(p.state.axes[0], p.state.axes[1], c.deadzone);
    // the cross steers as well, unless the player has given that direction something else to do
    const steers = (q: number) => b[q] > 0.5 && !Object.values(c.pad).some((l) => l.includes(q));
    if (steers(BTN.LEFT)) sx = -1;
    if (steers(BTN.RIGHT)) sx = 1;
    const [rx, ry] = stick(p.state.axes[2], p.state.axes[3], 0.35);
    const curve = Math.sign(sx) * Math.pow(Math.abs(sx), 1 / clampS(c.sensitivity));
    add(out, 'steer', curve);
    add(out, 'lean', (c.invertLean ? 1 : -1) * sy);
    const classic = isClassic(c);
    out.throttle = Math.max(out.throttle, val('pedal'), classic && !air ? Math.max(0, -ry) : 0);
    out.brake = Math.max(out.brake, val('brake'), classic && !air ? Math.max(0, ry) : 0);
    out.hop ||= on('hop');
    out.attackL ||= on('attackL') || (classic && !air && rx < -0.6);
    out.attackR ||= on('attackR') || (classic && !air && rx > 0.6);
    out.reset ||= on('respawn');
    ex.lookBack ||= on('lookBack');
    const cam = on('camera');
    ex.camera ||= cam && !m.camWas;
    m.camWas = cam;
    ex.pause ||= on('pause');
    this.doubleTaps(m, out.throttle > 0.5, sx, out);
    out.boost ||= (!air && on('boost')) || m.dash;
    out.drift = Math.max(out.drift, !air && on('slide') ? 1 : 0, m.slideTap);

    // ---- in the air
    const sh = !classic ? (on('pose') ? 1 : 0) : (b[BTN.LB] > 0.4 ? 1 : 0) | (b[BTN.RB] > 0.4 ? 2 : 0) | (b[BTN.LT] > 0.4 ? 4 : 0) | (b[BTN.RT] > 0.4 ? 8 : 0);
    if (air && !m.airWas) m.held = sh;
    m.airWas = air;
    m.held &= sh;
    if (!on('hop')) m.hopHeld = false;
    else if (!air) m.hopHeld = true;
    if (!on('flip')) {
      m.flipHeld = false;
      m.flipAt = -9;
    } else if (!air) {
      if (m.flipAt < 0) m.flipAt = this.now;
      // pressed a blink before the lip is meant for the air; held for longer it was a slide
      m.flipHeld = this.now - m.flipAt > 0.25 && c.pad.flip.some((q) => c.pad.slide.includes(q));
    }
    if (!air) return;
    const flipHeld = (on('flip') && !m.flipHeld) || (on('hop') && !m.hopHeld);
    if (flipHeld && Math.hypot(sx, sy) > 0.55) {
      out.trick = Math.abs(sy) > Math.abs(sx) ? (sy > 0 !== c.invertLean ? Trick.BACKFLIP : Trick.FRONTFLIP) : Trick.SPIN_360;
      return;
    }
    if (Math.hypot(rx, ry) > 0.5) {
      const a = Math.atan2(rx, -ry);
      out.trick = POSE_BY_DIR[(Math.round(a / (Math.PI / 4)) + 8) % 8];
      return;
    }
    const pressed = sh & ~m.held;
    if (classic) out.trick = POSE_BY_SHOULDERS[pressed] ?? 0;
    else if (pressed) out.trick = Trick.ONE_HANDER;
  }

  private keyboard(which: 'kb1' | 'kb2', out: BikeInput, ex: PlayerExtras, air: boolean) {
    const k = this.controls[which];
    const m = this.memory(which);
    const on = (a: keyof KeyMap) => k[a].some((q) => this.keys.has(q) || this.tapped.has(q));
    const dir = (on('right') ? 1 : 0) - (on('left') ? 1 : 0);
    // up also pedals and down also brakes: whoever still holds one from the ground is not leaning on it in the air
    const ud = (on('up') ? 1 : 0) | (on('down') ? 2 : 0);
    m.held = air ? m.held & ud : ud;
    const v = (ud & ~m.held & 1) - ((ud & ~m.held) >> 1);
    // keys are on or off; ease them so that a tap is a nudge and a hold is full lock
    // (the steering setting: how fast that goes)
    m.kSteer += (dir - m.kSteer) * (1 - Math.exp(-this.dt * (dir === 0 ? 26 : 10.5 * Math.pow(clampS(this.controls.sensitivity), 1.6))));
    if (Math.abs(m.kSteer) < 0.02) m.kSteer = 0;
    add(out, 'steer', m.kSteer);
    if (air) add(out, 'lean', v);
    out.throttle = Math.max(out.throttle, on('pedal') ? 1 : 0);
    out.brake = Math.max(out.brake, on('brake') ? 1 : 0);
    out.hop ||= on('hop');
    out.attackL ||= on('attackL');
    out.attackR ||= on('attackR');
    out.reset ||= on('respawn');
    out.boost ||= on('boost');
    out.drift = Math.max(out.drift, on('slide') ? 1 : 0);
    ex.lookBack ||= on('lookBack');
    const cam = on('camera');
    ex.camera ||= cam && !m.camWas;
    m.camWas = cam;
    ex.pause ||= on('pause');
    if (!on('hop')) m.hopHeld = false;
    else if (!air) m.hopHeld = true;
    // down is the brake while there is ground under the wheels, so the trick key leans back there: that is a manual. Whoever has held
    // it for a while means the manual, not a trick at the next lip
    if (!on('pose')) {
      m.poseHeld = false;
      m.poseAt = -9;
    } else if (!air) {
      if (m.poseAt < 0) m.poseAt = this.now;
      m.poseHeld = this.now - m.poseAt > 0.25;
      add(out, 'lean', -1);
    }
    if (!air) return;
    if (on('flip') || (on('hop') && !m.hopHeld && (dir !== 0 || v !== 0))) {
      if (v !== 0) out.trick = v < 0 ? Trick.BACKFLIP : Trick.FRONTFLIP;
      else if (dir !== 0) out.trick = Trick.SPIN_360;
    } else if (on('pose') && !m.poseHeld) {
      if (v > 0) out.trick = dir > 0 ? Trick.BARSPIN : dir < 0 ? Trick.TAILWHIP : Trick.SUPERMAN;
      else if (v < 0) out.trick = dir > 0 ? Trick.X_UP : dir < 0 ? Trick.TABLETOP : Trick.NO_HANDER;
      else out.trick = dir > 0 ? Trick.NAC_NAC : dir < 0 ? Trick.CAN_CAN : Trick.ONE_HANDER;
    }
  }

  /** Double tap pedal = sprint until released; double tap a direction = slide. */
  private doubleTaps(m: Memory, pedal: boolean, sx: number, out: BikeInput) {
    if (pedal && !m.pedalWas && this.now - m.pedalUp < 0.28) m.dash = true;
    if (!pedal) {
      if (m.pedalWas) m.pedalUp = this.now;
      m.dash = false;
    }
    m.pedalWas = pedal;
    const d = sx > 0.75 ? 1 : sx < -0.75 ? -1 : 0;
    if (isClassic(this.controls) && d !== 0 && m.dirWas === 0) {
      const last = d > 0 ? m.rightT : m.leftT;
      if (this.now - last < 0.26) m.slideTap = 1;
      if (d > 0) m.rightT = this.now;
      else m.leftT = this.now;
    }
    if (d === 0) m.slideTap = 0;
    m.dirWas = d;
    void out;
  }

  /** Whoever touches something moves the camera of the photo mode: left stick or W A S D, triggers or Q and E, right stick; all -1..1. */
  fly(): { right: number; ahead: number; up: number; yaw: number; pitch: number } {
    const key = (c: string) => (this.enabled && this.keys.has(c) ? 1 : 0);
    const o = { right: key('KeyD') - key('KeyA'), ahead: key('KeyW') - key('KeyS'), up: key('KeyE') - key('KeyQ'), yaw: 0, pitch: 0 };
    for (const { state } of this.pads.values()) {
      const [x, y] = stick(state.axes[0], state.axes[1], Math.max(0.12, this.controls.deadzone));
      const [u, w] = stick(state.axes[2], state.axes[3], Math.max(0.12, this.controls.deadzone));
      o.right += x;
      o.ahead -= y;
      o.yaw += u;
      o.pitch += w;
      const lift = (state.btn[BTN.RT] ?? 0) - (state.btn[BTN.LT] ?? 0);
      if (Math.abs(lift) > 0.08) o.up += lift;
    }
    return o;
  }

  // ------------------------------------------------------------------ menus
  /** Everything pressed since the last call, oldest first. */
  takeMenu(): MenuPress[] {
    const q = this.menuQueue;
    this.menuQueue = [];
    return q;
  }
  private keyMenu(code: string, repeat: boolean) {
    const k = ({ ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Enter: 'ok', Space: 'ok', Escape: 'back', Backspace: 'back', KeyQ: 'tabL', KeyE: 'tabR', Tab: 'tabR', KeyP: 'photo' } as Record<string, MenuPress['key']>)[code];
    if (!k || (repeat && (k === 'ok' || k === 'back' || k === 'photo'))) return;
    if (this.roam && /^Key[WASDQE]$/.test(code)) return void (this.lastDevice = 'kb1');
    const device: DeviceId = /^(Arrow|Enter)/.test(code) ? 'kb2' : 'kb1';
    this.lastDevice = device;
    this.menuQueue.push({ device, key: k, repeat });
  }
  private padMenu(i: number, s: PadState) {
    const d: DeviceId = `pad:${i}`;
    const m = this.memory(d).menu;
    const [lx, ly] = [s.axes[0], s.axes[1]];
    const [mx, my] = this.roam ? [0, 0] : [lx, ly];
    const held: Record<Exclude<MenuPress['key'], 'photo'>, boolean> = {
      up: s.btn[BTN.UP] > 0.5 || my < -0.6,
      down: s.btn[BTN.DOWN] > 0.5 || my > 0.6,
      left: s.btn[BTN.LEFT] > 0.5 || mx < -0.6,
      right: s.btn[BTN.RIGHT] > 0.5 || mx > 0.6,
      ok: s.btn[BTN.A] > 0.5,
      back: s.btn[BTN.B] > 0.5,
      start: s.btn[BTN.START] > 0.5,
      alt: s.btn[BTN.Y] > 0.5 || s.btn[BTN.X] > 0.5,
      tabL: s.btn[BTN.LB] > 0.5,
      tabR: s.btn[BTN.RB] > 0.5,
    };
    if (this.capture) {
      const k = s.btn.findIndex((v) => v > 0.6);
      if (k >= 0 && !m['capture']) {
        this.finishCapture({ device: d, button: k });
        // whatever was pressed to bind must be released before it navigates
        for (const q in held) if (held[q as keyof typeof held]) m[q] = 1e9;
      }
      m['capture'] = k >= 0 ? 1 : 0;
      return;
    }
    m['capture'] = s.btn.some((v) => v > 0.6) ? 1 : 0;
    // riding counts as using it as well, and the triggers are no menu buttons. Only what is newly pressed: something may be stuck
    let use = Math.abs(lx) > 0.6 || Math.abs(ly) > 0.6 ? 1 : 0;
    s.btn.forEach((v, b) => (use |= v > 0.6 ? 2 << b : 0));
    if (use & ~(m['use'] ?? 0)) {
      this.lastDevice = d;
      this.onPad();
    }
    m['use'] = use;
    for (const k in held) {
      const key = k as keyof typeof held;
      if (!held[key]) {
        m[key] = 0;
        continue;
      }
      if (!m[key]) {
        m[key] = this.now + 0.42;
        this.lastDevice = d;
        this.menuQueue.push({ device: d, key, repeat: false });
      } else if (this.now > m[key] && (key === 'up' || key === 'down' || key === 'left' || key === 'right')) {
        m[key] = this.now + 0.11;
        this.menuQueue.push({ device: d, key, repeat: true });
      }
    }
  }

  // ------------------------------------------------------------------ rebinding
  /** Resolves with the next key or button pressed, or null when cancelled with Escape. */
  waitForPress(): Promise<{ device: DeviceId; button?: number; key?: string } | null> {
    return new Promise((res) => {
      this.capture = (c) => res(c);
      const off = this.onChange(() => {
        if (!this.capture) {
          off();
          res(null);
        }
      });
    });
  }
  private finishCapture(c: { device: DeviceId; button?: number; key?: string }) {
    const f = this.capture;
    this.capture = null;
    f?.(c);
  }
  bindPad(a: Action, button: number) {
    const map = this.controls.pad;
    // one button, one job on the ground: take it away from whoever had it (flip and pose may share)
    for (const o of ACTIONS) if (o !== a && !(['flip', 'pose'].includes(o) || ['flip', 'pose'].includes(a))) map[o] = map[o].filter((b) => b !== button);
    map[a] = [button];
    if (this.controls.preset !== 'custom') this.controls.base = this.controls.preset;
    this.controls.preset = 'custom';
  }
  bindKey(which: 'kb1' | 'kb2', a: keyof KeyMap, code: string) {
    // the other half gives it up as well: whoever rides alone uses both, and for two people it would move two riders
    for (const half of ['kb1', 'kb2'] as const) {
      const map = this.controls[half];
      for (const o of Object.keys(map) as (keyof KeyMap)[]) {
        const pair = half === which && ((o === 'up' && a === 'pedal') || (o === 'pedal' && a === 'up') || (o === 'down' && a === 'brake') || (o === 'brake' && a === 'down'));
        if (!pair) map[o] = map[o].filter((k) => k !== code);
      }
    }
    this.controls[which][a] = [code];
  }
  usePreset(p: ControlSettings['preset']) {
    const c = this.controls;
    if (c.preset === 'custom') c.own = c.pad;
    // an older layout may lack an action that has been added since
    c.pad = structuredClone(p === 'custom' ? { ...PAD_PRESETS.modern.map, ...c.own } : PAD_PRESETS[p].map);
    c.preset = p;
  }

  // ------------------------------------------------------------------ rumble
  /** strong = low motor, weak = high motor, both 0..1 */
  rumble(d: DeviceId, strong: number, weak: number, ms: number, triggers = 0) {
    const k = this.controls.rumble;
    if (k <= 0) return;
    const targets = d.startsWith('pad:') ? [Number(d.slice(4))] : [];
    for (const i of targets) this.shake(i, strong * k, weak * k, ms, triggers * k);
  }
  rumbleAll(strong: number, weak: number, ms: number) {
    for (const i of this.pads.keys()) this.rumble(`pad:${i}`, strong, weak, ms);
  }
  private shake(i: number, strong: number, weak: number, ms: number, trig: number) {
    const a = this.pads.get(i)?.raw?.vibrationActuator as (GamepadHapticActuator & { effects?: string[] }) | undefined | null;
    if (!a?.playEffect) return;
    const p = { startDelay: 0, duration: Math.min(1500, ms), strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) };
    const useTrig = trig > 0 && a.effects?.includes('trigger-rumble');
    const run = useTrig ? a.playEffect('trigger-rumble' as GamepadHapticEffectType, { ...p, leftTrigger: 0, rightTrigger: Math.min(1, trig) } as GamepadEffectParameters) : a.playEffect('dual-rumble', p);
    Promise.resolve(run).catch(() => {});
  }
}

const clampS = (v: number) => (v < 0.5 ? 0.5 : v > 2 ? 2 : v);
function add(o: BikeInput, k: 'steer' | 'lean', v: number) {
  o[k] = Math.max(-1, Math.min(1, Math.abs(v) > Math.abs(o[k]) ? v : o[k]));
}

/** What to print on a button prompt for a device family. */
export const BUTTON_NAMES: Record<PadKind, string[]> = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '↑', '↓', '←', '→'],
  ps: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→'],
  switch: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'LS', 'RS', '↑', '↓', '←', '→'],
  generic: ['1', '2', '3', '4', 'L1', 'R1', 'L2', 'R2', 'Select', 'Start', 'L3', 'R3', '↑', '↓', '←', '→'],
};
export const keyName = (code: string) =>
  ({ Space: 'Space', ShiftLeft: 'L Shift', ShiftRight: 'R Shift', Enter: 'Enter', Backspace: '⌫', Escape: 'Esc', Comma: ',', Period: '.', Slash: '/', Quote: "'", Semicolon: ';', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' })[code] ??
  code.replace(/^Key|^Digit/, '');
