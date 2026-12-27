// NH-448: calls the shared helper closeProof (lambda/shared/proof-file.mjs) once, in a fresh process, under the same fake AWS hooks as the
// handlers (support/nh-435/fake-aws, imported unchanged), so the copy source it builds for ANY key can be read, not only the keys the routes
// let through. Usage: node --require cjs-hook.cjs --import register.mjs close-run.mjs <proof-file.mjs> <key>. The world is the file named by
// TEN03_WORLD (it holds the bucket). Prints one line: @@TEN03@@{ calls } (the fake S3 records the CopyObject call and its copySource first).
import { pathToFileURL } from 'node:url';
import { calls, world } from '../nh-435/fake-aws/world.mjs';
const [moduleFile, key] = process.argv.slice(2);
const { S3Client } = await import('@aws-sdk/client-s3');
const { closeProof } = await import(pathToFileURL(moduleFile).href);
await closeProof(new S3Client({}), world.s3.bucket, key, { tenant_id: 't', person_id: 'p' });
process.stdout.write(`\n@@TEN03@@${JSON.stringify({ calls })}\n`);
