import type { TrackDef } from '../trackdef.ts';
import { blackpine } from './blackpine.ts';
import { bonespur } from './bonespur.ts';
import { highline } from './highline.ts';
import { millrace } from './millrace.ts';
import { rustback } from './rustback.ts';
import { SPEEDS } from './speeds.ts';
import { whiteout } from './whiteout.ts';

export const TRACKS: TrackDef[] = [blackpine, rustback, highline, millrace, bonespur, whiteout].map((t) => ({ ...t, speeds: SPEEDS[t.id] }));
export const trackById = (id: string): TrackDef => TRACKS.find((t) => t.id === id) ?? TRACKS[0];
