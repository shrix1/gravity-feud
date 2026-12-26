/*
 * The built page starts here: vite.config.ts puts this text into index.html and the names of the files into it.
 *
 * The files are on two servers. One is the page's own; the other only has files, and for some people it is much closer. On its free plan
 * Cloudflare answers for shrix1.com from another country in places. Measured in India on 2026-12-26: from Singapore, 170 ms there and back
 * and 1 Mbit/s for a connection, which would be four minutes to the title; for pages.dev from Chennai, 15 ms and 60 Mbit/s. So both are asked
 * before anything big is loaded, and the closer one sends the files. What gets lost on that way is fetched from here: src/net/route.ts.
 */
(() => {
  const files = __FILES__;
  const own = new URL('./', location.href).pathname;
  // tests name a server of their own
  const second = window.__second ?? (location.hostname === 'downhill.shrix1.com' ? 'https://gravity-feud-files.pages.dev/' : '');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** ms there and back */
  const trip = async (base) => {
    const t = performance.now();
    const r = await fetch(`${base}assets/way.txt`, { cache: 'no-store', credentials: 'omit' });
    if (!r.ok) throw new Error(`${base} says ${r.status}`);
    return performance.now() - t;
  };
  const choose = async () => {
    if (!second) return own;
    let kept = false;
    try {
      kept = localStorage.getItem('gravity-feud:way') === second;
    } catch {
      // private windows may refuse
    }
    // the browser keeps files by where they came from, so it stays with that server for as long as that one answers
    if (kept) return (await Promise.race([trip(second), wait(2500)])) ? second : own;
    // the first trip also has to open the connection and does not count
    const there = trip(second).then(() => trip(second));
    there.catch(() => {});
    const here = Math.min(await trip(own), await trip(own));
    // whoever is close to this server has decided after a blink; whoever is far away has the most to win from waiting for the other one
    const t = await Promise.race([there, wait(Math.min(1500, here * 8))]);
    return t < here * 0.7 ? second : own;
  };
  const link = (rel, href) =>
    new Promise((ok, no) => {
      const l = document.createElement('link');
      l.rel = rel;
      l.crossOrigin = '';
      l.onload = ok;
      l.onerror = () => no(new Error(`${href} did not arrive`));
      l.href = href;
      document.head.append(l);
    });
  const start = async (base) => {
    window.__base = base;
    for (const f of [files.js, ...files.also]) link('modulepreload', base + f).catch(() => {});
    // the menus measure themselves, so the stylesheet goes first
    await link('stylesheet', base + files.css);
    await import(base + files.js);
  };
  // the running version, for src/game/fresh.ts
  window.__script = files.js.split('/').pop();
  choose()
    .catch(() => own)
    .then((base) =>
      start(base).catch((e) => {
        // once the game runs it says itself what is wrong
        if (base === own || window.__game) throw e;
        return start(own);
      }),
    )
    .catch((e) => {
      console.error(e);
      if (!window.__game) window.__sorry('The game could not start.', 'A part of it could not be downloaded. Wait a moment, then reload the page.');
    });
})();
