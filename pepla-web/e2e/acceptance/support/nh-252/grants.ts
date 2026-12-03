/**
 * NH-252 (REC-12 before prod: narrow the wide permissions on the settings functions). D-252.4: the older locked IAM checks that compare a
 * role's lines with a frozen baseline are moved through this one helper, not by refreshing their baselines.
 *
 * A "line" is one entry of policyLines() (support/<card>/iam.ts): "Effect action resource condition". A "key" is `<stack>/<policy resource
 * name>`, the key policyLines() gives. Both functions match exactly the lines below, on exactly these policies, and nothing else: a Query
 * on another index, a Scan, a GetItem on the index, the same line on another policy, or the same line with a condition is not matched.
 *
 *   gained: Query on `.../talent-flow-config/index/GSI1-active-configs` for manage_config, advance_candidate_stage and the five roles of
 *           config_table_query (rules 1 to 3).
 *   lost:   the `index/*` lines of rules 1 to 3 on those policies, and createCandidate's GetItem on the config table (rule 4).
 *
 * The helper is data only: no application code.
 */
const ARN = 'arn:aws:dynamodb:af-south-1:000000000000:table/';
const TF_CONFIG = `${ARN}\${local.tf_table_config}`;
const TF_STATE = `${ARN}\${local.tf_table_state}`;
const IN_CONFIG = `${ARN}talent-flow-config`;
const IN_STATE = `${ARN}talent-flow-state`;
const allow = (action: string, resource: string) => `Allow dynamodb:${action} ${resource} null`;
const INDEX = 'index/GSI1-active-configs';

export const NH252_GAINED: Record<string, string[]> = {
  'talent-flow-infra/manage_config': [allow('Query', `${TF_CONFIG}/${INDEX}`)],
  'talent-flow-infra/advance_candidate_stage': [allow('Query', `${TF_CONFIG}/${INDEX}`)],
  'infra/config_table_query': [allow('Query', `${IN_CONFIG}/${INDEX}`)],
};
export const NH252_LOST: Record<string, string[]> = {
  'talent-flow-infra/manage_config': ['GetItem', 'PutItem', 'Query', 'UpdateItem'].map((a) => allow(a, `${TF_CONFIG}/index/*`)),
  'talent-flow-infra/advance_candidate_stage': [allow('GetItem', `${TF_CONFIG}/index/*`), allow('Query', `${TF_CONFIG}/index/*`), allow('Query', `${TF_STATE}/index/*`)],
  'infra/config_table_query': [allow('GetItem', `${IN_CONFIG}/index/*`), allow('Query', `${IN_CONFIG}/index/*`)],
  'infra/advance_stage_state_query': [allow('Query', `${IN_STATE}/index/*`)],
  'talent-flow-infra/create_candidate': [allow('GetItem', TF_CONFIG)],
};

/**
 * Some older locks key their lines by role (`<stack>/<role text>`) and not by policy. Their keys for the two infra patches are named here; every
 * other key of the six policies is the same in both forms (the role resource and the policy resource share a name).
 */
const KEY: Record<string, string> = {
  'infra/"talent-flow-role-${each.key}"': 'infra/config_table_query',
  'infra/"talent-flow-role-advanceCandidateStage"': 'infra/advance_stage_state_query',
};
/** True for exactly the line the card adds on this policy. */
export const isNh252Gained = (line: string, key: string): boolean => (NH252_GAINED[KEY[key] ?? key] ?? []).includes(line);
/** True for exactly a line the card removes from this policy. */
export const isNh252Lost = (line: string, key: string): boolean => (NH252_LOST[KEY[key] ?? key] ?? []).includes(line);
