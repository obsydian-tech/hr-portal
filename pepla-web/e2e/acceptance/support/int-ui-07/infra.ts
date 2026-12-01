import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attributes, blocks, type Block } from '../infra-harness';
import { STACKS, filesOf, kmsList, policyLines, resourcesOf, squash, valueOf, type Stack } from '../mod-01/iam';
import { REPO } from '../chat-02/lambda-harness';

/**
 * INT-UI-07 step A: both Terraform stacks read as text (no Terraform runs here; the PR's Terraform check runs the real plan).
 * `infraFacts()` is what AC-1 compares with the copy taken on develop 9e1e243 (baseline-9e1e243/infra.json): everything about
 * the talentFlowAiChat role and Lambda, the KMS lists, the AI brake file, and the resources of the route file.
 */
export const ROLE = 'ai_chat';
export const FN_LABEL = 'ai_chat';
export const ROUTE_FILE = join(REPO, 'talent-flow-infra', 'talent-flow-ai-chat-route.tf');

export type Facts = {
  /** Every aws_iam_role_policy on the role, `<stack>/<label>` -> sorted "Effect action resource condition" lines (or squashed text). */
  policies: Record<string, string[]>;
  /** Attachments and inline policy resources that name the role, other than aws_iam_role_policy. */
  attachments: string[];
  /** The role block and the Lambda block, squashed. */
  role: string;
  lambda: string;
  /** The two KMS lists of infra/kms.tf, squashed. */
  kms: { dynamodb_read_role_arns: string; allowed_role_arns: string };
  /** infra/ai_guardrail.tf, squashed (the $20 brake list). */
  guardrail: string;
  /** The resources in talent-flow-ai-chat-route.tf: "type.label" -> squashed body. */
  routeFile: Record<string, string>;
};

const one = (stack: Stack, type: string, label: string): Block | undefined => resourcesOf(stack, type).find((b) => b.labels[1] === label);

export function infraFacts(): Facts {
  const policies: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(policyLines())) if (v.stack === 'talent-flow-infra' && v.role === ROLE) policies[k] = v.pairs ?? [`squashed ${v.squash}`];
  const attachments: string[] = [];
  for (const stack of STACKS) {
    for (const type of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment', 'aws_iam_role_policies_exclusive', 'aws_iam_role_policy_attachments_exclusive']) {
      for (const b of resourcesOf(stack, type)) if (new RegExp(`aws_iam_role\\.${ROLE}\\.`).test(b.body)) attachments.push(`${stack}/${type}.${b.labels[1]} ${squash(b.body)}`);
    }
  }
  const routeFile: Record<string, string> = {};
  for (const b of blocks([ROUTE_FILE], 'resource')) routeFile[`${b.labels[0]}.${b.labels[1]}`] = squash(b.body);
  return {
    policies,
    attachments: attachments.sort(),
    role: squash(one('talent-flow-infra', 'aws_iam_role', ROLE)?.body ?? ''),
    lambda: squash(one('talent-flow-infra', 'aws_lambda_function', FN_LABEL)?.body ?? ''),
    kms: { dynamodb_read_role_arns: kmsList('dynamodb_read_role_arns'), allowed_role_arns: kmsList('allowed_role_arns') },
    guardrail: squash(readFileSync(join(REPO, 'infra', 'ai_guardrail.tf'), 'utf8')),
    routeFile,
  };
}

/** Every resource label of a type in both stacks, as "<stack>/<label>", with the name it resolves to. */
export function labelsOf(type: string): Array<{ key: string; name: string }> {
  return STACKS.flatMap((stack) => resourcesOf(stack, type).map((b) => ({ key: `${stack}/${b.labels[1]}`, name: valueOf(stack, attributes(b.body).get('name') ?? attributes(b.body).get('function_name')) })));
}
export { STACKS, filesOf, resourcesOf, squash, valueOf, attributes };
