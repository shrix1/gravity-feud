/**
 * Shared vocabulary of the whole game: physics, AI, view, audio, UI, client network code and the server all import this.
 * Units: metres, seconds, radians. World: +Y up, the mountain falls towards +Z. Model space: forward +Z, left +X.
 */

/** What the tyres are touching. The numbers travel over the network and index tables: append only. */
export const Surf = {
  DIRT: 0,
  LOAM: 1,
  GRASS: 2,
  ROCK: 3,
  GRAVEL: 4,
  MUD: 5,
  WOOD: 6,
  ROAD: 7,
  WATER: 8,
  SAND: 9,
  SNOW: 10,
} as const;
export type Surf = (typeof Surf)[keyof typeof Surf];
export const SURF_COUNT = 11;

/** Midday sun, an hour before sunset, the kind of storm the mountain is known for, or a clear night with a moon and lamps on every rider. */
export type Daylight = 'day' | 'evening' | 'storm' | 'night';
/** Online everybody sees the same sky without a word being said: it follows from the number the race is dealt with. */
export const skyOf = (seed: number): Daylight => (['day', 'evening', 'night', 'storm'] as const)[Math.abs(Math.floor(seed)) % 4];
/** The sky over each round of a cup: bad weather comes up in the middle, and the final is ridden at night. */
export const cupSky = (round: number, rounds: number): Daylight => (round === rounds && rounds > 1 ? 'night' : round % 3 === 2 ? 'storm' : round === 4 ? 'evening' : 'day');

/** One physics step's worth of rider intent, whatever produced it (keyboard, pad, AI, replay). */
export interface BikeInput {
  /** -1 left … +1 right */
  steer: number;
  /** -1 weight back, nose up … +1 weight forward, nose down */
  lean: number;
  /** 0..1 pedalling */
  throttle: number;
  /** 0..1 both brakes */
  brake: number;
  /** 0..1 rear brake flick: breaks the rear tyre loose to slide the bike round */
  drift: number;
  /** hold to load the suspension, release to jump */
  hop: boolean;
  boost: boolean;
  attackL: boolean;
  attackR: boolean;
  /** trick being held (see Trick), 0 = none */
  trick: number;
  /** ask for a respawn */
  reset: boolean;
}

export function emptyInput(): BikeInput {
  return {
    steer: 0,
    lean: 0,
    throttle: 0,
    brake: 0,
    drift: 0,
    hop: false,
    boost: false,
    attackL: false,
    attackR: false,
    trick: 0,
    reset: false,
  };
}

/** Pose tricks (held in the air) and rotation tricks (earned by turning the bike). Append only. */
export const Trick = {
  NONE: 0,
  NO_HANDER: 1,
  ONE_HANDER: 2,
  NO_FOOTER: 3,
  CAN_CAN: 4,
  NAC_NAC: 5,
  SUPERMAN: 6,
  TABLETOP: 7,
  X_UP: 8,
  BARSPIN: 9,
  TAILWHIP: 10,
  BACKFLIP: 20,
  FRONTFLIP: 21,
  SPIN_180: 22,
  SPIN_360: 23,
  SPIN_540: 24,
  SPIN_720: 25,
} as const;
export type Trick = (typeof Trick)[keyof typeof Trick];

/** The attack ladder. Hits, landed tricks and risky lines climb it; crashing drops one step. Append only. */
export const Weapon = { FIST: 0, KICK: 1, SHOVE: 2, STICK: 3, BOTTLE: 4 } as const;
export type Weapon = (typeof Weapon)[keyof typeof Weapon];

export const RiderMode = { RIDE: 0, AIR: 1, CRASH: 2, RESPAWN: 3, FINISHED: 4, WAIT: 5 } as const;
export type RiderMode = (typeof RiderMode)[keyof typeof RiderMode];

/**
 * Everything about one rider at one instant. Written only by shared/bike.ts for simulated riders, or by the network layer
 * for remote riders. Plain numbers so that it can be copied, sent, recorded and interpolated cheaply.
 */
export interface BikeState {
  id: number;
  mode: RiderMode;

  /** World position of the model origin: ground level, midway between the axles, suspension extended. */
  x: number;
  y: number;
  z: number;
  /** Bike frame orientation, model to world, lean included. */
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  /** Heading; forward = (sin yaw, 0, cos yaw). Increasing yaw turns LEFT. */
  yaw: number;
  /** Nose up is positive. */
  pitch: number;
  /** Leaning to the rider's right is positive. */
  roll: number;
  yawRate: number;
  pitchRate: number;
  rollRate: number;

  /** Handlebar angle about the steering axis, positive = left. */
  steer: number;
  /** Suspension compression, 0 extended … 1 bottomed out. */
  compF: number;
  compR: number;
  /** Wheel and crank angles about local +X, rolling and pedalling forward = increasing. */
  wheelF: number;
  wheelR: number;
  crank: number;
  /** 0..1 how hard the rider is pedalling right now */
  pedal: number;
  onF: boolean;
  onR: boolean;
  /** Horizontal speed along the heading, m/s, and full speed. */
  speed: number;
  /** 0..1 how much the tyres are sliding */
  slip: number;
  surface: Surf;
  /** 0..1 braking effort, for sound and body language */
  braking: number;

  /** Rider body language, -1..1: weight shift sideways (+ right), fore-aft (+ forward), and crouch 0..1. */
  bodyX: number;
  bodyZ: number;
  crouch: number;

  /** 0..1 how much of the wind somebody in front keeps off */
  lee: number;
  /** Seconds on the rear wheel so far, 0 = both are down */
  manual: number;

  airTime: number;
  /** Highest vertical drop of the current jump, for scoring and sound. */
  airDrop: number;
  trick: number;
  /** 0..1 how far the current pose trick is blended in */
  trickT: number;
  /** accumulated air rotation, radians: nose-up positive, left positive */
  flipAcc: number;
  spinAcc: number;

  /** 0..1 */
  boost: number;
  boosting: boolean;
  weapon: Weapon;
  /** Bottles left; every other weapon never runs out */
  ammo: number;
  /** -1 left, +1 right, 0 none */
  attackSide: number;
  /** Seconds since the attack started, < 0 when idle */
  attackT: number;
  /** 1 = steady, 0 = about to fall; hits, clips and bad landings take it down, time brings it back */
  balance: number;
  /** Seconds since the current crash began, and its style seed for the ragdoll */
  crashT: number;
  crashSeed: number;

  /** Distance along the race line, metres; the only thing race order is based on. */
  progress: number;
  /** Signed distance from the centre of the current trail (+ left). */
  lateral: number;
  /** Which line of the track the rider is on (0 = main). */
  line: number;
  checkpoint: number;
  finishTime: number;
  score: number;
}

export function newBikeState(id: number): BikeState {
  return {
    id,
    mode: RiderMode.WAIT,
    x: 0, y: 0, z: 0,
    qx: 0, qy: 0, qz: 0, qw: 1,
    vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: 0, roll: 0,
    yawRate: 0, pitchRate: 0, rollRate: 0,
    steer: 0, compF: 0.25, compR: 0.25,
    wheelF: 0, wheelR: 0, crank: 0, pedal: 0,
    onF: true, onR: true,
    speed: 0, slip: 0, surface: Surf.DIRT, braking: 0,
    bodyX: 0, bodyZ: 0, crouch: 0,
    lee: 0, manual: 0,
    airTime: 0, airDrop: 0, trick: 0, trickT: 0, flipAcc: 0, spinAcc: 0,
    boost: 0.35, boosting: false,
    weapon: Weapon.FIST, ammo: 0, attackSide: 0, attackT: -1,
    balance: 1, crashT: 0, crashSeed: 0,
    progress: 0, lateral: 0, line: 0, checkpoint: 0, finishTime: 0, score: 0,
  };
}

/** Things that happen, for sound, particles, HUD, rumble and scoring. `id` is always the rider it happened to. */
export type GameEvent =
  | { t: 'countdown'; n: number }
  | { t: 'go' }
  | { t: 'hop'; id: number; power: number }
  | { t: 'takeoff'; id: number; speed: number }
  | { t: 'land'; id: number; impact: number; quality: LandQuality; airTime: number }
  | { t: 'trick'; id: number; name: string; points: number; combo: number }
  | { t: 'trickFail'; id: number }
  /** good riding that pays: `combo` counts on from the tricks; `side` -1 left, +1 right (of a close call), `time` seconds (of a manual) */
  | { t: 'flow'; id: number; kind: FlowKind; points: number; combo: number; side: number; time: number }
  | { t: 'crash'; id: number; impact: number; cause: CrashCause; by: number }
  | { t: 'respawn'; id: number }
  | { t: 'swing'; id: number; side: number; weapon: Weapon }
  | { t: 'hit'; id: number; by: number; weapon: Weapon; side: number; down: boolean }
  | { t: 'throw'; id: number; side: number }
  | { t: 'bump'; id: number; other: number; impact: number }
  | { t: 'clip'; id: number; impact: number; material: 'wood' | 'rock' | 'metal' | 'bush' }
  | { t: 'boost'; id: number; on: boolean }
  | { t: 'pickup'; id: number; kind: PickupKind }
  | { t: 'checkpoint'; id: number; index: number; time: number }
  | { t: 'finish'; id: number; place: number; time: number }
  | { t: 'splash'; id: number; power: number }
  /** rode through something breakable; `n` is its number in World.hazards */
  | { t: 'smash'; id: number; n: number };

/** sling: past somebody out of his slipstream. berm: a banked corner taken well. manual: on the rear wheel. close: a tree or a rock missed by a hand. */
export type FlowKind = 'sling' | 'berm' | 'manual' | 'close';
export type LandQuality = 'perfect' | 'good' | 'sketchy' | 'crash';
export type CrashCause = 'tree' | 'rock' | 'landing' | 'fight' | 'water' | 'trick' | 'reset';
/** energy: full sprint meter. rush: instant launch. upgrade: one step up the attack ladder. mount: next crash is instant. points: score. */
export type PickupKind = 'energy' | 'rush' | 'upgrade' | 'mount' | 'points';

/** How a rider and bike are painted. Colours are CSS hex strings. */
export interface RiderLook {
  name: string;
  number: number;
  primary: string;
  secondary: string;
  accent: string;
  bikeA: string;
  bikeB: string;
  helmet: string;
  /** wheels and small parts */
  rims: string;
  tyres: TyreId;
  suspension: SuspensionId;
  /** bare metal instead of paint on the frame, earned with medals; looks only */
  frame?: FrameId;
  /** finish of the helmet, earned with challenges; looks only */
  shell?: ShellId;
}
/** 0 paint, 1 racing stripe, 2 carbon, 3 chrome */
export type ShellId = 0 | 1 | 2 | 3;
/** 0 paint, 1 bronze, 2 silver, 3 gold */
export type FrameId = 0 | 1 | 2 | 3;
/** 0 mud spikes: bite in soft ground, roll slower. 1 all-round. 2 semi-slick: fast, nervous on loose ground. */
export type TyreId = 0 | 1 | 2;
/** 0 plush: forgives hard landings, hops less. 1 balanced. 2 firm: pops off lips, punishes flat landings. */
export type SuspensionId = 0 | 1 | 2;
export const TYRES = [
  { name: 'Mud spikes', note: 'Bite in loam, mud and grass. Slower on hardpack.' },
  { name: 'All-round', note: 'Good everywhere, best nowhere.' },
  { name: 'Semi-slick', note: 'Fast. Nervous on anything loose.' },
] as const;
export const SUSPENSION = [
  { name: 'Plush', note: 'Soaks up ugly landings. Hops less.' },
  { name: 'Balanced', note: 'The shop setting.' },
  { name: 'Firm', note: 'Pops off every lip. Flat landings hurt.' },
] as const;

export type Difficulty = 0 | 1 | 2 | 3;
export type GameMode = 'race' | 'trial' | 'free';

/** What the UI asks the game to run. */
export interface RaceConfig {
  mode: GameMode;
  track: string;
  /** Local humans, 1 to 4. Order = viewport order. */
  players: LocalPlayer[];
  /** Computer riders added on top of the humans. Total riders never exceed MAX_RIDERS. */
  bots: number;
  difficulty: Difficulty;
  fighting: boolean;
  /** midday when left out; only changes what it looks and sounds like */
  light?: Daylight;
  /** cup only: the courses in riding order; all of them when left out */
  legs?: string[];
  /** Set when the race is run inside an online room. */
  online?: { room: string; slot: number; host: boolean };
}

export interface LocalPlayer {
  device: DeviceId;
  look: RiderLook;
}

/** 'kb1' = WASD side, 'kb2' = arrow side, 'pad:0'..'pad:3' = gamepad index */
export type DeviceId = 'kb1' | 'kb2' | `pad:${number}`;

export const MAX_RIDERS = 8;

export interface RaceResult {
  id: number;
  name: string;
  human: boolean;
  /** 0 = did not finish */
  time: number;
  place: number;
  score: number;
  bestTrick: string;
  knockdowns: number;
  crashes: number;
  topSpeed: number;
  biggestAir: number;
}
