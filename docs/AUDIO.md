# Audio

`src/audio/audio.ts` exports `GameAudio` exactly as in `src/audio/CONTRACT.md`.

## How to call it

```ts
const audio = new GameAudio();
void audio.preload('./assets/audio/', (p) => bar(p));   // the folder that holds sfx.m4a; resolves when race sounds are in, music follows
addEventListener('pointerdown', () => audio.unlock());  // on EVERY gesture (key, pad, click): it also revives a context the system suspended
audio.music('menu');
audio.startRace(8, 'evergreen');  audio.music('race', 0.4);
audio.update(dt, riders, ears, env);                    // each frame; then audio.event(e, riders, ears) for each event
```

- `riders[i]` and `ears[j].rider` are indexes; events are matched by `BikeState.id`, falling back to the index.
- An ear should sit at the camera and use the CAMERA's yaw. The rider it belongs to is always heard at full level.
- Not calling `update` for 0.35 s fades all tyres and wind out (pause, hidden tab). Music keeps playing.
- `music('race', intensity)` may be called every frame. The race song follows the biome of `startRace`.
- Volume sliders are squared (0.5 = -12 dB). `ui()` follows the sfx slider and stays clear while paused.
- Beyond the contract: `setScreenSides([-1..1, ...])` when the split-screen layout is not "odd players left, even players right"
  (use `[0, 0]` for top and bottom halves); `probe()` for voices in use; `new GameAudio({ context })` to render offline.
- Boost taps closer than 0.7 s apart play one rush.

## How it is built

| file | what |
|---|---|
| `map.ts` | pure rules: speed, surface, impact, distance to sound numbers. **Tune the mix here** (`SURFACES`, `landLayers`, `crashLayers` ...) |
| `scene.ts` | riders + ears + events to one array of numbers per frame; no Web Audio |
| `dsp.ts` | the generator (one AudioWorklet: 8 bikes, 4 listeners, 40 one-shots) and the compressor + limiter |
| `synth.ts` | sounds made from nothing, and the reverb impulse responses |
| `music.ts` | loops and equal-power crossfades |
| `samples.ts` | written by the build script: offsets and loop points |

Where AudioWorklet is not allowed (plain http on a LAN address) the same generator runs in a ScriptProcessor.
Overall balance: the constants `SFX`, `UI`, `AMB`, `SONG` in `audio.ts` and `EVENT` in `scene.ts`.

Sampled: freewheel ticks (from a real rear wheel, triggered in step with `wheelR`), dirt / gravel / road rolling, brake howl, landings,
body falls, metal, chain, punches, whooshes, horn, cheers, all ambience, all music.
Synthesised: wind, passing trees, ground rumble, tread buzz, surface hiss, stones / twigs / mud / drips / snow / planks, skids, dampers,
chain slap, boost, heartbeat, low-end thuds, wood / rock / bush / glass / splash / debris, countdown, all pickups and menu sounds, reverb.
Every sampled sound except ambience and music also has a synthetic stand-in (wind and creek get plain noise).
There is no breathing: no clean free source was in the list.

## Files

Race essentials 2.22 MB, everything 6.74 MB.

| file | kB |
|---|---|
| sfx.m4a | 847 |
| forest.m4a | 383 |
| wind.m4a | 352 |
| canyon.m4a | 239 |
| creek.m4a | 182 |
| crowd.m4a | 218 |
| menu.m4a | 456 |
| race_dnb.m4a | 1407 |
| race_punk.m4a | 895 |
| race_break.m4a | 1115 |
| results.m4a | 642 |

Rebuild: `python tools/audio/build_assets.py <downloads folder> <scratch folder>` (numpy, scipy, ffmpeg, macOS afconvert).

## Tests

- `npx vitest run src/audio`
- `node tools/audio/chrome.mjs <scratch>/out 'full={"kind":"ride"}' bench` renders the real class in headless, muted Chrome and saves WAV files
  (kinds: ride, pileup, pass, split, songs; options in `tools/audio/page.ts`).
- `python tools/audio/analyse.py <scratch>/out` prints loudness, true peak, and each event against the bed (needs `full` and a `bed` rendered with `"events":false`).

Measured on 2026-12-25 (scripted 26 s ride, headless Chrome): -18.1 LUFS, true peak -1.6 dBFS, no DC, no NaN; music 9.0 LU under effects;
eight simultaneous crashes -2.1 dBFS true peak with 40 voices; rider passing left 10.5 dB, right 8.6 dB towards the correct ear.

## Sources

All CC0 1.0 (public domain dedication), no credit required. Licence pages: https://bigsoundbank.com/licenses.html and the OpenGameArt page of
each track. "CC0" is what the research manifest recorded for each file; every recording was cut, filtered, levelled and re-encoded.

| used in | id | title | licence | file |
|---|---|---|---|---|
| sfx.m4a: click | bsb_0140 | Bicycle Rear Wheel | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0140.mp3 |
| sfx.m4a: land | bsb_1837 | Jumping on dirt road #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1837.mp3 |
| sfx.m4a: land | bsb_1838 | Jumping on dirt road #2 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1838.mp3 |
| sfx.m4a: land | bsb_1839 | Jumping on Grass #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1839.mp3 |
| sfx.m4a: body | bsb_2452 | Body Fall #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2452.mp3 |
| sfx.m4a: body | bsb_2453 | Body Fall #2 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2453.mp3 |
| sfx.m4a: body | bsb_2456 | Body fall #5 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2456.mp3 |
| sfx.m4a: metal | bsb_1771 | Falling sheet steel bar #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1771.mp3 |
| sfx.m4a: metal | bsb_1774 | Falling sheet steel bar #4 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1774.mp3 |
| sfx.m4a: metal | bsb_1776 | Fall 2 sheet steel bars #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1776.mp3 |
| sfx.m4a: metal | bsb_1778 | Fall 2 sheet steel bars #3 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1778.mp3 |
| sfx.m4a: metal | bsb_0247 | Tin can #2 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0247.mp3 |
| sfx.m4a: chain | bsb_0619 | Medium chain | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0619.mp3 |
| sfx.m4a: chain | bsb_0360 | Medium Chain #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0360.mp3 |
| sfx.m4a: chain | bsb_0361 | Medium chain #2 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0361.mp3 |
| sfx.m4a: chain | bsb_0359 | Heavy chain | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0359.mp3 |
| sfx.m4a: punch | bsb_2459 | Punch #4 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2459.mp3 |
| sfx.m4a: punch | bsb_2460 | Punch #5 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2460.mp3 |
| sfx.m4a: punch | bsb_2461 | Punch #6 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2461.mp3 |
| sfx.m4a: punch | bsb_2463 | Punch #8 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2463.mp3 |
| sfx.m4a: whoosh | bsb_1795 | Whoosh #3 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1795.mp3 |
| sfx.m4a: whoosh | bsb_1796 | Whoosh #4 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1796.mp3 |
| sfx.m4a: whoosh | bsb_1797 | Whoosh #5 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1797.mp3 |
| sfx.m4a: whoosh | bsb_1799 | Whoosh #6 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1799.mp3 |
| sfx.m4a: slam | crash | short collision click (stapler/lock foley) | CC0-1.0 | https://opengameart.org/sites/default/files/qubodup-crash.ogg |
| sfx.m4a: horn | bsb_1829 | Pneumatic horn, simple #3 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1829.mp3 |
| sfx.m4a: cheer, crowd.m4a | bsb_0236 | Shouts and Applauses of Teens #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0236.mp3 |
| sfx.m4a: cheer, crowd.m4a | bsb_0237 | Shouts and Applauses of Teens #2 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0237.mp3 |
| sfx.m4a: dirt loop | bsb_1283 | Bike on Path (MTB) | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1283.mp3 |
| sfx.m4a: gravel loop | bsb_1285 | Bike on gravel (MTB) #2 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1285.mp3 |
| sfx.m4a: road loop | bsb_1282 | Bike on a road (MTB) | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1282.mp3 |
| sfx.m4a: brake howl loop | bsb_1088 | Bike brake #2 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/1088.mp3 |
| forest.m4a | bsb_2749 | Forest #4 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/2749.mp3 |
| wind.m4a | bsb_0154 | Strong wind #4 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0154.mp3 |
| canyon.m4a | bsb_0147 | Whistling of the Wind #1 | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0147.mp3 |
| canyon.m4a | bsb_0908 | Wind in Tall Grass | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0908.mp3 |
| creek.m4a | bsb_0823 | Small Stream | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0823.mp3 |
| crowd.m4a | bsb_0019 | Applause: 150 People | CC0-1.0 | https://bigsoundbank.com/UPLOAD/mp3/0019.mp3 |
| menu.m4a | music_breakbeat_awake | breakbeat/trance loop | CC0-1.0 | https://opengameart.org/sites/default/files/awake10_megaWall.mp3 |
| race_dnb.m4a | music_dnb_loop | drum and bass loop (WAV, transcode) | CC0-1.0 | https://opengameart.org/sites/default/files/ld47.wav |
| race_punk.m4a | music_fast_punk | fast punk rock | CC0-1.0 | https://opengameart.org/sites/default/files/fastsong_0.ogg |
| race_break.m4a | music_breakbeat_shortcuts | long breakbeat track | CC0-1.0 | https://opengameart.org/sites/default/files/shortcuts.ogg |
| results.m4a | music_punk_metal | heavy punk/metal | CC0-1.0 | https://opengameart.org/sites/default/files/death_-_w4ck_punk_rock_metal_heavy_badass_0.mp3 |
