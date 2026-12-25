/**
 * Every row on every options page, one after the other: it answers to mouse, keyboard and pad, the running race reacts to it, and it
 * is still there after a reload. A slider that moves and does nothing is a lie, and this is where it gets caught.
 * node tests/e2e/settings.mjs [rows] [race] [hands]
 */
import { chrome, fakePads, open, report, servers, sleep } from './lib.mjs';

const srv = process.env.URL ? { url: process.env.URL, stop: () => {} } : await servers();
const { ctx, close } = await chrome({ width: 1280, height: 800 });
let bad = 1;
const parts = process.argv.length > 2 ? process.argv.slice(2) : ['rows', 'race', 'hands'];
try {
  const checks = [];
  const push = checks.push.bind(checks);
  if (process.env.V) checks.push = (c) => (console.log(c[1] ? '  +' : '  -', c[0], c[2] ?? ''), push(c));
  let p = await open(ctx, srv.url, { init: fakePads(['xbox']) });
  const g = (f, a) => p.evaluate(f, a);
  const press = async (k, wait = 160) => (await p.keyboard.press(k, { delay: 60 }), await sleep(wait));
  const pad = async (b, wait = 160) => (await g((n) => window.__press(0, n), b), await sleep(90), await g((n) => window.__press(0, n, 0), b), await sleep(wait));
  const settings = () => g(() => JSON.parse(JSON.stringify(window.__game.settings)));
  /** paths of everything that differs */
  const diff = (a, b, at = '') => (a && b && typeof a === 'object' ? Object.keys({ ...a, ...b }).flatMap((k) => diff(a[k], b[k], at ? `${at}.${k}` : k)) : a === b ? [] : [at]);
  const row = (id) => p.locator(`[data-i="${id}"]`);
  const text = (id) => row(id).locator('.val').innerText();
  const page = async (name) => {
    await p.locator('.tab', { hasText: name }).click();
    await sleep(220);
  };

  // a race under way, paused, options opened from there
  await press('Enter');
  await g(() => {
    const q = window.__game;
    return q.startRace({ mode: 'race', track: 'blackpine', players: [{ device: 'kb1', look: q.profile.look }], bots: 3, difficulty: 1, fighting: true, light: 'day' });
  });
  await p.waitForFunction('window.__game.race?.sim.phase === "race"', null, { timeout: 40000 });
  await p.keyboard.down('KeyW');
  await sleep(3500);
  const optionsOpen = async () => {
    await p.keyboard.up('KeyW');
    await press('Escape', 350);
    await p.getByText('Options', { exact: true }).first().click();
    await sleep(350);
  };
  const ride = async (ms = 900) => {
    for (let i = 0; i < 4 && (await g(() => window.__game.paused)); i++) await press('Escape', 300);
    await p.keyboard.down('KeyW');
    await sleep(ms);
  };
  await optionsOpen();

  /** what the game itself says about each setting, read while riding */
  const probe = {
    quality: () => g(() => window.__game.level.shadow),
    scale: () => g(() => document.querySelector('canvas.view').width),
    fov: () => g(() => Math.round(window.__game.race.cams[0].baseFov)),
    blur: () =>
      g(async () => {
        const v = window.__game.views[0].u.shutter;
        let m = 0;
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          m = Math.max(m, v.value);
        }
        return Number(m.toFixed(2));
      }),
    shake: () => g(() => window.__game.race.cams[0].shakeAmount),
    camera: () => g(() => { const q = window.__game; const r = q.race.sim.riders[q.race.humans()[0]].s; const c = q.views[0].camera.position; return `${q.race.cams[0].reach}: ${Math.hypot(c.x - r.x, c.y - r.y, c.z - r.z).toFixed(1)} m behind`; }),
    drops: () => g(async () => { const l = window.__game.views[0].lens; l.hit(1, 0); for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r)); return l.drops.length > 0; }),
    hud: () => g(() => [...document.querySelectorAll('.hud .vp > *')].filter((e) => getComputedStyle(e).display !== 'none').length),
    hudsize: () => g(() => Math.round(document.querySelector('.hud .kph').getBoundingClientRect().height)),
    units: () => g(() => (document.querySelector('.kph').innerText.includes('mph') ? 'mph' : 'km/h')),
    fps: () => g(() => /fps/i.test(document.querySelector('.hud').innerText)),
    calm: () => g(() => document.documentElement.classList.contains('calm')),
    master: () => g(() => Number(window.__game.audio.graph.volume.gain.value.toFixed(2))),
    sfx: () => g(() => Number(window.__game.audio.graph.sfx.gain.value.toFixed(3))),
    music: () => g(() => Number(window.__game.audio.graph.song.gain.value.toFixed(3))),
    ambience: () => g(() => Number(window.__game.audio.graph.amb.gain.value.toFixed(3))),
    assist: () => g(() => window.__game.race.sim.riders[window.__game.race.humans()[0]].assist),
  };
  const pages = {
    Picture: ['quality', 'scale', 'fov', 'camera', 'shake', 'blur', 'drops', 'calm'],
    Instruments: ['hud', 'hudsize', 'units', 'fps'],
    Sound: ['master', 'sfx', 'music', 'ambience'],
    'Time trial': ['ghost', 'share'],
    Controls: ['preset', 'dead', 'sens', 'invert', 'assist', 'rumble'],
  };
  if (parts.includes('rows'))
    for (const [name, ids] of Object.entries(pages)) {
      await page(name);
      const there = await g(() => [...document.querySelectorAll('.page [data-i]')].map((e) => e.dataset.i));
      const left = there.filter((i) => !ids.includes(i) && !['view', 'binds'].includes(i) && !(i === 'shake' && name === 'Controls'));
      checks.push([`${name}: no row that this test does not know`, left.length === 0, left.join(' ')]);
      for (const id of ids) {
        const said = await text(id);
        const a = await settings();
        // mouse: on a slider somewhere else on the track, on a choice the arrow
        const track = row(id).locator('[data-track]');
        const slider = (await track.count()) > 0;
        if (slider) {
          const b = await track.boundingBox();
          const f = await g((i) => parseFloat(document.querySelector(`[data-i="${i}"] .trk b`).style.left) / 100, id);
          await p.mouse.click(b.x + b.width * (f > 0.5 ? 0.12 : 0.88), b.y + b.height / 2);
        } else await row(id).locator('.arr').last().click();
        await sleep(260);
        const m = await settings();
        const byMouse = diff(a, m);
        // keyboard and pad: one step to the left each (from the far right that is always possible), and back
        await press('ArrowLeft');
        const k = await settings();
        await pad(15);
        const d = await settings();
        await pad(14);
        const e = await settings();
        const now = await text(id);
        // (less motion turns three rows with it, another pad layout moves every button)
      const many = id === 'calm' ? 4 : id === 'preset' ? 99 : 1;
        const ok = byMouse.length >= 1 && byMouse.length <= many && diff(m, k).length >= 1 && diff(k, d).length >= 1 && diff(d, e).length >= 1;
        checks.push([
          `${name}, ${id}: mouse, keys and pad change it`,
          ok,
          ok ? `${said} to ${now} (${byMouse.join(', ')})` : JSON.stringify({ said, now, byMouse, keys: diff(m, k), padR: diff(k, d), padL: diff(d, e) }),
        ]);
      }
    }

  // ---- does the race react? One setting at a time, from one end to the other
  const setRow = async (name, id, value) => {
    await page(name);
    await row(id).hover();
    let way = 'ArrowRight';
    for (let i = 0; i < 60; i++) {
      const v = await text(id);
      if (typeof value === 'function' ? value(v) : v === value) return true;
      if ((await row(id).locator('[data-track]').count()) > 0) {
        const b = await row(id).locator('[data-track]').boundingBox();
        await p.mouse.click(b.x + (value === 'low' ? 1 : b.width - 1), b.y + b.height / 2);
        await sleep(200);
        return true;
      }
      await press(way, 220);
      // some rows end at the last value instead of starting over
      if ((await text(id)) === v) way = way === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
    }
    return false;
  };
  if (parts.includes('race')) {
    await setRow('Picture', 'calm', 'Off');
    await setRow('Picture', 'quality', 'High');
    await sleep(2500);
    const cases = [
      ['Picture', 'quality', 'Medium', 'High'],
      ['Picture', 'fov', 'low', 'high'],
      ['Picture', 'blur', 'low', 'high'],
      ['Picture', 'shake', 'low', 'high'],
      ['Picture', 'scale', 'low', 'high'],
      ['Picture', 'camera', 'Close', 'Far'], ['Picture', 'drops', 'Off', 'On'], 
      ['Instruments', 'hud', 'None', 'All'], ['Instruments', 'hudsize', 'low', 'high'], ['Instruments', 'units', 'mph', 'km/h'], ['Instruments', 'fps', 'Off', 'On'],
      ['Sound', 'master', 'low', 'high'],
      ['Sound', 'sfx', 'low', 'high'],
      ['Sound', 'music', 'low', 'high'],
      ['Sound', 'ambience', 'low', 'high'],
      ['Controls', 'assist', 'low', 'high'],
      ['Picture', 'calm', 'On', 'Off'],
    ];
    for (const [name, id, one, two] of cases) {
      await setRow(name, id, one);
      await ride(id === 'quality' || id === 'scale' ? 2200 : 700);
      const a = await probe[id]();
      await optionsOpen();
      await setRow(name, id, two);
      await ride(id === 'quality' || id === 'scale' ? 2200 : 700);
      const b = await probe[id]();
      await optionsOpen();
      checks.push([`${id}: the running race follows`, a !== b, `${one}: ${a}, ${two}: ${b}`]);
    }

    // ---- what cannot do anything says so
    await setRow('Picture', 'quality', 'Low');
    await sleep(1500);
    checks.push(['blur at low quality explains itself', (await text('blur')) === 'Not at Low', await text('blur')]);
    await setRow('Picture', 'quality', 'High');
    await sleep(1500);
  }

  if (parts.includes('hands')) {
    // ---- hands: dead zone, steering, invert, layout, vibration
    const stick = (x, y) =>
      g(
        ([a, b]) => {
          const q = window.__game;
          window.__pads[0].axes[0] = a;
          window.__pads[0].axes[1] = b;
          q.input.poll?.(1 / 60);
          const out = { steer: 0, lean: 0, throttle: 0, brake: 0, drift: 0 };
          q.input.read('pad:0', out, true);
          window.__pads[0].axes[0] = window.__pads[0].axes[1] = 0;
          return [Number(out.steer.toFixed(2)), Number(out.lean.toFixed(2))];
        },
        [x, y],
      );
    const feel = async (id, one, two, x, y, at) => {
      await setRow('Controls', id, one);
      const a = (await stick(x, y))[at];
      await setRow('Controls', id, two);
      const b = (await stick(x, y))[at];
      checks.push([`${id}: the stick feels different`, a !== b, `${a} and ${b}`]);
    };
    await feel('dead', 'low', 'high', 0.3, 0, 0);
    await setRow('Controls', 'dead', 'low');
    await feel('sens', 'low', 'high', 0.5, 0, 0);
    await feel('invert', 'Off', 'On', 0, 0.8, 1);
    await feel('invert', 'On', 'Off', 0, 0.8, 1);
    const buzz = async (v) => {
      await setRow('Controls', 'rumble', v);
      await g(() => (window.__rumbles.length = 0));
      await p.getByText('Test vibration').click();
      await sleep(250);
      return g(() => window.__rumbles.length);
    };
    const none = await buzz('low');
    const some = await buzz('high');
    checks.push(['vibration: off is off, on shakes', none === 0 && some > 0, `${none} and ${some}`]);

    // ---- and tomorrow
    await setRow('Picture', 'fov', 'high');
    await setRow('Sound', 'music', 'low');
    await setRow('Picture', 'blur', 'high');
    const before = await settings();
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction('window.__game && window.__game.phase === "menu"', null, { timeout: 40000 });
    const after = await settings();
    checks.push(['everything is still there after a reload', diff(before, after).length === 0, diff(before, after).join(' ')]);
  }
  checks.push(['no errors', p.errors.length === 0, p.errors.slice(0, 3).join(' | ')]);
  bad = report(`settings ${parts.join(' ')}`, checks);
} catch (e) {
  console.log('settings: broke off', e);
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
