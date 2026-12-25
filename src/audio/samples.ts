// Written by tools/audio/build_assets.py. Do not edit.

/** Changes when any file changes: used as a cache buster. */
export const VERSION = 'c24f75f0';

/** Marker chirp at the start of sfx.m4a: sample where it begins, and its length. All sprite numbers are 48 kHz samples. */
export const MARK = { at: 2400, len: 480, f0: 600, f1: 5000 };

/** One-shot takes: [offset, length] */
export const TAKES: Record<string, [number, number][]> = {
  click: [[7680, 720], [11280, 720], [14880, 720], [18480, 720], [22080, 720], [25680, 720], [29280, 720], [32880, 720]],
  land: [[36480, 16320], [55680, 16320], [74880, 16320]],
  body: [[94080, 24000], [120960, 20160], [144000, 29760], [176640, 33600]],
  metal: [[213120, 24000], [240000, 43200], [286080, 43200], [332160, 38400], [373440, 45600]],
  chain: [[421920, 24000], [448800, 36000], [487680, 38400], [528960, 28800], [560640, 26400]],
  punch: [[589920, 10561], [603361, 10560], [616801, 10560], [630241, 10560]],
  whoosh: [[643681, 34560], [681121, 38400], [722401, 21600], [746881, 21600]],
  slam: [[771361, 24000]],
  horn: [[798241, 24960]],
  cheer: [[826081, 148800], [977761, 192000]],
};

/** Seamless mono loops: [offset, period] */
export const LOOPS: Record<string, [number, number]> = {'dirt': [1179841, 528000], 'gravel': [1725121, 528000], 'road': [2270401, 336000], 'squeal': [2623681, 67200]};

/** Stereo ambience loops, seconds */
export const AMBIENCE = {
  forest: {'start': 0.09, 'len': 28},
  wind: {'start': 0.09, 'len': 26},
  canyon: {'start': 0.09, 'len': 22},
  creek: {'start': 0.09, 'len': 14},
  crowd: {'start': 0.09, 'len': 15},
} as const;

/** Music, seconds: play from `at`, loop from `start` for `len` */
export const MUSIC = {
  menu: {'at': 0.15, 'start': 0.09, 'len': 28.656716, 'bpm': 134},
  race_dnb: {'at': 0.15, 'start': 0.09, 'len': 96, 'bpm': 160},
  race_punk: {'at': 0, 'start': 24.945, 'len': 43.2, 'bpm': 200},
  race_break: {'at': 0, 'start': 6.226836, 'len': 69.8182, 'bpm': 165},
  results: {'at': 0.15, 'start': 0.09, 'len': 43.6364, 'bpm': 110},
} as const;

export const BYTES: Record<string, number> = {'sfx': 847006, 'forest': 383023, 'wind': 351993, 'canyon': 238747, 'creek': 181952, 'crowd': 217773, 'menu': 456438, 'race_dnb': 1406881, 'race_punk': 894799, 'race_break': 1115171, 'results': 642057};
