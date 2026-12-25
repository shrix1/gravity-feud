/**
 * Keeps the crudest English insults off the public list of best times. Whole words only: Dick, Kike, Coon, Phuc and Fuk are names, and so are
 * Scunthorpe, Faggin and Slutsky. Whatever gets past it, the owner takes off by hand (tools/board.mjs).
 */
const WORDS = [
  '(?:mother|mutha)?fuck(?:s|ed|er|ers|ing|in|face|head|off|you)?', 'cunts?', 'twats?', 'wankers?', 'niggers?', 'niggas?', 'faggots?', 'fags?', 'chinks?', 'gooks?', 'spics?',
  'retard(?:s|ed)?', 'sluts?', 'whores?', 'bitch(?:es)?', 'pussy', 'pussies', '(?:ass|arse)holes?', 'dick(?:head|face)s?', 'cocksuckers?', '(?:bull|dip)?shit(?:s|ty|head|heads|face)?', 'rapists?', 'pa?edophiles?',
];
/** letters people write as digits or signs */
const ALSO: Record<string, string> = { a: 'a4@', b: 'b8', e: 'e3', g: 'g9', i: 'i1!', l: 'l1', o: 'o0', s: 's5$', t: 't7' };
// a digit, a space or a line around the word does not hide it
const CRUDE = new RegExp(`(?<!\\p{L})(?:${WORDS.join('|').replace(/[a-z]/g, (c) => `[${ALSO[c] ?? c}]`)})(?!\\p{L})`, 'iu');

export function crude(name: string): boolean {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '');
  // FuckDave is two words, and f.u.c.k is one
  const apart = plain.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  const joined = plain.replace(/(?<!\p{L})\p{L}(?:[^\p{L}\p{N}]+\p{L}(?!\p{L})){2,}/gu, (m) => m.replace(/[^\p{L}]/gu, ''));
  // fuuuck; two of a kind are left alone, because Fagg and Twatt are names
  return [plain, apart, joined].some((s) => CRUDE.test(s.replace(/(.)\1{2,}/giu, '$1')) || CRUDE.test(s.replace(/(.)\1{2,}/giu, '$1$1')));
}
/** What the list shows: the name, or the same "Rider 417" a newcomer starts with. */
export const publicName = (name: string, number: unknown): string =>
  !crude(name) ? name : typeof number === 'number' && Number.isInteger(number) && number >= 0 && number <= 999 ? `Rider ${number}` : 'Rider';
