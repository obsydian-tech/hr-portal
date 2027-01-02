/** Which words go into More: those without a number from the right, then those with one. The first never moves. */
export function fitWords(widths: readonly number[], numbered: readonly boolean[], room: number, more: number, gap: number, hasMore = false): number[] {
  const out = new Set<number>();
  const need = () => { const left = widths.filter((_, i) => !out.has(i)); const all = left.reduce((a, b) => a + b, 0) + gap * Math.max(0, left.length - 1); return all + (out.size || hasMore ? gap + more : 0); };
  const order = [...widths.keys()].slice(1).reverse();
  for (const i of [...order.filter((i) => !numbered[i]), ...order.filter((i) => numbered[i])]) { if (need() <= room + 0.5) break; out.add(i); }
  return [...out].sort((a, b) => a - b);
}

/** The space between words with which the right edge of a phone cuts a word: at least 12px of it seen and 12px not. 20 when all fit. */
export function cutGap(widths: readonly number[], view: number, pad: number): number {
  const cuts = (g: number) => { let x = pad; const p = widths.map((w) => { const a = x; x += w + g; return [a, a + w]; }); return x - g + pad <= view + 0.5 || p.some(([a, b]) => a + 12 <= view && view <= b - 12); };
  return [20, 21, 19, 22, 18, 23, 17, 24, 16, 25, 26, 27, 28].find(cuts) ?? 20;
}
