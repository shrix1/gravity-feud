# Gravity Feud

**Play it: https://downhill.shrix1.com** (no account, nothing to install)

![Gravity Feud](docs/shots/card.jpg)

Downhill mountain-bike racing with fists, in the browser. Six courses on three mountains, eight riders, tricks that pay for speed,
shortcuts, and rivals who hit back. Made in the spirit of the PS2 downhill games; own name, riders, trails, pictures and music.

- **Play:** single race, three cups, time trial with ghosts and a public board, split screen for 2 to 4, online rooms for up to 8.
- **Courses:** Blackpine and Millrace (forest), Rustback and Bonespur (desert), Highline and Whiteout (high alps). Each one can be
  raced at midday, in the evening, at night with a lamp on helmet and bar, or in the storm its mountain is known for: rain, sand,
  snow. Three medals per course.
- **Flow:** the slipstream of a rival, a banked corner taken fast, a manual and a close call fill the sprint, and they form one chain with
  the tricks.
- **Watch:** a short film before the start, a replay with television cameras after the finish, and photo mode in the pause and the replay.
- **Come back for:** a page about every race, 24 challenges that earn helmets, medals that earn bike frames.
- **Controllers:** Xbox and PlayStation, with rumble; every button can be changed. Two people also fit on one keyboard.
- **Needs:** a browser with WebGPU: current Chrome or Edge, or Safari 26 and newer. Tested in Chrome and in Safari's engine; Firefox should
  work, but has not been tried with a graphics card. Anything older gets a page that says what to do.

## Controls

| | Xbox | PlayStation | Keyboard |
|---|---|---|---|
| Pedal / brake | RT / LT | R2 / L2 | W / S |
| Steer, shift weight | left stick | left stick | A / D |
| Hop (hold, let go at the lip) | A | ✕ | Space |
| Hit left / right | X / B | □ / ○ | Q / E |
| Sprint | Y or RB | △ or R1 | left Shift |
| Tricks in the air | right stick | right stick | hold F + a direction |
| Flips and spins | LB + left stick | L1 + left stick | hold R + a direction |
| Manual (on the rear wheel) | pull the left stick back | pull the left stick back | hold F |
| Photo mode, in the pause | Y | △ | P |

The full list, and changing it: Options → Controls.

## Run it

**On this Mac:** double-click `play.command`. It builds the game if needed, starts it with its room server and opens the browser.

For working on it:

```bash
npm install
npm run dev        # http://127.0.0.1:5199
```

For online rooms on this computer, start the room server beside it:

```bash
npx wrangler dev --local -c server/wrangler.jsonc --port 48800
```

## Test it

```bash
npm test           # rules, physics, every course, network, sound, menus: about a minute
npm run e2e        # real browsers: controllers, split screen, online, all courses, all skies, memory: about seven minutes
```

Small helpers, all in `tools/`:

| Command | What it tells you |
|---|---|
| `node tools/profile.mjs blackpine 4` | pictures per second with four players, and where the script time goes |
| `node tools/gpu.mjs 'track=whiteout&seed=5' 20` | what each step of a picture costs the graphics card |
| `node tools/pops.mjs 'track=highline&seed=3&light=storm' 5 60 /tmp/pop` | compares every picture of a ride with its neighbours and shows whatever flickers |
| `node tools/camcheck.ts 2` | whether the camera ever ends up in a rock, in the ground, or loses its rider |
| `node tools/casual.ts blackpine` | how made-up beginners and regulars do against the rivals |
| `node tools/trials.ts blackpine` | the same people against the clock, with and without the shortcuts: what the medals are set by |
| `node tools/hotspots.ts highline` | the places where people fall although rivals do not |
| `node tools/shot.mjs`, `film.mjs`, `gamefilm.mjs` | pictures and films |
| `node tests/e2e/other.mjs webkit` | whether it runs in another browser engine (fetch it first: `npx playwright-core install webkit`) |

`camcheck` and `casual` run by themselves; the others need `npm run dev` (or, for `gamefilm`, a build) beside them.

## Put it online

**On this Mac:** double-click `go-online.command`. It uses whichever saved Cloudflare sign-in reaches the personal account, asks for one only if there is none, and does the rest. The same by hand:

```bash
npx wrangler auth create personal   # only if tools/deploy.sh finds no sign-in to the personal Cloudflare account
tools/deploy.sh                     # builds, checks the account, deploys to https://downhill.shrix1.com
tools/after-deploy.sh               # does everything work there? about two minutes
node tools/board.mjs list           # the public best times; "remove" and "rename" tidy them up
```

## Where things are

| Folder | What |
|---|---|
| `shared/` | the race itself, without pictures: courses (`tracks/`), terrain, physics, rivals, obstacles, rules, network format |
| `src/render/` | terrain, forest, sky, riders, cameras, effects (three.js, WebGPU) |
| `src/game/` | ties it together: loading, race flow, split screen, cups, ghosts, replay, hints for beginners |
| `src/ui/`, `src/input/`, `src/audio/`, `src/net/` | menus and instruments, controllers, sound, online play |
| `server/` | Cloudflare Worker: rooms, quick match, best times |
| `tools/` | asset pipeline, pictures, measurements, deploy |
| `docs/` | notes on models, sound, network, menus, licences (`ASSETS.md`) |

A new course is one file in `shared/tracks/`, its line in the list in `shared/tracks/index.ts`, its medal times in `src/game/trackinfo.ts`
and a picture in `public/ui/tracks/`; then `node tools/bake-speeds.ts <id> 3` measures how fast it is ridden so that the
landings fit, a three-line test file in `tests/shared/` checks the rules, and `node tools/plan.ts <id> map.png` draws it from above.
