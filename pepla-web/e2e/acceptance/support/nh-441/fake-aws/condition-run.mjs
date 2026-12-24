// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// TEN-03: evaluates DynamoDB condition expressions against rows with the fake's expression reader.
//   node condition-run.mjs <cases file>; cases: [{ expr, names, values, row }]. Prints one line: @@TEN03@@[true|false, ...].
import { readFileSync } from 'node:fs';
import { compile } from './expression.mjs';
const cases = JSON.parse(readFileSync(process.argv[2], 'utf8'));
process.stdout.write('\n@@TEN03@@' + JSON.stringify(cases.map((c) => {
  try { return !!compile(c.expr, c.names ?? {}, c.values ?? {})(c.row ?? {}); } catch (e) { return String(e?.message ?? e); }
})) + '\n');
