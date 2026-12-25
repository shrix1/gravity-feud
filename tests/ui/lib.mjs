/** Starts the harness page in a headless Chrome and drives it with one kind of device. */
import { chromium } from 'playwright-core';

/** the project's own dev server; only one may run, so the tests use it and never start another */
const base = process.env.GF_URL ?? 'http://127.0.0.1:5199/';
/** stands in for vite's client: styles arrive, but a file saved by somebody else does not reload the page under test */
const CLIENT = `const m = new Map();
export function updateStyle(id, css) { let e = m.get(id); if (!e) { e = document.createElement('style'); document.head.append(e); m.set(id, e); } e.textContent = css; }
export function removeStyle(id) { m.get(id)?.remove(); m.delete(id); }
export const injectQuery = (u) => u;
export const createHotContext = () => ({ accept() {}, prune() {}, dispose() {}, on() {}, off() {}, send() {}, invalidate() {}, data: {} });
export class ErrorOverlay {}`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function assert(ok, text) {
  if (!ok) throw new Error(text);
}

export async function boot() {
  const up = await fetch(`${base}ui-dev.html`).then((r) => r.ok, () => false);
  if (!up) throw new Error(`no dev server at ${base}: start it with "npx vite", or set GF_URL`);
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  return {
    async open(query = '', size = [1280, 720]) {
      const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] } });
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
      const page = await ctx.newPage();
      page.errors = [];
      page.on('pageerror', (e) => page.errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
      await page.route('**/@vite/client', (r) => r.fulfill({ contentType: 'text/javascript', body: CLIENT }));
      await page.goto(`${base}ui-dev.html${query}`);
      await page.waitForFunction(() => window.dev);
      await page.evaluate(() => document.fonts.ready);
      return page;
    },
    async close() {
      await browser.close();
    },
  };
}

const PAD = { ok: 0, back: 1, alt: 3, tabL: 4, tabR: 5, start: 9, up: 12, down: 13, left: 14, right: 15 };
const KEY = { ok: 'Enter', back: 'Escape', tabL: 'q', tabR: 'e', start: 'Enter', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

/** The same verbs for a pad and for the keyboard. `glyph` is the prefix every prompt must carry. */
export class Driver {
  constructor(page, kind) {
    this.page = page;
    this.pad = kind !== 'keyboard';
    this.glyph = { xbox: 'xbox:', ps4: 'ps:', keyboard: 'key:' }[kind];
    this.kind = kind;
    this.presses = 0;
    this.silent = [];
  }
  frames(n = 2) {
    return this.page.evaluate((n) => new Promise((r) => { const f = () => (n-- > 0 ? requestAnimationFrame(f) : r()); f(); }), n);
  }
  async hold(name, ms) {
    if (this.pad) {
      await this.page.evaluate((b) => window.dev.btn(0, b, 1), PAD[name]);
      await sleep(ms);
      await this.page.evaluate((b) => window.dev.btn(0, b, 0), PAD[name]);
    } else {
      await this.page.keyboard.down(KEY[name]);
      await sleep(ms);
      await this.page.keyboard.up(KEY[name]);
    }
    await this.frames();
  }
  async press(...names) {
    for (const name of names) {
      let before;
      if (this.pad) {
        // held only until it has been noticed: on a busy machine a slow frame must not turn a tap into a repeat
        before = await this.page.evaluate(async (b) => {
          const n = window.dev.sounds.length;
          const frame = () => new Promise((r) => requestAnimationFrame(r));
          window.dev.btn(0, b, 1);
          for (let i = 0; i < 5 && window.dev.sounds.length === n; i++) await frame();
          window.dev.btn(0, b, 0);
          await frame();
          await frame();
          return n;
        }, PAD[name]);
      } else {
        before = await this.page.evaluate(() => window.dev.sounds.length);
        await this.page.keyboard.press(KEY[name]);
        await this.frames(2);
      }
      this.presses++;
      const s = await this.state();
      if (s.sounds === before) this.silent.push(`${name} on ${s.screen}`);
    }
  }
  state() {
    return this.page.evaluate(() => {
      const r = document.querySelector('.gf');
      return { screen: r.dataset.screen, focus: r.dataset.focus, sounds: window.dev.sounds.length, device: r.dataset.device };
    });
  }
  async expect(screen, why = '') {
    const s = await this.state();
    assert(s.screen === screen, `${this.kind}: expected screen "${screen}" but on "${s.screen}" ${why}`);
    return s;
  }
  /** move the focus with the stick until it is on `id` */
  async to(id, dir = 'down') {
    for (let i = 0; i < 60; i++) {
      if ((await this.state()).focus === id) return;
      await this.press(dir);
    }
    throw new Error(`${this.kind}: cannot reach "${id}" on ${(await this.state()).screen}`);
  }
  /** every glyph on show belongs to this device */
  async glyphs(where = '.prompts, .screen .how-to .kb') {
    const bad = await this.page.evaluate(([where, want]) => {
      const all = [...document.querySelectorAll(where)].flatMap((e) => [...e.querySelectorAll('[data-g]')]).map((e) => e.dataset.g);
      return { n: all.length, bad: all.filter((g) => !g.startsWith(want)) };
    }, [where, this.glyph]);
    assert(bad.n > 0, `${this.kind}: no prompts in ${where} on ${(await this.state()).screen}`);
    assert(!bad.bad.length, `${this.kind}: wrong glyphs ${bad.bad.join(' ')} on ${(await this.state()).screen}`);
  }
}

/** Text that is cut off, leaves the window (or its viewport), or lies under the prompt bar. */
export const overflow = (page, allowEllipsis = false) =>
  page.evaluate((allowEllipsis) => {
    const bad = [];
    const seen = (e) => {
      for (let q = e; q && q !== document.body; q = q.parentElement) {
        const c = getComputedStyle(q);
        if (c.display === 'none' || c.opacity === '0') return false;
      }
      return getComputedStyle(e).visibility !== 'hidden';
    };
    const name = (e) => `${e.parentElement?.className || ''} > ${e.className || e.tagName}: "${e.textContent.trim().slice(0, 34)}"`;
    for (const e of document.querySelectorAll('.gf *')) {
      if (e.closest('svg') || e.closest('.dg') || e.tagName === 'INPUT') continue;
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !seen(e)) continue;
      const c = getComputedStyle(e);
      if (c.display !== 'inline' && e.scrollWidth > e.clientWidth + 1 && e.clientWidth && !(allowEllipsis && c.textOverflow === 'ellipsis')) bad.push(`cut off ${name(e)} (${e.scrollWidth} in ${e.clientWidth})`);
      const box = e.closest('.vp')?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      if (r.left < box.left - 1 || r.top < box.top - 1 || r.right > box.right + 1 || r.bottom > box.bottom + 1) bad.push(`outside ${name(e)} ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`);
      // text that is wider than the row it sits in
      const row = e.closest('.row, .btn, .seat, .slot, .plate');
      if (row) {
        const q = row.getBoundingClientRect();
        if (r.right > q.right + 2 || r.left < q.left - 2) bad.push(`wider than its row ${name(e)}`);
      }
    }
    for (const t of document.querySelectorAll('.padart text')) {
      const b = t.getBoundingClientRect(), s = t.closest('svg').getBoundingClientRect();
      if (b.left < s.left - 2 || b.right > s.right + 2 || b.bottom > s.bottom + 2) bad.push(`outside drawing "${t.textContent}"`);
      const key = t.closest('.key')?.querySelector('rect').getBoundingClientRect();
      if (key && b.width > key.width) bad.push(`wider than its key "${t.textContent}"`);
    }
    // drawn labels must not touch each other
    const lab = [...document.querySelectorAll('.padart .lab text')].map((t) => [t.textContent, t.getBoundingClientRect()]);
    for (let i = 0; i < lab.length; i++) for (let k = i + 1; k < lab.length; k++) {
      const [a, b] = [lab[i][1], lab[k][1]];
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > a.height * 0.45) bad.push(`labels overlap "${lab[i][0]}" and "${lab[k][0]}"`);
    }
    // boards on the left stay clear of the slanted panel on the right
    const slab = document.querySelector('.screen:last-child .slab.right');
    if (slab) for (const e of document.querySelectorAll('.course, .picks, .leg, .venue, .riders, .code')) {
      const r = e.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const edge = innerWidth - slab.offsetWidth - 1.05 * rem + (innerHeight - r.bottom) * Math.tan(Math.PI / 36);
      if (r.width && r.right > edge) bad.push(`${e.className} runs ${Math.round(r.right - edge)} px into the panel`);
    }
    const bar = document.querySelector('.prompts')?.getBoundingClientRect();
    if (bar?.width) for (const e of document.querySelectorAll('.screen:last-child [data-i], .screen:last-child .foot, .screen:last-child .status:not(:empty)')) {
      const r = e.getBoundingClientRect();
      if (r.width && r.right > bar.left + 2 && r.left < bar.right - 2 && r.bottom > bar.top + 2 && r.top < bar.bottom - 2) bad.push(`under the prompt bar ${name(e)}`);
    }
    return bad;
  }, allowEllipsis);
