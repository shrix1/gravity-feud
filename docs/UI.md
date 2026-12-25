# Interface

HTML/CSS over the 3D canvas, plain TypeScript, no library. Seam: `src/ui/api.ts`. Entry: `createUi` in `src/ui/ui.ts`.

## Mounting

```ts
import { createUi } from './ui/ui.ts';            // brings its own CSS
const ui = createUi(document.getElementById('ui')!, game);   // an empty element after the canvas

ui.loading(0.4, 'Planting trees');                // any time; covers everything
ui.title();

// every rendered frame, menu or race
game.input.poll();
const menuOpen = ui.update(dt);                   // takes the menu presses; true = the UI owns the input, do not ride
if (racing && !menuOpen) for (let v = 0; v < n; v++) ui.hud(v, frame[v]);
```

Rules the game has to keep:

- Call `ui.update()` during races too. It empties the menu queue, so old presses cannot open anything later.
- `PlayerExtras.pause` is a level, not a press. React to its rising edge only, and ignore it until it was seen released after
  `resume()`; otherwise the Start press that closes the pause menu opens it again.
- `ui.pause(true, device)` shows who stopped the race. The UI calls `game.resume()`, `restart()` or `quitToMenu()` and closes itself.
- A controller that vanishes mid-race: the UI opens the pause screen itself (`ui.update()` turns true). Freeze the simulation whenever
  that happens in an offline race.
- `quitToMenu()` should end with `ui.menu()`. The UI remembers whether the player asked for the menu, the course page or the room, and
  `menu()` goes there. It may come late (after the attract scene has loaded): the page is up long before, and a late call does not move
  a player who has walked on or started another race.
- `startRace()` may reject with a readable `Error`: the UI returns to the course page and shows it.
- Online: the game starts the race by itself when `room.phase` leaves `lobby` (calls `loading`, `race`, ...); the lobby only counts down.
- `RaceResult.id` equals the slot in online races, and offline the rows with `human` are the local players, in the order of their ids. That is how "you" is found.
- `event(v, e, byMe, otherName)`: send to the viewport of the rider it happened to (`byMe` false for hits and crashes caused by another
  rider) and to the attacker's viewport with `byMe` true. Own tricks, landings and finishes: `byMe` true. Countdown and go: viewport -1.
- The rider for `preview(look)` should stand right of the middle: the left 48 % of the window is covered by the form.
- The CSS sets `font-size` on `html` (all menus are in rem and follow the window).

- `preview(look)` is called on every change of kit or bike, `rims`, `tyres` and `suspension` included.
- `TrackInfo.image` (16:9) appears on the course card and in the room. A missing file is dropped and the card falls back to the map alone.

## Rider and courses

The rider page has two tabs, Kit (name, number, team kit, jersey, second colour, accent, helmet) and Bike (frame, second colour, rims,
tyres, suspension with the note from `TYRES` / `SUSPENSION`). LB/RB, Q/E or a click changes the tab. A team kit repaints rider and bike
but never touches tyres or suspension. In split screen the first rider brings the saved bike; guests get a kit, tyres 1, suspension 1.

With one course the course row and the tabs are gone. With more, all names stand under the card, the chosen one in white, locked ones
marked. The map keeps the true proportions of `TrackInfo.path`.

## Cup

`setup page -> startCup() -> results() -> Cup standings -> nextCupRace() -> ... -> results() -> Final standings (podium)`.

- The UI treats a race as a cup race when `game.cup` is set and `cfg.online` is not. It copies `game.cup` inside `results()`, so the
  table must already contain the race just finished (`round` = that race) and may change freely afterwards.
- The next mountain is `cup.tracks[cup.round]`. The set-up page shows the first three of `game.tracks`: `startCup` must ride them in that
  order.
- `startCup()` and `nextCupRace()` may reject: the UI goes back to the set-up page or to the standings and shows the message. After a
  rejected `nextCupRace()` it can be called again, so `round` must not have moved.
- A start that resolves without `ui.race()` counts as failed.
- Leaving asks first, then calls `quitToMenu()`. "New cup" is also `quitToMenu()`; the UI opens the cup page by itself afterwards.
- The row "Players" opens the split-screen joining page; those players then ride all races.
- `CupRow.gained` is needed for the old order: rows start at (points - gained) and slide to their place.

## Time trial

The set-up page and the result call `board(track)`: 160 ms after the last change of course, answers for another course are ignored, a
rejection counts as `null`. The slip has ten lines; if my own line is lower down it takes the tenth. `HudFrame.delta` is written at most
every 0.2 s, negative and zero in green, positive in red, and hidden at once on `null`.
Options has a page "Time trial" with `ghost` and `shareTimes`.

## Files

| File | What |
|---|---|
| `ui.ts` | `UiApi`, and what follows what |
| `core.ts` | screen stack, focus, pad/keyboard/mouse in one path, prompts, notices, rows |
| `screens.ts` | title, menu, course page, split screen, rider, credits |
| `online.ts` | online desk, join by code, room |
| `options.ts`, `padart.ts` | options, how to ride, rebinding, drawn pads and keyboard |
| `raceui.ts` | loading, pause, results |
| `cup.ts` | cup set-up, standings, podium, the question before leaving |
| `board.ts` | public best times |
| `hud.ts` | instruments |
| `glyphs.ts` | button and key glyphs, attack drawings |
| `entry.ts` | letter wheel for name and code |
| `course.ts` | course map and height profile from `TrackInfo` |
| `logo.ts` | wordmark outlines |
| `data.ts` | team kits, paints, names, tips, credits |
| `dev/` | harness, stand-in photos, texture baker; not part of the game build |

## Look

Race-day objects: number plates with zip ties, orange-white course tape, stencilled marshal boards, timing slips.
Near-black `#0d0e0c`, plate `#eceae1`, orange `#ff4a1c`. Acid yellow `#dcf52a` means energy, sprint, "perfect", "ready" or a new best,
nothing else. The chosen thing is always the one bright object: menu rows turn into a plate, main actions into an orange board.
Navigation moves take 110-190 ms. "Less motion" (`settings.reducedMotion`) puts class `calm` on `<html>` and stops all of it.
It also keeps the lens clean, whatever "Drops on the lens" (`settings.graphics.drops`) says.

## Good riding on the instruments

`HudFrame.lee` shows the word "Slipstream" (on above 0.4, off below 0.2). `manual` shares its place with the air time: a rider is either
in the air or on the rear wheel. `chain` and `chainLeft` are the multiplier on the left of the speed and the line under it that runs out;
it appears with the second link. The `flow` event writes a line in the feed like a trick does. Rules and numbers: `shared/flow.ts`.

## HUD cost

Everything is built once. A frame only compares numbers and moves transforms taken from tables; clock and speed are strips of figures that
slide behind a slot, so they cause no layout. Text changes only on events, place, points and weapon. The only string built per frame is
the position of the bottle target while it is shown. `node tests/ui/run.mjs cost` measures it.

Best splits are kept per course in `localStorage` (`gf.splits.<track>`) and written after a new best time with one local player.

## Fonts (self-hosted in `public/fonts`, SIL Open Font License 1.1, licence texts next to them)

| CSS name | Family | Cut | Size |
|---|---|---|---|
| GF Display | Saira Italic | 900, width 70, Latin | 13 KB |
| GF Text | Barlow Condensed | 500 and 700, Latin | 21 + 22 KB |
| GF Stencil | Big Shoulders Stencil | 800, capitals and figures | 5 KB |

Source: github.com/google/fonts. Cut with fontTools (`varLib.instancer`, `pyftsubset`).

## Pictures

- `public/ui/scuff.webp`, `public/ui/mud.webp`: self-made, baked by `node src/ui/dev/textures.mjs`.
- `src/ui/dev/bg-forest.jpg`, `bg-snow.jpg`: views out of the Poly Haven panoramas "Forest Slope" and "Horn-koppe Snow" (CC0). Harness only.

## Harness and tests

`npx vite` (one at a time, port 5199), then `/ui-dev.html` (`?bg=forest|snow|dark|white`, `?pads=xbox,ps4`, `?room=ABCD`, `?pics`, `?tracks=1`,
`?go=cup|cupresults|standings|cupover|podium|trial|trialresults`, `?players=1..4`, `?board=ok|slow|empty|none|long`); everything hangs on `window.dev`.

- `node tests/ui/run.mjs [filter]`: headless Chrome against the running dev server (`GF_URL` for another address), about a minute. Every menu with only an Xbox pad, only a PS4 pad, only the keyboard;
  four devices in split screen; unplugging; deep link; mouse; one and three courses with and without pictures; overflow at 1280x720, 1512x982 and 1920x1080; HUD cost.
- `npx vitest run tests/ui`: words, glyphs, drawings.
