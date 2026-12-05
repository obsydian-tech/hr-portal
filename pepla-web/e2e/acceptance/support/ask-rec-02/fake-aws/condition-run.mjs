// ASK-REC-02: copied from ../../rec-14/fake-aws (code added only; see bedrock-scripted.mjs, lambda-run.mjs, world.mjs KEYS, run.mjs).
// TEN-03: evaluates DynamoDB condition expressions against rows with the fake's expression reader.
//   node condition-run.mjs <cases file>; cases: [{ expr, names, values, row }]. Prints one line: @@TEN03@@[true|false, ...].
import { readFileSync } from 'node:fs';
import { compile } from './expression.mjs';
const cases = JSON.parse(readFileSync(process.argv[2], 'utf8'));
process.stdout.write('\n@@TEN03@@' + JSON.stringify(cases.map((c) => {
  try { return !!compile(c.expr, c.names ?? {}, c.values ?? {})(c.row ?? {}); } catch (e) { return String(e?.message ?? e); }
})) + '\n');
