/** The regulars: names and kits of the computer riders. All invented. */
import type { RiderLook, ShellId } from '../../shared/types.ts';

// every field a look can have is named here: what is missing gets lost when a save is read back (merge() in store.ts)
const R = (name: string, number: number, primary: string, secondary: string, accent: string, bikeA: string, bikeB: string, helmet: string, shell: ShellId = 0): RiderLook => ({ name, number, primary, secondary, accent, bikeA, bikeB, helmet, rims: accent, tyres: 1, suspension: 1, frame: 0, shell });
export const ROSTER: RiderLook[] = [
  R('Mako Reyes', 17, '#0f5fd6', '#0a1530', '#ffd21a', '#ffd21a', '#111418', '#0f5fd6', 1),
  R('Juno Falk', 8, '#f2f0ea', '#e8431a', '#151515', '#e8431a', '#f2f0ea', '#f2f0ea'),
  R('Dex Okoro', 71, '#1b7f3f', '#0c2414', '#d7ff3a', '#d7ff3a', '#1b3a24', '#d7ff3a'),
  R('Ilse Brandt', 23, '#c2185b', '#23101a', '#ffffff', '#1a1a1e', '#c2185b', '#ffffff'),
  R('Rook Halloran', 44, '#26262b', '#b11226', '#d8d4c8', '#b11226', '#1a1a1c', '#26262b', 2),
  R('Tamsin Vale', 5, '#12a3a8', '#083236', '#ff7a2f', '#ff7a2f', '#083236', '#12a3a8'),
  R('Pike Moreau', 90, '#f39a12', '#2a1b06', '#ffffff', '#ffffff', '#f39a12', '#f39a12'),
  R('Nia Castellan', 32, '#6d3bd1', '#170c30', '#7bffce', '#7bffce', '#170c30', '#6d3bd1', 3),
  R('Oskar Lindqvist', 11, '#8fa3b0', '#1c2a33', '#ff3b30', '#2c4654', '#ff3b30', '#dfe7ec'),
  R('Sable Quint', 66, '#101010', '#3a3a3a', '#ff4fa0', '#ff4fa0', '#101010', '#101010'),
];
export const DEFAULT_LOOKS: RiderLook[] = [
  R('Rider 1', 7, '#e8431a', '#17181b', '#f1eee6', '#e8431a', '#17181b', '#f1eee6'),
  R('Rider 2', 21, '#1f6fe0', '#0d1a33', '#ffd21a', '#1f6fe0', '#f1eee6', '#ffd21a'),
  R('Rider 3', 33, '#d7ff3a', '#1b2410', '#141414', '#1c1c1f', '#d7ff3a', '#d7ff3a'),
  R('Rider 4', 48, '#f1eee6', '#b11226', '#141414', '#b11226', '#f1eee6', '#b11226'),
];
