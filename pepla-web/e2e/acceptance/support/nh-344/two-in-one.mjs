// NH-344: test support only, no application code. Runs several requests one after the other in ONE process (a warm Lambda), and rewrites
// the settings table between them, so a value remembered from the first request shows. The event is { handler, steps: [{ event, config? }] }:
// `config`, when given, replaces the rows of the settings table before that step. Answers { answers: [...] }.
import { pathToFileURL } from 'node:url';
import { calls, world } from '../rec-14/fake-aws/world.mjs';

export async function handler({ handler: file, steps }) {
  const real = (await import(pathToFileURL(file).href)).handler;
  const answers = [];
  for (const step of steps) {
    if (step.config) world.tables['talent-flow-config'] = structuredClone(step.config);
    calls.push({ service: 'step' });
    answers.push(await real(structuredClone(step.event), { awsRequestId: 'nh-344', functionName: 'nh-344' }));
  }
  return { answers };
}
