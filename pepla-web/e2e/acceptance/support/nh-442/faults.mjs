// NH-442: faults laid over NH-321's fake AWS (../nh-321/fake-aws, not changed). world.ts loads this file first (NODE_OPTIONS --import) in the
// process that runs the handler. It reads three lists from the world file, under `nh442`:
//  - throwAt: [{ service, op, table?, has?, nth?, name, status?, message }]: the matching call throws an AWS-shaped error right after it is
//    recorded (every match, or only the nth one). It works for S3, DynamoDB and the link signer, which all record their calls in one list.
//  - refuseDelete: [{ has, versionId? }]: a DeleteObjects entry whose key holds `has` (and whose version is `versionId`) is not deleted and
//    is named in Errors; the other entries of the same batch are deleted, as S3 does.
//  - markers: [versionId]: a file that lands during the run under one of these versions is a delete marker (NH-321's hook adds plain versions).
// It also answers a DeleteObjects as the real bucket does: with Quiet, no Deleted list; with nothing refused, no Errors list.
import { calls, world } from '../nh-321/fake-aws/world.mjs';
import { S3Client } from '../nh-321/fake-aws/client-s3.mjs';

const { throwAt = [], refuseDelete = [], markers = [] } = world.nh442 ?? {};
const record = calls.push;
calls.push = (...items) => {
  const n = record(...items);
  if (markers.length) for (const o of Object.values(world.s3 ?? {}).flat()) if (markers.includes(o.VersionId)) o.DeleteMarker = true;
  for (const c of items) {
    for (const f of throwAt) {
      if (c.service !== f.service || c.op !== f.op || (f.table !== undefined && c.table !== f.table)) continue;
      if (f.has !== undefined && !JSON.stringify(c).includes(f.has)) continue;
      f.seen = (f.seen ?? 0) + 1;
      if (f.nth !== undefined && f.seen !== f.nth) continue;
      const e = new Error(f.message);
      e.name = f.name;
      e.$fault = 'server';
      e.$metadata = { ...(f.status ? { httpStatusCode: f.status } : {}), attempts: 3 };
      throw e;
    }
  }
  return n;
};

const send = S3Client.prototype.send;
S3Client.prototype.send = async function (cmd) {
  if (cmd.op !== 'DeleteObjects') return send.call(this, cmd);
  const all = cmd.input?.Delete?.Objects ?? [];
  const no = (o) => refuseDelete.some((f) => String(o.Key).includes(f.has) && (f.versionId === undefined || f.versionId === o.VersionId));
  const at = calls.length;
  const answer = send.call(this, { op: cmd.op, input: { ...cmd.input, Delete: { ...cmd.input?.Delete, Objects: all.filter((o) => !no(o)) } } });
  if (calls[at]) calls[at].keys = all.map((o) => ({ key: o.Key, versionId: o.VersionId }));
  const { Deleted = [], Errors = [] } = await answer;
  const errors = [...Errors, ...all.filter(no).map((o) => ({ Key: o.Key, VersionId: o.VersionId, Code: 'InternalError', Message: 'We encountered an internal error. Please try again.' }))];
  return { ...(cmd.input?.Delete?.Quiet ? {} : { Deleted }), ...(errors.length ? { Errors: errors } : {}), $metadata: { httpStatusCode: 200 } };
};
