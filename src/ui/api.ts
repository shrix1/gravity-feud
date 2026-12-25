/** The seam between the game and its menus/HUD. The game implements GameApi; src/ui implements UiApi. */
import type { ControlSettings, InputManager } from '../input/input.ts';
import type { DeviceId, Difficulty, GameEvent, LocalPlayer, RaceConfig, RaceResult, RiderLook, Weapon } from '../../shared/types.ts';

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
}
export interface Profile {
  look: RiderLook;
  /** looks of players 2-4 in split screen */
  others: RiderLook[];
  difficulty: Difficulty;
  bots: number;
  fighting: boolean;
  track: string;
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

export interface GameApi {
  tracks: TrackInfo[];
  settings: Settings;
  profile: Profile;
  input: InputManager;
  net: NetApi;
  /** persist after changing the live objects above; also applies graphics and audio changes at once */
  save(): void;
  startRace(cfg: RaceConfig): Promise<void>;
  resume(): void;
  restart(): void;
  quitToMenu(): void;
  /** show this look on the 3D rider behind the menu; null = normal attract camera */
  preview(look: RiderLook | null): void;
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
  score: number;
  down: boolean;
  /** seconds until back on the bike */
  downLeft: number;
  /** thrown-bottle target in 0..1 viewport coordinates, or null */
  target: { x: number; y: number; locked: boolean } | null;
  wrongWay: boolean;
  finished: boolean;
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
  pause(on: boolean, by?: DeviceId): void;
  results(r: RaceResult[], cfg: RaceConfig, best: { time: number; isNew: boolean } | null): void;
  /** network trouble, controller unplugged, ... */
  notice(text: string, kind?: 'info' | 'warn'): void;
  /** called every frame with menu presses while any menu is open; returns true when the UI is in charge of input */
  update(dt: number): boolean;
}
export type CreateUi = (root: HTMLElement, game: GameApi) => UiApi;
