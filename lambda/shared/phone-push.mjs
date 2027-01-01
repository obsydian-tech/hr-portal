/**
 * NH-553: which sender for which phone. A function that alerts people uses this file and not apple-push.mjs or google-push.mjs:
 * first `passesFor` (only for the kinds of phone found), then its own once-only mark, then `sendToPhones`.
 */
import { passFrom, sendAlerts } from './apple-push.mjs';
import { googlePass, googleProject, sendAndroid } from './google-push.mjs';

export { googleProject };

const ALL_MS = 20_000; // passes and sending together: AWS stops a function at 30 seconds

/**
 * The passes for these phones, asked for at the same time. Apple hears nothing of a person with Android phones only, and the other way
 * round. `ready` names the services that gave one; `failed` says for each other one what the run says (`result`) and the error's name.
 * Android phones must already have been left out when `googleProject()` is null.
 */
export async function passesFor(phones, readAppleSecret) {
  const until = performance.now() + ALL_MS;
  const apple = phones.filter((p) => p.platform !== 'android');
  const android = phones.filter((p) => p.platform === 'android');
  const project = googleProject();
  const asked = await Promise.all([
    apple.length ? passFrom(readAppleSecret).then(
      (pass) => ({ service: 'apple', phones: apple, pass }),
      () => ({ service: 'apple', result: 'KEY_MISSING', name: 'KeyMissing' }),
    ) : null,
    android.length ? googlePass(project).then(
      (pass) => ({ service: 'google', phones: android, pass, project }),
      (e) => (e.refused ? { service: 'google', result: 'KEY_REFUSED', name: 'KeyRefused' } : { service: 'google', result: 'ERROR', name: 'NoPass' }),
    ) : null,
  ]);
  const all = asked.filter(Boolean);
  return { until, ready: all.filter((a) => a.pass), failed: all.filter((a) => !a.pass) };
}

/**
 * Sends to Apple and Google side by side: `words` is { title, body }, `about` the fields the app reads to open the right screen.
 * Each answer names its `service` and says `gone` when the phone's row should be deleted. `refused` when either refused its pass.
 */
export async function sendToPhones({ until, ready }, words, about) {
  const results = await Promise.all(ready.map(async ({ service, phones, pass, project }) => {
    if (service === 'google') {
      const { answers, refused } = await sendAndroid(project, phones, pass, { title: words.title, text: words.body, ...about }, until);
      return { refused, answers: answers.map((a) => ({ ...a, service })) };
    }
    const { answers, refused } = await sendAlerts(phones, pass, { aps: { alert: words, sound: 'default' }, ...about }, until);
    // Apple's "gone" counts only if it is later than the row.
    return { refused, answers: answers.map((a) => ({ ...a, service, gone: a.status === 410 && a.timestamp !== undefined && Date.parse(a.phone.registered_at) < a.timestamp })) };
  }));
  return { answers: results.flatMap((r) => r.answers), refused: results.some((r) => r.refused) };
}
