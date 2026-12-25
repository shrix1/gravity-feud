import type { TrackDef } from '../trackdef.ts';
import { blackpine } from './blackpine.ts';
import { SPEEDS } from './speeds.ts';

export const TRACKS: TrackDef[] = [blackpine].map((t) => ({ ...t, speeds: SPEEDS[t.id] }));
export const trackById = (id: string): TrackDef => TRACKS.find((t) => t.id === id) ?? TRACKS[0];
