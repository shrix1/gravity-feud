# Online play

One Cloudflare Worker (`gravity-feud`) serves the built game, the API and the rooms.

| File | What |
|---|---|
| `shared/protocol.ts` | wire format, validation, limits; used by both ends |
| `src/net/client.ts` | `NetClient`: menus (`NetApi`) and game loop; usage example at the top of the file |
| `src/net/remote.ts`, `clock.ts` | playback of remote riders, server clock |
| `server/worker.ts` | routes; `server/env.ts`: bindings, timings, origin check, location hint |
| `server/room.ts` | one room = one Durable Object |
| `server/lobby.ts`, `board.ts` | quick match; best times and ghosts |
| `tests/net/` | `npx vitest run tests/net` starts the Worker itself in local workerd (ports 48800-48899) |

## Words

A **seat** is a person's place in the room (0..7). A **slot** is a rider in the race that is on: index into `Sim.riders`, equal to
`BikeState.id`. An **owner** is the seat whose client simulates a slot. Times named `t`/`at` in a race are ms since GO, server clock.

## A room's life

`lobby` -> `loading` (until every connected racer reported, at most 25 s) -> `countdown` (4.5 s; the GO time is sent at once) ->
`racing` -> `results` (20 s, the host may start again earlier) -> `lobby`.

- The race ends when every human has finished, 45 s after the first *human* finisher (fast bots do not end anybody's race), or after 12 minutes.
- Unfinished bots get an estimated time; unfinished people get `time: 0`.
- A room without people is deleted, after 60 s if nobody ever came. In lobby and results the object hibernates.
- State that must survive is one JSON value in storage, written on changes only. Positions are never stored.

## Dropouts

| What happens | Reaction |
|---|---|
| connection gone for less than 2 s | nothing changes, the client continues its own bike |
| longer | host moves to the longest-present player; riders of the lost client go to a stand-in (host first), who gets their last states |
| back within 25 s, same page | own slot comes back through `onTakeOver` with the state the stand-in left |
| back within 25 s, page reloaded | token from sessionStorage (`net.unfinished` gives the code, call `join`); `onRace` with `resumed: true`; slot comes back after `reportLoaded()` |
| not back | seat given up; listed without a time unless the stand-in already finished |
| still loading at the 25 s cap | race starts, a stand-in rides until `reportLoaded()` |
| host's tab in the background (its bots silent for 3.5 s) | bots go to a player whose game is running |

### Handing riders over

Riders can change hands while a client is still loading. So decide who is simulated here when the `Sim` is built, with
`sim.remote[i] = !net.owns(i)`; `RaceSlot.mine` only says how it was when the race was announced.

`onTakeOver(slots, last)`: `last[k]` is null when the rider has not moved since the grid. `Sim` needs something like this (tested in
`tests/net/sim.test.ts`):

```ts
takeOver(i: number, last: BikeState | null) {
  const r = this.riders[i];
  this.remote[i] = false;
  if (this.opts.riders[i] !== 'human') {
    this.opts.riders[i] = 'bot';
    this.brains[i] ??= newBrain(i, this.opts.difficulty, this.opts.seed);
    r.assist = 0.85;
  }
  if (last) {
    placeRider(r, this.ground, last.x, last.z, last.yaw);
    Object.assign(r.s, last, { id: i });
  }
  if (r.s.mode === RiderMode.WAIT && this.phase === 'race') r.s.mode = RiderMode.RIDE;
}
```

## Frames

Binary, little endian. Header, 8 bytes: `kind u8, count u8, race number u8, 0, t i32`.

- **State** (kind 1, client to server, 13 a second, 2.5 a second while nothing moves): `count` records, then optionally a UTF-8 JSON array
  of events. Events ride along, so they cost no message; hits, throws and finishes send the frame at once. Limit 2048 bytes, 24 events.
  `flow` (berm, manual, close call, slingshot) never travels: it is news only for whoever did it, and what it gives is in the record.
- **Snapshot** (kind 2, server to racers, every 50 ms if there is news): per rider `i16` record time minus frame time, then the record.

Record, 48 bytes:

| Byte | Content |
|---|---|
| 0 | slot (3 bits), mode (3), front wheel on ground, rear wheel on ground |
| 1 | surface (4), weapon (3), boosting |
| 2 | trick (5), attack left, attack right, jump bit (toggles at each respawn/teleport) |
| 3 | line (4), ammo (3), rear wheel locked |
| 4, 8, 12 | x, y, z `f32` |
| 16 | orientation, smallest three: index (2), 3 x 10 bits; worst error 0.19 degrees |
| 20, 22, 24 | velocity `i16` cm/s |
| 26 | steering `i8` (1.3 rad full scale) |
| 27, 28 | suspension front, rear `u8` |
| 29, 30, 31 | crank, front wheel, rear wheel phase `u8` (256 per turn) |
| 32, 33 | body sideways, fore-aft `i8` |
| 34 | crouch (4), pedal (4) |
| 35 | slip (4), braking (4) |
| 36, 37 | trick blend `u8`; attack time `u8`, 0 = idle, 1..255 = 0..0.5 s |
| 38, 39 | balance, boost `u8` |
| 40, 41 | crash time `u8` in 1/50 s, crash seed `u8` |
| 42, 43 | checkpoint `u8`, lateral `i8` in 0.25 m |
| 44, 46 | progress `u16` in 0.1 m (courses up to 6.5 km), score `u16` in tens |

Not sent, rebuilt by the receiver: yaw/pitch/roll and their rates, speed, air time and drop, flip and spin totals, finish time.
Not sent and not known: `lee` and `manual`. Every machine works out the slipstream for the riders it simulates, behind anybody, also behind
remote riders where it shows them.

`RiderLook` travels as JSON in `hello` and in the room and race messages. Unknown values and fields an older client does not send get
defaults: `rims` = accent colour, `tyres` and `suspension` = 1.

JSON messages: types `ClientMsg` and `ServerMsg` in `shared/protocol.ts`. `hello` must come first. The text `hb` is answered by the
runtime without waking the room.

## Playback of remote riders

Every slot has its own playback clock: fastest recent delivery + 90..150 ms, from the measured gap and jitter; it catches up by running
at most 10 % fast or slow. Position is a cubic Hermite curve through states and velocities, orientation a slerp. Without news the bike
goes on for 250 ms, then rolls to a stop; the error of a guess melts away in about 0.3 s. The jump bit makes a cut instead of a slide.
Events about remote riders are delivered when the picture gets there (at most 400 ms later).

## Hits

1. The attacker's `Sim` emits `hit` for a remote rider; `sendEvent` sends it as a claim.
2. The server checks: fighting allowed, states younger than 1.5 s, both upright, distance (5 m, bottle 45 m), weapon at most one rung above
   the last state, 300 ms since that rider's last hit, no teleport in the last 1.5 s. Refusals are answered with `nak`.
3. The victim's owner gets it through `onEvent` and calls `sim.takeHit`. The `hit` event that emits, with the real `down`, goes to everybody.

## What the server believes

Progress may grow by 50 m/s at most, and a silence longer than 3 s earns nothing. A finish needs that believed progress within 60 m of the
line, a time above the floor (course length / 40 m/s, or the clients' own floor, lower median), and is placed between the last state before
the line and now. Course length and floor come from the clients (`reportLoaded`), so a room full of cheaters can fool itself.
Per socket: 40 messages/s (burst 90), 80 events/s (burst 200), 2048 bytes; then ignored, then closed (4029 / 1009). 14 sockets per room.

## Best times

`GET /api/board/:track[?player=secret]` top 20; `POST /api/board/:track` with `BoardSubmit`; `GET /api/ghost/:id` returns the bytes.
`player` is a random secret the browser keeps (16-64 of `A-Za-z0-9_-`), never shown to others. Nothing below 45 s or the submitted `floor`
is accepted. A time cannot be verified beyond that: whoever writes their own client can enter a false one. Names with one of the crudest
English insults in them (`server/names.ts`, whole words) appear as "Rider" and the number on the plate.

The owner tidies up: `DELETE /api/board/:track` with `{ at, time }` of an entry takes it and its ghost off, `PATCH` with a `name` as well
renames it. Both want `Authorization: Bearer <key>`, compared in constant time with the secret `ADMIN_KEY`; on a server without one they do
not exist (404). A new name stays when the same player gets faster and sends the old one again.

    node tools/board.mjs list blackpine
    node tools/board.mjs remove blackpine 3              # by rank or by name; asks first
    node tools/board.mjs rename blackpine 3 "Rider 12"
    node tools/board.mjs check                           # does the server know my key?

They go to the real address; `--local [port]` means a server on this machine (start it with `--var "ADMIN_KEY:$(cat server/.admin-key)"`).
The tool finds out about the mark of the layout in the course's name by itself, from the code beside it: use the copy that is online.

## Free plan

100,000 requests a day (incoming WebSocket messages count 1/20), 13,000 GB-s (128 MB while a room is awake), 100,000 rows written.
Measured by `tests/net/race.test.ts`: 13.2 messages/s and 0.9 kB/s up, 7 kB/s down per racer. A 145 s race with eight people is about 810
requests, so about **120 full races a day**; duration would allow about 630. Requests run out first; past the limit rooms stop until 00:00 UTC.

## Run locally

Vite needs a proxy so that the page and the API share an origin: `server: { proxy: { '/api': { target: 'http://127.0.0.1:48800', ws: true } } }`.

    WRANGLER_SEND_METRICS=false npx wrangler dev --local -c server/wrangler.jsonc --port 48800

`dist/` must exist for this (`npm run build`), or pass `--assets <any folder>`. Programs without an `Origin` header are refused there,
because wrangler shows the Worker its real host name.

## Two servers

On its free plan Cloudflare does not answer for `shrix1.com` from the nearest place everywhere. Measured in India on 2026-12-26, a line with
60 Mbit/s:

| | `downhill.shrix1.com` (Singapore) | `gravity-feud-files.pages.dev` (Chennai, Mumbai) |
|---|---|---|
| one connection | 1 Mbit/s | 60 Mbit/s |
| title, first visit (30 MB) | not within 3 minutes | 7.5 s |
| a message in a room, there and back | 190 to 290 ms, one in ten over 600 | 50 to 65 ms, one in ten over 130 |

`workers.dev` was tried as well and is answered from Singapore like the domain. So the files lie on both, and the page takes the closer one:

- `src/start.js`, in the page itself, asks both before anything big is loaded. The choice is remembered for as long as it works.
- `src/net/route.ts`: a file that does not arrive from the second server comes from the page's own; after two of them all the others do.
- `server/second/` is a door to the same rooms: a Pages Function that hands the WebSocket to the game's Worker. If it does not open, the
  client takes the first door (`door` in `src/net/client.ts`).
- The page itself, the times and opening a room stay at `downhill.shrix1.com`. Nobody plays at the second address: it leads to the first.

A race over the second door costs one more request per person. `tests/e2e/route.mjs` tries a second server that is closer, farther away,
dead, lossy and out of date.

## Deploy

    npx wrangler auth create personal     # only if no saved sign-in reaches the personal account; opens the browser: the personal account, not the work one
    tools/deploy.sh                       # checks the account, builds, deploys, waits until the new version answers

Wrangler gives up on the sign-in after two minutes; run it again if it says "Timed out". The script refuses to go on when the sign-in does
not reach the right account, or when the address already belongs to something else: without a terminal Wrangler would take it over silently,
so the script gives it one and answers every question with no. `GET /api/health` names the build that is running.

The first deploy also makes the owner's key for the list of best times: `server/.admin-key`, readable only by you, not in git, never shown.
Without that file the next deploy makes a new key, for both sides. If you change computers, take it along or let it make a new one.

    tools/after-deploy.sh                 # afterwards, about two minutes: answers, compression, caching, WebSocket, lobby, online, one race

It leaves nothing in the public list. Single browser tests visit the real address with `GF_URL=https://downhill.shrix1.com node tests/e2e/lobby.mjs`.

`public/_headers` holds the caching rules. Nothing is marked "keep for ever": the mark would also stick to the "not found" answer somebody gets
while a new version is rolled out. A page left open during an update notices it at the next race, reloads and says so (`src/game/fresh.ts`).

This creates the Worker, three Durable Object classes and the DNS record `downhill.shrix1.com`. The Pages project `gravity-feud-files` was made
once by hand (`npx wrangler pages project create gravity-feud-files --production-branch main --force`; without `--force` Wrangler makes a Worker
of it when an AI agent asks, and changes `package.json` and `vite.config.ts` on the way). For all of it the zone `shrix1.com` must be in that
account. A deploy disconnects everybody for a moment; clients reconnect and running races go on.
