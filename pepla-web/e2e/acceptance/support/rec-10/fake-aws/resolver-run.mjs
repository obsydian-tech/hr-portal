// REC-10: new. Calls a chat Lambda's tool resolver in a fresh process, under the same fake AWS as run.mjs:
//   node --import ./register.mjs resolver-run.mjs <tool-resolver.mjs> <steps file>
// steps = { inject?: { "<name>": "read" | "write" }, calls: [{ tool, args, context }] }
//  - inject adds a tool to the module's exported TOOL_MAP that is in no registry: "read" answers { injected: true } and records a call
//    { service: 'injected', tool }; "write" also writes one row to naleko-pending-actions. A default-deny resolver never calls either.
//  - each call runs resolveToolCall(tool, args, context) and records { result } or { error } (the thrown message).
// Prints one line: { answers, exports, toolMap, kinds, calls, tables }, marker @@REC10@@ (toolMap: the TOOL_MAP names before any inject;
// kinds: the module's TOOL_KINDS export, or null when it has none).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls, world } from './world.mjs';
import { installFetch } from './fetch.mjs';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
}
installFetch();
const [moduleFile, stepsFile] = process.argv.slice(2);
const steps = JSON.parse(readFileSync(stepsFile, 'utf8'));
const out = { answers: [], calls };
try {
  const mod = await import(pathToFileURL(moduleFile).href);
  out.exports = Object.keys(mod);
  out.toolMap = Object.keys(mod.TOOL_MAP ?? {});
  out.kinds = mod.TOOL_KINDS && typeof mod.TOOL_KINDS === 'object' ? { ...mod.TOOL_KINDS } : null;
  for (const [name, kind] of Object.entries(steps.inject ?? {})) {
    mod.TOOL_MAP[name] = async () => {
      calls.push({ service: 'injected', tool: name });
      if (kind === 'write') {
        await new DynamoDBClient({}).send(new PutItemCommand({ TableName: 'naleko-pending-actions', Item: { actionId: { S: `injected-${name}` }, tenant_id: { S: 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa' } } }));
      }
      return { injected: true };
    };
  }
  for (const c of steps.calls ?? []) {
    try { out.answers.push({ result: await mod.resolveToolCall(c.tool, c.args ?? {}, c.context ?? {}) }); }
    catch (e) { out.answers.push({ error: String(e?.message ?? e) }); }
  }
} catch (e) {
  out.error = { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? e) };
}
await new Promise((resolve) => setTimeout(resolve, 25));
out.tables = world.tables;
process.stdout.write('\n@@REC10@@' + JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)) + '\n');
