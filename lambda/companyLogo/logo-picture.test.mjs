/**
 * NH-393 review S-1: a PNG with a normal header and then a SECOND header chunk. pngjs 7.0.0 uses the last header, so the size
 * checks made on the first would not hold and it would allocate for the second (20000 x 20000 is about 4.8 GB). The check refuses it.
 * lambda/shared/logo-picture.mjs imports pngjs, which lives in this folder's node_modules, so the test runs a copy of it from here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
};
const header = (width, height, interlace) => {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(width, 0);
  b.writeUInt32BE(height, 4);
  b[8] = 8;
  b[9] = 6;
  b[12] = interlace;
  return b;
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('a PNG with a second header chunk is refused at once with "could not be read"', async () => {
  const dir = mkdtempSync(join(HERE, '.tmp-logo-'));
  try {
    copyFileSync(join(HERE, '..', 'shared', 'logo-picture.mjs'), join(dir, 'logo-picture.mjs'));
    const { checkPicture, WORDS } = await import(pathToFileURL(join(dir, 'logo-picture.mjs')).href);
    const file = Buffer.concat([
      SIGNATURE,
      chunk('IHDR', header(100, 100, 0)),
      chunk('IHDR', header(20000, 20000, 0)),
      chunk('IDAT', deflateSync(Buffer.alloc(401 * 100))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    const started = Date.now();
    const result = checkPicture(new Uint8Array(file));
    assert.equal(result.ok, false);
    assert.equal(result.words, WORDS.unreadable);
    assert.ok(Date.now() - started < 1000, 'refused in under a second');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
