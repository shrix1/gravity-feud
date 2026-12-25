# Audio contract

`src/audio/audio.ts` exports:

```ts
import type { BikeState, GameEvent } from '../../shared/types.ts';

export interface Ear { x: number; y: number; z: number; yaw: number; /** rider index this ear belongs to, -1 for a free camera */ rider: number }
export interface Surroundings { /** 0 open sky .. 1 deep forest */ canopy: number; /** 0..1 loudness of running water */ water: number; /** 0..1 */ crowd: number; /** 0..1 height on the mountain */ altitude: number; biome: 'evergreen' | 'canyon' | 'highline' }

export class GameAudio {
  /** call from the first click / key / pad press; safe to call again */
  unlock(): Promise<void>;
  /** fetch and decode samples in the background; the game must work (synth only) before this finishes */
  preload(base: string, onProgress?: (p: number) => void): Promise<void>;
  setVolumes(v: { master: number; sfx: number; music: number; ambience: number }): void;
  startRace(riders: number, biome: Surroundings['biome']): void;
  stopRace(): void;
  /** every rendered frame. riders[i] is live state of rider i (local and remote alike) */
  update(dt: number, riders: BikeState[], ears: Ear[], env: Surroundings): void;
  /** what just happened (see GameEvent). `ears` decides loudness and direction */
  event(e: GameEvent, riders: BikeState[], ears: Ear[]): void;
  ui(name: 'move' | 'ok' | 'back' | 'error' | 'start' | 'tick'): void;
  music(track: 'menu' | 'race' | 'results' | 'off', intensity?: number): void;
  /** duck and low-pass everything while paused */
  pause(on: boolean): void;
}
```

Everything must be silent and harmless when Web Audio is unavailable or still locked.
