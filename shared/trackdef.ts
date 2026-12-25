/** How a mountain is described by its designer. Pure data: `shared/world.ts` turns it into terrain, lines and colliders. */
import type { HazardModel } from './hazards.ts';
import type { PickupKind, Surf } from './types.ts';

export type ZoneId = 'meadow' | 'forest' | 'oldgrowth' | 'burn' | 'cliff' | 'ravine' | 'arena' | 'canyon' | 'ridge' | 'scree' | 'village' | 'orchard';

/** One piece of trail, drawn like a turtle: go straight, or turn with a radius. */
export interface Seg {
  /** straight length in metres */
  len?: number;
  /** turn angle in degrees, + left / - right, with radius r */
  turn?: number;
  r?: number;
  /** downhill grade in percent (negative climbs) */
  g: number;
  /** trail width in metres */
  w: number;
  zone?: ZoneId;
  surf?: Surf;
  /** extra banking multiplier for turns, default 1; 0 = flat corner */
  berm?: number;
  /** natural half-pipe depth in metres */
  gully?: number;
  /** what happens beyond the trail edge: metres of rise (+, a wall) or fall (-, a cliff) on the left and right */
  edge?: { l?: number; r?: number };
  /** 0..1 how much chatter the surface has */
  rough?: number;
  /** features placed at a distance from the start of this piece */
  f?: Feature[];
  name?: string;
}

export type FeatureSide = 'all' | 'l' | 'r' | 'c';

export type Feature =
  /** Take-off, flat top, landing. `v` is the speed (m/s) it is built for; the landing is placed where that speed comes down. */
  | { k: 'table'; at: number; h: number; up: number; v: number; side?: FeatureSide; lip?: number }
  /** Same, but with a hole between take-off and landing. */
  | { k: 'gap'; at: number; h: number; up: number; v: number; depth: number; side?: FeatureSide; lip?: number }
  /** Ledge: the whole rest of the trail is lower by h. */
  | { k: 'drop'; at: number; h: number; side?: FeatureSide; run?: number }
  /** Kicker straight onto falling ground (step-down): only a take-off. */
  | { k: 'kick'; at: number; h: number; up: number; side?: FeatureSide; lip?: number }
  | { k: 'rollers'; at: number; n: number; gap: number; h: number }
  /** Ridable half-buried stones and roots */
  | { k: 'rocks'; at: number; len: number; n: number; size: number }
  | { k: 'roots'; at: number; len: number; n: number }
  /** A fallen trunk to hop, across the trail. `gapSide` leaves room to ride around it. */
  | { k: 'log'; at: number; r: number; gapSide?: 'l' | 'r' }
  /** Wooden deck following the trail, `rise` above the ground */
  | { k: 'deck'; at: number; len: number; rise: number; w: number; off?: number; rails?: boolean; ramp?: number; /** ends in mid-air like a roof edge */ open?: boolean }
  /** Stream across the trail */
  | { k: 'creek'; at: number; w: number; depth: number }
  | { k: 'pickup'; at: number; kind: PickupKind; off?: number }
  | { k: 'arch'; at: number; label: 'start' | 'finish' | 'check' }
  /** Something heavy that rolls over the course again and again: across it, or down it for `len` metres */
  | { k: 'roller'; at: number; model: HazardModel; r: number; speed: number; period: number; phase?: number; way: 'cross' | 'down'; len?: number; side?: 1 | -1; off?: number }
  /** A log on ropes swinging across the trail */
  | { k: 'swing'; at: number; period: number; phase?: number; wide: number }
  /** Wind across the trail for `len` metres, in gusts */
  | { k: 'gust'; at: number; len: number; force: number; period: number; phase?: number; side: 1 | -1 }
  /** Crates, barrels or tyres to ride through or round */
  | { k: 'smash'; at: number; model: 'crate' | 'barrel' | 'tyre'; n: number; off: number }
  /** Something solid in the way */
  | { k: 'block'; at: number; id: string; off: number; yaw?: number; r: number; h: number; len?: number }
  /** A deep cleft across the whole mountainside; put a `gap` jump over it */
  | { k: 'chasm'; at: number; w: number; depth: number }
  | { k: 'prop'; at: number; id: string; off: number; yaw?: number; scale?: number };

/** A second way down between two points of the main line. */
export interface AltLine {
  name: string;
  /** where it leaves and joins the main line again: metres, or 'segment name+metres' */
  from: number | string;
  to: number | string;
  /** sideways control points: t = 0..1 of the way, off = metres left(+)/right(-) of the straight chord from fork to merge */
  pts: { t: number; off: number }[];
  w: number;
  zone?: ZoneId;
  rough?: number;
  surf?: Surf;
  gully?: number;
  f?: Feature[];
  /** how the computer riders feel about it: 0 never … 1 always */
  appeal: number;
}

export type PlaceKind = 'logs' | 'timber' | 'shed' | 'cabin' | 'lookout' | 'spar' | 'mill' | 'headframe' | 'tank' | 'windpump' | 'front' | 'camp' | 'hut' | 'hay' | 'barrier' | 'station' | 'chalet' | 'chapel';

/** A landmark: something people have built beside the trail. Never on it, never in a landing (tests/shared/places.test.ts). */
export interface Place {
  k: PlaceKind;
  /** metres, or 'segment name+metres' */
  at: number | string;
  /** left (1) or right (-1) of the trail */
  side: 1 | -1;
  /** metres between the edge of the trail and its nearest corner */
  room: number;
  /** degrees: 0 faces the trail, 90 faces the riders who come down */
  turn?: number;
  /** what is written on it */
  sign?: string;
}
/** A corner full of people. */
export interface Crowd {
  at: number | string;
  len: number;
  side: 1 | -1;
  n: number;
  /** metres from the edge of the trail to the first row */
  room?: number;
  /** a scaffold with rows of planks to stand on */
  stand?: boolean;
}

export interface TrackDef {
  id: string;
  name: string;
  place: string;
  blurb: string;
  seed: number;
  biome: 'evergreen' | 'canyon' | 'highline';
  segs: Seg[];
  alts: AltLine[];
  places?: Place[];
  crowds?: Crowd[];
  /** height of the finish area, metres above the valley floor */
  baseHeight: number;
  /** how the ground falls away left and right of the trail, metres per metre once `spurHalf` away */
  spurHalf: number;
  spurFall: number;
  /** size of off-trail bumps */
  wild: number;
  sun: { azimuth: number; elevation: number };
  /** speeds good riders really reach, m/s every 10 m, per line; written by tools/bake-speeds.ts and used to place landings */
  speeds?: Record<number, number[]>;
}
