/** What every screen gets handed. */
import type { DeviceId, RaceConfig, RiderLook } from '../../shared/types.ts';
import type { GameApi, TrackInfo } from './api.ts';
import type { Shell } from './core.ts';

export interface JoinSlot {
  device: DeviceId;
  look: RiderLook;
  row: 0 | 1;
  ready: boolean;
  /** 0..1 how long "back" has been held */
  hold: number;
}
export type SetupMode = 'race' | 'split' | 'trial' | 'cup';

export interface Ctx {
  s: Shell;
  game: GameApi;
  /** split-screen players, kept between visits */
  slots: (JoinSlot | null)[];
  /** persist soon; many small changes become one write */
  save(): void;
  track(): TrackInfo;
  start(cfg: RaceConfig): void;
  startCup(cfg: RaceConfig): void;
  /** the cup is ridden by the split-screen players, not by one */
  cupSplit: boolean;
  /** leave the race (if any) and show these screens */
  leaveRace(to: 'menu' | 'setup' | 'room'): void;
  mode: SetupMode;
}
