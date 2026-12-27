/** NH-458 (AC-10): stdin { helpDeskMe: [{action,resource,cond}], ... } from the Terraform; stdout what is missing and what is too much, for each role. */
import { readFileSync } from 'node:fs';
import { RULES, normal } from '../rules.mjs';

const have = JSON.parse(readFileSync(0, 'utf8'));
const answer = {};
for (const fn of Object.keys(RULES)) {
  const want = normal(RULES[fn]);
  const got = normal(have[fn] ?? []);
  answer[fn] = { missing: want.filter((l) => !got.includes(l)), extra: got.filter((l) => !want.includes(l)), count: want.length };
}
process.stdout.write(JSON.stringify(answer));
