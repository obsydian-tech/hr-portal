import { register } from 'node:module';
// NH-487: loaded after ../rec-06/fake-aws/register.mjs, so this answer comes first: the DynamoDB client is ./client-dynamodb.mjs, everything else is REC-06's.
register('./hooks.mjs', import.meta.url);
