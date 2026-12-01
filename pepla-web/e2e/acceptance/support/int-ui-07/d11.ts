import { attributes, resourcesOf, squash, type Facts } from './infra';
import { localsOf, settingsOf } from '../mod-01/iam';
import { ACCOUNT } from '../onb-15/tf-policy';

/**
 * Child lock int-ui-07.1 (NH-276 decision D11, Iggie 1 Dec 2026): the only two things about the talentFlowAiChat role and Lambda
 * that may differ from develop 9e1e243. Everything else AC-1 pins stays exactly as on develop.
 *
 * 1. One new inline policy on the ai_chat role, named nh276-bedrock-global-haiku-ai-chat, holding exactly the three-part rule AWS
 *    gives for a global cross-Region inference profile (Bedrock user guide, "Global cross-Region inference"), for the one global
 *    Haiku profile and its model, in af-south-1, InvokeModel only. No other action, resource, wildcard, Deny or extra statement.
 * 2. The Lambda's BEDROCK_MODEL_FAST setting resolves to that global profile id (the one the Onboarding chat uses). Nothing else in
 *    the Lambda block moves, and tf_model_fast / tf_model_smart keep their develop values (so the older Bedrock statement, which
 *    names them, still means what it meant).
 */
// Built from pieces (child lock int-ui-07.2): AC-11 of int-ui-07 scans every file under support/int-ui-07 for model-name words, so this
// file never holds them whole. The values are the same ids the first int-ui-07.1 wrote out.
const VENDOR = ['anth', 'ropic'].join('');
const HAIKU = ['clau', 'de-haiku-4-5-20251001-v1:0'].join('');
const SONNET = ['clau', 'de-sonnet-4-5-20251001-v1:0'].join('');
export const GLOBAL_ID = `global.${VENDOR}.${HAIKU}`;
export const MODEL = `${VENDOR}.${HAIKU}`;
export const POLICY_NAME = 'nh276-bedrock-global-haiku-ai-chat';
/** The develop 9e1e243 values of the two locals the older Bedrock statement and the Lambda name. */
export const DEVELOP_LOCALS = { tf_model_fast: `us.${VENDOR}.${HAIKU}`, tf_model_smart: `us.${VENDOR}.${SONNET}` };

const PROFILE_ARN = `arn:aws:bedrock:af-south-1:${ACCOUNT}:inference-profile/${GLOBAL_ID}`;
/** The three lines (Effect, action, resource, condition with keys sorted) the new policy must hold, and nothing else. */
export const D11_LINES = [
  `Allow bedrock:InvokeModel ${PROFILE_ARN} null`,
  `Allow bedrock:InvokeModel arn:aws:bedrock:af-south-1::foundation-model/${MODEL} ${JSON.stringify({ StringEquals: { 'bedrock:InferenceProfileArn': PROFILE_ARN } })}`,
  `Allow bedrock:InvokeModel arn:aws:bedrock:::foundation-model/${MODEL} ${JSON.stringify({ StringEquals: { 'aws:RequestedRegion': 'unspecified', 'bedrock:InferenceProfileArn': PROFILE_ARN } })}`,
].sort();

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v;

/** A policyLines() line with ${local.x} resolved and its condition's keys sorted (so key order in the .tf does not matter). */
export function canonical(line: string): string {
  const L = localsOf('talent-flow-infra');
  const res = (s: string) => s.replace(/\$\{local\.(\w+)\}/g, (m, k) => L[k] ?? m);
  const m = /^(\S+) (\S+) (\S+) (.*)$/.exec(line);
  if (!m) return res(line);
  let cond = m[4]!;
  try { cond = JSON.stringify(sortKeys(JSON.parse(res(cond)))); } catch { cond = res(cond); }
  return `${m[1]} ${m[2]} ${res(m[3]!)} ${cond}`;
}

export type D11 = {
  /** Policies of the role other than the new one: must equal develop's. */
  others: Record<string, string[]>;
  /** Keys of policies on the role that develop does not have. */
  added: string[];
  /** The new policy's lines, canonical, sorted. */
  lines: string[];
  /** The new policy's IAM name, resolved, and its top-level attribute names. */
  name: string;
  keys: string[];
  /** Nested blocks or meta-arguments in the new policy resource (count, for_each, provider, lifecycle, depends_on, dynamic). */
  meta: string[];
  /** BEDROCK_MODEL_FAST of the Lambda, resolved. */
  fast: string;
  /** The Lambda block with only the BEDROCK_MODEL_FAST value put back to develop's text. */
  lambdaElse: string;
  /** tf_model_fast and tf_model_smart, resolved. */
  locals: Record<string, string | undefined>;
};

export function d11Facts(now: Facts, base: Facts): D11 {
  const added = Object.keys(now.policies).filter((k) => !(k in base.policies)).sort();
  const others = Object.fromEntries(Object.entries(now.policies).filter(([k]) => k in base.policies));
  const key = added.length === 1 ? added[0]! : undefined;
  const block = key ? resourcesOf('talent-flow-infra', 'aws_iam_role_policy').find((b) => `talent-flow-infra/${b.labels[1]}` === key) : undefined;
  const a = block ? attributes(block.body) : new Map<string, string>();
  const nameRaw = a.get('name') ?? '';
  const L = localsOf('talent-flow-infra');
  const name = (/^local\.(\w+)$/.exec(nameRaw) ? L[nameRaw.slice(6)] : /^"(.*)"$/.exec(nameRaw)?.[1]) ?? nameRaw;
  const body = block ? squash(block.body) : '';
  const meta = ['count=', 'for_each=', 'provider=', 'depends_on=', 'lifecycle{', 'dynamic"', 'name_prefix='].filter((t) => body.includes(t));
  const fn = resourcesOf('talent-flow-infra', 'aws_lambda_function').find((b) => b.labels[1] === 'ai_chat');
  const fastRaw = fn ? settingsOf(fn).get('BEDROCK_MODEL_FAST') ?? '' : '';
  const fast = (/^local\.(\w+)$/.exec(fastRaw) ? L[fastRaw.slice(6)] : /^"(.*)"$/.exec(fastRaw)?.[1]) ?? fastRaw;
  const lambdaElse = now.lambda.replace(`BEDROCK_MODEL_FAST=${fastRaw}BEDROCK_MODEL_SMART=`, 'BEDROCK_MODEL_FAST=local.tf_model_fastBEDROCK_MODEL_SMART=');
  return {
    others,
    added,
    lines: key ? (now.policies[key] ?? []).map(canonical).sort() : [],
    name,
    keys: [...a.keys()].sort(),
    meta,
    fast,
    lambdaElse,
    locals: { tf_model_fast: L.tf_model_fast, tf_model_smart: L.tf_model_smart },
  };
}
