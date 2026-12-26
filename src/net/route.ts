/** Where the game's files come from: the page's own server, or a second one that is closer. src/start.js has chosen; here is the way back. */
declare global {
  interface Window {
    /** the chosen server, with a slash at the end; missing in development */
    __base?: string;
  }
}

// relative, so that the game also runs from a sub-folder
const OWN = typeof location === 'undefined' ? '/' : new URL('./', location.href).pathname;
export const BASE = (typeof window === 'undefined' ? undefined : window.__base) ?? OWN;

/** Loads a file, and from the page's own server if the second one does not deliver it. */
export function makeEither(base: string, own: string) {
  let lost = 0;
  const either = async <T>(url: string, load: (url: string) => Promise<T>): Promise<T> => {
    if (base === own || !url.startsWith(base)) return load(url);
    const here = own + url.slice(base.length);
    // twice is no accident: something on that way does not let the files through
    if (lost > 1) return load(here);
    try {
      return await load(url);
    } catch {
      const got = await load(here);
      // counts only now: if this one had not arrived either, the line would have been down, and that is nobody's fault
      lost++;
      return got;
    }
  };
  return { either, good: () => lost === 0 };
}
const way = makeEither(BASE, OWN);
export const either = way.either;

/** fetch(), read to the end: a file that breaks off halfway is as lost as one that never came */
export const get = <T>(url: string, read: (r: Response) => Promise<T>, init?: RequestInit): Promise<T> =>
  either(url, async (u) => {
    const r = await fetch(u, init);
    if (!r.ok) throw new Error(`could not load ${u}: ${r.status}`);
    return read(r);
  });
export const json = <T>(url: string): Promise<T> => get(url, (r) => r.json() as Promise<T>);

/** the second server when it was chosen: it also has a door to the online rooms (server/second/) */
export const DOOR = BASE === OWN ? undefined : BASE;

/** The title is up and every file came the short way: next time without asking around (and the browser still has the files from there). */
export function remember() {
  try {
    if (BASE !== OWN && way.good()) localStorage.setItem('gravity-feud:way', BASE);
    else localStorage.removeItem('gravity-feud:way');
  } catch {
    // private windows may refuse; then it is asked again each time
  }
}
/** the same folder on the page's own server */
export const ownOf = (url: string) => (url.startsWith(BASE) ? OWN + url.slice(BASE.length) : url);
