/** Writes docs/plan.html: the plan for the game, with the course drawn from the real track data. */
import { writeFileSync } from 'node:fs';
import { buildLines } from '../shared/world.ts';
import { TRACKS } from '../shared/tracks/index.ts';

const def = TRACKS[0];
const { lines, segStart } = buildLines(def);
const M = lines[0];
// lay the course on its side: distance down the hill runs left to right
const W = 1160, H = 250;
const zs = Array.from(M.z), xs = lines.flatMap((l) => Array.from(l.x));
const z0 = Math.min(...zs), z1 = Math.max(...zs), xm = (Math.min(...xs) + Math.max(...xs)) / 2;
const k = (W - 40) / (z1 - z0);
const pt = (l: (typeof lines)[0], i: number) => `${(20 + (l.z[i] - z0) * k).toFixed(1)} ${(H / 2 - 6 - (l.x[i] - xm) * k * 1.15).toFixed(1)}`;
const path = (l: (typeof lines)[0]) => { let d = ''; for (let i = 0; i < l.n; i += 5) d += (i ? 'L' : 'M') + pt(l, i); return d; };
const label = (name: string, text: string, dy: number) => { const i = Math.round((segStart[def.segs.findIndex((s) => s.name === name)] + 6) * 2); const [x, y] = pt(M, i).split(' ').map(Number); return `<g><line x1="${x}" y1="${y}" x2="${x}" y2="${y + dy * 0.72}" class="lead"/><text x="${x}" y="${y + dy}" class="lab">${text}</text></g>`; };
const jumps = lines.flatMap((l) => l.shapes.filter((s) => ['table', 'gap', 'kick'].includes(s.k)).map((s) => { const [x, y] = pt(l, Math.round((s.s0 + s.up) * 2)).split(' '); return `<circle cx="${x}" cy="${y}" r="4.2" class="jump"/>`; })).join('');
const hi = Math.max(...M.h), lo = Math.min(...M.h);
let prof = 'M0 120';
for (let i = 0; i < M.n; i += 6) prof += `L${((i / M.n) * 1160).toFixed(1)} ${(112 - ((M.h[i] - lo) / (hi - lo)) * 100).toFixed(1)}`;
prof += 'L1160 120Z';
const facts = { len: (M.length / 1000).toFixed(1), drop: Math.round(hi - lo), jumps: lines.reduce((n, l) => n + l.shapes.filter((s) => ['table', 'gap', 'kick'].includes(s.k)).length, 0), alts: def.alts.length };

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gravity Feud: the plan</title>
<style>
:root{--ink:#141311;--plate:#f1eee6;--plate2:#e4dfd3;--hot:#e8431a;--mute:#6b655a;--line:#cfc8b8;--ok:#2f6f43}
@media (prefers-color-scheme:dark){:root{--ink:#f1eee6;--plate:#161512;--plate2:#211f1b;--hot:#ff5a2b;--mute:#a59d8e;--line:#3a3730;--ok:#7fc795}}
*{box-sizing:border-box}body{margin:0;background:var(--plate);color:var(--ink);font:17px/1.55 "Avenir Next","Helvetica Neue",Arial,sans-serif}
main{max-width:1200px;margin:0 auto;padding:56px 20px 96px}
h1{font:italic 900 clamp(56px,11vw,148px)/.82 "Avenir Next Condensed","Helvetica Neue",Impact,sans-serif;letter-spacing:-.02em;margin:0;text-transform:uppercase}
h1 span{color:var(--hot)}h2{font:italic 800 34px/1.05 "Avenir Next Condensed","Helvetica Neue",sans-serif;margin:76px 0 14px;text-transform:uppercase}
p{max-width:68ch;margin:0 0 14px}.lede{font-size:21px;max-width:58ch;margin-top:22px}
.tape{height:14px;margin:34px 0 0;background:repeating-linear-gradient(115deg,var(--hot) 0 26px,var(--ink) 26px 52px)}
.nums{display:grid;grid-template-columns:repeat(4,1fr);border-top:3px solid var(--ink);margin-top:8px}.nums div{padding:14px 14px 10px 0}.nums b{display:block;font:italic 900 52px/1 "Avenir Next Condensed","Helvetica Neue",sans-serif;font-variant-numeric:tabular-nums}.nums span{color:var(--mute);font-size:15px}
.wrap{overflow-x:auto}svg{display:block;min-width:860px;width:100%;height:auto}.trail{fill:none;stroke:var(--ink);stroke-width:5;stroke-linejoin:round}.alt{fill:none;stroke:var(--hot);stroke-width:3;stroke-dasharray:7 5}.jump{fill:var(--plate);stroke:var(--hot);stroke-width:2.6}.lab{font:600 13px "Avenir Next Condensed","Helvetica Neue",sans-serif;fill:var(--ink);text-anchor:middle}.lead{stroke:var(--line);stroke-width:1.2}.hill{fill:var(--plate2);stroke:var(--ink);stroke-width:1.6}
table{border-collapse:collapse;width:100%;min-width:760px;font-size:16px}th,td{text-align:left;padding:12px 14px 12px 0;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:14px;color:var(--mute);font-weight:600}tr.win td{background:var(--plate2)}tr.win td:first-child{border-left:6px solid var(--hot);padding-left:12px;font-weight:700}td.n{font-variant-numeric:tabular-nums;white-space:nowrap}
.two{display:grid;grid-template-columns:1fr 1fr;gap:10px 56px}@media(max-width:820px){.two,.nums{grid-template-columns:1fr 1fr}.two{grid-template-columns:1fr}}
.keys{min-width:0}.keys td:first-child{width:52%}.key{display:inline-block;min-width:30px;padding:1px 9px;border:2px solid var(--ink);border-radius:7px;font:700 14px/1.5 "Avenir Next Condensed","Helvetica Neue",sans-serif;text-align:center}
ol{padding-left:22px;max-width:70ch}li{margin:6px 0}small,.src{color:var(--mute);font-size:14.5px}a{color:var(--hot)}
</style></head><body><main>
<h1>Gravity<br><span>Feud</span></h1><div class="tape"></div>
<p class="lede">A downhill mountain-bike race with fists, in the spirit of Downhill Domination (PS2, 2003). It runs in the browser with photoreal graphics, Xbox and PlayStation controllers, split-screen and online rooms. The name, riders, trails and music are its own.</p>

<h2>The first mountain: ${def.name}</h2>
<div class="nums"><div><b>${facts.len} km</b><span>of trail</span></div><div><b>${facts.drop} m</b><span>of descent</span></div><div><b>${facts.jumps}</b><span>jumps</span></div><div><b>${facts.alts}</b><span>shortcuts that hurt</span></div></div>
<div class="wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Course seen from above, start on the left">
<path d="${path(M)}" class="trail"/>${lines.slice(1).map((l) => `<path d="${path(l)}" class="alt"/>`).join('')}${jumps}
${label('gate', 'Start', -40)}${label('berms', 'Berms', 62)}${label('split', 'Rock garden', -52)}${label('road gap', 'Road gap', 58)}${label('old growth', 'Old growth', -66)}${label('creek', 'Creek', 60)}${label('switchbacks', 'Switchbacks', -70)}${label('big gap', 'The burn', 64)}${label('the shelf', 'Cliff shelf', -64)}${label('last call', 'Last call', 58)}
</svg><svg viewBox="0 0 1160 124" role="img" aria-label="Height along the course"><path d="${prof}" class="hill"/></svg></div>
<p><small>Drawn from the game's own data. Circles are jumps, dashed lines are shortcuts. Every landing is shaped from the speeds riders really reach, measured by running whole races without graphics.</small></p>

<h2>How it plays</h2>
<p>Eight riders, one way down. Load a bunny hop on the lip and release it for more air. Land tricks to fill your sprint meter. Every hit, trick and risky line moves you up a five-step attack ladder: fist, kick, shove, stick in the wheel, thrown bottle. Crash and you drop a step.</p>
<div class="two"><div class="wrap"><table class="keys"><tr><th>Controller</th><th>Xbox / PlayStation</th></tr>
<tr><td>Steer, shift weight</td><td><span class="key">Left stick</span></td></tr><tr><td>Pedal, brake</td><td><span class="key">RT</span> <span class="key">LT</span> / <span class="key">R2</span> <span class="key">L2</span></td></tr><tr><td>Bunny hop (hold, release)</td><td><span class="key">A</span> / <span class="key">✕</span></td></tr><tr><td>Hit left, hit right</td><td><span class="key">X</span> <span class="key">B</span> / <span class="key">□</span> <span class="key">○</span></td></tr><tr><td>Sprint</td><td><span class="key">Y</span> or <span class="key">RB</span> / <span class="key">△</span> or <span class="key">R1</span></td></tr><tr><td>Slide on dirt, flip in the air</td><td><span class="key">LB</span> / <span class="key">L1</span> with the left stick</td></tr><tr><td>Tricks in the air</td><td><span class="key">Right stick</span></td></tr></table></div>
<div class="wrap"><table class="keys"><tr><th>Keyboard</th><th>Keys</th></tr>
<tr><td>Steer, pedal, brake</td><td><span class="key">A</span> <span class="key">D</span> <span class="key">W</span> <span class="key">S</span></td></tr><tr><td>Bunny hop (hold, release)</td><td><span class="key">Space</span></td></tr><tr><td>Hit left, hit right</td><td><span class="key">Q</span> <span class="key">E</span></td></tr><tr><td>Sprint, slide</td><td><span class="key">Shift</span> <span class="key">C</span></td></tr><tr><td>Flip or spin in the air</td><td><span class="key">R</span> with W A S D</td></tr><tr><td>Tricks in the air</td><td><span class="key">F</span> with W A S D</td></tr></table></div></div>
<p><small>There is also a “Classic 2003” layout that copies the original's: bottom button pedals, right trigger hops, shoulder buttons do tricks. Everything can be remapped.</small></p>

<h2>Where multiplayer runs</h2>
<p><strong>Cloudflare Workers with Durable Objects.</strong> Each room is one small program that lives in one place and keeps all eight riders in memory, which is exactly the shape of a race. The numbers below are for races with 8 players lasting 3 minutes.</p>
<div class="wrap"><table><tr><th>Option</th><th>Fit for a race room</th><th>Free allowance</th><th>What rules it in or out</th></tr>
<tr class="win"><td>Cloudflare Durable Objects</td><td>One room, one object, straight WebSockets</td><td class="n">about 70 to 140 races a day</td><td>Hosts the game files too, on your own account. If it gets popular, the $5 plan covers roughly 700 or more races a month before small extra charges.</td></tr>
<tr><td>Vercel Functions</td><td>Players of one room can land on different machines</td><td class="n">about 17 races a month</td><td>Needs an extra message service in between, whose free allowance runs out first. Connections also end after 5 minutes on the free plan.</td></tr>
<tr><td>Convex</td><td>Every position becomes a database write</td><td class="n">about 4 to 34 races a month</td><td>Great for app data, not for 15 positions a second per rider. Their own docs point to in-memory services for that.</td></tr>
<tr><td>Browser to browser (WebRTC)</td><td>Lowest delay when it connects</td><td class="n">plenty</td><td>28 links per full room, and some home networks need a relay. Could be added later on top.</td></tr></table></div>
<p class="src">Worked out from published limits on 25 December 2026, not load-tested yet: <a href="https://developers.cloudflare.com/durable-objects/platform/pricing/">Cloudflare pricing</a>, <a href="https://vercel.com/docs/functions/websockets">Vercel WebSockets</a>, <a href="https://www.convex.dev/pricing">Convex pricing</a>, <a href="https://stack.convex.dev/presence-with-convex">Convex on presence</a>.</p>

<h2>How it gets to look real</h2>
<div class="two"><div><p>The game draws with WebGPU, the modern graphics interface in Chrome, Edge and Safari. Measured on this Mac, a test forest with shadows, ambient occlusion, light shafts, motion blur and temporal smoothing took <strong>4.6 ms per frame</strong>. Sixty frames a second allows 16.6 ms, so there is room for far more detail.</p></div>
<div><p>Rocks, bark, needles, ferns and soil are photoscans released for free use. The bike and rider are being modelled for this game, with working suspension, cloth folds, and joints moved by the physics rather than canned animation.</p></div></div>

<h2>Order of work tonight</h2>
<ol><li>One mountain that rides right: physics, jumps, rivals, fighting.</li><li>Make it look real, by taking screenshots, judging them and fixing what looks fake, again and again.</li><li>Controllers, split-screen, sound and menus.</li><li>Online rooms, then live at downhill.shrix1.com on the personal Cloudflare account.</li><li>More mountains, only once the first one is right.</li></ol>
</main></body></html>`;
writeFileSync(new URL('../docs/plan.html', import.meta.url), html);
console.log('docs/plan.html', html.length);
