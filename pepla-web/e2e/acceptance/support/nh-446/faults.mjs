// NH-446: one more fault laid over NH-321's fake AWS (../nh-321/fake-aws, not changed), loaded after ../nh-442/faults.mjs (NODE_OPTIONS
// --import, both). It reads world.nh446.body: 'cut' answers every GetObject with its last byte missing, 'pad' with one byte added, as a
// broken read would. The call is recorded by the fake as usual; only the bytes handed back change.
import { world } from '../nh-321/fake-aws/world.mjs';
import { S3Client } from '../nh-321/fake-aws/client-s3.mjs';

const { body } = world.nh446 ?? {};
const send = S3Client.prototype.send;
S3Client.prototype.send = async function (cmd) {
  const r = await send.call(this, cmd);
  if (cmd.op !== 'GetObject' || !body || !r?.Body) return r;
  const bytes = Buffer.from(await r.Body.transformToByteArray());
  const out = body === 'cut' ? bytes.subarray(0, bytes.length - 1) : Buffer.concat([bytes, Buffer.from(' ')]);
  return { ...r, ContentLength: out.length, Body: { transformToByteArray: async () => new Uint8Array(out), transformToString: async () => out.toString('utf8'), destroy() {} } };
};
