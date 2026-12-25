/** Key codes are places on an American keyboard; the player looks at a French or a German one. */
import { expect, it, vi } from 'vitest';

it('names keys by what is printed on them', async () => {
  const french = new Map([['KeyW', 'z'], ['Quote', 'ù'], ['Minus', 'ß'], ['Digit1', '&']]);
  vi.stubGlobal('navigator', { keyboard: { getLayoutMap: async () => french } });
  const { keyLabel } = await import('../../src/ui/glyphs.ts');
  await vi.waitFor(() => expect(keyLabel('KeyW')).toBe('Z'));
  expect(['Quote', 'Minus', 'Digit1', 'Space', 'Escape', 'KeyD'].map(keyLabel)).toEqual(['Ù', 'ß', '1', 'Space', 'Esc', 'D']);
});
