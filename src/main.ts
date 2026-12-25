import { Game } from './game/game.ts';
import { createUi } from './ui/ui.ts';

const host = document.getElementById('views')!;
const ui = document.getElementById('ui')!;
const q = new URLSearchParams(location.search);
// relative, so that the game also runs from a sub-folder
const base = new URL('./', location.href).pathname;

const game = new Game(host, base);
(window as unknown as { __game: Game }).__game = game;
game.boot(ui, createUi, q.has('webgl')).catch((e: unknown) => {
  console.error(e);
  const b = document.getElementById('sorry')!;
  b.hidden = false;
  b.querySelector('p')!.textContent = e instanceof Error ? e.message : String(e);
});
