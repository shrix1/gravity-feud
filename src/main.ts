import { Game } from './game/game.ts';
import { createUi } from './ui/ui.ts';

const host = document.getElementById('views')!;
const ui = document.getElementById('ui')!;
const q = new URLSearchParams(location.search);
// relative, so that the game also runs from a sub-folder
const base = new URL('./', location.href).pathname;

function sorry(title: string, text: string) {
  const b = document.getElementById('sorry')!;
  // the page itself knows better when there is no WebGPU at all, see index.html
  if (!b.hidden) return;
  b.hidden = false;
  b.querySelector('strong')!.textContent = title;
  b.querySelector('p')!.textContent = text;
}

/** Say what is missing before anything big is downloaded. */
async function missing(): Promise<[string, string] | null> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return ['This browser cannot draw the game.', 'It needs WebGPU. Open this page in a current Chrome, Edge or Firefox, or in Safari 26 or newer.'];
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter) return ['Graphics acceleration is switched off.', 'Your browser is new enough. Turn on "Use graphics acceleration when available" in its settings, restart it and come back.'];
  return null;
}

const game = new Game(host, base);
(window as unknown as { __game: Game }).__game = game;
game.onLost = () => sorry('The graphics card stopped answering.', 'This happens when its driver restarts. Reload the page to go on; your settings and times are saved.');
const lack = q.has('webgl') ? null : await missing();
if (lack) sorry(...lack);
else
  game.boot(ui, createUi, q.has('webgl')).catch((e: unknown) => {
    console.error(e);
    // a picture that does not arrive is reported by an event, not by an error
    const offline = e instanceof Event || (e instanceof Error && /fetch|network|load/i.test(e.message));
    sorry('The game could not start.', offline ? 'A part of it could not be downloaded. Check the connection and reload.' : `Reload the page to try again. (${e instanceof Error ? e.message : String(e)})`);
  });
