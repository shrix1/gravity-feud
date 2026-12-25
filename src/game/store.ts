/** Settings, profile and best times in the browser. Works without storage too. */
import { TRACKS } from '../../shared/tracks/index.ts';
import { defaultControls } from '../input/input.ts';
import type { Profile, Settings } from '../ui/api.ts';
import { DEFAULT_LOOKS } from './roster.ts';

const KEY = 'gravity-feud:1';
interface Saved {
  settings: Settings;
  profile: Profile;
  best: Record<string, number>;
  /** what player one has done how often, so that hints stop */
  learned: Record<string, number>;
  /** challenges done, and when (milliseconds since 1970) */
  done: Record<string, number>;
  /** the fastest ever between two gates, per course, seconds */
  sectors: Record<string, number[]>;
  /** pictures taken: the next one gets the next number */
  photos: number;
  /** steps below the usual quality, found out by measuring; only for the automatic setting */
  slower: number;
  id: string;
  /** which defaults this was saved under: whoever never touched a value gets the better one */
  version: number;
}
const VERSION = 2;
/** the computer has been told to keep still */
const CALM = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Nobody is asked for a name before the first race: friends who open the same link, and strangers on the public list, get different ones. */
const newcomer = () => {
  const number = 10 + Math.floor(Math.random() * 90);
  return { ...DEFAULT_LOOKS[0], name: `Rider ${number}`, number };
};
const fresh = (): Saved => ({
  settings: {
    graphics: { quality: 'auto', scale: 1, motionBlur: CALM ? 0 : 0.2, shake: CALM ? 0.2 : 1, fov: 63, units: 'kmh', showFps: false, drops: !CALM, camera: 'normal', hud: 'all', hudSize: 1 },
    audio: { master: 0.85, sfx: 1, music: 0.6, ambience: 0.8 },
    controls: defaultControls(),
    assist: 0.7,
    reducedMotion: CALM,
    ghost: 'mine',
    shareTimes: true,
  },
  profile: { look: newcomer(), others: DEFAULT_LOOKS.slice(1).map((l) => ({ ...l })), difficulty: 1, bots: 7, fighting: true, track: 'blackpine', light: 'day', cup: 'first', wins: 0, races: 0 },
  best: {},
  learned: {},
  done: {},
  sectors: {},
  photos: 0,
  slower: 0,
  version: VERSION,
  id: Array.from({ length: 20 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join(''),
});
/** keep only what still has the right shape, so an old save never breaks a new version */
function merge<T>(def: T, got: unknown): T {
  if (got === null || got === undefined) return def;
  if (Array.isArray(def)) return (Array.isArray(got) ? got : def) as T;
  if (typeof def === 'object' && def !== null) {
    const o: Record<string, unknown> = { ...(def as Record<string, unknown>) };
    if (typeof got !== 'object') return def;
    for (const k of Object.keys(o)) if (k in (got as object)) o[k] = merge(o[k], (got as Record<string, unknown>)[k]);
    if (Object.keys(o).length === 0) return got as T;
    return o as T;
  }
  return typeof got === typeof def ? (got as T) : def;
}
const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const numbers = (v: unknown): Record<string, number> => (isTable(v) ? Object.fromEntries(Object.entries(v).filter((q): q is [string, number] => isTime(q[1]))) : {});
const lists = (v: unknown): Record<string, number[]> => (isTable(v) ? Object.fromEntries(Object.entries(v).filter((q): q is [string, number[]] => Array.isArray(q[1]) && q[1].every(isTime))) : {});
export function loadSave(): Saved {
  const d = fresh();
  try {
    const t = localStorage.getItem(KEY);
    if (t) {
      const g = JSON.parse(t);
      const m = merge(d, g);
      m.best = typeof g.best === 'object' && g.best ? g.best : {};
      if (g.version !== VERSION) {
        const p = m.settings.graphics;
        if (p.motionBlur === 0.6) p.motionBlur = d.settings.graphics.motionBlur;
        if (p.fov === 68) p.fov = d.settings.graphics.fov;
        // less motion used to overrule the sliders; now it turns them
        if (m.settings.reducedMotion) Object.assign(p, { motionBlur: 0, shake: Math.min(p.shake, 0.2), drops: false });
        m.version = VERSION;
      }
      m.learned = typeof g.learned === 'object' && g.learned ? g.learned : {};
      m.done = numbers(g.done);
      m.sectors = lists(g.sectors);
      // a course that has been taken out or renamed since
      if (!TRACKS.some((t) => t.id === m.profile.track)) m.profile.track = d.profile.track;
      return m;
    }
  } catch {
    // private mode or damaged data: start fresh
  }
  return d;
}
export function writeSave(s: Saved) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // nothing to do: the game works without it
  }
}
