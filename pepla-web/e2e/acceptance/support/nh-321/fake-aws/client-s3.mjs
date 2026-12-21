// NH-321: copied from ../../rec-08/fake-aws (code added only, marked "NH-321"). An object entry may also carry ContentType, Size and Body
// (base64). HeadObject and a ranged GetObject answer from those, for the latest version or the VersionId asked; a missing object answers
// 404 NotFound, or 403 AccessDenied when world.s3MissingAs is '403' (the real bucket's answer to a role with no s3:ListBucket). A GetObject
// with no Range is refused, so a handler that downloads a whole file fails the run. world.s3Iam = 'cv' copies in the candidateCv role's
// lines instead of the removal job's: list only with a prefix of the form recruitment/<a>/candidates/<b>/cv/, read and delete only keys
// under recruitment/<a>/candidates/<b>/cv/.
// REC-08: rewritten from ../../rec-10/fake-aws/client-s3.mjs (which refused every call). A versioned bucket, as the uploads bucket is
// (live dev: versioning Enabled), over world.s3 = { [bucket]: [{ Key, VersionId, DeleteMarker? }] } in the order the versions were
// written (the last one of a key is its latest). Every call is recorded ({ service: 's3', op, bucket, key?, prefix?, versionId?, keys? }).
//  - ListObjectVersions pages: at most world.s3PageSize entries (default 1000), with IsTruncated, NextKeyMarker and
//    NextVersionIdMarker, as S3 answers. Versions and DeleteMarkers are listed apart.
//  - DeleteObject with a VersionId removes that one version for good. Without one it only adds a delete marker: every
//    version stays (that is how a versioned bucket answers, and why removing a file means removing each version).
//  - DeleteObjects does the same for each entry and answers Deleted and Errors.
//  - The role's IAM is copied in: ListObjectVersions only with a Prefix that starts recruitment/, and deletes only of keys
//    under recruitment/ (anything else is AccessDenied). A bucket other than the one in UPLOAD_BUCKET is NoSuchBucket.
//  - GetObject, HeadObject and PutObject are still refused, as before: the routes here make signed links only.
import { calls, world } from './world.mjs';
world.s3 ??= {};
class Command { constructor(input) { this.input = input; } }
export class GetObjectCommand extends Command { get op() { return 'GetObject'; } }
export class HeadObjectCommand extends Command { get op() { return 'HeadObject'; } }
export class PutObjectCommand extends Command { get op() { return 'PutObject'; } }
export class ListObjectVersionsCommand extends Command { get op() { return 'ListObjectVersions'; } }
export class DeleteObjectCommand extends Command { get op() { return 'DeleteObject'; } }
export class DeleteObjectsCommand extends Command { get op() { return 'DeleteObjects'; } }
function s3Error(name, status) { const e = new Error(name); e.name = name; e.Code = name; e.$fault = 'client'; e.$metadata = { httpStatusCode: status }; return e; }
// NH-321 (code added only): the candidateCv role's resources (AC-A12 lines 1 and 2), when world.s3Iam is 'cv'.
const CV_KEY = /^recruitment\/[^]*\/candidates\/[^]*\/cv\/[^]*$/;
const CV_LIST = /^recruitment\/[^]*\/candidates\/[^]*\/cv\/$/;
const cvRole = () => world.s3Iam === 'cv';
const keyAllowed = (Key) => (cvRole() ? CV_KEY.test(String(Key ?? '')) : typeof Key === 'string' && Key.startsWith('recruitment/'));
function missing() { return world.s3MissingAs === '403' ? s3Error('AccessDenied', 403) : s3Error('NotFound', 404); }
function versionOf(rows, Key, VersionId) {
  const all = rows.filter((r) => r.Key === Key);
  if (VersionId !== undefined) return all.find((r) => r.VersionId === VersionId && !r.DeleteMarker);
  const last = all.at(-1);
  return last && !last.DeleteMarker ? last : undefined;
}
const bytesOf = (o) => (o.Body ? Buffer.from(o.Body, 'base64') : Buffer.alloc(o.Size ?? 0));
const bucketOf = (name) => {
  if (name !== process.env.UPLOAD_BUCKET || !world.s3[name]) throw s3Error('NoSuchBucket', 404);
  return world.s3[name];
};
let marker = 0;
function deleteOne(rows, Key, VersionId) {
  if (!keyAllowed(Key)) throw s3Error('AccessDenied', 403);
  // NH-321 (code added only): world.s3FailDelete = { has, times? } refuses the delete of a key holding `has` (the first `times` times, else always).
  const f = world.s3FailDelete;
  if (f && Key.includes(f.has) && (f.times === undefined || (f.seen = (f.seen ?? 0) + 1) <= f.times)) throw s3Error('AccessDenied', 403);
  if (VersionId === undefined) {
    marker += 1;
    rows.push({ Key, VersionId: `rec08-delete-marker-${marker}`, DeleteMarker: true });
    return { Key, DeleteMarker: true, DeleteMarkerVersionId: `rec08-delete-marker-${marker}` };
  }
  const at = rows.findIndex((r) => r.Key === Key && r.VersionId === VersionId);
  if (at >= 0) rows.splice(at, 1);
  return { Key, VersionId };
}
export class S3Client {
  constructor(config = {}) { this.config = config; }
  async send(cmd) {
    const i = cmd.input ?? {};
    if (cmd.op === 'ListObjectVersions') {
      calls.push({ service: 's3', op: cmd.op, bucket: i.Bucket, prefix: i.Prefix, keyMarker: i.KeyMarker, versionIdMarker: i.VersionIdMarker });
      if (typeof i.Prefix !== 'string' || !(cvRole() ? CV_LIST.test(i.Prefix) : i.Prefix.startsWith('recruitment/'))) throw s3Error('AccessDenied', 403);
      const rows = bucketOf(i.Bucket);
      // S3 lists keys in order, and each key's versions newest first.
      const all = rows.map((r, n) => ({ ...r, n })).filter((r) => r.Key.startsWith(i.Prefix))
        .sort((a, b) => (a.Key < b.Key ? -1 : a.Key > b.Key ? 1 : b.n - a.n));
      const latest = new Map();
      for (const r of all) if (!latest.has(r.Key)) latest.set(r.Key, r.VersionId);
      let from = 0;
      if (i.KeyMarker !== undefined) {
        const at = all.findIndex((r) => r.Key === i.KeyMarker && (i.VersionIdMarker === undefined || r.VersionId === i.VersionIdMarker));
        from = at >= 0 ? at + 1 : all.findIndex((r) => r.Key > i.KeyMarker);
        if (from < 0) from = all.length;
      }
      const size = Math.max(1, Math.min(i.MaxKeys ?? 1000, world.s3PageSize ?? 1000));
      const page = all.slice(from, from + size);
      const out = {
        Versions: page.filter((r) => !r.DeleteMarker).map((r) => ({ Key: r.Key, VersionId: r.VersionId, IsLatest: latest.get(r.Key) === r.VersionId })),
        DeleteMarkers: page.filter((r) => r.DeleteMarker).map((r) => ({ Key: r.Key, VersionId: r.VersionId, IsLatest: latest.get(r.Key) === r.VersionId })),
        IsTruncated: from + size < all.length, Prefix: i.Prefix, Name: i.Bucket,
      };
      if (out.IsTruncated) { out.NextKeyMarker = page.at(-1).Key; out.NextVersionIdMarker = page.at(-1).VersionId; }
      return out;
    }
    if (cmd.op === 'DeleteObject') {
      calls.push({ service: 's3', op: cmd.op, bucket: i.Bucket, key: i.Key, versionId: i.VersionId });
      const rows = bucketOf(i.Bucket);
      const r = deleteOne(rows, i.Key, i.VersionId);
      return { ...(r.DeleteMarker ? { DeleteMarker: true, VersionId: r.DeleteMarkerVersionId } : { VersionId: r.VersionId }) };
    }
    if (cmd.op === 'DeleteObjects') {
      const objects = i.Delete?.Objects ?? [];
      calls.push({ service: 's3', op: cmd.op, bucket: i.Bucket, keys: objects.map((o) => ({ key: o.Key, versionId: o.VersionId })) });
      if (objects.length > 1000) throw s3Error('MalformedXML', 400);
      const rows = bucketOf(i.Bucket);
      const Deleted = [];
      const Errors = [];
      for (const o of objects) {
        try { Deleted.push(deleteOne(rows, o.Key, o.VersionId)); } catch (e) { Errors.push({ Key: o.Key, VersionId: o.VersionId, Code: e.name, Message: e.message }); }
      }
      return { Deleted, Errors };
    }
    // NH-321 (code added only): HeadObject and a ranged GetObject, of the latest version or of the VersionId asked.
    if (cmd.op === 'HeadObject' || (cmd.op === 'GetObject' && typeof i.Range === 'string')) {
      calls.push({ service: 's3', op: cmd.op, bucket: i.Bucket, key: i.Key, versionId: i.VersionId, range: i.Range });
      if (!keyAllowed(i.Key)) throw s3Error('AccessDenied', 403);
      const rows = bucketOf(i.Bucket);
      const o = versionOf(rows, i.Key, i.VersionId);
      if (!o) throw missing();
      const all = bytesOf(o);
      const meta = { ContentType: o.ContentType, VersionId: o.VersionId === 'null' ? undefined : o.VersionId, $metadata: { httpStatusCode: 200 } };
      if (cmd.op === 'HeadObject') return { ...meta, ContentLength: all.length };
      const m = /^bytes=(\d*)-(\d*)$/.exec(i.Range);
      if (!m || (m[1] === '' && m[2] === '')) throw s3Error('InvalidRange', 416);
      let from; let to;
      if (m[1] === '') { from = Math.max(0, all.length - Number(m[2])); to = all.length - 1; } else { from = Number(m[1]); to = m[2] === '' ? all.length - 1 : Math.min(Number(m[2]), all.length - 1); }
      if (from >= all.length) throw s3Error('InvalidRange', 416);
      const part = all.subarray(from, to + 1);
      calls[calls.length - 1].bytes = part.length;
      return { ...meta, ContentLength: part.length, ContentRange: `bytes ${from}-${to}/${all.length}`, Body: { transformToByteArray: async () => new Uint8Array(part), transformToString: async () => part.toString('utf8'), destroy() {} }, $metadata: { httpStatusCode: 206 } };
    }
    calls.push({ service: 's3', op: cmd.op, key: i.Key, versionId: i.VersionId, range: i.Range });
    throw new Error(`fake S3: the document routes make a signed link and never call ${cmd.op}`);
  }
  destroy() {}
}
