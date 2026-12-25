import { GLOBAL_HAIKU, SMART_NOW, SMART_WAS, settings } from './models';

/**
 * Child locks int-ui-07.6 and nh-306.2 (NH-450, 25 Dec 2026): what NH-450 changes that two older locked tests pinned.
 *
 * NH-450 points the talentFlowAiChat function's BEDROCK_MODEL_SMART at local.tf_model_fast_global (the global Haiku id) instead of
 * local.tf_model_smart (a Sonnet name that does not exist). nh-450.spec.ts judges the change in full.
 * - int-ui-07 AC-1 compares the whole Lambda block with develop 9e1e243 (apart from BEDROCK_MODEL_FAST).
 * - nh-306 AC-10 asks every setting develop had to keep its develop value.
 * Each leaves out exactly this one value: BEDROCK_MODEL_SMART written as local.tf_model_fast_global, while that local is the global Haiku id.
 * Another value, another local, a quoted id, another setting or another function is not left out.
 */

/** True while BEDROCK_MODEL_SMART is exactly the reference NH-450 puts there and that reference is the global Haiku id. */
export function nh450SmartIsExact(): boolean {
  const s = settings().get('BEDROCK_MODEL_SMART');
  return !!s && s.raw === SMART_NOW && s.values.length === 1 && s.values[0] === GLOBAL_HAIKU;
}

/** int-ui-07 AC-1: the squashed Lambda block with NH-450's one value put back to develop's text (unchanged when it is not exact). */
export function withoutNh450Smart(lambdaSquashed: string): string {
  const to = `BEDROCK_MODEL_SMART=${SMART_NOW}`;
  if (!nh450SmartIsExact() || lambdaSquashed.split(to).length !== 2) return lambdaSquashed;
  return lambdaSquashed.replace(to, `BEDROCK_MODEL_SMART=${SMART_WAS}`);
}

/** nh-306 AC-10: true only for BEDROCK_MODEL_SMART moving from develop's local.tf_model_smart to NH-450's exact value. */
export function isNh450SmartMove(key: string, now: string | undefined, was: string | undefined): boolean {
  const sq = (v: string | undefined) => (v ?? '').replace(/\s+/g, '');
  return key === 'BEDROCK_MODEL_SMART' && sq(was) === SMART_WAS && sq(now) === SMART_NOW && nh450SmartIsExact();
}
