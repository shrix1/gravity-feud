/** Options in six pages: picture, instruments, sound, time trial, controls, how to ride. And the page where buttons are changed. */
import { ACTIONS, isClassic, KEY_PRESETS, type Action, type KeyMap, type PadKind } from '../input/input.ts';
import type { GraphicsSettings } from './api.ts';
import { button, choice, sign, slider, toggle, type Item, type Make, type Row, type Shell } from './core.ts';
import type { Ctx } from './ctx.ts';
import { ACTION_LABEL } from './data.ts';
import { h, raw } from './dom.ts';
import { actionGlyph, keyGlyph, padGlyph, stickGlyph, WAKE, weaponIcon, WEAPON_NAMES } from './glyphs.ts';
import { keyDrawing, padDrawing } from './padart.ts';
import { ghostRow } from './screens.ts';

const PAGES = ['Picture', 'Instruments', 'Sound', 'Time trial', 'Controls', 'How to ride'] as const;
const RIDE = PAGES.length - 1;
const pct = (v: number) => `${Math.round(v * 100)}%`;
let lastPage = 0;

export const options = (c: Ctx, page?: number): Make => () => {
  const { s, game } = c;
  const set = game.settings;
  let at = page ?? lastPage;
  page = undefined;
  const tabs = PAGES.map((p, i) => h('span.tab', { onclick: () => turn(i) }, p));
  const body = h('div.page');
  const el = h('section.options', null, h('div.slab.full', null, h('div.top', null, sign('Options'), h('div.tabs', null, ...tabs)), body));
  let refresh: (() => void) | null = null;

  const turn = (i: number) => {
    at = lastPage = (i + PAGES.length) % PAGES.length;
    game.sound('move');
    fill();
    s.setItems(items);
    s.drawPrompts();
  };
  let items: Item[] = [];
  const fill = () => {
    tabs.forEach((t, i) => t.classList.toggle('on', i === at));
    refresh = null;
    const cls = ['picture', 'instruments', 'sound', 'trial', 'controls', 'ride'][at];
    body.className = `page ${cls}`;
    if (at === 0) items = picture();
    else if (at === 1) items = instruments();
    else if (at === 2) items = sound();
    else if (at === 3) items = rowsIn([ghostRow(c), toggle(s, 'share', 'Share my best times', () => set.shareTimes, (v) => ((set.shareTimes = v), c.save()), 'Your best times and your rider name go on the public list.')]);
    else if (at === 4) items = controls();
    else items = ride();
  };
  const rowsIn = (rows: Item[], ...rest: Node[]) => {
    body.replaceChildren(h('div.rows', null, ...rows.map((r) => r.el)), ...rest);
    return rows;
  };

  const picture = (): Item[] => {
    const g = set.graphics;
    // one row can change what another one is able to do: all of them look again
    const put = <K extends keyof GraphicsSettings>(k: K) => (v: GraphicsSettings[K]) => ((g[k] = v), c.save(), rows.forEach((r) => r.sync()));
    const off = (v: number) => (v === 0 ? 'Off' : pct(v));
    const rows: Row[] = [
      choice(s, 'quality', 'Quality', [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], () => g.quality, put('quality'), { note: 'Automatic measures this computer' }),
      slider(s, 'scale', 'Resolution', { min: 0.5, max: 1.5, step: 0.05, show: pct }, () => g.scale, put('scale'), 'Lower is faster, higher is sharper'),
      slider(s, 'fov', 'Field of view', { min: 60, max: 100, step: 1, show: (v) => `${v}°` }, () => g.fov, put('fov')),
      choice(s, 'camera', 'Camera distance', [['close', 'Close'], ['normal', 'Normal'], ['far', 'Far']], () => g.camera, put('camera'), { ends: true }),
      slider(s, 'shake', 'Camera shake', { min: 0, max: 1, step: 0.1, show: off }, () => g.shake, put('shake')),
      slider(s, 'blur', 'Motion blur', { min: 0, max: 1, step: 0.1, show: off }, () => g.motionBlur, put('motionBlur'), 'Only what rushes past gets soft, you stay sharp', () => (g.quality === 'low' || (g.quality === 'auto' && !game.blurs) ? 'Not at Low' : null)),
      toggle(s, 'drops', 'Drops on the lens', () => g.drops, put('drops'), 'Water and mud, gone after a moment'),
      toggle(s, 'calm', 'Less motion', () => set.reducedMotion, (v) => {
        set.reducedMotion = v;
        // it turns the rows above, so that they always tell the truth and can still be changed
        if (v) Object.assign(g, { motionBlur: 0, shake: Math.min(g.shake, 0.2), drops: false });
        else Object.assign(g, { motionBlur: g.motionBlur || 0.2, shake: Math.max(g.shake, 1), drops: true });
        document.documentElement.classList.toggle('calm', v);
        c.save();
        rows.forEach((r) => r.sync());
      }, 'No blur, hardly any shake, calm menus'),
    ];
    return rowsIn(rows);
  };
  /** what stands on the glass while riding */
  const instruments = (): Item[] => {
    const g = set.graphics;
    const put = <K extends keyof GraphicsSettings>(k: K) => (v: GraphicsSettings[K]) => ((g[k] = v), c.save());
    return rowsIn([
      choice(s, 'hud', 'Show', [['all', 'All'], ['few', 'Only the main ones'], ['none', 'None']], () => g.hud, put('hud'), { ends: true, note: 'The main ones are place, clock and speed' }),
      slider(s, 'hudsize', 'Size', { min: 0.8, max: 1.3, step: 0.05, show: pct }, () => g.hudSize, put('hudSize')),
      choice(s, 'units', 'Speed in', [['kmh', 'km/h'], ['mph', 'mph']], () => g.units, put('units')),
      toggle(s, 'fps', 'Frame counter', () => g.showFps, put('showFps'), 'Pictures a second, under the clock'),
    ]);
  };
  const sound = (): Item[] => {
    const a = set.audio;
    const vol = (k: keyof typeof a, label: string, note?: string) => slider(s, k, label, { min: 0, max: 1, step: 0.05, show: pct }, () => a[k], (v) => ((a[k] = v), c.save()), note);
    return rowsIn([vol('master', 'Everything'), vol('sfx', 'Bikes and fists'), vol('music', 'Music'), vol('ambience', 'Mountain', 'Wind, birds, water, crowd')]);
  };

  // ---------------------------------------------------------------- controls
  let view: 'xbox' | 'ps' | 'keyboard' | null = null;
  const auto = (): 'xbox' | 'ps' | 'keyboard' => {
    const d = game.input.lastDevice;
    const last = game.input.kindOf(d);
    const pad = last !== 'keyboard' ? last : game.input.devices().find((q) => q.kind !== 'keyboard')?.kind;
    return pad === 'ps' ? 'ps' : pad ? 'xbox' : 'keyboard';
  };
  const art = h('div.art');
  const drawArt = () => {
    const v = view ?? auto();
    const real = game.input.devices().find((q) => q.kind !== 'keyboard' && q.kind !== 'ps')?.kind as PadKind | undefined;
    art.innerHTML = v === 'keyboard' ? keyDrawing(set.controls) : padDrawing(v === 'ps' ? 'ps' : (real ?? 'xbox'), set.controls);
  };
  const controls = (): Item[] => {
    const k = set.controls;
    const presets: ['modern' | 'classic' | 'custom', string][] = [['modern', 'Modern'], ['classic', 'Classic 2003']];
    if (k.preset === 'custom' || k.own) presets.push(['custom', 'Your own']);
    drawArt();
    const preset = choice(s, 'preset', 'Pad layout', presets, () => k.preset, (v) => {
      game.input.usePreset(v);
      c.save();
      drawArt();
    });
    const shown = choice(s, 'view', 'Show', [['xbox', 'Xbox pad'], ['ps', 'PlayStation pad'], ['keyboard', 'Keyboard']], () => view ?? auto(), (v) => ((view = v as typeof view), drawArt()));
    const rows: Item[] = [
      shown,
      preset,
      button('binds', 'Change buttons and keys', () => (game.sound('ok'), s.push(binds(c))), 'line'),
      slider(s, 'dead', 'Stick dead zone', { min: 0, max: 0.4, step: 0.02, show: pct }, () => k.deadzone, (v) => ((k.deadzone = v), c.save())),
      slider(s, 'sens', 'Steering', { min: 0.6, max: 1.6, step: 0.1, show: (v) => (Math.abs(v - 1) < 0.05 ? 'Normal' : `${v < 1 ? 'Gentle' : 'Quick'} ${pct(v)}`) }, () => k.sensitivity, (v) => ((k.sensitivity = v), c.save()), 'How fast keys and stick turn the bar'),
      toggle(s, 'invert', 'Invert lean', () => k.invertLean, (v) => ((k.invertLean = v), c.save()), 'Stick down leans forward'),
      slider(s, 'assist', 'Landing help', { min: 0, max: 1, step: 0.1, show: (v) => (v === 0 ? 'Off' : pct(v)) }, () => set.assist, (v) => ((set.assist = v), c.save()), 'Levels the bike, carries you over the gaps'),
      slider(s, 'rumble', 'Vibration', { min: 0, max: 1, step: 0.1, show: (v) => (v === 0 ? 'Off' : pct(v)) }, () => k.rumble, (v) => ((k.rumble = v), c.save())),
      button('shake', 'Test vibration', () => {
        const pads = game.input.devices().filter((d) => d.id.startsWith('pad:'));
        if (!pads.length) {
          game.sound('error');
          return s.notice('No controller connected');
        }
        if (k.rumble <= 0) {
          game.sound('error');
          return s.notice('Vibration is off');
        }
        game.sound('ok');
        const d = game.input.lastDevice;
        if (d.startsWith('pad:')) game.input.rumble(d, 0.8, 0.5, 450);
        else game.input.rumbleAll(0.8, 0.5, 450);
      }, 'line'),
    ];
    refresh = () => {
      drawArt();
      (shown as Row).sync();
    };
    body.replaceChildren(art, h('div.rows', null, ...rows.map((r) => r.el)));
    return rows;
  };

  // ---------------------------------------------------------------- how to ride
  const ride = (): Item[] => {
    refresh = () => ride();
    const d = s.game.input.lastDevice;
    const pad = d.startsWith('pad:');
    const kind = game.input.kindOf(d);
    const classic = isClassic(set.controls);
    const g = (a: Parameters<typeof actionGlyph>[2]) => actionGlyph(game.input, d, a) || '<span class="unbound">not set</span>';
    const card = (t: string, glyphs: string, text: string) => h('div.how-to', null, h('div.kb', null, raw(`<span>${glyphs}</span>`)), h('div', null, h('h3', null, t), h('p', null, text)));
    const flip = pad ? `${g('hop')}<em>+</em>${stickGlyph(kind, 'L', 'd')}` : `${g('hop')}<em>+</em>${g('down')}`;
    const pose = pad ? (classic ? padGlyph(kind, 4) + padGlyph(kind, 5) + padGlyph(kind, 6) + padGlyph(kind, 7) : stickGlyph(kind, 'R', 'x')) : `${g('pose')}<em>+</em>${g('left')}`;
    body.replaceChildren(
      h(
        'div.cards',
        null,
        card('Hop', g('hop'), 'Hold it on the way up the lip, let go at the edge. A longer load jumps higher.'),
        card('Land', g('down'), 'Weight back: rear wheel first, bike along the slope. A perfect landing gives speed.'),
        card('Flip and spin', flip, `In the air, hold hop${set.controls.pad.flip.length || !pad ? ' or flip' : ''} and push back, forward or sideways.`),
        card('Tricks', pose, pad ? (classic ? 'In the air, hold shoulders alone or in pairs. Let go before you land.' : 'In the air, push the right stick any way. Let go before you land.') : 'In the air, hold it with a direction. Let go before you land.'),
        card('Sprint', g('boost'), 'Burns the yellow meter. Landed tricks and hits fill it.'),
        card('Slide', g('slide'), 'Kicks the rear wheel out to get round tight corners.'),
        card('Slipstream', WAKE, 'Sit close behind somebody fast: less wind, more sprint. Then swing out and pass.'),
        card('Flow', pad ? stickGlyph(kind, 'L', 'd') : g('pose'), 'Hold it on a straight for a manual on the rear wheel. Rail a berm, shave past a tree: it all joins the trick chain.'),
        card('Hit left, hit right', g('attackL') + g('attackR'), 'Get alongside first. Keep your balance bar up, or one more hit puts you down.'),
        card('Down?', g('hop'), 'Mash it to get back on sooner.'),
        card('Stuck?', g('respawn'), 'Puts you back on the trail.'),
      ),
      h('div.rungs', null, h('h3', null, 'The attack ladder'), ...WEAPON_NAMES.map((n, i) => h('div.rung', { style: `--n:${i}` }, raw(weaponIcon(i)), h('span', null, n))), h('p', null, 'Land hits and big tricks to climb a step. Crash and you drop one. Bottles are thrown, and they run out.')),
    );
    return [];
  };

  fill();
  return {
    name: 'options',
    el,
    items,
    prompts: () => [...(at === RIDE ? [] : [{ key: 'leftright' as const, label: 'Change' }]), { key: 'tabs', label: 'Pages' }, { key: 'back', label: 'Done' }],
    press: (p) => {
      const side = at === RIDE && (p.key === 'left' || p.key === 'right');
      if (p.key === 'tabL' || (side && p.key === 'left')) turn(at - 1);
      else if (p.key === 'tabR' || side) turn(at + 1);
      else if (at === RIDE && p.key !== 'back') return true;
      else return false;
      return true;
    },
    devices: () => refresh?.(),
  };
};

// ------------------------------------------------------------------ rebinding
type Bindable = Action | 'left' | 'right' | 'up' | 'down';
const DIRS: Partial<Record<Bindable, string>> = { left: 'Steer left', right: 'Steer right', up: 'Lean forward', down: 'Lean back' };
const label = (a: Bindable) => DIRS[a] ?? ACTION_LABEL[a as Action];

export const binds = (c: Ctx): Make => () => {
  const { s, game } = c;
  const k = game.settings.controls;
  const input = game.input;
  const padKindNow = (): PadKind => {
    const d = input.lastDevice.startsWith('pad:') ? input.kindOf(input.lastDevice) : input.devices().find((q) => q.kind !== 'keyboard')?.kind;
    return d && d !== 'keyboard' ? d : 'xbox';
  };
  const all: Bindable[] = ['left', 'right', 'up', 'down', ...ACTIONS];
  const cells: { col: 'pad' | 'kb1' | 'kb2'; a: Bindable; el: HTMLElement }[] = [];
  const items: Item[] = [];
  const table = h('div.binds', null, h('div.hd', null, h('span', null, ''), h('span', null, 'Pad'), h('span', null, 'Keys, left half'), h('span', null, 'Keys, right half')));
  for (const a of all) {
    const line = h('div.ln', null, h('span.lb', null, label(a)));
    for (const col of ['pad', 'kb1', 'kb2'] as const) {
      const el = h('span.bc');
      line.append(el);
      if (col === 'pad' && a in DIRS) {
        el.classList.add('fix');
        cells.push({ col, a, el });
        continue;
      }
      cells.push({ col, a, el });
      items.push({ id: `${col}.${a}`, el, ok: () => ask(col, a) });
    }
    table.append(line);
  }
  const draw = () => {
    const kind = padKindNow();
    for (const q of cells) {
      if (q.col === 'pad') {
        if (q.a in DIRS) q.el.innerHTML = stickGlyph(kind, 'L', ({ left: 'l', right: 'r', up: 'u', down: 'd' } as const)[q.a as 'left']);
        else q.el.innerHTML = k.pad[q.a as Action].map((b) => padGlyph(kind, b)).join('');
      } else q.el.innerHTML = k[q.col][q.a as keyof KeyMap].map(keyGlyph).join('');
      const none = !q.el.innerHTML;
      q.el.classList.toggle('none', none);
      if (none) q.el.textContent = q.a === 'pose' && q.col === 'pad' && isClassic(k) ? 'Shoulders' : 'Not set';
    }
  };
  /** everything without a button or a key; a key may also be missing in the other half now */
  const bare = (col: 'pad' | 'kb1' | 'kb2') =>
    col === 'pad'
      ? all.filter((a) => !(a in DIRS) && !k.pad[a as Action].length).map(label)
      : (['kb1', 'kb2'] as const).flatMap((q) => all.filter((a) => !k[q][a as keyof KeyMap].length).map((a) => label(a) + (q === col ? '' : ` (${q === 'kb1' ? 'left' : 'right'} half)`)));
  const ask = (col: 'pad' | 'kb1' | 'kb2', a: Bindable) => {
    if (col === 'pad' && !input.devices().some((d) => d.id.startsWith('pad:'))) {
      game.sound('error');
      return s.notice('Connect a controller first');
    }
    game.sound('ok');
    s.push(
      capture(s, col, label(a), (press) => {
        const before = bare(col);
        if (col === 'pad') input.bindPad(a as Action, press.button!);
        else input.bindKey(col, a as keyof KeyMap, press.key!);
        const lost = bare(col).filter((q) => !before.includes(q));
        c.save();
        draw();
        if (lost.length) s.notice(`${lost.join(' and ')} ${lost.length > 1 ? 'have' : 'has'} no ${col === 'pad' ? 'button' : 'key'} now`, 'warn');
      }),
      true,
    );
  };
  const reset = (id: string, text: string, fn: () => void) => button(id, text, () => (fn(), c.save(), draw(), game.sound('ok')), 'small');
  const foot = [
    reset('p-modern', 'Pad: Modern', () => input.usePreset('modern')),
    reset('p-classic', 'Pad: Classic 2003', () => input.usePreset('classic')),
    reset('p-keys', 'Keys: as delivered', () => {
      const d = freshKeys();
      Object.assign(k.kb1, d.kb1);
      Object.assign(k.kb2, d.kb2);
    }),
  ];
  draw();
  return {
    name: 'binds',
    el: h('section.options', null, h('div.slab.full', null, h('div.top', null, sign('Buttons')), table, h('div.foots', null, ...foot.map((f) => f.el)))),
    items: [...items, ...foot],
    start: input.lastDevice.startsWith('pad:') ? 'pad.pedal' : 'kb1.pedal',
    prompts: () => [{ key: 'ok', label: 'Change' }, { key: 'back', label: 'Done' }],
    devices: draw,
  };
};
const freshKeys = () => structuredClone(KEY_PRESETS);

/** "Press the button for ..." Waits for the right kind of device, six seconds at most. */
const capture = (s: Shell, col: 'pad' | 'kb1' | 'kb2', what: string, got: (p: { button?: number; key?: string }) => void): Make => () => {
  const { input } = s.game;
  const bar = h('i');
  let left = 6;
  let alive = true;
  let armed = false;
  const listen = async () => {
    armed = true;
    const p = await input.waitForPress();
    if (!alive) return;
    if (p && (col === 'pad') !== (p.button !== undefined)) {
      // wrong device: say so and keep waiting
      s.game.sound('error');
      return void listen();
    }
    if (p?.key && /^(Control|Alt|Meta|OS|CapsLock|ContextMenu|F\d)/.test(p.key)) {
      // with Ctrl held, the W of pedalling closes the page
      s.game.sound('error');
      s.notice('The browser needs that key for itself. Take another one', 'warn');
      return void listen();
    }
    alive = false;
    s.pop();
    s.game.sound(p ? 'ok' : 'back');
    if (p) got(p);
  };
  return {
    name: 'capture',
    el: h('section.dialog', null, h('div.board', null, h('p', null, col === 'pad' ? 'Press the button for' : 'Press the key for'), h('h2', null, what), h('div.fuse', null, bar), h('p.dim', null, 'Esc or wait to leave it as it is'))),
    items: [],
    prompts: () => [],
    press: () => true,
    tick: (dt) => {
      // a key that is still down from choosing this row would otherwise bind itself
      if (!armed && !s.held.size) void listen();
      left -= dt;
      bar.style.transform = `scaleX(${Math.max(0, left / 6)})`;
      if (left <= 0 && alive) {
        if (armed) s.cancelCapture();
        else {
          alive = false;
          s.pop();
        }
      }
    },
    close: () => {
      if (alive && armed) {
        alive = false;
        s.cancelCapture();
      }
    },
  };
};
