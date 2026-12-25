/** The seam between the game and its menus/HUD. The game implements GameApi; src/ui implements UiApi. */
import type { ControlSettings, InputManager } from '../input/input.ts';
import type { Daylight, DeviceId, Difficulty, GameEvent, LocalPlayer, RaceConfig, RaceResult, RiderLook, Weapon } from '../../shared/types.ts';

export interface TrackInfo {
  id: string;
  name: string;
  place: string;
  blurb: string;
  lengthM: number;
  dropM: number;
  /** seen from above, 0..1 in both directions, start at the top; for the course map */
  path: [number, number][];
  /** heights along the course, 0..1 */
  profile: number[];
  /** picture of the track, if there is one */
  image?: string;
  bestTime?: number;
  /** seconds to beat for gold, silver and bronze */
  medals?: [number, number, number];
  locked?: boolean;
}

export interface GraphicsSettings {
  /** auto = measured on this machine */
  quality: 'auto' | 'low' | 'medium' | 'high' | 'ultra';
  /** 0.5 … 1.5 */
  scale: number;
  motionBlur: number;
  shake: number;
  fov: number;
  units: 'kmh' | 'mph';
  showFps: boolean;
  /** water and mud on the glass after a creek, in the rain, behind somebody in the wet */
  drops: boolean;
  /** how far behind the rider the camera stays, in every view but the one from the helmet */
  camera: 'close' | 'normal' | 'far';
  /** all of them, only place, clock and speed, or nothing but the start signal */
  hud: 'all' | 'few' | 'none';
  /** 0.8 … 1.3 */
  hudSize: number;
}
export interface AudioSettings {
  master: number;
  sfx: number;
  music: number;
  ambience: number;
}
export interface Settings {
  graphics: GraphicsSettings;
  audio: AudioSettings;
  controls: ControlSettings;
  /** 0..1 help with landing and steering */
  assist: number;
  reducedMotion: boolean;
  /** time trials: ride against your own best run, the fastest one online, or alone */
  ghost: 'mine' | 'best' | 'off';
  /** put my best trial times, with my rider name, on the public board */
  shareTimes: boolean;
}
export interface Profile {
  look: RiderLook;
  /** looks of players 2-4 in split screen */
  others: RiderLook[];
  difficulty: Difficulty;
  bots: number;
  fighting: boolean;
  track: string;
  /** what sky to race under */
  light: Daylight;
  /** which cup was ridden last */
  cup: string;
  wins: number;
  races: number;
}

export interface NetPlayer {
  slot: number;
  name: string;
  look: RiderLook;
  host: boolean;
  ready: boolean;
  me: boolean;
  ping: number;
}
export interface RoomView {
  code: string;
  /** lobby: waiting; loading/countdown/racing: a race is on; results: just finished */
  phase: 'lobby' | 'loading' | 'countdown' | 'racing' | 'results';
  /** places of those who are in the race that is on */
  racing?: number[];
  public: boolean;
  track: string;
  bots: number;
  difficulty: Difficulty;
  fighting: boolean;
  players: NetPlayer[];
  amHost: boolean;
}
export interface NetApi {
  room: RoomView | null;
  /** all of these reject with an Error whose message can be shown to the player */
  create(opts: { public: boolean }): Promise<RoomView>;
  join(code: string): Promise<RoomView>;
  quickMatch(): Promise<RoomView>;
  leave(): void;
  setReady(on: boolean): void;
  /** host only */
  configure(c: Partial<Pick<RoomView, 'track' | 'bots' | 'difficulty' | 'fighting' | 'public'>>): void;
  start(): void;
  onChange(fn: (room: RoomView | null, note?: string) => void): () => void;
  /** link that opens the game straight into this room */
  shareUrl(): string;
}

/** Three mountains in a row, points for every place: 15 12 10 8 6 4 2 1. */
export interface CupRow {
  /** the rider's number in the race, the same in every round */
  id: number;
  name: string;
  colour: string;
  /** a player on this machine */
  me: boolean;
  human: boolean;
  points: number;
  /** points from the race just finished; 0 before the first */
  gained: number;
}
export interface CupState {
  /** 1-based number of the race being ridden, or just finished */
  round: number;
  rounds: number;
  /** track ids in riding order */
  tracks: string[];
  /** best first; already includes the race just finished when results() is called */
  table: CupRow[];
  /** the last race is done and the table is final */
  over: boolean;
}
/** One line of the public best times. */
export interface BoardRow {
  rank: number;
  name: string;
  /** seconds */
  time: number;
  me: boolean;
}

export type PhotoLook = 'plain' | 'film' | 'warm' | 'cold' | 'mono';
export interface PhotoSettings {
  /** 12 … 120 mm */
  lens: number;
  /** degrees */
  tilt: number;
  /** 0 = everything is sharp … 1 only whoever is in the middle */
  focus: number;
  /** stops brighter or darker */
  light: number;
  look: PhotoLook;
  /** the name of the game in a corner */
  sign: boolean;
}
export interface PhotoApi {
  /** does anything stand still that could be photographed? An online race goes on for the others, so not there */
  readonly can: boolean;
  /** stop the world and hand over the camera; `by`: whose rider it is about in split screen */
  open(by?: DeviceId): void;
  close(): void;
  /** live: the next picture is made with what stands here */
  readonly set: PhotoSettings;
  /** round the rider and up over him, in window heights */
  turn(x: number, y: number): void;
  /** a factor: 0.9 = a tenth closer */
  closer(k: number): void;
  /** the camera and everything else as at the beginning */
  again(): void;
  /** Makes a file twice the size of the window and returns its name. Rejects with an Error that can be shown. */
  save(): Promise<string>;
}

/** The page after a race: one line per rider, and more about the riders on this machine. */
export interface ReportLine {
  name: string;
  colour: string;
  me: boolean;
  /** at every post along the course, the last one at the line */
  place: number[];
}
export interface ReportRider {
  name: string;
  colour: string;
  /** m/s */
  topSpeed: number;
  flight: { secs: number; metres: number } | null;
  trick: { name: string; points: number } | null;
  given: number;
  taken: number;
  downs: number;
  falls: number;
  /** 0..1 along the course, and where on the chart */
  marks: { kind: 'fall' | 'down'; at: number }[];
  /** m/s at every post */
  speeds: number[];
  /** seconds between the gates; `best`: the fastest ever before this race, if it is known */
  sectors: { time: number; best: number | null }[];
}
export interface RaceReport {
  /** 0..1 along the course */
  gates: number[];
  lines: ReportLine[];
  riders: ReportRider[];
  /** challenges done in this race, as sentences */
  done: string[];
}

export interface GameApi {
  readonly photo: PhotoApi;
  /** the race just finished in every detail; null when there is nothing to tell */
  readonly report: RaceReport | null;
  /** challenges done so far, and when (milliseconds since 1970) */
  readonly challenges: Readonly<Record<string, number>>;
  /** set while a cup is running, from startCup() until the menu is shown again */
  cup: CupState | null;
  /** cfg.track is ignored, everything else counts for all races */
  startCup(cfg: RaceConfig): Promise<void>;
  /** from the results page of a cup race that was not the last */
  nextCupRace(): Promise<void>;
  /** public best times, fastest first, 20 at most; null when the server cannot be reached. Waits for a time just ridden to be sent. */
  board(track: string): Promise<BoardRow[] | null>;
  tracks: TrackInfo[];
  settings: Settings;
  profile: Profile;
  input: InputManager;
  net: NetApi;
  /** persist after changing the live objects above; also applies graphics and audio changes at once */
  save(): void;
  /** does this quality have motion blur at all? */
  readonly blurs: boolean;
  startRace(cfg: RaceConfig): Promise<void>;
  /** after a race: is there a recording, show it full screen (or back behind the results), next camera or rider */
  readonly canWatch: boolean;
  watch(on: boolean): void;
  watchNext(what: 'camera' | 'rider'): void;
  watching(): { name: string; time: number; slow: boolean };
  resume(): void;
  restart(): void;
  quitToMenu(): void;
  /** show this look on the 3D rider behind the menu; null = normal attract camera */
  preview(look: RiderLook | null, bike?: boolean): void;
  sound(name: 'move' | 'ok' | 'back' | 'error' | 'start' | 'tick'): void;
}

/** One player's instruments, handed over every frame. Do not keep references. */
export interface HudFrame {
  place: number;
  total: number;
  /** m/s */
  speed: number;
  boost: number;
  boosting: boolean;
  weapon: Weapon;
  ammo: number;
  /** 0..1, low = about to be knocked off */
  balance: number;
  time: number;
  progress: number;
  /** everyone, for the course bar; me = this viewport's rider */
  riders: { p: number; colour: string; me: boolean; name: string; human: boolean }[];
  airTime: number;
  /** 0..1 how deep in somebody's slipstream */
  lee: number;
  /** seconds on the rear wheel, 0 = not */
  manual: number;
  /** links in the chain of tricks and good riding, and how much of the time for the next one is left, 0..1 */
  chain: number;
  chainLeft: number;
  score: number;
  down: boolean;
  /** seconds until back on the bike */
  downLeft: number;
  /** thrown-bottle target in 0..1 viewport coordinates, or null */
  target: { x: number; y: number; locked: boolean } | null;
  wrongWay: boolean;
  finished: boolean;
  /** seconds against the ghost at this point of the course, negative = ahead; null = no ghost */
  delta: number | null;
  fps?: number;
}

export interface UiApi {
  /** the title screen, after loading */
  title(): void;
  menu(): void;
  loading(progress: number, label: string): void;
  /** begin showing HUDs for these players; rects are fractions of the window */
  race(players: LocalPlayer[], rects: { x: number; y: number; w: number; h: number }[], cfg: RaceConfig): void;
  hud(viewport: number, f: HudFrame): void;
  /** race events; viewport = -1 for everybody, otherwise the player it concerns; byMe = this player caused it */
  event(viewport: number, e: GameEvent, byMe: boolean, otherName?: string): void;
  /** player one has just done one of the challenges */
  achieved(viewport: number, text: string): void;
  /** the title over the film before a race; null takes it away and brings the instruments */
  opening(o: { name: string; place: string; light: Daylight; lengthM: number; dropM: number; biome: string } | null): void;
  /** a short hint for a new rider, or null; {hop}, {steer}, {trick} and the like stand for this player's buttons */
  hint(viewport: number, text: string | null): void;
  /** two things are moving on the instruments already: a hint has to wait */
  busy(viewport: number): boolean;
  pause(on: boolean, by?: DeviceId): void;
  results(r: RaceResult[], cfg: RaceConfig, best: { time: number; isNew: boolean; /** the best time here before this race */ before?: number } | null): void;
  /** network trouble, controller unplugged, ... */
  notice(text: string, kind?: 'info' | 'warn'): void;
  /** called every frame with menu presses while any menu is open; returns true when the UI is in charge of input */
  update(dt: number): boolean;
}
export type CreateUi = (root: HTMLElement, game: GameApi) => UiApi;
