// NH-321: copied from ../../rec-08/fake-aws (code added only, marked "NH-321": the call also records VersionId and, for an upload link, the
// ContentType and ContentLength the PUT is held to; a GetObject link with a VersionId carries versionId=, as the real signer's link does).
// The S3 URL signer: records the call and returns a made-up link that holds no credentials.
import { calls } from './world.mjs';
export async function getSignedUrl(_client, command, options = {}) {
  const { Bucket, Key, ResponseContentType, ResponseContentDisposition, VersionId, ContentType, ContentLength } = command.input ?? {};
  calls.push({ service: 's3', op: 'presign:' + (command.op ?? command.constructor?.name), key: Key, bucket: Bucket, expiresIn: options.expiresIn, contentType: ResponseContentType, disposition: ResponseContentDisposition, versionId: VersionId, putContentType: ContentType, putContentLength: ContentLength, signableHeaders: options.signableHeaders ? [...options.signableHeaders] : undefined });
  const q = new URLSearchParams({ ...(VersionId !== undefined ? { versionId: String(VersionId) } : {}), 'X-Amz-Expires': String(options.expiresIn ?? ''), 'X-Amz-Signature': 'be17fakesignature' });
  return `https://${Bucket}.s3.af-south-1.amazonaws.com/${encodeURI(Key ?? '')}?${q}`;
}
