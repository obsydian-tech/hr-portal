// NH-431: loaded with one more --import after ../nh-394/fake-aws/register.mjs (support/nh-431/world.ts). It adds one module hook:
// the handler's '@aws-sdk/client-dynamodb' resolves to ./refuse-plan.mjs, which is NH-394's fake client unchanged plus a refusal plan
// by transaction number. support/nh-394/ is used read-only.
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
