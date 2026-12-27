// NH-379: new. What the two AI stand-ins (client-textract.mjs, client-bedrock.mjs) share. world.ai[service].answers is the list of what
// the service answers, one entry for each try that reaches the network, in order; the last entry repeats. An entry is an answer, or
// { error: '<name>', message?: '<text>' } to fail that try as AWS does (an AWS error can repeat what it was sent, so a test may plant private words in the message). With no list, a call is an AI call the test did not expect: it is recorded with
// unexpected: true and fails. Every try is recorded at the network: a client built without maxAttempts: 1 retries a throttled, busy or
// timed-out try by itself, as the AWS SDK does (three tries by default), and each of those tries is recorded too, so a client's own
// retries show in the count. world.landBeforeAi = { service, tables } replaces the named tables' rows just before the first try of that
// service, once, as if another call (HR deciding) landed while the reading went on.
import { calls, world } from './world.mjs';
export const RETRYABLE = new Set(['ThrottlingException', 'TimeoutError', 'ServiceUnavailableException', 'ProvisionedThroughputExceededException', 'InternalServerException', 'InternalServerError', 'ModelNotReadyException', 'TooManyRequestsException', 'RequestTimeout']);
const CLIENT = new Set(['AccessDeniedException', 'ValidationException', 'UnsupportedDocumentException', 'InvalidParameterException', 'BadDocumentException', 'DocumentTooLargeException', 'ModelErrorException', 'ResourceNotFoundException']);

export function fail(name, message) {
  const e = new Error(typeof message === 'string' ? message : `fake ${name}`);
  e.name = name;
  e.$fault = CLIENT.has(name) ? 'client' : 'server';
  e.$metadata = { httpStatusCode: name === 'ThrottlingException' || name === 'TooManyRequestsException' ? 429 : CLIENT.has(name) ? 400 : name === 'TimeoutError' ? undefined : 503, attempts: 1 };
  if (RETRYABLE.has(name)) e.$retryable = { throttling: name === 'ThrottlingException' };
  return e;
}
const timeoutOf = (config) => {
  const h = config?.requestHandler;
  const v = h?.requestTimeout ?? h?.config?.requestTimeout ?? h?.configProvider?.requestTimeout;
  return typeof v === 'number' ? v : null;
};

/** Sends one command through the script: record each try, answer or fail, retry by itself when the client would. */
export async function tryScript(service, client, cmd, opts, record, answer) {
  const land = world.landBeforeAi;
  if (land && !land.done && land.service === service) {
    for (const [name, rows] of Object.entries(land.tables ?? {})) world.tables[name] = structuredClone(rows);
    land.done = true;
  }
  const own = client.config?.maxAttempts;
  const tries = typeof own === 'number' ? Math.max(1, own) : 3;
  const script = world.ai?.[service];
  for (let n = 1; ; n++) {
    const c = { service, op: cmd.op, attempt: n, region: client.config?.region ?? null, maxAttempts: own ?? null, requestTimeout: timeoutOf(client.config), abortSignal: Boolean(opts?.abortSignal), ...record(cmd) };
    calls.push(c);
    if (!script || !Array.isArray(script.answers) || script.answers.length === 0) {
      c.unexpected = true;
      throw new Error(`NH-379 harness: an AI call to ${service} that this test did not expect. Nothing automated may call paid AI.`);
    }
    script.used = (script.used ?? 0) + 1;
    const a = script.answers[Math.min(script.used - 1, script.answers.length - 1)];
    if (a && a.error) {
      const e = fail(a.error, a.message);
      if (RETRYABLE.has(a.error) && n < tries) continue;
      throw e;
    }
    return answer(a);
  }
}
