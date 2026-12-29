import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';

/**
 * NH-463: the trick files earlier checks and reviews made and kept (onboarding-cards/nh-463/spec-check, spec-check-r2 and nh-446), packed in one file: the length of
 * a list, the list ([name, length] each), then the bytes one after the other. All were made for tests; none is anybody's document.
 */
export function saved(): Map<string, Buffer> {
  const all = brotliDecompressSync(readFileSync(join(__dirname, 'saved-files.br')));
  const list = JSON.parse(all.toString('utf8', 4, 4 + all.readUInt32LE(0))) as [string, number][];
  let at = 4 + all.readUInt32LE(0);
  return new Map(list.map(([name, size]) => { at += size; return [name, all.subarray(at - size, at)]; }));
}
