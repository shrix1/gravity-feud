/**
 * The wire format, shared by the browser client and the server. Layouts and message tables: docs/NETWORK.md.
 * Everything that arrives from the network passes through a function in this file that returns null instead of throwing.
 * All times called `t` or `at` inside a race are milliseconds since GO on the server's clock (negative before GO).
 */
import { clamp, TAU, wrapAngle } from './math.ts';
import { type FrameId, type ShellId,
  MAX_RIDERS, RiderMode, SURF_COUNT, Weapon,
  type BikeState, type Difficulty, type GameEvent, type RaceResult, type RiderLook, type Surf,
} from './types.ts';

/** Bump when old clients can no longer talk to the server; the server turns them away with a readable message. */
export const PROTOCOL = 1;

/** How often a racing client sends one frame, and how often the room broadcasts what it has. */
export const SEND_HZ = 13;
export const TICK_MS = 50;

export const MAX_PLAYERS = MAX_RIDERS;
export const MAX_BINARY = 2048;
export const MAX_TEXT = 2048;
export const MAX_FRAME_EVENTS = 24;
export const MAX_GHOST = 64 * 1024;

/** Reach the server accepts, metres between the last known positions; generous because both are up to 0.25 s old. */
export const HIT_RANGE_MELEE = 5;
export const HIT_RANGE_BOTTLE = 45;

// ------------------------------------------------------------------ room codes
/** No vowels (no words), nothing that looks or sounds like something else on a phone screen. */
export const CODE_LETTERS = 'BCDFGHJKMNPRSTWXYZ';
export const CODE_LEN = 4;
export function makeCode(rnd: () => number): string {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_LETTERS[Math.min(CODE_LETTERS.length - 1, Math.floor(rnd() * CODE_LETTERS.length))];
  return s;
}
/** Upper-cased code, or null when it cannot be one. */
export function cleanCode(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 16) return null;
  const s = v.trim().toUpperCase();
  if (s.length !== CODE_LEN) return null;
  for (const c of s) if (!CODE_LETTERS.includes(c)) return null;
  return s;
}

// ------------------------------------------------------------------ bike records
/** Bytes of one rider's packed state. */
export const REC = 48;
/** kind u8, count u8, race number u8, spare u8, t i32 */
export const HEAD = 8;
export const FRAME_STATE = 1;
export const FRAME_SNAP = 2;

const Q_MAX = Math.SQRT1_2;
const i8 = (v: number) => Math.round(clamp(v, -1, 1) * 127);
const u8 = (v: number) => Math.round(clamp(v, 0, 1) * 255);
const u4 = (v: number) => Math.round(clamp(v, 0, 1) * 15);
const i16 = (v: number) => Math.round(clamp(v, -32767, 32767));
const phase = (a: number) => Math.round((((a % TAU) + TAU) % TAU) * (256 / TAU)) & 255;
/** A NaN from a physics accident must not travel. */
const ok = (v: number) => (Number.isFinite(v) ? v : 0);

export const STEER_MAX = 1.3;
export const ATTACK_SCALE = 0.5;

/** Bits that are not in BikeState but that a remote view needs. */
export interface RecordFlags {
  /** toggles each time the rider is put somewhere else, so that nobody interpolates across the jump */
  jump: boolean;
  /** rear wheel locked by the brake, sliding */
  locked: boolean;
}

export function writeRecord(d: DataView, o: number, slot: number, s: BikeState, f: RecordFlags) {
  d.setUint8(o, (slot & 7) | ((s.mode & 7) << 3) | (s.onF ? 64 : 0) | (s.onR ? 128 : 0));
  d.setUint8(o + 1, (s.surface & 15) | ((s.weapon & 7) << 4) | (s.boosting ? 128 : 0));
  d.setUint8(o + 2, (s.trick & 31) | (s.attackSide < 0 ? 32 : s.attackSide > 0 ? 64 : 0) | (f.jump ? 128 : 0));
  d.setUint8(o + 3, (s.line & 15) | ((clamp(s.ammo, 0, 7) & 7) << 4) | (f.locked ? 128 : 0));
  d.setFloat32(o + 4, ok(s.x), true);
  d.setFloat32(o + 8, ok(s.y), true);
  d.setFloat32(o + 12, ok(s.z), true);
  d.setUint32(o + 16, packQuat(s.qx, s.qy, s.qz, s.qw), true);
  d.setInt16(o + 20, i16(ok(s.vx) * 100), true);
  d.setInt16(o + 22, i16(ok(s.vy) * 100), true);
  d.setInt16(o + 24, i16(ok(s.vz) * 100), true);
  d.setInt8(o + 26, i8(s.steer / STEER_MAX));
  d.setUint8(o + 27, u8(s.compF));
  d.setUint8(o + 28, u8(s.compR));
  d.setUint8(o + 29, phase(s.crank));
  d.setUint8(o + 30, phase(s.wheelF));
  d.setUint8(o + 31, phase(s.wheelR));
  d.setInt8(o + 32, i8(s.bodyX));
  d.setInt8(o + 33, i8(s.bodyZ));
  d.setUint8(o + 34, u4(s.crouch) | (u4(s.pedal) << 4));
  d.setUint8(o + 35, u4(s.slip) | (u4(s.braking) << 4));
  d.setUint8(o + 36, u8(s.trickT));
  d.setUint8(o + 37, s.attackT < 0 ? 0 : 1 + Math.round(clamp(s.attackT / ATTACK_SCALE, 0, 1) * 254));
  d.setUint8(o + 38, u8(s.balance));
  d.setUint8(o + 39, u8(s.boost));
  d.setUint8(o + 40, Math.round(clamp(s.crashT, 0, 5.1) * 50));
  d.setUint8(o + 41, u8(s.crashSeed));
  d.setUint8(o + 42, clamp(s.checkpoint, 0, 255));
  d.setInt8(o + 43, Math.round(clamp(ok(s.lateral) * 4, -127, 127)));
  d.setUint16(o + 44, Math.round(clamp(ok(s.progress), 0, 6553) * 10), true);
  d.setUint16(o + 46, Math.round(clamp(ok(s.score) / 10, 0, 65535)), true);
}

/** Could this record have come from a real race? Checks every field that has impossible values. */
export function validRecord(d: DataView, o: number): boolean {
  if (o < 0 || o + REC > d.byteLength) return false;
  const a = d.getUint8(o);
  const b = d.getUint8(o + 1);
  const c = d.getUint8(o + 2);
  if (((a >> 3) & 7) > RiderMode.WAIT) return false;
  if ((b & 15) >= SURF_COUNT || ((b >> 4) & 7) > Weapon.BOTTLE) return false;
  if ((c & 96) === 96) return false;
  const x = d.getFloat32(o + 4, true);
  const y = d.getFloat32(o + 8, true);
  const z = d.getFloat32(o + 12, true);
  // written so that NaN fails too
  if (!(Math.abs(x) < 20000 && Math.abs(y) < 9000 && Math.abs(z) < 20000)) return false;
  // nothing in this game goes faster than 80 m/s
  const vx = d.getInt16(o + 20, true);
  const vy = d.getInt16(o + 22, true);
  const vz = d.getInt16(o + 24, true);
  return vx * vx + vy * vy + vz * vz < 8000 * 8000;
}

export const recSlot = (d: DataView, o: number) => d.getUint8(o) & 7;
export const recMode = (d: DataView, o: number) => ((d.getUint8(o) >> 3) & 7) as RiderMode;
export const recProgress = (d: DataView, o: number) => d.getUint16(o + 44, true) / 10;
export const recScore = (d: DataView, o: number) => d.getUint16(o + 46, true) * 10;

/** Fills every field of `s` that travels, plus what follows directly from them. Angles come back as 0..TAU phases. */
export function readRecord(d: DataView, o: number, s: BikeState, f: RecordFlags) {
  const a = d.getUint8(o);
  const b = d.getUint8(o + 1);
  const c = d.getUint8(o + 2);
  const e = d.getUint8(o + 3);
  s.id = a & 7;
  s.mode = ((a >> 3) & 7) as RiderMode;
  s.onF = (a & 64) !== 0;
  s.onR = (a & 128) !== 0;
  s.surface = (b & 15) as Surf;
  s.weapon = ((b >> 4) & 7) as Weapon;
  s.boosting = (b & 128) !== 0;
  s.trick = c & 31;
  s.attackSide = c & 32 ? -1 : c & 64 ? 1 : 0;
  f.jump = (c & 128) !== 0;
  s.line = e & 15;
  s.ammo = (e >> 4) & 7;
  f.locked = (e & 128) !== 0;
  s.x = d.getFloat32(o + 4, true);
  s.y = d.getFloat32(o + 8, true);
  s.z = d.getFloat32(o + 12, true);
  unpackQuat(d.getUint32(o + 16, true), s);
  s.vx = d.getInt16(o + 20, true) / 100;
  s.vy = d.getInt16(o + 22, true) / 100;
  s.vz = d.getInt16(o + 24, true) / 100;
  s.steer = (d.getInt8(o + 26) / 127) * STEER_MAX;
  s.compF = d.getUint8(o + 27) / 255;
  s.compR = d.getUint8(o + 28) / 255;
  s.crank = (d.getUint8(o + 29) / 256) * TAU;
  s.wheelF = (d.getUint8(o + 30) / 256) * TAU;
  s.wheelR = (d.getUint8(o + 31) / 256) * TAU;
  s.bodyX = d.getInt8(o + 32) / 127;
  s.bodyZ = d.getInt8(o + 33) / 127;
  const g = d.getUint8(o + 34);
  s.crouch = (g & 15) / 15;
  s.pedal = (g >> 4) / 15;
  const h = d.getUint8(o + 35);
  s.slip = (h & 15) / 15;
  s.braking = (h >> 4) / 15;
  s.trickT = d.getUint8(o + 36) / 255;
  const at = d.getUint8(o + 37);
  s.attackT = at === 0 ? -1 : ((at - 1) / 254) * ATTACK_SCALE;
  s.balance = d.getUint8(o + 38) / 255;
  s.boost = d.getUint8(o + 39) / 255;
  s.crashT = d.getUint8(o + 40) / 50;
  s.crashSeed = d.getUint8(o + 41) / 255;
  s.checkpoint = d.getUint8(o + 42);
  s.lateral = d.getInt8(o + 43) / 4;
  s.progress = d.getUint16(o + 44, true) / 10;
  s.score = d.getUint16(o + 46, true) * 10;
  anglesFromQuat(s, s.yaw);
  s.speed = s.vx * Math.sin(s.yaw) + s.vz * Math.cos(s.yaw);
}

/** Smallest three: 2 bits say which component was dropped, 10 bits each for the others. Worst error about 0.1 degrees. */
export function packQuat(x: number, y: number, z: number, w: number): number {
  const n = Math.hypot(x, y, z, w);
  if (!(n > 1e-6)) return packQuat(0, 0, 0, 1);
  const q = [x / n, y / n, z / n, w / n];
  let m = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[m])) m = i;
  const sg = q[m] < 0 ? -1 : 1;
  let r = m;
  for (let i = 0; i < 4; i++) {
    if (i === m) continue;
    r = r * 1024 + Math.round(((clamp(q[i] * sg, -Q_MAX, Q_MAX) / Q_MAX) * 0.5 + 0.5) * 1022);
  }
  return r >>> 0;
}
export function unpackQuat(v: number, s: { qx: number; qy: number; qz: number; qw: number }) {
  const m = v >>> 30;
  const q = [0, 0, 0, 0];
  let sum = 0;
  let shift = 20;
  for (let i = 0; i < 4; i++) {
    if (i === m) continue;
    const c = ((((v >>> shift) & 1023) / 1022) * 2 - 1) * Q_MAX;
    q[i] = c;
    sum += c * c;
    shift -= 10;
  }
  q[m] = Math.sqrt(Math.max(0, 1 - sum));
  // three out-of-range components only happen in garbage; keep it a unit quaternion all the same
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  s.qx = q[0] / n;
  s.qy = q[1] / n;
  s.qz = q[2] / n;
  s.qw = q[3] / n;
}

/**
 * Inverse of setQuat in bike.ts (yaw, then pitch, then roll). Every orientation has two such readings; riders lean but do not
 * ride upside down sideways, so the one with less roll is right, also in the middle of a flip.
 */
export function anglesFromQuat(s: BikeState, yawNear: number) {
  const { qx: x, qy: y, qz: z, qw: w } = s;
  const fx = 2 * (x * z + w * y);
  const fy = 2 * (y * z - w * x);
  const fz = 1 - 2 * (x * x + y * y);
  const c = Math.hypot(fx, fz);
  if (c < 0.02) {
    // straight up or down: heading cannot be read, keep the last one
    s.yaw = yawNear;
    s.pitch = fy > 0 ? Math.PI / 2 : -Math.PI / 2;
    s.roll = 0;
    return;
  }
  let yaw = Math.atan2(fx, fz);
  let pitch = Math.atan2(fy, c);
  let roll = Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z));
  if (Math.abs(roll) > Math.PI / 2) {
    yaw = wrapAngle(yaw + Math.PI);
    pitch = wrapAngle(Math.PI - pitch);
    roll = wrapAngle(roll + Math.PI);
  }
  s.yaw = yaw;
  s.pitch = pitch;
  s.roll = roll;
}

// ------------------------------------------------------------------ frames
export interface StateFrame {
  race: number;
  t: number;
  /** offsets of the valid records inside the view */
  recs: number[];
  events: GameEvent[];
  /** records or events thrown away because they made no sense */
  bad: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** Client to server: header, packed records, then an optional JSON list of events in the rest of the frame. */
export function writeStateFrame(race: number, t: number, states: { slot: number; s: BikeState; f: RecordFlags }[], events: GameEvent[]): Uint8Array {
  const tail = events.length ? enc.encode(JSON.stringify(events)) : null;
  const buf = new Uint8Array(HEAD + states.length * REC + (tail?.length ?? 0));
  const d = new DataView(buf.buffer);
  d.setUint8(0, FRAME_STATE);
  d.setUint8(1, states.length);
  d.setUint8(2, race & 255);
  d.setInt32(4, Math.round(t), true);
  states.forEach((e, i) => writeRecord(d, HEAD + i * REC, e.slot, e.s, e.f));
  if (tail) buf.set(tail, HEAD + states.length * REC);
  return buf;
}

export function readStateFrame(d: DataView): StateFrame | null {
  if (d.byteLength < HEAD || d.byteLength > MAX_BINARY || d.getUint8(0) !== FRAME_STATE) return null;
  const n = d.getUint8(1);
  if (n > MAX_RIDERS || HEAD + n * REC > d.byteLength) return null;
  const f: StateFrame = { race: d.getUint8(2), t: d.getInt32(4, true), recs: [], events: [], bad: 0 };
  for (let i = 0; i < n; i++) {
    const o = HEAD + i * REC;
    if (validRecord(d, o)) f.recs.push(o);
    else f.bad++;
  }
  const at = HEAD + n * REC;
  if (at < d.byteLength) {
    let list: unknown;
    try {
      list = JSON.parse(dec.decode(new Uint8Array(d.buffer, d.byteOffset + at, d.byteLength - at)));
    } catch {
      f.bad++;
    }
    if (Array.isArray(list)) {
      if (list.length > MAX_FRAME_EVENTS) f.bad++;
      for (const e of list.slice(0, MAX_FRAME_EVENTS)) {
        const c = cleanEvent(e);
        if (c) f.events.push(c);
        else f.bad++;
      }
    } else if (list !== undefined) f.bad++;
  }
  return f;
}

/** Server to clients: header, then per rider an i16 (record time minus frame time) and the record as it came in. */
export function writeSnapshot(race: number, t: number, recs: { t: number; bytes: Uint8Array }[]): Uint8Array {
  const buf = new Uint8Array(HEAD + recs.length * (REC + 2));
  const d = new DataView(buf.buffer);
  d.setUint8(0, FRAME_SNAP);
  d.setUint8(1, recs.length);
  d.setUint8(2, race & 255);
  d.setInt32(4, Math.round(t), true);
  recs.forEach((r, i) => {
    const o = HEAD + i * (REC + 2);
    d.setInt16(o, i16(r.t - t), true);
    buf.set(r.bytes, o + 2);
  });
  return buf;
}
/** Calls `rec` for every rider in a snapshot; false when it is not one. */
export function readSnapshot(d: DataView, race: number, rec: (slot: number, t: number, off: number) => void): boolean {
  if (d.byteLength < HEAD || d.getUint8(0) !== FRAME_SNAP || d.getUint8(2) !== (race & 255)) return false;
  const n = d.getUint8(1);
  if (n > MAX_RIDERS || d.byteLength !== HEAD + n * (REC + 2)) return false;
  const t = d.getInt32(4, true);
  for (let i = 0; i < n; i++) {
    const o = HEAD + i * (REC + 2);
    if (validRecord(d, o + 2)) rec(recSlot(d, o + 2), t + d.getInt16(o, true), o + 2);
  }
  return true;
}

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}
export function fromBase64(s: unknown, max: number): Uint8Array | null {
  if (typeof s !== 'string' || s.length > Math.ceil(max / 3) * 4 + 4) return null;
  try {
    const t = atob(s);
    if (t.length > max) return null;
    const b = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
    return b;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ cleaning what people send
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, a: number, b: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= a && v <= b;
const isNum = (v: unknown, a: number, b: number): v is number => typeof v === 'number' && v >= a && v <= b;
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** Printable, single-line text without direction overrides, invisible characters, markup brackets or stacks of accents. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const s = v
    .slice(0, max * 8)
    .normalize('NFC')
    .replace(/[\p{C}\p{Zl}\p{Zp}<>&"`\\]/gu, '')
    .replace(/\p{M}{3,}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return Array.from(s).slice(0, max).join('').trim();
}
export const cleanName = (v: unknown) => cleanText(v, 16) || 'Rider';

const colour = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
const part = (v: unknown): 0 | 1 | 2 => (v === 0 || v === 2 ? v : 1);
/** Fields an older client does not know get their defaults. */
export function cleanLook(v: unknown): RiderLook {
  const o = isObj(v) ? v : {};
  const accent = colour(o.accent, '#f2f2f0');
  return {
    name: cleanName(o.name),
    number: isInt(o.number, 0, 999) ? o.number : 1,
    primary: colour(o.primary, '#d8432b'),
    secondary: colour(o.secondary, '#1d1f24'),
    accent,
    bikeA: colour(o.bikeA, '#d8432b'),
    bikeB: colour(o.bikeB, '#1d1f24'),
    helmet: colour(o.helmet, '#f2f2f0'),
    rims: colour(o.rims, accent),
    tyres: part(o.tyres),
    suspension: part(o.suspension),
    frame: isInt(o.frame, 0, 3) ? (o.frame as FrameId) : 0,
    shell: isInt(o.shell, 0, 3) ? (o.shell as ShellId) : 0,
  };
}

export const isTrackId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,23}$/.test(v);

const QUALITY = ['perfect', 'good', 'sketchy', 'crash'] as const;
const CAUSE = ['tree', 'rock', 'landing', 'fight', 'water', 'trick', 'reset'] as const;
const MATERIAL = ['wood', 'rock', 'metal', 'bush'] as const;
const PICKUP = ['energy', 'rush', 'upgrade', 'mount', 'points'] as const;

/** A copy with only the known fields, or null. countdown and go are never sent: everybody derives them from the GO time. */
export function cleanEvent(v: unknown): GameEvent | null {
  if (!isObj(v) || !isInt(v.id, 0, MAX_RIDERS - 1)) return null;
  const id = v.id;
  const side = v.side;
  const other = (x: unknown) => isInt(x, -1, MAX_RIDERS - 1);
  switch (v.t) {
    case 'hop':
      return isNum(v.power, 0, 100) ? { t: 'hop', id, power: v.power } : null;
    case 'splash':
      return isNum(v.power, 0, 1000) ? { t: 'splash', id, power: v.power } : null;
    case 'takeoff':
      return isNum(v.speed, -80, 80) ? { t: 'takeoff', id, speed: v.speed } : null;
    case 'land':
      return isNum(v.impact, -200, 200) && oneOf(v.quality, QUALITY) && isNum(v.airTime, 0, 60) ? { t: 'land', id, impact: v.impact, quality: v.quality, airTime: v.airTime } : null;
    case 'trick': {
      const name = cleanText(v.name, 80);
      return name && isNum(v.points, 0, 100000) && isInt(v.combo, 0, 999) ? { t: 'trick', id, name, points: v.points, combo: v.combo } : null;
    }
    case 'trickFail':
      return { t: 'trickFail', id };
    case 'respawn':
      return { t: 'respawn', id };
    case 'crash':
      return isNum(v.impact, -200, 200) && oneOf(v.cause, CAUSE) && other(v.by) ? { t: 'crash', id, impact: v.impact, cause: v.cause, by: v.by as number } : null;
    case 'swing':
      return isInt(side, -1, 1) && isInt(v.weapon, 0, 4) ? { t: 'swing', id, side, weapon: v.weapon as Weapon } : null;
    case 'hit':
      return isInt(v.by, 0, MAX_RIDERS - 1) && v.by !== id && isInt(v.weapon, 0, 4) && isInt(side, -1, 1) && typeof v.down === 'boolean'
        ? { t: 'hit', id, by: v.by, weapon: v.weapon as Weapon, side, down: v.down }
        : null;
    case 'throw':
      return isInt(side, -1, 1) ? { t: 'throw', id, side } : null;
    case 'bump':
      return isInt(v.other, 0, MAX_RIDERS - 1) && isNum(v.impact, 0, 200) ? { t: 'bump', id, other: v.other, impact: v.impact } : null;
    case 'clip':
      return isNum(v.impact, 0, 200) && oneOf(v.material, MATERIAL) ? { t: 'clip', id, impact: v.impact, material: v.material } : null;
    case 'boost':
      return typeof v.on === 'boolean' ? { t: 'boost', id, on: v.on } : null;
    case 'pickup':
      return oneOf(v.kind, PICKUP) ? { t: 'pickup', id, kind: v.kind } : null;
    case 'smash':
      return isInt(v.n, 0, 255) ? { t: 'smash', id, n: v.n } : null;
    case 'checkpoint':
      return isInt(v.index, 0, 255) && isNum(v.time, 0, 3600) ? { t: 'checkpoint', id, index: v.index, time: v.time } : null;
    case 'finish':
      return isInt(v.place, 0, MAX_RIDERS) && isNum(v.time, 0, 3600) ? { t: 'finish', id, place: v.place, time: v.time } : null;
    default:
      return null;
  }
}

// ------------------------------------------------------------------ JSON messages
export interface RoomSettings {
  track: string;
  bots: number;
  difficulty: Difficulty;
  fighting: boolean;
  public: boolean;
}
export const DEFAULT_SETTINGS: RoomSettings = { track: 'blackpine', bots: 3, difficulty: 1, fighting: true, public: false };

export function cleanSettings(v: unknown): Partial<RoomSettings> {
  const o = isObj(v) ? v : {};
  const r: Partial<RoomSettings> = {};
  if (isTrackId(o.track)) r.track = o.track;
  if (isInt(o.bots, 0, MAX_RIDERS - 1)) r.bots = o.bots;
  if (isInt(o.difficulty, 0, 3)) r.difficulty = o.difficulty as Difficulty;
  if (typeof o.fighting === 'boolean') r.fighting = o.fighting;
  if (typeof o.public === 'boolean') r.public = o.public;
  return r;
}

/** Client to server, as text. `hello` must be the first message on a socket. */
export type ClientMsg =
  /** race: number of the race this page is still running after a dropped connection, -1 for a freshly loaded page */
  | { t: 'hello'; v: number; look: RiderLook; token: string | null; race: number; settings: Partial<RoomSettings> }
  | { t: 'ready'; on: boolean }
  | { t: 'cfg'; c: Partial<RoomSettings> }
  | { t: 'start' }
  /** len: length of the course in metres, floor: fastest believable time in ms, both from this client's build */
  | { t: 'loaded'; race: number; len: number; floor: number }
  /** c: the client's own clock, r: its last round trip in ms (0 = unknown) */
  | { t: 'ping'; c: number; r: number }
  | { t: 'bye' };

export function parseClientMsg(text: string): ClientMsg | null {
  if (text.length > MAX_TEXT) return null;
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(o)) return null;
  switch (o.t) {
    case 'hello':
      return {
        t: 'hello',
        v: isInt(o.v, 0, 1e6) ? o.v : 0,
        look: cleanLook(o.look),
        token: typeof o.token === 'string' && /^[a-f0-9]{32}$/.test(o.token) ? o.token : null,
        race: isInt(o.race, 0, 255) ? o.race : -1,
        settings: cleanSettings(o.settings),
      };
    case 'ready':
      return typeof o.on === 'boolean' ? { t: 'ready', on: o.on } : null;
    case 'cfg':
      return { t: 'cfg', c: cleanSettings(o.c) };
    case 'start':
      return { t: 'start' };
    case 'loaded':
      return isInt(o.race, 0, 255) ? { t: 'loaded', race: o.race, len: isNum(o.len, 1, 6500) ? o.len : 0, floor: isNum(o.floor, 0, 600000) ? o.floor : 0 } : null;
    case 'ping':
      return isNum(o.c, 0, 1e15) ? { t: 'ping', c: o.c, r: isNum(o.r, 0, 60000) ? Math.round(o.r) : 0 } : null;
    case 'bye':
      return { t: 'bye' };
    default:
      return null;
  }
}

export interface WirePlayer {
  slot: number;
  look: RiderLook;
  ready: boolean;
  ping: number;
  /** false while a dropped player's seat is being kept */
  here: boolean;
  /** taking part in the race that is on */
  racing: boolean;
}
export interface WireRoom {
  code: string;
  phase: 'lobby' | 'loading' | 'countdown' | 'racing' | 'results';
  /** bots already limited to what fits beside the humans */
  set: RoomSettings;
  host: number;
  players: WirePlayer[];
  /** ms until the race starts by itself, or null */
  autoStart: number | null;
}
export interface WireRider {
  kind: 'human' | 'bot';
  /** seat whose client simulates this rider at the moment, -1 = nobody */
  owner: number;
  /** seat of the person it belongs to, -1 for bots */
  player: number;
  look: RiderLook;
}
export interface WireRace {
  /** race number within the room, 0..255 */
  n: number;
  track: string;
  seed: number;
  difficulty: Difficulty;
  fighting: boolean;
  riders: WireRider[];
  /** server clock in ms, null until everybody has loaded */
  goAt: number | null;
}

/** Server to client, as text. */
export type ServerMsg =
  | { t: 'welcome'; seat: number; token: string; now: number; room: WireRoom; race: WireRace | null; back: boolean }
  | { t: 'error'; code: ErrorCode; msg: string }
  | { t: 'room'; room: WireRoom; note?: string }
  | { t: 'race'; race: WireRace }
  | { t: 'go'; n: number; at: number }
  /** who simulates whom now; `last` = packed last state of the riders the receiver has just been given (null: never moved) */
  | { t: 'own'; n: number; owners: number[]; last: Record<string, string | null> }
  | { t: 'ev'; n: number; at: number; e: GameEvent[] }
  | { t: 'results'; n: number; list: RaceResult[] }
  | { t: 'pong'; c: number; s: number }
  /** a claim was refused; for debugging and tests, the game needs no reaction */
  | { t: 'nak'; re: string; why: string };

export type ErrorCode = 'version' | 'noroom' | 'full' | 'kicked' | 'rate' | 'origin' | 'bad';

export function parseServerMsg(text: string): ServerMsg | null {
  try {
    const o = JSON.parse(text);
    return isObj(o) && typeof o.t === 'string' ? (o as ServerMsg) : null;
  } catch {
    return null;
  }
}

/** WebSocket close codes. Reconnecting makes sense after anything except these. */
export const Close = { BYE: 4000, REFUSED: 4001, FLOOD: 4029, TOO_BIG: 1009, REPLACED: 4002 } as const;

/** Answered by the runtime without waking the room. */
export const HEARTBEAT = 'hb';

// ------------------------------------------------------------------ best times
export interface BoardEntry {
  rank: number;
  name: string;
  /** ms */
  time: number;
  difficulty: Difficulty;
  mode: 'race' | 'trial';
  /** id for GET /api/ghost/:id, or null */
  ghost: string | null;
  at: number;
  me: boolean;
}
export interface BoardSubmit {
  /** random secret kept in this browser, 16-64 characters of [A-Za-z0-9_-]; one entry per player and track */
  player: string;
  name: string;
  /** on the plate; stands in for a name that cannot be shown */
  number?: number;
  time: number;
  difficulty: Difficulty;
  mode: 'race' | 'trial';
  /** fastest believable time in ms according to the build that made this run */
  floor: number;
  /** base64 of an already compressed recording */
  ghost?: string;
}
