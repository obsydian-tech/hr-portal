// NH-499: what the shared list code answers when it is called directly, with the company and person already known. The function must hand on
// exactly this.   node --import <fake-aws>/register.mjs list-only.mjs <repo's candidate-list.mjs> <ask.json>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { calls } from '../rec-14/fake-aws/world.mjs';

// Its warnings are not wanted here.
for (const level of ['log', 'info', 'warn', 'error']) console[level] = () => {};
const [file, ask] = process.argv.slice(2);
const { ctx, query } = JSON.parse(readFileSync(ask, 'utf8'));
const { listCandidates } = await import(pathToFileURL(file).href);
const response = await listCandidates(ctx, query);
process.stdout.write(`\n@@NH499@@${JSON.stringify({ response, calls: calls.filter((c) => c.service !== 'log') })}\n`);
