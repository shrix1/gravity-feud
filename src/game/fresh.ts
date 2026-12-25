const NOTE = 'gf.updated';

/**
 * A page that was left open while the game was updated asks for files that no longer exist, and only a reload helps.
 * The start page names the running script, so a look at the current one tells whether this page is an old one.
 */
export async function outdated(): Promise<boolean> {
  const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/"]')?.src.split('/').pop();
  if (!mine) return false; // the development server has no builds
  try {
    const r = await fetch('./', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    return r.ok && !(await r.text()).includes(mine);
  } catch {
    return false; // no connection: that is a different trouble
  }
}

/** Never comes back: the page is on its way out. */
export function renew(): Promise<never> {
  try {
    sessionStorage.setItem(NOTE, '1');
  } catch {
    // private windows may refuse; then there is no word about it afterwards
  }
  location.reload();
  return new Promise<never>(() => {});
}

/** True once after renew(). */
export function renewed(): boolean {
  try {
    const was = sessionStorage.getItem(NOTE) !== null;
    sessionStorage.removeItem(NOTE);
    return was;
  } catch {
    return false;
  }
}
