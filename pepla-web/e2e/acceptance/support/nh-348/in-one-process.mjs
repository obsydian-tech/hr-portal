// NH-348 lock check round 1, fix 2 (standing line 6, a cached answer): test support, not application code.
// A handler file for REC-14's runner (support/rec-14/fake-aws/run.mjs). It imports the real handler named by NH348_HANDLER once and
// calls it with each event of `event.events`, one after the other, in this one process (a warm Lambda serving two companies in turn).
// It answers 200 with { answers: [each handler answer, or { threw: name }] }.
import { pathToFileURL } from 'node:url';

export async function handler(event, context) {
  const file = process.env.NH348_HANDLER;
  if (!file) throw new Error('NH348_HANDLER is not set');
  const real = await import(pathToFileURL(file).href);
  const handle = real.handler ?? real.default?.handler;
  const answers = [];
  for (const e of event.events ?? []) {
    try { answers.push(await handle(e, context)); } catch (err) { answers.push({ threw: err?.name ?? 'Error' }); }
  }
  return { statusCode: 200, body: JSON.stringify({ answers }) };
}
