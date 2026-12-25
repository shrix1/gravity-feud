/**
 * Interface tests: node tests/ui/run.mjs [filter]
 * Walks every menu with only an Xbox pad, only a PS4 pad and only the keyboard, joins four devices, rebinds, checks that no text
 * overflows at three window sizes, and measures what the HUD costs.
 */
import { assert, boot, Driver, overflow, sleep } from './lib.mjs';

const app = await boot();
const calls = (page, name) => page.evaluate((n) => window.dev.calls.filter((c) => c[0] === n).map((c) => c[1]), name);
const report = [];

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
  for (const [id, screen] of [['race', 'setup'], ['trial', 'setup'], ['split', 'split'], ['online', 'online'], ['rider', 'rider'], ['options', 'options'], ['credits', 'credits']]) {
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
  for (const p of ['picture', 'sound', 'controls', 'ride']) {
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
    await page.keyboard.press('m');
    await d.frames(3);
    assert((await page.evaluate(() => window.dev.input.controls.kb2.hop[0])) === 'KeyM', 'keyboard: right half rebinding');
    await d.press('left');
  }
  // the row of presets under the table: down to it, then along
  while (!(await d.state()).focus.startsWith('p-')) await d.press('down');
  await d.to(pad ? 'p-modern' : 'p-keys', 'right');
  await d.press('ok');
  assert(await page.evaluate((p) => (p ? window.dev.input.controls.pad.hop[0] === 0 : window.dev.input.controls.kb1.hop[0] === 'Space' && window.dev.input.controls.kb2.hop[0] === 'ShiftRight'), pad), `${kind}: reset`);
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
  await d.press('ok');
  await sleep(100);
  await d.expect('', 'race again');
  await page.evaluate(() => window.dev.ui.results(window.dev.results(1), window.dev.cfg(1), null));
  await d.frames();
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
    const open = { race: [], split: ['Enter', 'Space'], online: [], trial: ['e', 'e'], rider: ['e', 'ArrowUp', 'ArrowUp', 'd'], options: ['e', 'e', 'e'], credits: [] };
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
    await page.evaluate(() => [...document.querySelectorAll('.tab')][2].click());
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
    for (const [n, side] of [[1], [2], [2, true], [3], [4]]) {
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
    await page.evaluate(() => window.dev.ui.title());
  }
  assert(!page.errors.length, `page errors ${page.errors.join(' | ')}`);
  const list = [...new Set(bad)];
  assert(!list.length, `${size.join('x')}: ${list.length} problems\n      ${list.slice(0, 14).join('\n      ')}`);
  report.push(`${size.join('x')}: no text cut off, outside, or under the prompts`);
};

// ------------------------------------------------------------------ cost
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

const tests = { 'xbox pad only': walk('xbox'), 'ps4 pad only': walk('ps4'), 'keyboard only': walk('keyboard'), 'four devices': four, 'links, mouse, devices': odds, 'courses, bike by mouse': courses, 'fits 1280x720': fits([1280, 720]), 'fits 1512x982': fits([1512, 982]), 'fits 1920x1080': fits([1920, 1080]) };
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
