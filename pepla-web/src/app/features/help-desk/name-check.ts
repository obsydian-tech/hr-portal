/** NH-467 (D-467.5): names, email addresses and long numbers in what is about to be saved as a company answer. A help, not a promise. */
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EMAIL = /[^\s@<>(),;:]+@[^\s@<>(),;:]+\.\p{L}{2,}/gu;
const NUMBER = /\d(?:[\s\-\u2010-\u2015]*\d){5,}/g;

/** What was found in one text, each once. A name is looked for whole and in its parts, as a whole word of two letters or more. */
export function foundIn(text: string, names: string[]): string[] {
  const hay = plain(text);
  const whole = [...new Set(names.flatMap((n) => [n.trim(), ...n.split(/[\s\-\u2010-\u2015]+/)]))].filter((n) => (n.match(/\p{L}/gu)?.length ?? 0) >= 2);
  const named = whole.filter((n) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(plain(n))}(?![\\p{L}\\p{N}])`, 'u').test(hay));
  // A part of a longer name that was found too says nothing more.
  const kept = named.filter((n, i) => !named.some((o, j) => j !== i && plain(o).includes(plain(n)) && (plain(o) !== plain(n) || j < i)));
  return [...new Set([...kept, ...(text.match(EMAIL) ?? []), ...(text.match(NUMBER) ?? [])])];
}
