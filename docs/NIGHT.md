# Night

The fourth sky (`Daylight = 'night'` in `shared/types.ts`). Rules, times and computer riders are the same as by day; only the picture and
the sounds around it change. Nothing is downloaded for it: sky, stars and moon are computed.

| What | Where |
|---|---|
| Colours, moon, exposure per mountain | `NIGHT` in `src/render/looks.ts` |
| Sky, Milky Way, moon, stars | `dark()`, `moonlit()`, `sprinkle()` in `src/render/sky.ts` |
| All lamps, the map of the lanterns, beams in the air, light thrown back by tape and boards | `src/render/lamps.ts` |
| Lights along the trail, lanterns, floodlights, garlands | `src/render/lanterns.ts` |
| Where a lamp points | `shine()` in `src/game/race3d.ts` |
| Which race is at night: cups, online | `cupSky()`, `skyOf()` in `shared/types.ts` |

**One light.** The scene gets a single extra light (`Lamps.light`). Its shader goes through the three lamps nearest to the camera (four
when three or four people share the screen), so nobody pays for the others, and looks the lanterns up in a map of the course with one
texel per metre: brightness, height, whiteness. Before a lamp drops out of the list it has faded, so nothing jumps.

**Why no `SpotLight` of three.js.** A lamp at head height only grazes the trail 20 m ahead; with the usual formula flat ground would be
black there. `shine()` in `lamps.ts` lets a quarter of the light through regardless of the angle. The way ahead has to read at a glance.

**It knows the way.** A player's lamp looks at the middle of the trail one second and a bit ahead, 11 to 35 m, mixed with where the bars
point; off the trail or against the direction of the race it only follows the bars. In the air it already shows the landing.

**To reuse:** `lamps.lit(p)` is the light at a place for things without a face (dust, flakes); `lamps.back(k)` is what reflecting stuff
sends back to whoever wears the lamp. Both only exist when `sky.lamps` does.
