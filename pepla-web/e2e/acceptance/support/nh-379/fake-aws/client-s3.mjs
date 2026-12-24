// NH-379: copied from ../../nh-435/fake-aws (code added only, marked "NH-379": a GetObject with no Range answers the file's bytes).
// NH-435: copied from ../../nh-373/fake-aws (code added only, each piece marked "NH-435": PutObjectTagging and CopyObject, a tag set and a
// version count on each world.s3.objects entry, and world.fail = { service: 's3', ops, nth } to make one call fail). A CopyObject onto the
// same key makes a NEW current version (version + 1), with the ContentType and tag set the call gives when its directives say REPLACE, as S3
// does; the old copy is not kept here (the tests read `version`). Nothing reaches AWS.
// NH-373: copied from ../../nh-372/fake-aws (code added only, marked "NH-373": GetObject with a Range answers from world.s3.objects as S3
// does, the first bytes, the whole size in ContentRange and the type, or NoSuchKey; a GetObject with no Range is still refused).
// REC-05: copied from ../../rec-14/fake-aws/client-s3.mjs (code added only). HeadObject now answers from the world's S3 objects
// (world.s3.objects, key -> { size, contentType }), as S3 does: the object's size and type, or a 404 NotFound error when there is no
// such key in that bucket (world.s3.bucket). Every other S3 call sent through the client is still recorded and refused, so a handler
// that downloads or writes the file itself fails the run (the signed offer is put by the browser through the signed link).
import { calls, world, failIfAsked } from './world.mjs';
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
    // NH-435 (code added only): the one-byte read, the tag call and the copy can be made to fail (world.fail, service 's3').
    failIfAsked('s3', cmd.op);
    if (cmd.op === 'PutObjectTagging') {
      calls[calls.length - 1].tags = (cmd.input?.Tagging?.TagSet ?? []).map((t) => `${t.Key}=${t.Value}`);
      const hit = cmd.input?.Bucket === world.s3?.bucket ? (world.s3?.objects ?? {})[cmd.input?.Key] : undefined;
      if (!hit) { const e = new Error('NoSuchKey'); e.name = 'NoSuchKey'; e.$fault = 'client'; e.$metadata = { httpStatusCode: 404 }; throw e; }
      hit.tags = Object.fromEntries((cmd.input?.Tagging?.TagSet ?? []).map((t) => [t.Key, t.Value]));
      return { $metadata: { httpStatusCode: 200 } };
    }
    if (cmd.op === 'CopyObject') {
      const i = cmd.input ?? {};
      Object.assign(calls[calls.length - 1], { copySource: i.CopySource, metadataDirective: i.MetadataDirective, taggingDirective: i.TaggingDirective, tagging: i.Tagging, contentType: i.ContentType });
      const from = String(i.CopySource ?? '');
      const hit = i.Bucket === world.s3?.bucket && from === `${i.Bucket}/${i.Key}` ? (world.s3?.objects ?? {})[i.Key] : undefined;
      if (!hit) { const e = new Error('NoSuchKey'); e.name = 'NoSuchKey'; e.$fault = 'client'; e.$metadata = { httpStatusCode: 404 }; throw e; }
      if (i.MetadataDirective === 'REPLACE') hit.contentType = i.ContentType;
      if (i.TaggingDirective === 'REPLACE') hit.tags = Object.fromEntries(String(i.Tagging ?? '').split('&').filter(Boolean).map((t) => t.split('=')));
      hit.version = (hit.version ?? 1) + 1;
      return { CopyObjectResult: {}, $metadata: { httpStatusCode: 200 } };
    }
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
      const hit = cmd.input?.Bucket === world.s3?.bucket ? objects[cmd.input?.Key] : undefined;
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
    // NH-379 (code added only): a GetObject with no Range reads the whole file: world.s3.objects[key].body (base64) is its bytes, or
    // NoSuchKey, as S3 answers. The proof reader sends the file's bytes to Textract.
    if (cmd.op === 'GetObject') {
      const hit = cmd.input?.Bucket === world.s3?.bucket ? (world.s3?.objects ?? {})[cmd.input?.Key] : undefined;
      if (!hit) { const e = new Error('NoSuchKey'); e.name = 'NoSuchKey'; e.$fault = 'client'; e.$metadata = { httpStatusCode: 404 }; throw e; }
      const bytes = Buffer.from(hit.body ?? '', 'base64');
      calls[calls.length - 1].whole = true;
      return {
        ContentLength: bytes.length, ContentType: hit.contentType, $metadata: { httpStatusCode: 200 },
        Body: { transformToByteArray: async () => new Uint8Array(bytes), transformToString: async (enc = 'utf8') => bytes.toString(enc), destroy() {}, async *[Symbol.asyncIterator]() { yield new Uint8Array(bytes); } },
      };
    }
    throw new Error(`fake S3: the document routes make a signed link and never call ${cmd.op}`);
  }
  destroy() {}
}
