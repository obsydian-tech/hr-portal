// NH-393: new (replaces nh-391's copy, which refused every call but HeadObject). An S3 that holds bytes, bucket by bucket:
// world.s3.buckets = { <bucket>: { <key>: { b64, contentType? } } }. GetObject answers ContentLength, ContentType and a Body whose
// reading is recorded as its own call (op "GetObject:body"), so a test can see that a body was never read; a missing key throws
// NoSuchKey (404). PutObject stores the bytes it is given (Body: Buffer, Uint8Array or text) with its ContentType and Cache-Control;
// DeleteObject removes the key (no error when it is missing, as S3). Every call is recorded with its bucket, key and, for a put, the
// type, size and Cache-Control (never the bytes). run.mjs hands world.s3 back after the run.
import { calls, failIfAsked, world } from './world.mjs';
class Command { constructor(input) { this.input = input; } }
export class GetObjectCommand extends Command { get op() { return 'GetObject'; } }
export class HeadObjectCommand extends Command { get op() { return 'HeadObject'; } }
export class PutObjectCommand extends Command { get op() { return 'PutObject'; } }
export class DeleteObjectCommand extends Command { get op() { return 'DeleteObject'; } }
export class DeleteObjectsCommand extends Command { get op() { return 'DeleteObjects'; } }
export class ListObjectsV2Command extends Command { get op() { return 'ListObjectsV2'; } }
export class CopyObjectCommand extends Command { get op() { return 'CopyObject'; } }
const store = () => { world.s3 ??= {}; world.s3.buckets ??= {}; return world.s3.buckets; };
const missing = (key) => { const e = new Error('The specified key does not exist.'); e.name = 'NoSuchKey'; e.Code = 'NoSuchKey'; e.$fault = 'client'; e.$metadata = { httpStatusCode: 404 }; e.Key = key; return e; };
const bytesOf = (body) => (typeof body === 'string' ? Buffer.from(body) : Buffer.from(body?.buffer ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength) : body ?? []));
export class S3Client {
  constructor(config = {}) { this.config = config; }
  async send(cmd) {
    const { Bucket, Key } = cmd.input ?? {};
    const rec = { service: 's3', op: cmd.op, bucket: Bucket, key: Key };
    calls.push(rec);
    failIfAsked('s3', cmd.op);
    const b = store();
    if (cmd.op === 'GetObject' || cmd.op === 'HeadObject') {
      const hit = b[Bucket]?.[Key];
      if (!hit) throw missing(Key);
      const data = Buffer.from(hit.b64, 'base64');
      const out = { ContentLength: data.length, ContentType: hit.contentType, $metadata: { httpStatusCode: 200 } };
      if (cmd.op === 'HeadObject') return out;
      const read = () => { calls.push({ service: 's3', op: 'GetObject:body', bucket: Bucket, key: Key }); return new Uint8Array(data); };
      out.Body = {
        transformToByteArray: async () => read(),
        transformToString: async (enc) => Buffer.from(read()).toString(enc ?? 'utf8'),
        transformToWebStream: () => new ReadableStream({ start(c) { c.enqueue(read()); c.close(); } }),
        async *[Symbol.asyncIterator]() { yield Buffer.from(read()); },
        pipe() { throw new Error('fake S3: read the body with transformToByteArray or for await'); },
      };
      return out;
    }
    if (cmd.op === 'PutObject') {
      const data = bytesOf(cmd.input.Body);
      Object.assign(rec, { contentType: cmd.input.ContentType, size: data.length, cacheControl: cmd.input.CacheControl, metadata: cmd.input.Metadata });
      (b[Bucket] ??= {})[Key] = { b64: data.toString('base64'), contentType: cmd.input.ContentType, ...(cmd.input.CacheControl ? { cacheControl: cmd.input.CacheControl } : {}) };
      return { ETag: '"nh393"', $metadata: { httpStatusCode: 200 } };
    }
    if (cmd.op === 'DeleteObject') {
      if (b[Bucket]) delete b[Bucket][Key];
      return { $metadata: { httpStatusCode: 204 } };
    }
    if (cmd.op === 'DeleteObjects') {
      const keys = (cmd.input.Delete?.Objects ?? []).map((o) => o.Key);
      rec.keys = keys;
      for (const k of keys) if (b[Bucket]) delete b[Bucket][k];
      return { Deleted: keys.map((Key) => ({ Key })), $metadata: { httpStatusCode: 200 } };
    }
    throw new Error(`fake S3: ${cmd.op} is not something the logo routes need`);
  }
  destroy() {}
}
