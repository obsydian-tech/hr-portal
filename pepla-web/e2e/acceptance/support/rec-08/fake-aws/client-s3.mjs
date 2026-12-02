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
const bucketOf = (name) => {
  if (name !== process.env.UPLOAD_BUCKET || !world.s3[name]) throw s3Error('NoSuchBucket', 404);
  return world.s3[name];
};
let marker = 0;
function deleteOne(rows, Key, VersionId) {
  if (typeof Key !== 'string' || !Key.startsWith('recruitment/')) throw s3Error('AccessDenied', 403);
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
      if (typeof i.Prefix !== 'string' || !i.Prefix.startsWith('recruitment/')) throw s3Error('AccessDenied', 403);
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
    calls.push({ service: 's3', op: cmd.op, key: i.Key });
    throw new Error(`fake S3: the document routes make a signed link and never call ${cmd.op}`);
  }
  destroy() {}
}
