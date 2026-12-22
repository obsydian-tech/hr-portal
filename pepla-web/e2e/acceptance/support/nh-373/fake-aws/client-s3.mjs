// NH-435 child lock: PutObjectTagging and CopyObject answer 200 (code added only, marked "NH-435").
// NH-373: copied from ../../nh-372/fake-aws (code added only, marked "NH-373": GetObject with a Range answers from world.s3.objects as S3
// does, the first bytes, the whole size in ContentRange and the type, or NoSuchKey; a GetObject with no Range is still refused).
// REC-05: copied from ../../rec-14/fake-aws/client-s3.mjs (code added only). HeadObject now answers from the world's S3 objects
// (world.s3.objects, key -> { size, contentType }), as S3 does: the object's size and type, or a 404 NotFound error when there is no
// such key in that bucket (world.s3.bucket). Every other S3 call sent through the client is still recorded and refused, so a handler
// that downloads or writes the file itself fails the run (the signed offer is put by the browser through the signed link).
import { calls, world } from './world.mjs';
class Command { constructor(input) { this.input = input; } }
export class GetObjectCommand extends Command { get op() { return 'GetObject'; } }
export class HeadObjectCommand extends Command { get op() { return 'HeadObject'; } }
export class PutObjectCommand extends Command { get op() { return 'PutObject'; } }
export class PutObjectTaggingCommand extends Command { get op() { return 'PutObjectTagging'; } } // NH-435
export class CopyObjectCommand extends Command { get op() { return 'CopyObject'; } } // NH-435
export class S3Client {
  constructor(config = {}) { this.config = config; }
  async send(cmd) {
    calls.push({ service: 's3', op: cmd.op, key: cmd.input?.Key, bucket: cmd.input?.Bucket });
    if (cmd.op === 'HeadObject') {
      const objects = world.s3?.objects ?? {};
      const hit = cmd.input?.Bucket === world.s3?.bucket ? objects[cmd.input?.Key] : undefined;
      if (!hit) {
        const e = new Error('NotFound');
        e.name = 'NotFound';
        e.$fault = 'client';
        e.$metadata = { httpStatusCode: 404 };
        throw e;
      }
      return { ContentLength: hit.size, ContentType: hit.contentType, $metadata: { httpStatusCode: 200 } };
    }
    // NH-373 (code added only): a ranged GetObject (Range bytes=0-0) looks at a file without downloading it.
    if (cmd.op === 'GetObject' && typeof cmd.input?.Range === 'string') {
      calls[calls.length - 1].range = cmd.input.Range;
      const objects = world.s3?.objects ?? {};
      const hit = cmd.input?.Bucket === world.s3?.bucket ? (objects[cmd.input?.Key] ?? (world.s3?.anyObject ? { size: 1, contentType: 'application/pdf' } : undefined)) : undefined; // NH-435 child lock: anyObject
      if (!hit) {
        const e = new Error('NoSuchKey');
        e.name = 'NoSuchKey';
        e.$fault = 'client';
        e.$metadata = { httpStatusCode: 404 };
        throw e;
      }
      if (!(hit.size > 0)) {
        const e = new Error('InvalidRange');
        e.name = 'InvalidRange';
        e.$fault = 'client';
        e.$metadata = { httpStatusCode: 416 };
        throw e;
      }
      return { ContentLength: 1, ContentRange: `bytes 0-0/${hit.size}`, ContentType: hit.contentType, Body: { destroy() {} }, $metadata: { httpStatusCode: 206 } };
    }
    // NH-435 (code added only): the proof file's tag and its close are two calls that answer 200; these suites do not look at them.
    if (cmd.op === 'PutObjectTagging' || cmd.op === 'CopyObject') return { $metadata: { httpStatusCode: 200 } };
    throw new Error(`fake S3: the document routes make a signed link and never call ${cmd.op}`);
  }
  destroy() {}
}
