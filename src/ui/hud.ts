/**
 * The instruments of up to four viewports.
 * Rules: every element is built once; a frame only compares numbers and moves transforms; text nodes change only when what they
 * say changes; number wheels are strips that slide, so clock and speed never cause layout; no strings are built in a frame
 * (all transforms come from tables).
 */
import { isClassic, type InputManager } from '../input/input.ts';
import type { DeviceId, FlowKind, GameEvent, LocalPlayer, RaceConfig } from '../../shared/types.ts';
import type { GameApi, HudFrame } from './api.ts';
import { clock, h, inkOn, ordinal, raw, thousands, TICK } from './dom.ts';
import { actionGlyph, padGlyph, stickGlyph, WAKE, weaponIcon, WEAPON_NAMES } from './glyphs.ts';

const DIGIT = Array.from({ length: 11 }, (_, i) => `translateY(${-i}em)`);
const SCALE = Array.from({ length: 101 }, (_, i) => `scaleX(${i / 100})`);
const SCALEY = Array.from({ length: 401 }, (_, i) => `scaleY(${i / 400})`);
/** 1/400 of the course bar */
const DROP = Array.from({ length: 401 }, (_, i) => `translateY(${i / 4}%)`);
const BLANK = 10;
const calm = () => document.documentElement.classList.contains('calm');
/** seconds a challenge is shown */
const DEED = 4;

/** One figure: a strip of 0-9 and a blank behind a slot. */
class Wheel {
  readonly el = h('span.dg');
  private strip = h('i');
  private v = -1;
  constructor(cls = '') {
    if (cls) this.el.classList.add(cls);
    for (let i = 0; i < 10; i++) this.strip.append(h('b', null, i));
    this.el.append(this.strip);
  }
  set(v: number) {
    if (v === this.v) return;
    this.v = v;
    this.strip.style.transform = DIGIT[v];
  }
}

interface FeedRow {
  el: HTMLElement;
  name: Text;
  pts: Text;
  until: number;
  anim: Animation | null;
}

/** what good riding is called in the feed; a manual says how long it was */
const FLOWS: Record<FlowKind, string> = { berm: 'Railed it', close: 'Close call', sling: 'Slingshot', manual: 'Manual' };

/** the sign of the yellow pickup: what it gives is what this bar shows */
const BOLT = '<svg viewBox="-0.2 -0.3 0.4 0.6" fill="currentColor" aria-hidden="true"><path d="M.06-.28-.17.04h.15l-.05.24L.17-.06H.02z"/></svg>';

class View {
  readonly el = h('div.vp');
  private place = h('div.plc');
  private placeNum = document.createTextNode('');
  private placeOrd = document.createTextNode('');
  private placeTot = document.createTextNode('');
  private time = [new Wheel(), new Wheel(), new Wheel(), new Wheel(), new Wheel()];
  private speed = [new Wheel(), new Wheel(), new Wheel()];
  private fill = h('i');
  private nrg = h('div.nrg', null, this.fill);
  private spd = h('div.spd');
  private bar = h('div.bar');
  private done = h('i.done');
  private dots: { el: HTMLElement; p: number; colour: string; me: number; on: boolean }[] = [];
  private lad = h('div.lad');
  private icons: Element[] = [];
  private ladName = document.createTextNode('');
  private ammo = document.createTextNode('');
  private pips: HTMLElement[] = [];
  private bal = h('div.bal');
  private balFill = h('i');
  private feed = h('div.feed');
  private rows: FeedRow[] = [];
  private air = h('div.air');
  private airT = [new Wheel(), new Wheel()];
  private airName = document.createTextNode('Air');
  private lee = h('div.lee', null, raw(WAKE), 'Slipstream');
  /** one of the two: in the air there is nobody to sit behind */
  private nowEl = h('div.now', null, this.lee, this.air);
  private chain = h('div.chn');
  private chainN = document.createTextNode('');
  private chainFill = h('i');
  private call = h('div.call');
  private callTop = document.createTextNode('');
  private callName = document.createTextNode('');
  private count = h('div.cnt');
  private toast = h('div.toast');
  private toastText = document.createTextNode('');
  private tgt = h('div.tgt', null, raw('<svg viewBox="0 0 64 64"><path d="M4 18V4h14M46 4h14v14M60 46v14H46M18 60H4V46"/><circle cx="32" cy="32" r="3"/></svg>'));
  private wrong = h('div.wrong', null, h('b', null, 'WRONG WAY'), raw('<svg viewBox="0 0 40 40"><path d="M8 38V17Q8 4 20 4t12 13v3h7L27.500 34 16 20h7v-3q0-4-3-4t-3 4v21z"/></svg>'));
  private down = h('div.down');
  private downFill = h('i');
  private downGlyph = h('span.g');
  private tip = h('div.hint');
  private tipText: string | null = null;
  private tipDev = '';
  private fin = h('div.fin');
  private split = h('div.spl');
  private splitTime = document.createTextNode('');
  private splitGap = document.createTextNode('');
  private pts = document.createTextNode('');
  private ptsEl = h('div.pts');
  private dlt = h('div.dlt');
  private dltText = document.createTextNode('');
  private deed = h('div.deed');
  private deeds: string[] = [];
  private deedUntil = 0;
  private deedText = '';
  /** since when nothing else has been said */
  private quiet = 0;
  private splitHeld = false;
  private fps = document.createTextNode('');
  private fpsEl = h('div.fps');
  private clockEl: HTMLElement;

  // last values written
  private L = { place: -1, total: -1, tenth: -1, speed: -1, boost: -1, boosting: false, weapon: -1, ammo: -1, bal: -1, balOn: false, done: -1, score: -1, air: -1, airOn: 0, lee: false, chain: 0, left: -1, down: false, downF: -1, tx: -1, ty: -1, tOn: false, tLock: false, wrong: false, fin: false, fps: -1, low: false, h3: false, dOn: false, d: NaN, dAt: 0, dAhead: false };
  private downMax = 1;
  private callUntil = 0;
  private callText = '';
  private toastUntil = 0;
  private splitUntil = 0;
  private countUntil = 0;
  private kmh = 0;
  private unit = document.createTextNode('');
  private now = 0;
  private finPlace = 0;

  constructor(
    private player: LocalPlayer,
    private index: number,
    private players: number,
    private cfg: RaceConfig,
    private input: InputManager,
    private bestSplits: number[] | null,
    mph: boolean,
    best: number,
  ) {
    this.units(mph);
    const many = players > 1;
    const trial = cfg.mode !== 'race';
    this.el.classList.toggle('many', many);
    this.el.classList.toggle('trial', trial);
    this.el.classList.toggle('nofight', !cfg.fighting);
    this.el.style.setProperty('--paint', player.look.primary);
    this.el.style.setProperty('--on-paint', inkOn(player.look.primary));

    this.place.append(raw('<span class="ties"><i></i><i></i></span>'), h('b', null, this.placeNum), h('sup', null, this.placeOrd), h('small', null, this.placeTot));
    this.clockEl = h('div.clk', null, this.time[0].el, this.time[1].el, h('u', null, ':'), this.time[2].el, this.time[3].el, h('u', null, '.'), this.time[4].el);
    this.dlt.append(this.dltText);
    this.ptsEl.append(this.pts, h('small', null, 'pts'));
    this.split.append(h('b', null, this.splitTime), h('span', null, this.splitGap));
    this.spd.append(h('div.kph', null, ...this.speed.map((w) => w.el), h('small', null, this.unit)), h('div.en', null, raw(BOLT), this.nrg));
    this.bar.append(this.done);
    for (let i = 0; i < 8; i++) {
      const el = h('div.rd', null, h('i'));
      this.dots.push({ el, p: -1, colour: '', me: -1, on: false });
      this.bar.append(el);
    }
    this.icons = WEAPON_NAMES.map((_, i) => raw(weaponIcon(i)));
    this.pips = WEAPON_NAMES.map(() => h('i'));
    this.lad.append(h('div.ic', null, ...this.icons), h('div.steps', null, ...this.pips), h('span', null, this.ladName, h('em', null, this.ammo)));
    this.bal.append(h('span', null, 'Hold on'), h('div', null, this.balFill));
    for (let i = 0; i < 3; i++) {
      const name = document.createTextNode('');
      const pts = document.createTextNode('');
      const el = h('div.fr', null, h('span', null, name), h('b', null, pts));
      this.rows.push({ el, name, pts, until: 0, anim: null });
      this.feed.append(el);
    }
    this.chain.append(h('b', null, this.chainN), h('div', null, this.chainFill));
    this.spd.append(this.chain);
    this.air.append(h('small', null, this.airName), this.airT[0].el, h('u', null, '.'), this.airT[1].el, h('small', null, 's'));
    this.call.append(h('span', null, this.callTop), h('b', null, this.callName));
    this.toast.append(this.toastText);
    this.down.append(h('b', null, 'Down'), h('p', null, 'Mash ', this.downGlyph, ' to get up'), h('div', null, this.downFill));
    this.fpsEl.append(this.fps, h('small', null, 'fps'));
    const tag = many ? h('div.hname', null, h('b', null, player.look.number), h('span', null, player.look.name || `Player ${index + 1}`)) : null;
    this.el.append(this.bar, h('div.c-tl', null, this.place, tag ?? '', this.deed), h('div.c-tr', null, this.clockEl, this.dlt, trial && best ? h('div.ref', null, h('small', null, 'Best'), clock(best)) : '', this.ptsEl, this.split, this.fpsEl), h('div.c-bl', null, this.toast, this.lad), h('div.c-br', null, this.feed, this.nowEl, this.spd), this.bal, this.tgt, this.wrong, this.call, this.count, this.tip, this.down, this.fin);
    for (let i = 0; i < 3; i++) this.speed[i].set(i === 2 ? 0 : BLANK);
    this.time[0].set(BLANK);
    for (let i = 1; i < 5; i++) this.time[i].set(0);
  }

  /** a hint with this player's own buttons in it */
  hint(text: string | null) {
    const dev: DeviceId = this.players === 1 ? this.input.lastDevice : this.player.device;
    if (text === this.tipText && dev === this.tipDev) return;
    this.tipText = text;
    this.tipDev = dev;
    this.tip.classList.toggle('on', text !== null);
    this.tip.classList.toggle('wait', (this.tipHeld = text !== null && this.room <= 0));
    if (text === null) return;
    const pad = dev.startsWith('pad:');
    const kind = this.input.kindOf(dev);
    const act = (a: Parameters<typeof actionGlyph>[2]) => actionGlyph(this.input, dev, a);
    const special: Record<string, () => string> = {
      steer: () => (pad ? stickGlyph(kind, 'L', 'x') : act('left') + act('right')),
      trick: () => (!pad ? `${act('pose')}<em>+</em>${act('left')}` : isClassic(this.input.controls) ? padGlyph(kind, 4) + padGlyph(kind, 5) : stickGlyph(kind, 'R', 'x')),
      flip: () => `${act('flip') || act('hop')}<em>+</em>${pad ? stickGlyph(kind, 'L', 'd') : act('down')}`,
    };
    this.tip.replaceChildren(
      ...text.split(/(\{\w+\})/).map((t) => {
        const m = /^\{(\w+)\}$/.exec(t);
        if (!m) return document.createTextNode(t);
        return h('span.g', null, raw(`<span>${(special[m[1]] ?? (() => act(m[1] as never)))()}</span>`));
      }),
    );
  }

  /** may be changed on the pause page */
  units(mph: boolean) {
    const k = mph ? 2.23694 : 3.6;
    if (k === this.kmh) return;
    this.kmh = k;
    this.unit.data = mph ? 'mph' : 'km/h';
  }

  size(x: number, y: number, w: number, hh: number, scale: number) {
    // instruments shrink more slowly than the picture, so that a quarter screen stays readable
    const k = Math.min(w / 1440, hh / 810);
    const plain = Math.max(8.5, 16.5 * Math.pow(k, 0.68));
    // as big as asked for, as long as what hangs from the top does not meet what stands at the bottom
    const px = scale > 1 ? Math.max(plain, Math.min(plain * scale, hh / 34, w / 48)) : Math.max(6.5, plain * scale);
    this.el.style.cssText += `;left:${x}px;top:${y}px;width:${w}px;height:${hh}px;font-size:${px.toFixed(2)}px`;
    this.el.classList.toggle('wide', w / hh > 2.4);
    this.el.classList.toggle('short', hh < 420);
  }

  /** room for how much more? A hint asks this before it comes. */
  private room = 2;
  get busy() {
    return this.room + +(this.tipText !== null && !this.tipHeld) <= 0;
  }
  private tipHeld = false;
  private nowHeld = false;
  /**
   * Besides place, clock and speed (with the chain at its side) two things may show at the same moment, no more. The order is what a
   * rider needs first: the middle (the start, a fall, balance, who put whom down), what he has just earned, the time at a gate, air and slipstream,
   * words about blows and pickups, a hint, a challenge. What finds no room waits when it can, and goes without when it is stale by then.
   */
  private makeRoom(now: number, dt: number) {
    const L = this.L;
    const [old, mid, last] = this.rows;
    let left = 2;
    const row = (r: FeedRow) => {
      if (!r.until) return;
      if (left > 0) left--;
      else r.el.classList.remove('on'), (r.until = 0);
    };
    if (L.down || L.wrong || L.fin || this.countUntil) left--;
    if (L.balOn) left--;
    if (this.callUntil) {
      if (left > 0) left--;
      else this.call.classList.remove('on'), (this.callUntil = 0);
    }
    row(last);
    if (this.splitUntil) {
      const hold = left <= 0;
      if (hold !== this.splitHeld) this.split.classList.toggle('wait', (this.splitHeld = hold));
      if (hold) this.splitUntil += dt;
      else left--;
    }
    if (L.airOn || L.lee) {
      const hold = left <= 0;
      if (hold !== this.nowHeld) this.nowEl.classList.toggle('wait', (this.nowHeld = hold));
      if (!hold) left--;
    }
    row(mid);
    row(old);
    if (this.toastUntil) {
      if (left > 0) left--;
      else this.toast.classList.remove('on'), (this.toastUntil = 0);
    }
    if (this.tipText !== null) {
      const hold = left <= 0;
      if (hold !== this.tipHeld) this.tip.classList.toggle('wait', (this.tipHeld = hold));
      if (!hold) left--;
    }
    const alone = left === 2;
    if (this.deedUntil) {
      if (left > 0) left--;
      else {
        // too short to be read: once more later
        if (this.deedUntil - now > DEED - 2) this.deeds.unshift(this.deedText);
        this.deed.classList.remove('on');
        this.deedUntil = 0;
      }
    }
    this.room = left;
    if (!alone) this.quiet = now;
    // a challenge comes in a calm moment, or beside one other thing when there is no calm for a while
    if (!this.deedUntil && this.deeds.length && left > 0 && (now - this.quiet > 0.5 || now - this.deedAsked > 9)) this.praise(this.deeds.shift()!);
  }
  private deedAsked = 0;

  frame(f: HudFrame, now: number) {
    const dt = Math.min(0.1, Math.max(0, now - this.now));
    this.now = now;
    const L = this.L;
    // ---- place
    if (f.place !== L.place || f.total !== L.total) {
      if (L.place > 0 && f.place !== L.place && !calm()) this.place.animate(f.place < L.place ? UP : DOWN, 320);
      this.placeNum.data = String(f.place);
      this.placeOrd.data = ordinal(f.place);
      this.placeTot.data = `of ${f.total}`;
      L.place = f.place;
      L.total = f.total;
      this.place.classList.toggle('gone', f.total < 2);
    }
    // ---- clock, tenths
    const tenth = f.time > 0 ? Math.floor(f.time * 10 + 1e-4) : 0;
    if (tenth !== L.tenth) {
      L.tenth = tenth;
      const s = Math.floor(tenth / 10);
      const m = Math.floor(s / 60);
      const w = this.time;
      w[0].set(m > 9 ? Math.floor(m / 10) % 10 : BLANK);
      w[1].set(m % 10);
      w[2].set(Math.floor((s % 60) / 10));
      w[3].set(s % 10);
      w[4].set(tenth % 10);
    }
    // ---- speed
    const v = Math.min(999, Math.max(0, Math.round(f.speed * this.kmh)));
    if (v !== L.speed) {
      L.speed = v;
      const h3 = v > 99;
      if (h3 !== L.h3) this.spd.classList.toggle('h3', (L.h3 = h3));
      this.speed[0].set(h3 ? Math.floor(v / 100) : BLANK);
      this.speed[1].set(v > 9 ? Math.floor(v / 10) % 10 : BLANK);
      this.speed[2].set(v % 10);
    }
    // ---- energy
    const b = pct(f.boost);
    if (b !== L.boost) {
      L.boost = b;
      this.fill.style.transform = SCALE[b];
      const low = b < 12;
      if (low !== L.low) this.nrg.classList.toggle('low', (L.low = low));
    }
    if (f.boosting !== L.boosting) this.spd.classList.toggle('go', (L.boosting = f.boosting));
    // ---- course bar
    for (let i = 0; i < this.dots.length; i++) {
      const d = this.dots[i];
      const r = f.riders[i];
      if (!r) {
        if (d.on) d.el.classList.remove('on'), (d.on = false);
        continue;
      }
      if (!d.on) d.el.classList.add('on'), (d.on = true);
      const p = r.p < 0 ? 0 : r.p > 1 ? 400 : Math.round(r.p * 400);
      if (p !== d.p) {
        d.p = p;
        d.el.style.transform = DROP[p];
      }
      if (r.colour !== d.colour) d.el.style.setProperty('--c', (d.colour = r.colour));
      const me = r.me ? 2 : r.human ? 1 : 0;
      if (me !== d.me) {
        d.me = me;
        d.el.classList.toggle('me', me === 2);
        d.el.classList.toggle('hu', me === 1);
      }
    }
    const g = Math.round((f.progress < 0 ? 0 : f.progress > 1 ? 1 : f.progress) * 400);
    if (g !== L.done) this.done.style.transform = SCALEY[(L.done = g)];
    // ---- attack ladder
    if (f.weapon !== L.weapon) {
      const up = f.weapon > L.weapon && L.weapon >= 0;
      if (L.weapon >= 0 && !calm()) this.lad.animate(up ? UP : DOWN, 300);
      L.weapon = f.weapon;
      this.ladName.data = WEAPON_NAMES[f.weapon];
      for (let i = 0; i < 5; i++) {
        this.icons[i].classList.toggle('on', i === f.weapon);
        this.pips[i].classList.toggle('on', i <= f.weapon);
      }
    }
    const am = f.weapon === 4 ? f.ammo : 0;
    if (am !== L.ammo) this.ammo.data = (L.ammo = am) ? ` ×${am}` : '';
    // ---- balance
    const bo = f.balance < (L.balOn ? 0.6 : 0.5) && !f.down && !f.finished;
    if (bo !== L.balOn) this.bal.classList.toggle('on', (L.balOn = bo));
    if (bo) {
      const q = pct(f.balance * 1.7);
      if (q !== L.bal) this.balFill.style.transform = SCALE[(L.bal = q)];
    }
    // ---- seconds in the air, or on the rear wheel; the wind, or the lack of it
    const ao = f.down ? 0 : f.airTime > 0.45 ? 1 : f.manual > 0 ? 2 : 0;
    if (ao !== L.airOn) {
      if (ao) this.airName.data = ao === 1 ? 'Air' : 'Manual';
      this.air.classList.toggle('on', ao > 0);
      L.airOn = ao;
    }
    if (ao) {
      const a = Math.min(99, Math.floor((ao === 1 ? f.airTime : f.manual) * 10));
      if (a !== L.air) {
        L.air = a;
        this.airT[0].set(Math.floor(a / 10));
        this.airT[1].set(a % 10);
      }
    }
    // (comes a little late and goes a little late, so that it does not flicker behind somebody who weaves)
    const lee = f.lee > (L.lee ? 0.2 : 0.4) && !ao && !f.down && !f.finished;
    if (lee !== L.lee) {
      this.lee.classList.toggle('on', (L.lee = lee));
      if (lee && !calm()) this.lee.animate(IN_RIGHT, 150);
    }
    // ---- the chain, from its second link on
    const cn = f.chain > 1 && f.chainLeft > 0 && !f.finished ? f.chain : 0;
    if (cn !== L.chain) {
      if (cn) this.chainN.data = `×${cn}`;
      if (!cn !== !L.chain) this.chain.classList.toggle('on', cn > 0);
      if (cn > L.chain && !calm()) this.chain.animate(POP, 180);
      L.chain = cn;
    }
    if (cn) {
      const q = pct(f.chainLeft);
      if (q !== L.left) this.chainFill.style.transform = SCALE[(L.left = q)];
    }
    // ---- against the ghost: five times a second is as much as anybody can read
    const dn = typeof f.delta === 'number' && Number.isFinite(f.delta);
    if (dn !== L.dOn) {
      this.dlt.classList.toggle('on', (L.dOn = dn));
      L.dAt = 0;
    }
    if (dn && now - L.dAt >= 0.2) {
      const d = Math.round(f.delta! * 100) / 100;
      L.dAt = now;
      if (d !== L.d) {
        L.d = d;
        this.dltText.data = signed(d);
        const ahead = d <= 0;
        if (ahead !== L.dAhead) this.dlt.classList.toggle('up', (L.dAhead = ahead));
      }
    }
    // ---- points
    if (f.score !== L.score) {
      if (f.score > 0 !== L.score > 0) this.ptsEl.classList.toggle('on', f.score > 0);
      this.pts.data = thousands((L.score = f.score));
    }
    // ---- target
    const t = f.target;
    if (!!t !== L.tOn) this.tgt.classList.toggle('on', (L.tOn = !!t));
    if (t) {
      const x = Math.round(t.x * 1000), y = Math.round(t.y * 1000);
      if (x !== L.tx || y !== L.ty) {
        L.tx = x;
        L.ty = y;
        this.tgt.style.transform = `translate(${x / 10}cqw,${y / 10}cqh)`;
      }
      if (t.locked !== L.tLock) this.tgt.classList.toggle('lock', (L.tLock = t.locked));
    }
    // ---- signs
    const ww = f.wrongWay && !f.down && !f.finished;
    if (ww !== L.wrong) this.wrong.classList.toggle('on', (L.wrong = ww));
    if (f.down !== L.down) {
      L.down = f.down;
      this.down.classList.toggle('on', f.down);
      if (f.down) {
        this.downMax = Math.max(0.3, f.downLeft);
        const dev = this.players === 1 ? this.input.lastDevice : this.player.device;
        this.downGlyph.innerHTML = actionGlyph(this.input, dev, 'hop');
      }
    }
    if (f.down) {
      const q = pct(f.downLeft / this.downMax);
      if (q !== L.downF) this.downFill.style.transform = SCALE[(L.downF = q)];
    }
    if (f.finished !== L.fin) {
      L.fin = f.finished;
      if (f.finished) this.finish(this.finPlace || f.place, f.time);
      else this.fin.classList.remove('on');
      this.el.classList.toggle('over', f.finished);
    }
    if (f.fps !== undefined) {
      const q = Math.round(f.fps);
      if (q !== L.fps) {
        if (L.fps < 0) this.fpsEl.classList.add('on');
        this.fps.data = String((L.fps = q));
      }
    } else if (L.fps >= 0) this.fpsEl.classList.remove('on'), (L.fps = -1);
    // ---- things that go away by themselves
    for (let i = 0; i < 3; i++) if (this.rows[i].until && now > this.rows[i].until) this.rows[i].el.classList.remove('on'), (this.rows[i].until = 0);
    if (this.callUntil && now > this.callUntil) this.call.classList.remove('on'), (this.callUntil = 0);
    if (this.toastUntil && now > this.toastUntil) this.toast.classList.remove('on'), (this.toastUntil = 0);
    if (this.splitUntil && now > this.splitUntil) this.split.classList.remove('on'), (this.splitUntil = 0);
    if (this.countUntil && now > this.countUntil) this.count.classList.remove('on'), (this.countUntil = 0);
    if (this.deedUntil && now > this.deedUntil) this.deed.classList.remove('on'), (this.deedUntil = 0);
    this.makeRoom(now, dt);
  }
  /** a challenge is done; two at once are shown one after the other */
  achieved(text: string) {
    if (!this.deeds.length) this.deedAsked = this.now;
    this.deeds.push(text);
  }
  private praise(text: string) {
    this.deedText = text;
    this.deed.replaceChildren(raw(TICK), h('span', null, h('small', null, 'Challenge done'), text));
    this.deed.classList.add('on');
    this.deedUntil = this.now + DEED;
    if (!calm()) this.deed.animate(IN_LEFT, { duration: 190, easing: 'cubic-bezier(.2,1.4,.4,1)' });
  }

  // ---------------------------------------------------------------- events
  private feedRow(name: string, pts: string, cls: string, life = 2.2) {
    // the oldest line makes room; the newest is always at the bottom, next to the speed
    const r = this.rows.shift()!;
    this.rows.push(r);
    r.name.data = name;
    r.pts.data = pts;
    r.el.className = `fr on ${cls}${name.length > 26 ? ' xs' : name.length > 18 ? ' sm' : ''}`;
    this.feed.append(r.el);
    r.until = this.now + life;
    if (!calm()) r.el.animate(IN_RIGHT, 150);
  }
  private shout(top: string, name: string, cls: string, life = 1.3) {
    const text = top + name;
    if (text === this.callText && this.callUntil) return;
    this.callText = text;
    // the words about the blow itself have been overtaken
    this.toast.classList.remove('on');
    this.toastUntil = 0;
    this.callTop.data = top;
    this.callName.data = name;
    this.call.className = `call on ${cls}`;
    this.callUntil = this.now + life;
    if (!calm()) this.call.animate(SLAM, { duration: 190, easing: 'cubic-bezier(.2,1.5,.4,1)' });
  }
  private say(text: string, cls = '', life = 1.8) {
    this.toastText.data = text;
    this.toast.className = `toast on ${cls}`;
    this.toastUntil = this.now + life;
    if (!calm()) this.toast.animate(IN_LEFT, 140);
  }
  private finish(place: number, time: number) {
    const trial = this.cfg.mode !== 'race';
    this.fin.replaceChildren(h('span', null, 'Finish'), h('b', null, trial ? clock(time) : `${place}${ordinal(place)}`), h('small', null, trial ? '' : clock(time)));
    this.fin.classList.add('on');
    if (!calm()) this.fin.animate(SLAM, { duration: 220, easing: 'cubic-bezier(.2,1.4,.4,1)' });
  }

  event(e: GameEvent, byMe: boolean, other: string) {
    const who = other.slice(0, 14);
    switch (e.t) {
      case 'countdown':
      case 'go': {
        const go = e.t === 'go';
        if (!go && e.n > 3) return;
        this.count.textContent = go ? 'GO' : String(e.n);
        this.count.className = `cnt on${go ? ' go' : ''}`;
        this.countUntil = this.now + (go ? 0.8 : 1.2);
        if (!calm()) this.count.animate(SLAM, { duration: 200, easing: 'cubic-bezier(.2,1.5,.4,1)' });
        return;
      }
      case 'trick':
        // the chain at the speed says how many times it counts
        return this.feedRow(e.name, `+${thousands(e.points)}`, 'tk');
      case 'trickFail':
        return this.feedRow('Trick lost', '', 'bad');
      case 'flow':
        return this.feedRow(e.kind === 'manual' ? `Manual ${e.time.toFixed(1)} s` : FLOWS[e.kind], `+${thousands(e.points)}`, 'fl', 1.9);
      case 'land':
        if (byMe && e.quality === 'perfect' && e.airTime > 0.8) this.feedRow('Perfect landing', '', 'perf', 1.6);
        else if (byMe && e.quality === 'sketchy' && e.airTime > 0.7) this.feedRow('Sketchy', '', 'dim', 1.1);
        return;
      case 'hit':
        if (byMe) e.down ? this.shout('You decked', who || 'a rider', 'won') : this.say(`${WEAPON_NAMES[e.weapon]} on ${who || 'a rider'}`);
        else e.down ? this.shout('Decked by', who || 'a rider', 'lost') : this.say(`${who || 'Somebody'} hit you`, 'bad');
        return;
      case 'crash':
        if (byMe && who) this.shout('You decked', who, 'won');
        else if (!byMe && who) this.shout('Decked by', who, 'lost');
        return;
      case 'pickup':
        return this.say({ energy: 'Full sprint', rush: 'Launch!', upgrade: 'One step up', mount: 'Next crash is quick', points: '+1 000 points' }[e.kind], e.kind === 'energy' || e.kind === 'rush' ? 'acid' : '');
      case 'checkpoint': {
        this.splitTime.data = clock(e.time);
        const ref = this.bestSplits?.[e.index];
        const d = ref ? e.time - ref : 0;
        this.splitGap.data = ref ? signed(d) : `Gate ${e.index}`;
        this.split.className = `spl on${ref ? (d < 0 ? ' up' : ' dn') : ''}`;
        this.splitHeld = false;
        this.splitUntil = this.now + 2.6;
        if (!calm()) this.split.animate(PRINT, 180);
        return;
      }
      case 'finish':
        if (byMe) this.finPlace = e.place;
        if (byMe && this.L.fin) this.finish(e.place, e.time);
        return;
    }
  }
}
/** -1.24, +0.80 */
export const signed = (d: number) => `${d <= 0 ? (d > -0.005 ? '' : '−') : '+'}${Math.abs(d).toFixed(2)}`;
const pct = (v: number) => (v <= 0 ? 0 : v >= 1 ? 100 : Math.round(v * 100));

const UP: Keyframe[] = [{ transform: 'translateY(.5em) rotate(-5deg) scale(1.12)' }, { transform: 'rotate(3deg)' }, { transform: 'none' }];
const DOWN: Keyframe[] = [{ transform: 'translateY(-.4em) rotate(4deg) scale(.94)' }, { transform: 'rotate(-3deg)' }, { transform: 'none' }];
const IN_RIGHT: Keyframe[] = [{ transform: 'translateX(4em)', opacity: 0 }, { transform: 'none', opacity: 1 }];
const IN_LEFT: Keyframe[] = [{ transform: 'translateX(-3em)', opacity: 0 }, { transform: 'none', opacity: 1 }];
const POP: Keyframe[] = [{ transform: 'scale(1.45)' }, { transform: 'none' }];
const PRINT: Keyframe[] = [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }];
const SLAM: Keyframe[] = [{ transform: 'translate(-50%,0) scale(1.9)', opacity: 0 }, { transform: 'translate(-50%,0) scale(.96)', opacity: 1, offset: 0.7 }, { transform: 'translate(-50%,0)' }];

export class Hud {
  readonly el = h('div.hud');
  private views: View[] = [];
  private rects: { x: number; y: number; w: number; h: number }[] = [];
  private cfg: RaceConfig | null = null;
  /** splits of this run, kept as the new reference when it turns out to be the best one */
  private run: number[] = [];
  private ref: number[] | null = null;
  on = false;

  constructor(private game: GameApi) {
    addEventListener('resize', () => this.fit());
  }
  race(players: LocalPlayer[], rects: { x: number; y: number; w: number; h: number }[], cfg: RaceConfig) {
    this.cfg = cfg;
    this.rects = rects;
    this.run = [];
    this.ref = players.length === 1 ? readSplits(cfg.track) : null;
    this.views = players.map((p, i) => new View(p, i, players.length, cfg, this.game.input, this.ref, this.game.settings.graphics.units === 'mph', this.game.tracks.find((t) => t.id === cfg.track)?.bestTime ?? 0));
    this.el.replaceChildren(...this.views.map((v) => v.el));
    this.el.dataset.n = String(players.length);
    this.fit();
    this.settle();
    this.show(true);
  }
  show(on: boolean) {
    this.on = on;
    this.el.classList.toggle('up', on);
  }
  private scale = 1;
  private shown = '';
  private fit() {
    const W = innerWidth, H = innerHeight;
    this.scale = this.game.settings.graphics.hudSize;
    this.views.forEach((v, i) => {
      const r = this.rects[i] ?? { x: 0, y: 0, w: 1, h: 1 };
      v.size(Math.round(r.x * W), Math.round(r.y * H), Math.round(r.w * W), Math.round(r.h * H), this.scale);
    });
  }
  /** Size and choice may be changed on the pause page. */
  settle() {
    const g = this.game.settings.graphics;
    if (g.hudSize !== this.scale) this.fit();
    if (g.hud !== this.shown) this.el.dataset.show = this.shown = g.hud;
  }
  frame(i: number, f: HudFrame) {
    if (i === 0) this.settle();
    this.views[i]?.units(this.game.settings.graphics.units === 'mph');
    this.views[i]?.frame(f, performance.now() / 1000);
  }
  hint(i: number, text: string | null) {
    this.views[i]?.hint(text);
  }
  /** there is no room for a hint now */
  busy(i: number) {
    return this.views[i]?.busy ?? false;
  }
  achieved(i: number, text: string) {
    this.views[i]?.achieved(text);
  }
  event(i: number, e: GameEvent, byMe: boolean, other = '') {
    if (e.t === 'checkpoint' && i === 0) this.run[e.index] = e.time;
    if (i < 0) for (const v of this.views) v.event(e, byMe, other);
    else this.views[i]?.event(e, byMe, other);
  }
  /** after a new best time: its splits are what the next runs are measured against */
  keepSplits() {
    if (!this.cfg || this.views.length !== 1 || !this.run.length) return;
    try {
      localStorage.setItem(`gf.splits.${this.cfg.track}`, JSON.stringify(this.run));
    } catch {
      /* private window: fine without */
    }
  }
}
function readSplits(track: string): number[] | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(`gf.splits.${track}`) ?? 'null');
    return Array.isArray(v) ? (v as number[]) : null;
  } catch {
    return null;
  }
}
