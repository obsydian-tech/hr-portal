/**
 * NH-302 rule A1: the name of the one person who decides on a candidate, for the interview reads. The hiring manager's name only when the
 * candidate's level is decided HR_OR_HM in the settings the candidate is held to; otherwise null. Never throws: any failed read is null.
 */
import { DEFAULTS, settingsForRead } from './recruitment-settings.mjs';
import { namesOf } from './people-names.mjs';

export async function deciderNameOf(tenantId, saga, settings) {
  try {
    const held = settings ?? (await settingsForRead(tenantId, saga)).settings;
    const decider = (held?.REJECTION_RULES ?? DEFAULTS.REJECTION_RULES)?.decider?.[saga?.positionLevel];
    if (decider !== 'HR_OR_HM') return null;
    const hm = saga?.hiringManagerId;
    if (typeof hm !== 'string' || !hm) return null;
    const name = (await namesOf(tenantId, [hm]))[hm];
    return typeof name === 'string' && name.trim() ? name : null;
  } catch (err) {
    console.warn(JSON.stringify({ event: 'decider_name_failed', error: err?.name ?? 'Error' }));
    return null;
  }
}
