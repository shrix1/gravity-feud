/**
 * Interface tests: node tests/ui/run.mjs [filter]
 * Walks every menu with only an Xbox pad, only a PS4 pad and only the keyboard, joins four devices, rebinds, checks that no text
 * overflows at three window sizes, and measures what the HUD costs.
 */
import { assert, boot, Driver, overflow, sleep } from './lib.mjs';

const app = await boot();
const calls = (page, name) => page.evaluate((n) => window.dev.calls.filter((c) => c[0] === n).map((c) => c[1]), name);
const report = [];
/** after a race presses count once there was a pause: somebody still tapping has not seen the page yet */
const calmDown = () => sleep(760);

// ------------------------------------------------------------------ one device, everything
const walk = (kind) => async () => {
  const pad = kind !== 'keyboard';
  const page = await app.open(pad ? `?pads=${kind}` : '');
  const d = new Driver(page, kind);
  await d.expect('title');
  if (pad) await d.glyphs('.press');
  await d.press(pad ? 'start' : 'ok');
  await d.expect('menu');
  await d.glyphs();

  // wrap-around both ways, and a held direction repeats
  await d.press('up');
  assert((await d.state()).focus === 'credits', `${kind}: up from the first item should wrap to the last`);
  await d.press('down');
  assert((await d.state()).focus === 'race', `${kind}: down from the last item should wrap to the first`);
  if (pad) {
    const a = (await d.state()).sounds;
    await d.hold('down', 900);
    assert((await d.state()).sounds - a >= 4, `${kind}: holding a direction should repeat`);
  }

  // every entry opens, shows this device's glyphs, fits, and closes back to where it was
  for (const [id, screen] of [['race', 'setup'], ['cup', 'cup'], ['trial', 'setup'], ['split', 'split'], ['online', 'online'], ['challenges', 'challenges'], ['rider', 'rider'], ['options', 'options'], ['credits', 'credits']]) {
    await d.to(id);
    await d.press('ok');
    await d.expect(screen, `after ${id}`);
    await d.glyphs();
    await d.press('back');
    const s = await d.expect('menu', `back from ${id}`);
    assert(s.focus === id, `${kind}: focus should return to ${id}, is on ${s.focus}`);
  }

  // rider: name, number, paint, own colour
  await d.to('rider');
  await d.press('ok');
  await d.to('name');
  await d.press('ok');
  await d.expect('name');
  if (pad) await d.press('alt', 'down', 'ok');
  else {
    await page.keyboard.type('ay');
    await page.keyboard.press('Enter');
    await d.frames();
  }
  await d.expect('rider', 'after the name');
  const name = await page.evaluate(() => window.dev.game.profile.look.name);
  assert(name !== 'Sorrel' && name.startsWith('SORRE'), `${kind}: name was not changed (${name})`);
  await d.to('number');
  await d.press('right');
  await d.to('primary');
  await d.press('right', 'ok');
  await d.expect('mixer');
  await d.press('right', 'ok');
  await d.expect('rider');
  const look = await page.evaluate(() => window.dev.game.profile.look);
  assert(look.number === 28 && !['#ff4a1c', '#d92b2b'].includes(look.primary), `${kind}: look not changed ${JSON.stringify(look)}`);
  // the bike has its own page: paint, tyres and suspension, each with its note
  await d.press('tabR');
  assert((await d.state()).focus === 'bikeA', `${kind}: the bike page should start on the frame`);
  await d.glyphs();
  await d.to('rims');
  await d.press('right');
  await d.to('tyres');
  await d.press('left');
  const note = await page.evaluate(() => document.querySelector('[data-i=tyres] .does').textContent);
  await d.to('suspension');
  await d.press('right');
  const bike = await page.evaluate(() => window.dev.game.profile.look);
  assert(bike.tyres === 0 && bike.suspension === 2 && bike.rims !== look.rims && bike.primary === look.primary, `${kind}: bike not changed ${JSON.stringify(bike)}`);
  assert(/loam/.test(note), `${kind}: note of the chosen tyres is "${note}"`);
  const shown = (await calls(page, 'preview')).at(-1);
  assert(shown.tyres === 0 && shown.suspension === 2 && shown.rims === bike.rims, `${kind}: preview must show the bike`);
  await d.press('tabL');
  assert((await d.state()).focus === 'name', `${kind}: back to the kit page`);
  // a team kit repaints the bike but leaves its set-up alone
  await d.to('kit');
  await d.press('right');
  const team = await page.evaluate(() => window.dev.game.profile.look);
  assert(team.tyres === 0 && team.suspension === 2 && team.rims !== bike.rims, `${kind}: team kit ${JSON.stringify(team)}`);
  await d.press('back');
  assert((await calls(page, 'preview')).at(-1) === null, `${kind}: preview must end when leaving`);

  // options: all pages, rebinding, conflicts
  await d.to('options');
  await d.press('ok');
  for (const p of ['picture', 'instruments', 'sound', 'trial', 'controls', 'ride']) {
    assert(await page.evaluate((p) => !!document.querySelector(`.page.${p}`), p), `${kind}: options page ${p} missing`);
    if (p === 'ride') await d.glyphs();
    if (p === 'controls') {
      const drawn = await page.evaluate(() => document.querySelector('.padart').dataset.pad);
      assert(drawn === { xbox: 'xbox', ps4: 'ps', keyboard: 'keyboard' }[kind], `${kind}: wrong drawing ${drawn}`);
    }
    if (p !== 'ride') {
      if (p !== 'controls') await d.press('down', 'right');
      await d.press('tabR');
    }
  }
  const shared = await page.evaluate(() => ({ s: window.dev.game.settings.shareTimes, saves: window.dev.calls.filter((c) => c[0] === 'save').length }));
  assert(shared.s === false && shared.saves > 0, `${kind}: sharing should be off and saved`);
  await d.press('tabL');
  await d.to('shake');
  await d.press('ok');
  assert((await page.evaluate(() => window.dev.rumbles.length)) === (pad ? 1 : 0), `${kind}: vibration test`);
  await d.to('preset');
  await d.press('right');
  assert((await page.evaluate(() => window.dev.input.controls.preset)) === 'classic', `${kind}: preset`);
  await d.press('left');
  await d.to('binds');
  await d.press('ok');
  await d.expect('binds');
  const col = pad ? 'pad' : 'kb1';
  await d.to(`${col}.hop`);
  await d.press('ok');
  await d.expect('capture');
  await d.frames(3);
  if (pad) {
    await page.evaluate(() => window.dev.btn(0, 2, 1));
    await d.frames(3);
    await page.evaluate(() => window.dev.btn(0, 2, 0));
    await d.frames(3);
  } else {
    await page.keyboard.press('q');
    await d.frames(3);
  }
  await d.expect('binds', 'after binding');
  const after = await page.evaluate(() => ({ pad: window.dev.input.controls.pad, kb1: window.dev.input.controls.kb1, notes: [...document.querySelectorAll('.note')].map((n) => n.textContent) }));
  if (pad) assert(after.pad.hop[0] === 2 && after.pad.attackL.length === 0, `${kind}: rebinding ${JSON.stringify(after.pad)}`);
  else assert(after.kb1.hop[0] === 'KeyQ' && after.kb1.attackL.length === 0, `${kind}: rebinding ${JSON.stringify(after.kb1)}`);
  assert(after.notes.some((n) => n.startsWith('Hit left has no')), `${kind}: the lost binding must be announced (${after.notes})`);
  if (pad) {
    // a look at the ready-made layouts does not cost one's own
    await d.press('back');
    await d.to('preset');
    await d.press('right', 'left');
    assert(await page.evaluate(() => window.dev.input.controls.preset === 'custom' && window.dev.input.controls.pad.hop[0] === 2), `${kind}: own layout is lost`);
    await d.to('binds');
    await d.press('ok');
    await d.to('pad.hop');
  }
  // leaving a capture alone changes nothing: Escape on the keyboard, the timer on a pad
  await d.press('ok');
  await d.expect('capture');
  await d.frames(3);
  if (pad) await sleep(6300);
  else await page.keyboard.press('Escape');
  await d.frames(3);
  await d.expect('binds', 'after a cancelled capture');
  if (!pad) {
    // the right half of the keyboard has its own column
    await d.press('right');
    await d.to('kb2.hop');
    await d.press('ok');
    await d.frames(3);
    await page.keyboard.press('n');
    await d.frames(3);
    assert((await page.evaluate(() => window.dev.input.controls.kb2.hop[0])) === 'KeyN', 'keyboard: right half rebinding');
    await d.press('left');
  }
  // the row of presets under the table: down to it, then along
  while (!(await d.state()).focus.startsWith('p-')) await d.press('down');
  await d.to(pad ? 'p-modern' : 'p-keys', 'right');
  await d.press('ok');
  assert(await page.evaluate((p) => (p ? window.dev.input.controls.pad.hop[0] === 0 : window.dev.input.controls.kb1.hop[0] === 'Space' && window.dev.input.controls.kb2.hop[0] === 'KeyM'), pad), `${kind}: reset`);
  await d.press('back', 'back');
  await d.expect('menu');

  // online: create, configure, ready, leave; join by code, wrong code first
  await d.to('online');
  await d.press('ok');
  await d.to('create');
  await d.press('right', 'ok');
  await sleep(220);
  await d.expect('room');
  assert(await page.evaluate(() => window.dev.net.room.public && window.dev.net.room.amHost), `${kind}: public room`);
  await d.to('bots');
  await d.press('right');
  await d.to('ready');
  await d.press('ok');
  assert(await page.evaluate(() => window.dev.net.room.bots === 4 && window.dev.net.room.players[0].ready), `${kind}: host controls`);
  await d.to('copy', 'left');
  await d.press('ok');
  await sleep(60);
  assert((await page.evaluate(() => navigator.clipboard.readText())).endsWith('?room=QKZD'), `${kind}: link not copied`);
  await d.press('back');
  await d.expect('online');
  await d.to('join');
  await d.press('ok');
  await d.expect('join');
  if (pad) {
    // up from an empty slot is Z
    for (let i = 0; i < 4; i++) await d.press('up', 'ok');
    await sleep(200);
    const err = await page.evaluate(() => document.querySelector('.join .status').textContent);
    assert(/no room/.test(err), `${kind}: error not shown (${err})`);
    await d.press('down', 'start');
  } else {
    await page.keyboard.type('zzzz');
    await page.keyboard.press('Enter');
    await sleep(200);
    assert(/no room/.test(await page.evaluate(() => document.querySelector('.join .status').textContent)), 'keyboard: error not shown');
    await page.keyboard.type('a');
    await page.keyboard.press('Enter');
  }
  await sleep(220);
  await d.expect('room', 'after joining');
  assert((await page.evaluate(() => window.dev.net.room.code)) === 'ZZZA', `${kind}: code ${await page.evaluate(() => window.dev.net.room.code)}`);
  await d.press('back', 'back');
  await d.expect('menu');

  // a whole race: set up, start, pause, options, resume, results, change course, menu
  await d.to('race');
  await d.press('ok');
  // one to the left is the locked course: it must refuse to start
  await d.to('track');
  await d.press('left');
  await d.to('start');
  await d.press('ok');
  await d.expect('setup', 'locked course');
  assert(!(await calls(page, 'startRace')).length, `${kind}: started a locked course`);
  for (const id of ['track', 'difficulty', 'bots', 'fighting']) {
    await d.to(id);
    await d.press('left');
  }
  await d.to('start');
  await d.press('ok');
  await sleep(300);
  const cfg = (await calls(page, 'startRace')).at(-1);
  assert(cfg && cfg.track === 'redwall' && cfg.bots === 6 && cfg.difficulty === 0 && cfg.fighting === false, `${kind}: race config ${JSON.stringify(cfg)}`);
  await d.expect('', 'racing');
  assert(await page.evaluate(() => document.querySelector('.hud.up .vp') !== null), `${kind}: HUD not shown`);
  await page.evaluate((p) => window.dev.pause(p ? 'pad:0' : 'kb1'), pad);
  await d.frames();
  await d.expect('pause');
  await d.glyphs();
  await d.to('options');
  await d.press('ok');
  await d.expect('options');
  await d.press('back');
  await d.expect('pause');
  await d.to('resume');
  await d.press('ok');
  await d.expect('', 'resumed');
  assert((await calls(page, 'resume')).length === 1, `${kind}: resume`);
  await page.evaluate(() => window.dev.ui.results(window.dev.results(1), window.dev.cfg(1), { time: 164.79, isNew: true }));
  await d.frames();
  await d.expect('results');
  await d.glyphs();
  await d.press('ok', 'ok', 'ok');
  await d.expect('results', 'while still tapping');
  d.silent.splice(-3);
  await calmDown();
  await d.press('ok');
  await sleep(100);
  await d.expect('', 'race again');
  await page.evaluate(() => window.dev.ui.results(window.dev.results(1), window.dev.cfg(1), null));
  await calmDown();
  await d.to('course', 'right');
  await d.press('ok');
  await d.expect('setup', 'change course');
  await d.press('back');
  await d.expect('menu');
  await d.press('back');
  await d.expect('title');

  assert(!d.silent.length, `${kind}: presses without a sound: ${d.silent.join(', ')}`);
  assert(!page.errors.length, `${kind}: page errors ${page.errors.join(' | ')}`);
  report.push(`${kind}: ${d.presses} presses, all with a sound`);
};

// ------------------------------------------------------------------ a whole cup on one device
const cup = (kind) => async () => {
  const pad = kind !== 'keyboard';
  const page = await app.open(`?pics${pad ? `&pads=${kind}` : ''}`);
  const d = new Driver(page, kind);
  const ids = () => page.evaluate(() => [...document.querySelectorAll('.screen:last-child [data-i]')].map((e) => e.dataset.i).join());
  await d.press('ok');
  await d.to('cup');
  await d.press('ok');
  await d.expect('cup');
  assert((await page.evaluate(() => [...document.querySelectorAll('.leg h3')].map((e) => e.textContent).join())) === 'Blackpine Drop,Redwall Canyon,Highline', `${kind}: three courses in order`);
  for (const id of ['difficulty', 'bots', 'fighting']) {
    await d.to(id);
    await d.press('left');
  }
  await d.to('start');
  await d.press('ok');
  await sleep(150);
  await d.expect('', 'cup race');
  const cfg = (await calls(page, 'startCup')).at(-1);
  assert(cfg.difficulty === 0 && cfg.bots === 6 && cfg.fighting === false && cfg.players.length === 1, `${kind}: cup config ${JSON.stringify(cfg)}`);

  // pause: restart and leave, no main menu; leaving asks first
  await page.evaluate((p) => window.dev.pause(p ? 'pad:0' : 'kb1'), pad);
  await d.frames();
  assert((await ids()) === 'resume,photo,restart,options,leave', `${kind}: pause in a cup offers ${await ids()}`);
  await d.to('leave');
  await d.press('ok');
  await d.expect('confirm');
  await d.glyphs();
  assert((await d.state()).focus === 'stay', `${kind}: the safe answer has the focus`);
  await d.press('ok');
  await d.expect('pause', 'stayed');
  await d.press('back');
  await d.expect('', 'back in the race');

  // results without "race again", then the table, then the next mountain
  await page.evaluate(() => window.dev.cupResults(1));
  await calmDown();
  await d.expect('results');
  assert((await ids()) === 'standings,watch,leave', `${kind}: results in a cup offer ${await ids()}`);
  await d.press('ok');
  await d.expect('standings');
  await d.glyphs();
  assert(/race 2 of 3/.test(await page.evaluate(() => document.querySelector('.upnext').textContent)) && (await page.evaluate(() => document.querySelector('.leg h3').textContent)) === 'Redwall Canyon', `${kind}: next mountain`);
  await calmDown();
  await d.press('back');
  await d.expect('confirm');
  await d.press('back');
  await d.expect('standings');
  // a failed start comes back to the table and says why
  await page.evaluate(() => (window.dev.failRace = 'The mountain did not load'));
  await d.press('ok');
  await calmDown();
  await d.expect('standings', 'after a failed start');
  assert(/did not load/.test(await page.evaluate(() => document.querySelector('.notes').textContent)), `${kind}: failure is told`);
  await page.evaluate(() => ((window.dev.failRace = ''), (window.dev.dudRace = true)));
  await d.press('ok');
  await calmDown();
  await d.expect('standings', 'after a start that led nowhere');
  await page.evaluate(() => (window.dev.dudRace = false));
  await d.press('ok');
  await sleep(150);
  await d.expect('', 'second race');
  assert((await calls(page, 'nextCupRace')).length === 3, `${kind}: next race`);

  // the last one: podium, own place, new cup, main menu
  await page.evaluate(() => window.dev.cupResults(3));
  await calmDown();
  assert((await ids()) === 'standings,watch', `${kind}: after the last race`);
  // back is not the replay, whatever stands last
  await d.press('back');
  await d.expect('podium');
  const end = await page.evaluate(() => ({ first: document.querySelector('.s1 .who span').textContent, yours: document.querySelector('.yours').textContent, rows: document.querySelectorAll('.srow.me').length, steps: document.querySelectorAll('.step').length }));
  assert(end.first === 'Sorrel' && /^1stYour place/.test(end.yours) && end.rows === 1 && end.steps === 3, `${kind}: podium ${JSON.stringify(end)}`);
  // the game calls menu() late, when its attract scene is up; by then I have walked on
  await page.evaluate(() => (window.dev.menuDelay = 300));
  await calmDown();
  await d.press('ok');
  await d.expect('cup', 'new cup');
  await d.press('up');
  const was = (await d.state()).focus;
  await sleep(400);
  assert((await d.state()).screen === 'cup' && (await d.state()).focus === was, `${kind}: a late menu() moved the player`);
  await page.evaluate(() => (window.dev.menuDelay = 0));
  assert((await calls(page, 'quitToMenu')).length === 1 && (await page.evaluate(() => window.dev.game.cup)) === null, `${kind}: the old cup is over`);
  await page.evaluate(() => (window.dev.cupResults(3, 1, {}, true), window.dev.click('standings')));
  const lost = await page.evaluate(() => [document.querySelector('.pleft h1').textContent, document.querySelector('.yours b').textContent, document.querySelectorAll('.step.me').length].join());
  assert(lost === 'Dunmore wins the cup,5th,0', `${kind}: somebody else wins: ${lost}`);
  await page.evaluate(() => window.dev.cupResults(2));
  await calmDown();
  await d.press('ok');
  await calmDown();
  await d.press('back');
  await d.expect('confirm');
  await d.press('right', 'ok');
  await d.expect('menu', 'left the cup');
  assert(!d.silent.length, `${kind}: presses without a sound: ${d.silent.join(', ')}`);
  assert(!page.errors.length, `${kind}: page errors ${page.errors.join(' | ')}`);
  report.push(`${kind}: a whole cup, ${d.presses} presses`);
};

// ------------------------------------------------------------------ photo mode, challenges, the page after a race
const extras = (kind) => async () => {
  const pad = kind !== 'keyboard';
  const page = await app.open(`?tracks=6${pad ? `&pads=${kind}` : ''}`);
  const d = new Driver(page, kind);
  const has = (name) => calls(page, name).then((c) => c.length);
  await d.press('ok');

  // challenges: the first open one has the focus, choosing it leads to its course, and back again
  await page.evaluate(() => window.dev.did(9));
  await d.to('challenges');
  await d.press('ok');
  let s = await d.expect('challenges');
  assert(s.focus === 'rb.jump', `${kind}: the first open challenge should have the focus, it is on ${s.focus}`);
  await d.glyphs();
  const board = await page.evaluate(() => ({ n: document.querySelectorAll('.ch').length, done: document.querySelectorAll('.ch.done').length, got: document.querySelectorAll('.run .got').length, text: document.querySelector('.chbar').textContent }));
  assert(board.n === 24 && board.done === 9 && board.got === 1 && /7 more for a carbon helmet/.test(board.text), `${kind}: challenge board ${JSON.stringify(board)}`);
  // every card can be reached with the cross alone
  const seen = new Set();
  for (let col = 0; col < 4; col++) {
    for (let i = 0; i < 6; i++) (await d.press('down'), seen.add((await d.state()).focus));
    await d.press('right');
  }
  assert(seen.size === 24, `${kind}: only ${seen.size} cards reached`);
  for (let i = 0; i < 4 && !(await d.state()).focus.startsWith('hl.'); i++) (await d.press('right'), await d.to('hl.storm').catch(() => {}));
  await d.to('hl.storm');
  await d.press('ok');
  await d.expect('setup');
  assert((await page.evaluate(() => window.dev.game.profile.track)) === 'highline', `${kind}: a challenge leads to its course`);
  await d.press('back');
  s = await d.expect('challenges');
  assert(s.focus === 'hl.storm', `${kind}: back to the same challenge, not ${s.focus}`);
  await d.press('back');

  // what they earn is on the rider page, and only that
  await d.to('rider');
  await d.press('ok');
  await d.to('shell');
  await d.press('right');
  assert((await page.evaluate(() => window.dev.game.profile.look.shell)) === 1, `${kind}: the earned finish can be worn`);
  await d.press('right');
  assert((await page.evaluate(() => window.dev.game.profile.look.shell)) === 1, `${kind}: the next one is not open yet`);
  assert(/for 16 challenges. You have 9/.test(await page.evaluate(() => document.querySelector('[data-i=shell]').textContent)), `${kind}: what is missing is told`);
  await d.press('back');

  // photo mode from the pause page: with its key, and as an entry
  await page.evaluate((p) => { const v = window.dev; v.startHud(v.cfg(1)); v.pause(p ? 'pad:0' : 'kb1'); }, pad);
  await d.frames();
  await d.glyphs();
  if (pad) await d.press('alt');
  else await page.keyboard.press('p');
  await d.frames();
  s = await d.expect('photo');
  assert(s.focus === 'save' && (await has('photo.open')) === 1, `${kind}: photo mode opens on "Save picture"`);
  // the mouse is always there beside a keyboard
  await d.glyphs(pad ? '.prompts, .moves' : '.prompts');
  const vis = () => page.evaluate(() => ({ hud: getComputedStyle(document.querySelector('.hud')).visibility, pause: getComputedStyle(document.querySelector('.screen.pause .slab')).visibility, panel: document.querySelector('.photo-mode .slab').getBoundingClientRect().width > 0, bar: document.querySelector('.prompts').getBoundingClientRect().width > 0, corner: document.querySelector('.corner').getBoundingClientRect().width > 0 }));
  let v = await vis();
  assert(v.hud === 'hidden' && v.pause === 'hidden' && v.panel && v.corner, `${kind}: only the panel is on show ${JSON.stringify(v)}`);
  // what moves the camera does not walk through the panel
  if (pad) {
    await page.evaluate(() => { window.dev.axis(0, 0, 1); window.dev.axis(0, 1, 1); });
    await sleep(300);
    await page.evaluate(() => { window.dev.axis(0, 0, 0); window.dev.axis(0, 1, 0); });
  } else for (const q of ['w', 'a', 's', 'd', 'q', 'e']) await page.keyboard.press(q);
  await d.frames();
  assert((await d.state()).focus === 'save', `${kind}: flying about moved the focus`);
  for (const [id, key, n, want] of [['look', 'right', 2, 'warm'], ['light', 'left', 2, -0.5], ['focus', 'right', 3, 0.3], ['tilt', 'left', 1, -3], ['lens', 'right', 3, 35], ['sign', 'right', 1, false]]) {
    await d.to(id, 'up');
    for (let i = 0; i < n; i++) await d.press(key);
    const got = await page.evaluate((i) => window.dev.game.photo.set[i], id);
    assert(got === want, `${kind}: ${id} should be ${want}, is ${got}`);
  }
  v = await vis();
  assert(!v.corner, `${kind}: without the name nothing stands in the corner`);
  await d.to('save');
  await d.press('ok');
  await sleep(250);
  assert((await has('photo.save')) === 1 && /gravity-feud-blackpine-1.png/.test(await page.evaluate(() => document.querySelector('.notes').textContent)), `${kind}: saving says what the file is called`);
  await d.to('hide', 'down');
  await d.press('ok');
  v = await vis();
  assert(!v.panel && !v.bar, `${kind}: hidden is hidden ${JSON.stringify(v)}`);
  await d.press('ok');
  v = await vis();
  assert(v.panel && v.bar && (await d.state()).focus === 'hide', `${kind}: any press brings the panel back and does nothing else`);
  await d.to('again', 'right');
  await d.press('ok');
  assert((await page.evaluate(() => JSON.stringify(window.dev.game.photo.set))) === '{"lens":20,"tilt":0,"focus":0,"light":0,"look":"plain","sign":false}' && /As it is/.test(await page.evaluate(() => document.querySelector('[data-i=look]').textContent)), `${kind}: starting over`);
  await d.press('back');
  await d.expect('pause', 'after the photo');
  assert((await has('photo.close')) === 1 && (await vis().catch(() => ({ pause: 'visible' }))).pause !== 'hidden', `${kind}: the pause page is back`);
  await d.to('photo');
  await d.press('ok');
  await d.expect('photo', 'by its entry');
  await d.press('back', 'back');
  await d.expect('', 'riding again');

  // results: the page about the race, by button and by shoulder button; and photos out of the replay
  await page.evaluate(() => { const v = window.dev, c = v.cfg(1); v.tell(v.story(1)); v.ui.results(v.results(1), c, null); });
  await calmDown();
  await d.press('tabR');
  await d.expect('report');
  await d.glyphs();
  const told = await page.evaluate(() => ({ own: document.querySelectorAll('.area .own').length, others: document.querySelectorAll('.area .ln').length, marks: document.querySelectorAll('.area .mk').length, names: document.querySelectorAll('.names span').length, secs: [...document.querySelectorAll('.sec em')].map((e) => e.textContent).join(' ') }));
  assert(told.own === 1 && told.others === 7 && told.marks === 3 && told.names === 8 && told.secs === '−0.42 +1.10 −0.03 +0.35 −2.60', `${kind}: race report ${JSON.stringify(told)}`);
  await d.press('back');
  s = await d.expect('results');
  await d.to('report', 'right');
  await d.press('ok');
  await d.expect('report');
  await d.press('ok');
  await d.expect('results', 'any button leaves the report');
  await d.to('watch', 'right');
  await d.press('ok');
  await d.expect('replay');
  await d.glyphs();
  const w0 = await has('watch');
  if (pad) await d.press('alt');
  else await page.keyboard.press('p');
  await d.frames();
  await d.expect('photo', 'out of the replay');
  await d.press('back');
  await d.expect('replay', 'back in the replay');
  assert((await has('watch')) === w0, `${kind}: the replay must not start over because of a photo`);
  await d.press('back');
  await d.expect('results');

  // the sign on the instruments
  await page.evaluate(() => { const v = window.dev; v.startHud(v.cfg(1)); v.ui.achieved(0, 'Win without a fall'); });
  // (it waits for half a second of calm, nine at the most)
  await page.waitForFunction(() => document.querySelector('.deed.on'), null, { timeout: 12000 }).catch(() => {});
  assert(/Challenge done.*Win without a fall/.test(await page.evaluate(() => document.querySelector('.deed.on')?.textContent ?? '')), `${kind}: a challenge is announced while riding`);
  // online the others ride on: no photo there
  await page.evaluate(() => { const v = window.dev; v.startHud(v.cfg(1, { online: { room: 'ABCD', slot: 0, host: true } })); v.pause('kb1'); });
  await d.frames();
  assert(!(await page.evaluate(() => !!document.querySelector('[data-i=photo]') || !!document.querySelector('.prompts [data-p=photo]'))), `${kind}: no photo mode while an online race goes on`);
  assert(!d.silent.length, `${kind}: presses without a sound: ${d.silent.join(', ')}`);
  assert(!page.errors.length, `${kind}: page errors ${page.errors.join(' | ')}`);
  report.push(`${kind}: photo mode, challenges, helmet finish and race report, ${d.presses} presses`);
};
const photoByMouse = async () => {
  const page = await app.open('?tracks=6');
  const st = () => page.evaluate(() => document.querySelector('.gf').dataset.screen);
  await page.evaluate(() => { const v = window.dev; v.startHud(v.cfg(2)); v.pause('kb2'); });
  await page.locator('[data-i=photo]').click();
  assert((await st()) === 'photo' && (await calls(page, 'photo.open')).at(-1) === 'kb2', 'photo mode is about whoever stopped the race');
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(420, 260, { steps: 4 });
  await page.mouse.up();
  const turned = (await calls(page, 'photo.turn')).reduce((a, q) => [a[0] + q[0], a[1] + q[1]], [0, 0]);
  assert(Math.abs(turned[0] - 120 / 720) < 0.01 && Math.abs(turned[1] + 40 / 720) < 0.01, `dragging turns the camera: ${turned}`);
  await page.mouse.wheel(0, -240);
  await sleep(60);
  assert((await calls(page, 'photo.closer')).at(-1) < 1, 'the wheel comes closer');
  const box = await page.locator('[data-i=focus] [data-track]').boundingBox();
  await page.mouse.click(box.x + box.width * 0.98, box.y + box.height / 2);
  assert((await page.evaluate(() => window.dev.game.photo.set.focus)) === 1 && (await calls(page, 'photo.turn')).length < 8, 'a slider moves, and the camera does not');
  await page.locator('[data-i=hide]').click();
  assert((await page.evaluate(() => document.querySelector('.photo-mode .slab').getBoundingClientRect().width)) === 0, 'hidden by mouse');
  // dragging still works while everything is hidden; a plain click brings the panel back
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(340, 300, { steps: 3 });
  await page.mouse.up();
  assert((await page.evaluate(() => document.querySelector('.photo-mode .slab').getBoundingClientRect().width)) === 0, 'still hidden after turning the camera');
  await page.mouse.click(300, 300);
  assert((await page.evaluate(() => document.querySelector('.photo-mode .slab').getBoundingClientRect().width)) > 0, 'a click brings the panel back');
  await page.evaluate(() => (window.dev.failRace = 'No room for the picture'));
  await page.locator('[data-i=save]').click();
  await sleep(250);
  assert(/No room/.test(await page.evaluate(() => document.querySelector('.notes').textContent)), 'a failed picture is told');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await sleep(60);
  assert((await st()) === '', 'riding again');
  // instruments: how many and how big, at once
  const g = (o) => page.evaluate((o) => { Object.assign(window.dev.game.settings.graphics, o); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => { const e = (q) => document.querySelector(q).getBoundingClientRect().height; r({ place: e('.plc'), speed: e('.kph'), ladder: e('.lad'), bar: e('.bar') }); }))); }, o);
  const all = await g({ hud: 'all', hudSize: 1 });
  const big = await g({ hudSize: 1.3 });
  const small = await g({ hudSize: 0.8 });
  const few = await g({ hud: 'few', hudSize: 1 });
  const none = await g({ hud: 'none' });
  assert(all.ladder > 0 && all.bar > 0 && big.place > all.place && small.place < all.place, `size of the instruments ${JSON.stringify({ all, big, small })}`);
  assert(few.place === all.place && few.speed > 0 && !few.ladder && !few.bar && !none.place && !none.speed, `number of instruments ${JSON.stringify({ few, none })}`);
  assert(!page.errors.length, `page errors ${page.errors.join(' | ')}`);
  report.push('photo mode by mouse in split screen, instruments: number and size');
};

// ------------------------------------------------------------------ public times, ghost, gap on the clock, cup for several
const timesAndGhost = async () => {
  const page = await app.open('?go=trial&pads=xbox,ps4');
  const screen = () => page.evaluate(() => document.querySelector('.gf').dataset.screen);
  const list = () => page.evaluate(() => ({ title: document.querySelector('.board10 .cap span').textContent, text: document.querySelector('.times').textContent, n: document.querySelectorAll('.t').length, me: document.querySelector('.t.me span')?.textContent, first: document.querySelector('.t em')?.textContent }));
  await page.evaluate(() => (window.dev.game.tracks[2].locked = false));
  await sleep(400);
  let b = await list();
  assert(b.title === 'Blackpine Drop' && b.n === 10 && b.me === 'Sorrel' && b.first === '2:30.07', `board ${JSON.stringify(b)}`);
  // a slow answer for the course I have left must not replace the one I am looking at
  await page.evaluate(() => (window.dev.boardDelay = { redwall: 900, highline: 40 }));
  await page.keyboard.press('e');
  await sleep(300);
  assert(/Fetching/.test((await list()).text), 'quiet loading state');
  await page.keyboard.press('e');
  await sleep(1100);
  b = await list();
  assert(b.title === 'Highline' && b.first === '2:29.07', `a late answer replaced the board: ${JSON.stringify(b)}`);
  // flicking through sends one question, not one per course
  const n0 = (await calls(page, 'board')).length;
  for (let i = 0; i < 6; i++) await page.keyboard.press('e');
  await sleep(400);
  assert((await calls(page, 'board')).length - n0 === 1, `six quick changes asked ${(await calls(page, 'board')).length - n0} times`);
  for (const [state, want] of [['none', 'No connection'], ['empty', 'Nobody yet. Be the first.']]) {
    await page.evaluate((s) => (window.dev.board = s), state);
    await page.keyboard.press('e');
    await sleep(1200);
    assert((await list()).text === want, `${state}: "${(await list()).text}"`);
  }
  // ghost choice, saved
  const saves = (await calls(page, 'save')).length;
  await page.locator('[data-i=ghost] [data-adj="1"]').click();
  await sleep(150);
  assert((await page.evaluate(() => window.dev.game.settings.ghost)) === 'best' && (await calls(page, 'save')).length > saves, 'ghost is chosen and saved');
  // my line is shown even from place twelve
  await page.evaluate(() => ((window.dev.board = 'long'), window.dev.trialResults()));
  await sleep(1300);
  assert((await screen()) === 'results' && (await page.evaluate(() => document.querySelector('.t.me b').textContent)) === '12' && (await list()).n === 10, 'own place below the first ten');
  assert((await page.evaluate(() => [...document.querySelectorAll('.acts [data-i]')].map((e) => e.dataset.i).join())) === 'again,watch,course,menu', 'trial result actions');

  // the gap to the ghost: right colour, at most five changes a second, gone without a ghost
  await page.evaluate(() => { const d = window.dev; d.startHud(d.cfg(1, { mode: 'trial', bots: 0, fighting: false })); d.over = { delta: -1.24 }; });
  await sleep(300);
  const gap = () => page.evaluate(() => { const e = document.querySelector('.dlt'); return { text: e.textContent, on: getComputedStyle(e).display !== 'none', ahead: e.classList.contains('up'), colour: getComputedStyle(e).color }; });
  let g = await gap();
  assert(g.on && g.ahead && g.text === '−1.24', `ahead ${JSON.stringify(g)}`);
  const good = g.colour;
  await page.evaluate(() => (window.dev.over = { delta: 0.8 }));
  await sleep(300);
  g = await gap();
  assert(g.on && !g.ahead && g.text === '+0.80' && g.colour !== good, `behind ${JSON.stringify(g)}`);
  const changes = await page.evaluate(async () => {
    const d = window.dev;
    let n = 0;
    const seen = new MutationObserver((m) => (n += m.length));
    seen.observe(document.querySelector('.dlt'), { characterData: true, subtree: true });
    const t = setInterval(() => (d.over = { delta: Math.random() * 3 - 1.5 }), 8);
    await new Promise((r) => setTimeout(r, 2000));
    clearInterval(t);
    seen.disconnect();
    return n;
  });
  assert(changes >= 5 && changes <= 11, `${changes} changes in two seconds`);
  await page.evaluate(() => (window.dev.over = { delta: null }));
  await sleep(80);
  assert(!(await gap()).on, 'no ghost, no gap');
  await page.evaluate(() => (window.dev.over = null));

  // a cup for four on one screen
  await page.evaluate(() => { const d = window.dev; d.ui.menu(); d.click('cup'); });
  await sleep(50);
  await page.locator('[data-i=players] [data-adj="1"]').click();
  assert((await screen()) === 'split', 'the players row opens the joining page');
  const tap = async (i) => { await page.evaluate((i) => window.dev.btn(i, 0, 1), i); await sleep(50); await page.evaluate((i) => window.dev.btn(i, 0, 0), i); await sleep(50); };
  for (let round = 0; round < 2; round++) {
    await tap(0);
    await tap(1);
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await sleep(50);
  }
  await tap(0);
  assert((await screen()) === 'cup' && (await page.evaluate(() => document.querySelectorAll('.crew span').length)) === 4, 'four riders on the cup page');
  await page.locator('[data-i=start]').click();
  await sleep(200);
  const cfg = (await calls(page, 'startCup')).at(-1);
  assert(cfg.players.map((p) => p.device).join() === 'pad:0,pad:1,kb1,kb2' && cfg.bots <= 4, `cup for four ${JSON.stringify(cfg.players.map((p) => p.device))}`);
  await page.evaluate(() => { const d = window.dev; d.cupResults(2, 4); d.click('standings'); });
  await sleep(100);
  assert((await page.evaluate(() => document.querySelectorAll('.srow.me').length)) === 4, 'every local player is marked');
  await sleep(900);
  const order = await page.evaluate(() => [...document.querySelectorAll('.srow:not(.hd)')].map((e) => Math.round(e.getBoundingClientRect().top)));
  assert(order.every((y, i) => !i || y > order[i - 1]), 'rows end in their new places');
  assert(!page.errors.length, `page errors ${page.errors.join(' | ')}`);
  report.push('public times (late, slow, empty, missing), ghost, gap on the clock, cup for four');
};

// ------------------------------------------------------------------ four devices
const four = async () => {
  const page = await app.open('?pads=xbox,ps4', [1512, 982]);
  const tap = async (i, b, ms = 40) => {
    await page.evaluate(([i, b]) => window.dev.btn(i, b, 1), [i, b]);
    await sleep(ms);
    await page.evaluate(([i, b]) => window.dev.btn(i, b, 0), [i, b]);
    await sleep(40);
  };
  const slots = () => page.evaluate(() => [...document.querySelectorAll('.slot')].map((s) => ({ in: s.classList.contains('in'), ready: s.classList.contains('ready'), glyphs: [...s.querySelectorAll('[data-g]')].map((g) => g.dataset.g), num: s.querySelector('.num')?.textContent })));
  await tap(0, 0);
  await tap(0, 13);
  await tap(0, 13);
  await tap(0, 0);
  let s = await slots();
  assert(['key:Space', 'key:Enter', 'xbox:A', 'ps:✕'].every((g) => s[0].glyphs.includes(g)), `empty slot should name every device: ${s[0].glyphs}`);
  await tap(0, 0);
  await tap(1, 0);
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await sleep(60);
  s = await slots();
  assert(s.every((q) => q.in), 'four devices should fill four slots');
  assert(s[0].glyphs.every((g) => g.startsWith('xbox:')) && s[1].glyphs.every((g) => g.startsWith('ps:')) && s[2].glyphs.includes('key:Space') && s[3].glyphs.includes('key:Enter'), `glyphs per slot ${JSON.stringify(s.map((q) => q.glyphs))}`);
  // colours never collide; numbers change; one leaves by holding back and comes in again
  await tap(1, 15);
  await page.keyboard.press('d');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await sleep(50);
  assert(Number((await slots())[3].num) === Number(s[3].num) + 1, 'number should change');
  await tap(1, 1, 60);
  assert((await slots())[1].in, 'a short press of back must not throw the player out');
  const left = (i) => page.waitForFunction((i) => !document.querySelectorAll('.slot')[i].classList.contains('in'), i, { timeout: 3000 }).then(() => true, () => false);
  await page.evaluate(() => window.dev.btn(1, 1, 1));
  assert(await left(1), 'holding back should leave the slot');
  await page.evaluate(() => window.dev.btn(1, 1, 0));
  await page.keyboard.down('Backspace');
  assert(await left(3), 'holding Backspace should free the right-hand keyboard slot');
  await page.keyboard.up('Backspace');
  await sleep(40);
  await tap(1, 0);
  await page.keyboard.press('Enter');
  await sleep(40);
  // all ready, on to the course, start
  await tap(0, 0);
  await tap(1, 0);
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await sleep(60);
  assert((await slots()).every((q) => q.ready), 'all four ready');
  await tap(0, 9);
  await page.waitForFunction(() => document.querySelector('.gf').dataset.screen === 'setup');
  await page.evaluate(() => (window.dev.game.profile.track = 'blackpine'));
  await tap(0, 9);
  await sleep(350);
  const cfg = (await calls(page, 'startRace')).at(-1);
  assert(cfg.players.map((p) => p.device).join() === 'pad:0,pad:1,kb1,kb2', `devices ${cfg.players.map((p) => p.device)}`);
  assert(new Set(cfg.players.map((p) => p.look.primary)).size === 4, 'four different colours');
  assert(cfg.players.slice(1).every((p) => p.look.tyres === 1 && p.look.suspension === 1 && /^#/.test(p.look.rims)), 'guests ride the standard bike');
  assert(cfg.players.length + cfg.bots <= 8, 'never more than eight riders');
  assert((await page.evaluate(() => document.querySelectorAll('.vp').length)) === 4, 'four viewports');
  // pull a plug
  await page.evaluate(() => window.dev.setPads(['xbox']));
  await sleep(80);
  const gone = await page.evaluate(() => ({ screen: document.querySelector('.gf').dataset.screen, text: document.querySelector('.gone.up')?.textContent }));
  assert(gone.screen === 'pause' && /Player 2/.test(gone.text ?? ''), `unplugging should pause: ${JSON.stringify(gone)}`);
  await tap(0, 0);
  assert((await page.evaluate(() => document.querySelector('.gf').dataset.screen)) === 'pause', 'cannot resume without the controller');
  await page.evaluate(() => window.dev.setPads(['xbox', 'ps4']));
  await sleep(60);
  await tap(0, 0);
  await page.waitForFunction(() => document.querySelector('.gf').dataset.screen === '');
  assert(!page.errors.length, `page errors ${page.errors.join(' | ')}`);
  report.push('four devices joined, left, rejoined, raced and survived an unplugged pad');
};

// ------------------------------------------------------------------ links, mouse, devices taking turns, less motion
const odds = async () => {
  const page = await app.open('?room=abcd&pads=ps4');
  const st = () => page.evaluate(() => document.querySelector('.gf').dataset.screen);
  assert(/ABCD/.test(await page.evaluate(() => document.querySelector('.press').textContent)), 'title should name the room');
  await page.evaluate(() => window.dev.btn(0, 9, 1));
  await page.waitForFunction(() => document.querySelector('.gf').dataset.screen === 'room');
  assert((await page.evaluate(() => window.dev.net.room.code + location.search)).startsWith('ABCD') && !(await page.evaluate(() => location.search)).includes('room'), 'deep link');
  // the room starts the race, and the result leads back to it
  await page.evaluate(() => ((window.dev.net.room.phase = 'countdown'), window.dev.say()));
  assert(await page.evaluate(() => !!document.querySelector('.starting.go')), 'start countdown');
  await page.evaluate(() => { const d = window.dev, c = d.cfg(1, { online: { room: 'ABCD', slot: 1, host: false } }); d.startHud(c); d.net.room.phase = 'lobby'; d.ui.results(d.results(1, true), c, null); });
  await sleep(60);
  await page.locator('[data-i=room]').click();
  assert((await st()) === 'room', 'online results return to the room');
  await page.evaluate(() => ((window.dev.net.room = null), window.dev.say('Connection lost. The room is gone.')));
  assert((await st()) === 'online' && /Connection lost/.test(await page.evaluate(() => document.querySelector('.notes').textContent)), 'losing the room');
  // mouse: whole way to a race, a slider, and glyphs that follow the hand
  await page.keyboard.press('Escape');
  await page.locator('[data-i=options]').click();
  await page.waitForFunction(() => document.querySelector('.gf').dataset.screen === 'options');
  await sleep(250);
  const box = await page.locator('[data-i=fov] [data-track]').boundingBox();
  await page.mouse.click(box.x + box.width * 0.99, box.y + box.height / 2);
  assert((await page.evaluate(() => window.dev.game.settings.graphics.fov)) >= 95, `slider follows the mouse: ${await page.evaluate(() => window.dev.game.settings.graphics.fov)}`);
  await page.locator('.tab', { hasText: 'How to ride' }).click();
  await page.locator('.pr[data-p=back]').click();
  assert((await st()) === 'menu', 'back by mouse');
  await page.keyboard.press('ArrowDown');
  await sleep(40);
  assert(await page.evaluate(() => !!document.querySelector('.prompts [data-g="key:Enter"]')), 'keyboard glyph after a key');
  await page.evaluate(() => window.dev.btn(0, 9, 0));
  await sleep(40);
  await page.evaluate(() => window.dev.btn(0, 13, 1));
  await sleep(60);
  assert(await page.evaluate(() => !!document.querySelector('.prompts [data-g="ps:✕"]')), 'PlayStation glyph after a pad press');
  await page.evaluate(() => document.documentElement.classList.add('calm'));
  await sleep(400);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await sleep(30);
  const slow = await page.evaluate(() => document.getAnimations().filter((a) => a.effect.getComputedTiming().duration > 2).length);
  assert(slow === 0, `${slow} animations still run with less motion`);
  assert(!page.errors.length, `page errors ${page.errors.join(' | ')}`);
  report.push('deep link, room round trip, mouse, changing devices, less motion');
};

// ------------------------------------------------------------------ one course or three, with and without pictures
const courses = async () => {
  const at = (page, js) => page.evaluate(js);
  const go = async (page, ...keys) => {
    for (const k of keys) {
      await page.keyboard.press(k);
      await sleep(60);
    }
  };
  const one = await app.open('?tracks=1&pics');
  await go(one, 'Enter', 'Enter');
  assert(await at(one, () => !document.querySelector('[data-i=track]') && !document.querySelector('.picks') && !!document.querySelector('.course .photo')), 'one course: no choice offered, picture shown');
  await go(one, 'Enter');
  await sleep(250);
  assert((await calls(one, 'startRace')).length === 1, 'one course: starts');

  const three = await app.open('?pics');
  await go(three, 'Enter', 'Enter', 'e');
  assert(await at(three, () => window.dev.game.profile.track === 'redwall' && document.querySelector('.picks .at').textContent === 'Redwall Canyon' && document.querySelectorAll('.picks span').length === 3), 'three courses: the chosen one is marked');
  await three.locator('.picks span', { hasText: 'Blackpine' }).click();
  assert(await at(three, () => document.querySelector('.course h2').textContent === 'Blackpine Drop'), 'three courses: chosen by mouse');
  // a missing file must not leave a hole
  await at(three, () => (window.dev.game.tracks[1].image = '/no/such/picture.webp'));
  await go(three, 'e');
  await three.waitForFunction(() => !document.querySelector('.course .photo') && !document.querySelector('.course.pictured'), null, { timeout: 3000 });
  // rider pages by mouse
  await go(three, 'Escape');
  await three.locator('[data-i=rider]').click();
  await three.locator('.tab[data-tab=bike]').click();
  await sleep(200);
  await three.locator('[data-i=suspension] [data-adj="-1"]').click();
  await three.locator('[data-i=rims] [data-k="5"]').click();
  assert(await at(three, () => window.dev.game.profile.look.suspension === 0 && window.dev.game.profile.look.rims === '#ffc914'), 'bike page by mouse');
  await go(three, 'Escape');
  // the room shows the course it is on
  await at(three, async () => { await window.dev.net.create({ public: false }); const d = window.dev, c = d.cfg(1, { online: { room: 'QKZD', slot: 0, host: true } }); d.startHud(c); d.ui.results(d.results(1, true), c, null); });
  await three.locator('[data-i=room]').click();
  assert(await at(three, () => document.querySelector('.venue h2').textContent === 'Blackpine Drop' && !!document.querySelector('.venue .photo')), 'room: picture of the course');
  await at(three, () => window.dev.net.configure({ track: 'redwall' }));
  assert(await at(three, () => document.querySelector('.venue h2').textContent === 'Redwall Canyon'), 'room: follows the host');
  const real = [...one.errors, ...three.errors].filter((e) => !/404|Failed to load resource/.test(e));
  assert(!real.length, `page errors ${real.join(' | ')}`);
  report.push('one and three courses, pictures present and missing, bike page and room card');
};

// ------------------------------------------------------------------ nothing overflows
const fits = (size) => async () => {
  const page = await app.open('?pads=ps4&pics', size);
  const bad = [];
  const look = async (what, long = false) => {
    await sleep(50);
    for (const b of await overflow(page, long)) bad.push(`${what}: ${b}`);
  };
  const k = async (...keys) => {
    for (const q of keys) {
      await page.keyboard.press(q);
      await sleep(25);
    }
  };
  await page.addStyleTag({ content: '.gf *, .gf *::before { animation-duration: 1ms !important; animation-delay: 0s !important }' });
  for (const long of [false, true]) {
    const tag = long ? ' (longest names)' : '';
    if (long) await page.evaluate(() => { const d = window.dev; d.game.profile.look.name = 'WWWWWWWWWWWW'; d.game.profile.look.number = 88; });
    await look('title' + tag, long);
    await k('Enter');
    await look('menu' + tag, long);
    const open = { race: [], split: ['Enter', 'Space'], online: [], trial: ['e', 'e'], rider: ['e', 'ArrowUp', 'ArrowUp', 'd'], options: ['e', 'e', 'e', 'e', 'e'], credits: [], cup: [], challenges: [] };
    for (const id in open) {
      await page.evaluate((id) => { const i = document.querySelector(`[data-i=${id}]`); i.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); }, id);
      await look(id + tag, long);
      for (const q of open[id]) {
        await k(q);
        await look(`${id} ${q}` + tag, long);
      }
      if (id === 'split') await page.evaluate(() => window.dev.ui.menu());
      else await k('Escape');
      await page.waitForFunction(() => document.querySelector('.gf').dataset.screen === 'menu');
    }
    // the pad drawing in every shape and layout
    await page.evaluate(() => document.querySelector('[data-i=options]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    await page.evaluate(() => [...document.querySelectorAll('.tab')][4].click());
    for (let i = 0; i < 6; i++) {
      await look(`controls ${i}` + tag, long);
      await k('ArrowRight');
      if (i === 2) await k('ArrowDown', 'ArrowRight', 'ArrowUp');
    }
    await k('ArrowDown', 'ArrowDown', 'Enter');
    await look('binds' + tag, long);
    await k('Escape', 'Escape');
    // room, as host and as guest, full of people
    await page.evaluate(async (long) => {
      const d = window.dev;
      d.net.room = await d.net.create({ public: true });
      const me = d.net.room.players[0];
      for (let i = 1; i < 8; i++) d.net.room.players.push({ ...me, slot: i, me: false, host: false, name: long ? 'MWMWMWMWMWMW' : 'Oleander', ping: 238, ready: i % 2 === 0 });
      d.say();
    }, long);
    await page.evaluate(() => { const d = window.dev; d.ui.menu(); });
    for (const online of [true]) {
      await page.evaluate(() => { const d = window.dev, c = d.cfg(1, { online: { room: 'QKZD', slot: 0, host: true } }); d.startHud(c); d.ui.results(d.results(1, true), c, null); });
      await look('online results' + tag, long);
      await page.evaluate(() => document.querySelector('[data-i=room]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
      await look('room' + tag, long);
    }
    await page.evaluate(() => ((window.dev.net.room = null), window.dev.say()));
    // instruments: every state at once, one to four viewports
    // nobody splits the picture of a phone
    for (const [n, side] of size[1] < 480 ? [[1]] : [[1], [2], [2, true], [3], [4]]) {
      await page.evaluate(([n, side, long]) => {
        const d = window.dev;
        d.game.settings.graphics.showFps = true;
        const c = d.cfg(n);
        if (long) c.players.forEach((p) => (p.look = { ...p.look, name: 'WWWWWWWWWWWW', number: 88 }));
        d.startHud(c, side);
        d.over = { place: 8, weapon: 4, ammo: 3, score: 128450, speed: 31, airTime: 2.4, balance: 0.2, wrongWay: false, time: 754.3 };
      }, [n, !!side, long]);
      await sleep(40);
      const who = long ? 'WWWWWWWWWWWW' : 'Dunmore';
      await page.evaluate(([n, who]) => {
        const d = window.dev;
        for (let v = 0; v < n; v++) {
          d.event(v, { t: 'trick', id: 0, name: 'Tail Whip + Double Backflip + No Hander', points: 13420, combo: 12 }, true);
          d.event(v, { t: 'trick', id: 0, name: 'Superman + No Footer', points: 840, combo: 2 }, true);
          d.event(v, { t: 'land', id: 0, impact: 1, quality: 'perfect', airTime: 2 }, true);
          d.event(v, { t: 'checkpoint', id: 0, index: 2, time: 662.31 }, true);
          d.event(v, { t: 'hit', id: 0, by: 1, weapon: 3, side: 1, down: true }, true, who);
          d.event(v, { t: 'hit', id: 0, by: 1, weapon: 3, side: 1, down: false }, false, who);
        }
      }, [n, who]);
      await sleep(200);
      await look(`hud ${n}${side ? ' side by side' : ''}` + tag, long);
      await page.evaluate(() => (window.dev.over = { down: true, downLeft: 1.4, place: 8 }));
      await look(`hud ${n} down` + tag, long);
      await page.evaluate(() => (window.dev.over = { finished: true, place: 8, time: 754.31, wrongWay: false }));
      await look(`hud ${n} finished` + tag, long);
      if (n === 4) {
        await page.evaluate(() => window.dev.pause('pad:0'));
        await look('pause' + tag, long);
        await page.evaluate((c) => { const d = window.dev, c4 = d.cfg(4); d.ui.results(d.results(4), c4, { time: 163.42, isNew: true }); });
        await look('results of four' + tag, long);
      }
      await page.evaluate(() => (window.dev.over = null));
    }
    // everything as large as it gets, and only a part of it
    for (const [n, hud, hudSize] of [[1, 'all', 1.3], [4, 'all', 1.3], [1, 'all', 0.8], [2, 'few', 1.3]]) {
      if (n > 1 && size[1] < 480) continue;
      await page.evaluate(([n, hud, hudSize]) => {
        const d = window.dev;
        Object.assign(d.game.settings.graphics, { hud, hudSize });
        d.startHud(d.cfg(n));
        d.over = { place: 8, weapon: 4, ammo: 3, score: 128450, speed: 31, airTime: 2.4, balance: 0.2, time: 754.3 };
        for (let v = 0; v < n; v++) d.ui.achieved(v, 'Reach the finish with dry feet: stay out of both streams');
      }, [n, hud, hudSize]);
      await sleep(240);
      await look(`hud ${n}, ${hud}, ${hudSize}` + tag, long);
      const meet = await page.evaluate(() => [...document.querySelectorAll('.vp')].flatMap((v) => {
        const r = (q) => v.querySelector(q).getBoundingClientRect();
        const cross = (a, b) => a.width && b.width && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
        return [['.c-tl', '.c-tr'], ['.c-tl', '.lad'], ['.c-tr', '.spd'], ['.lad', '.spd'], ['.clk', '.plc']].filter(([a, b]) => cross(r(a), r(b))).map((q) => q.join(' meets '));
      }));
      for (const q of meet) bad.push(`hud ${n}, ${hud}, ${hudSize}${tag}: ${q}`);
    }
    await page.evaluate(() => { Object.assign(window.dev.game.settings.graphics, { hud: 'all', hudSize: 1 }); window.dev.over = null; });
    // photo mode and the page about the race, for one, for four and against the clock
    await page.evaluate(() => { const d = window.dev; d.startHud(d.cfg(1)); d.pause('kb1'); d.click('photo'); });
    await look('photo mode' + tag, long);
    await page.evaluate(() => document.querySelector('[data-i=look]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    for (let i = 0; i < 4; i++) await k('ArrowRight');
    await look('photo mode, last look' + tag, long);
    for (const n of [1, 4, 0, 1.5]) {
      await page.evaluate(([m, long]) => {
        const d = window.dev;
        // 1.5: everything a single rider can win in one race, all of it in one column
        const n = Math.floor(m);
        const c = d.cfg(n || 1, n ? {} : { mode: 'trial', bots: 0, fighting: false });
        if (long) c.players.forEach((p) => (p.look = { ...p.look, name: 'WWWWWWWWWWWW' }));
        d.startHud(c);
        const t = d.story(n || 1, n ? 8 : 1);
        if (long) (t.riders.forEach((r) => r.trick && (r.trick = { name: 'Double Backflip + Tail Whip + No Hander + One Hander', points: 13420 })), (t.done = ['Come through the first gate last, and win', 'Reach the finish with dry feet: stay out of both streams', 'Win without a fall']));
        d.tell(t);
        const course = d.game.tracks.find((q) => q.id === c.track);
        if (m === 1.5) (course.medals = [154, 168, 185]), (t.done = ['Come through the first gate last, and win', 'Make three perfect landings in one race']), d.tell(t);
        d.ui.results(d.results(n || 1).slice(0, n ? 8 : 1), c, { time: m === 1.5 ? 154.6 : 163.42, isNew: true });
      }, [n, long]);
      if (n === 1.5) {
        await sleep(80);
        const s = await page.evaluate(() => ({ low: Math.round(document.querySelector('.results .did').getBoundingClientRect().bottom), high: innerHeight, medal: !!document.querySelector('.results .won'), goal: !!document.querySelector('.results .goal') }));
        if (!s.medal || !s.goal || s.low > s.high) bad.push(`results with everything${tag}: ${JSON.stringify(s)}`);
        await page.evaluate(() => window.dev.game.tracks.forEach((q) => delete q.medals));
      }
      await look(`results with a report, ${n || 'trial'}` + tag, long);
      await page.evaluate(() => window.dev.click('report'));
      await look(`report ${n || 'trial'}` + tag, long);
    }
    await page.evaluate(() => window.dev.tell(null));
    // cup and time trial, alone and with four
    await page.evaluate((long) => (window.dev.board = long ? 'long' : 'ok'), long);
    for (const n of [1, 4])
      for (const round of [1, 2, 3]) {
        await page.evaluate(([n, round, long]) => {
          const d = window.dev;
          const players = d.cfg(n).players.map((p) => (long ? { ...p, look: { ...p.look, name: 'WWWWWWWWWWWW' } } : p));
          d.cupResults(round, n, { players });
        }, [n, round, long]);
        await look(`cup result ${round}, ${n} players` + tag, long);
        await page.evaluate(() => window.dev.click('standings'));
        await sleep(800);
        await look(`cup ${round < 3 ? 'standings' : 'podium'} ${round}, ${n} players` + tag, long);
        if (round === 1 && n === 1) {
          await k('Escape');
          await look('leave the cup?' + tag, long);
        }
      }
    await page.evaluate(() => { const d = window.dev; d.game.settings.shareTimes = false; d.trialResults(); });
    await sleep(350);
    await look('trial result' + tag, long);
    await page.evaluate(() => { const d = window.dev; d.startHud(d.cfg(1, { mode: 'trial', bots: 0, fighting: false })); d.over = { delta: 123.45, score: 128450, time: 754.3 }; d.event(0, { t: 'checkpoint', id: 0, index: 2, time: 662.31 }, true); });
    await sleep(250);
    await look('hud time trial' + tag, long);
    await page.evaluate(() => (window.dev.over = null));
    await page.evaluate(() => window.dev.ui.title());
  }
  assert(!page.errors.length, `page errors ${page.errors.join(' | ')}`);
  const list = [...new Set(bad)];
  assert(!list.length, `${size.join('x')}: ${list.length} problems\n      ${list.slice(0, 14).join('\n      ')}`);
  report.push(`${size.join('x')}: no text cut off, outside, or under the prompts`);
};

// ------------------------------------------------------------------ cost
// whatever happens at the same moment: besides place, clock and speed never more than two things on the instruments, and nothing is lost
const twoAtOnce = async () => {
  for (const [n, size] of [[1, [1280, 720]], [4, [1440, 900]]]) {
    const page = await app.open('', size);
    await page.evaluate((n) => { const d = window.dev; d.startHud(d.cfg(n)); d.over = {}; }, n);
    const r = await page.evaluate((n) => new Promise((done) => {
      const d = window.dev;
      const vps = [...document.querySelectorAll('.vp')];
      const seen = { most: 0, which: '', deed: false, hint: 0 };
      const showing = (v) => ['.down', '.wrong', '.call', '.cnt', '.bal', '.fin', '.toast', '.spl', '.lee', '.air', '.fr', '.hint', '.deed'].flatMap((q) => [...v.querySelectorAll(q)].filter((e) => { const c = getComputedStyle(e); return c.visibility === 'visible' && c.display !== 'none'; }).map(() => q));
      // the same dice every time
      let dice = 7;
      const roll = () => (dice = (dice * 16807) % 2147483647) / 2147483647;
      const who = { a: 'Oskar Lindqvist', b: 'Tamsin Vale' };
      const t0 = performance.now();
      let next = 0;
      for (let v = 0; v < n; v++) d.ui.achieved(v, 'Win without a fall');
      const look = () => {
        // what the last picture showed: by now the instruments have dealt with everything from the round before
        for (const v of vps) {
          const on = showing(v);
          if (on.length > seen.most) (seen.most = on.length), (seen.which = on.join(' '));
          if (on.includes('.deed')) seen.deed = true;
          if (on.includes('.hint')) seen.hint++;
        }
        const t = (performance.now() - t0) / 1000;
        const calm = t > 9;
        if (t > next && !calm) {
          next = t + 0.12;
          Object.assign(d.over, { airTime: roll() < 0.4 ? 1.2 : 0, lee: roll() < 0.6 ? 1 : 0, manual: 0, chain: 1 + Math.floor(roll() * 4), chainLeft: 0.8, balance: roll() < 0.15 ? 0.2 : 1 });
          const v = Math.floor(roll() * n);
          const e = [
            [{ t: 'trick', id: 0, name: 'Superman', points: 1350, combo: 2 }, true],
            [{ t: 'flow', id: 0, kind: 'sling', points: 170, combo: 2, time: 0 }, true],
            [{ t: 'land', id: 0, quality: 'perfect', airTime: 1.4 }, true],
            [{ t: 'hit', id: 1, by: 0, weapon: 3, down: false }, true, who.a],
            [{ t: 'hit', id: 1, by: 0, weapon: 3, down: true }, true, who.b],
            [{ t: 'hit', id: 0, by: 1, weapon: 1, down: false }, false, who.b],
            [{ t: 'checkpoint', id: 0, index: 2, time: 87.93 }, true],
            [{ t: 'pickup', id: 0, kind: 'rush' }, true],
          ][Math.floor(roll() * 8)];
          d.ui.event(v, ...e);
          // as the coach does it: only when there is room
          d.ui.hint(v, roll() < 0.5 && !d.ui.busy(v) ? 'Tight corner: {brake} to brake' : null);
        }
        if (calm) {
          Object.assign(d.over, { airTime: 0, lee: 0, manual: 0, chain: 0, balance: 1 });
          for (let v = 0; v < n; v++) d.ui.hint(v, t > 13.4 && !d.ui.busy(v) ? 'Tight corner: {brake} to brake' : null);
        }
        t < 14.5 ? requestAnimationFrame(look) : done(seen);
      };
      requestAnimationFrame(look);
    }), n);
    assert(r.most === 2, `${n} players: ${r.most} things at once: ${r.which}`);
    assert(r.deed, `${n} players: the challenge is told in the end`);
    assert(r.hint > 0, `${n} players: a hint comes when it is calm`);
    await page.close();
  }
};
const cost = async () => {
  const page = await app.open('', [1512, 982]);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const m = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((q) => [q.name, q.value]));
  for (const n of [1, 4]) {
    await page.evaluate((n) => window.dev.startHud(window.dev.cfg(n)), n);
    await sleep(600);
    // script only, back to back
    const js = await page.evaluate(() => { window.dev.bench(3000); return window.dev.bench(6000); });
    // and in the real frame loop, with style, layout and paint of the overlay
    await page.evaluate(() => window.dev.resetCost());
    const f0 = await page.evaluate(() => performance.now());
    const a = await m();
    await sleep(3000);
    const b = await m();
    const live = await page.evaluate((f0) => ({ hud: window.dev.cost(), ms: performance.now() - f0 }), f0);
    const frames = await page.evaluate(() => window.dev.input && 0) || Math.round(live.ms / 16.67);
    const layouts = b.LayoutCount - a.LayoutCount;
    report.push(`HUD ×${n}: ${(js * 1000).toFixed(1)} µs script per frame back to back, ${(live.hud * 1000).toFixed(0)} µs in the live loop; ${layouts} layouts in ~${frames} frames (${((b.LayoutDuration - a.LayoutDuration) * 1e6 / frames).toFixed(1)} µs/frame), style ${((b.RecalcStyleDuration - a.RecalcStyleDuration) * 1e6 / frames).toFixed(0)} µs/frame`);
    assert(js < 0.2, `HUD script costs ${js.toFixed(3)} ms per frame`);
    assert(layouts < 12, `HUD caused ${layouts} layouts in three calm seconds`);
  }
};

const tests = { 'two at once': twoAtOnce, 'xbox pad only': walk('xbox'), 'ps4 pad only': walk('ps4'), 'keyboard only': walk('keyboard'), 'cup, xbox pad': cup('xbox'), 'cup, ps4 pad': cup('ps4'), 'cup, keyboard': cup('keyboard'), 'extras, xbox pad': extras('xbox'), 'extras, ps4 pad': extras('ps4'), 'extras, keyboard': extras('keyboard'), 'extras by mouse': photoByMouse, 'times, ghost, cup for four': timesAndGhost, 'four devices': four, 'links, mouse, devices': odds, 'courses, bike by mouse': courses, 'fits 1280x720': fits([1280, 720]), 'fits 1512x982': fits([1512, 982]), 'fits 1920x1080': fits([1920, 1080]), 'fits a phone 844x390': fits([844, 390]), 'fits half a window 820x720': fits([820, 720]) };
const only = process.argv[2];
const t0 = Date.now();
let failed = 0;
const run = async (name, fn) => {
  const t = Date.now();
  try {
    await fn();
    console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)\n      ${e.message}`);
  }
};
const queue = Object.entries(tests).filter(([n]) => !only || n.includes(only));
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let q; (q = queue.shift()); ) await run(...q);
}));
// alone, so that nothing else disturbs the clock
if (!only || 'cost'.includes(only)) await run('cost', cost);
await app.close();
for (const r of report) console.log('      ' + r);
console.log(failed ? `${failed} failed` : `all passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(failed ? 1 : 0);
