// NH-393: new. The handler's own `node:zlib` (hooks.mjs sends every ESM import of zlib from the handler's files here). Each
// unpacking call is recorded (op and maxOutputLength) and then made by the real zlib. pngjs's own require('zlib') is not seen here.
import * as real from 'node:zlib';
import { calls } from './world.mjs';
const spy = (name) => (...a) => {
  const opts = a.find((x, i) => i > 0 && x && typeof x === 'object' && !Buffer.isBuffer(x));
  calls.push({ service: 'spy', op: `zlib.${name}`, maxOutputLength: opts?.maxOutputLength ?? null, size: a[0]?.length ?? null });
  return real[name](...a);
};
export * from 'node:zlib';
export const inflateSync = spy('inflateSync');
export const inflate = spy('inflate');
export const inflateRawSync = spy('inflateRawSync');
export const inflateRaw = spy('inflateRaw');
export const unzipSync = spy('unzipSync');
export const unzip = spy('unzip');
export const createInflate = spy('createInflate');
export const createInflateRaw = spy('createInflateRaw');
export const createUnzip = spy('createUnzip');
export default { ...real.default, inflateSync, inflate, inflateRawSync, inflateRaw, unzipSync, unzip, createInflate, createInflateRaw, createUnzip };
