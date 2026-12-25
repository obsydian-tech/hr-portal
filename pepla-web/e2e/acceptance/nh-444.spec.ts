import { ON_DEV, expect, test } from './support/fixtures';
import {
  EXPECTED_ACTIONS, GUARDRAIL, SAVED, SIX, SIX_ADDRESSES, TALENTFLOW_ENTRY, addressesOf, blockOf, budgetRoleAttributes, cut, listOf, otherPoliciesOfBudgetRole,
  readGuardrail, readSaved, rolesOf,
} from './support/nh-444/guardrail';

/**
 * NH-444 (repair the $20 AI brake so AWS can put it on the six AI roles, red), lock nh-444. Spec: onboarding-cards/specs/NH-444.md
 * (spec check round 1 and 2 passed). The contract the tests pin beyond the spec's words: cards/nh-444.md (T-444.x).
 *
 * infra/ai_guardrail.tf is read as text (no Terraform runs here; the pull request's Terraform check runs the real plan). Each list entry
 * is followed to its role in the Terraform text, and the address AWS keeps for it (path and name) is worked out, as Terraform does it.
 * They run once, at 1280, before merge. There is no dev test: AC-6 of the spec (does AWS now allow the attach) is Iggie's step 3 in
 * section 4 of the spec, with the trial of Q-444.1. Nothing here calls AWS or any AI.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it reads files.');
const ACCOUNT = '424556617428';
const arn = (address: string) => `arn:aws:iam::${ACCOUNT}:role/${address}`;
const sorted = (l: string[]) => [...l].sort();

test.describe('NH-444 the $20 AI brake can reach the six AI roles', () => {
  test.beforeEach(() => once());

  test('AC-1 The permission names the six real role addresses, path included', async () => {
    const now = readGuardrail();
    const list = listOf(now);
    expect.soft(list.problems, 'the role list is written as D-444.1 says: addresses cut from what Terraform knows, nothing typed by hand').toEqual([]);
    expect.soft(list.entries.length, 'the list has six entries (a seventh role waits for NH-379 step C and its child lock nh-444.1)').toBe(6);
    expect.soft(sorted(list.entries), 'the six entries are the five Naleko AI roles and the talentFlowAiChat function\'s role').toEqual(sorted(SIX));
    const { addresses, problems } = addressesOf(list.entries);
    expect.soft(problems, 'every entry leads to a role with a name and a path in the Terraform text').toEqual([]);
    expect.soft(sorted(addresses.map(arn)), 'the addresses the permission is built from are exactly the six roles as AWS keeps them (path included)').toEqual(sorted(SIX_ADDRESSES.map(arn)));
    const permission = blockOf('aws_iam_role_policy', 'ai_brake_budgets') ?? '';
    expect.soft(permission, 'the permission still builds each address as arn:aws:iam::<account>:role/<entry> from the list').toContain('Resource=[forrinlocal.ai_lambda_role_names:"arn:aws:iam::${var.aws_account_id}:role/${r}"]');
    expect.soft(permission, 'and its Resource is only that').not.toMatch(/Resource=(?!\[forrinlocal\.ai_lambda_role_names:)/);
    // The talentFlowAiChat entry reaches the real function: the data source asks for it by name.
    expect.soft(now, 'the data source still asks for the talentFlowAiChat function').toMatch(/data "aws_lambda_function" "talentflow_ai_chat" \{\s*function_name = "talentFlowAiChat"\s*\}/);
    expect.soft(list.entries, 'the TalentFlow entry is the function\'s role').toContain(TALENTFLOW_ENTRY);
  });

  test('AC-2 Nothing is wider: two actions, only the brake policy, six exact addresses, no other right for the budget role', async () => {
    const now = readGuardrail();
    const perm = blockOf('aws_iam_role_policy', 'ai_brake_budgets');
    expect.soft(perm, 'the permission aws_iam_role_policy.ai_brake_budgets exists').toBeDefined();
    expect.soft(perm, 'the permission block is word for word as on develop 4a4c552 (13 older locks hold its text)').toBe(blockOf('aws_iam_role_policy', 'ai_brake_budgets', SAVED));
    expect.soft(perm, 'one statement, Allow').toMatch(/^name="attach-ai-brake-only"role=aws_iam_role\.ai_brake_budgets\.idpolicy=jsonencode\(\{Version="2012-10-17"Statement=\[\{Effect="Allow"Action=/);
    expect.soft(perm, 'only the two actions: attach and detach a role policy').toContain(`Action=${EXPECTED_ACTIONS}Resource=`);
    expect.soft(perm, 'only for the policy pepla-ai-brake (iam:PolicyARN), nothing else in the condition').toMatch(/Condition=\{ArnEquals=\{"iam:PolicyARN"=aws_iam_policy\.ai_brake\.arn\}\}\}\]\}\)$/);
    expect.soft(perm ?? '', 'no wildcard anywhere in the permission').not.toContain('*');
    const list = listOf(now);
    const { addresses } = addressesOf(list.entries);
    expect.soft(list.problems, 'the list can be read').toEqual([]);
    expect.soft(addresses.length, 'exactly six addresses, no seventh').toBe(6);
    expect.soft(addresses.filter((a) => /[*?]/.test(a) || !/^(naleko|talent-flow)\/[\w+=,.@-]+$/.test(a)), 'every address is one exact role on the naleko or talent-flow path').toEqual([]);
    expect.soft(now, 'no role pattern ending in a star anywhere in the file').not.toMatch(/role\/[^"\s]*\*/);
    expect.soft(otherPoliciesOfBudgetRole(), 'the budget role has no other policy, inline or attached, in either stack').toEqual([]);
    expect.soft(budgetRoleAttributes(), 'the budget role block has only a name and its trust block (no managed policy list, no inline list)').toEqual(['assume_role_policy', 'name']);
    expect.soft(blockOf('aws_iam_role', 'ai_brake_budgets'), 'its trust block (only AWS Budgets, only this account) is as on develop').toBe(blockOf('aws_iam_role', 'ai_brake_budgets', SAVED));
    // Controls: the checks above do find what they are for.
    expect('role/naleko/*').toMatch(/role\/[^"\s]*\*/);
    expect(['naleko/*', 'naleko/x y', '*'].filter((a) => /[*?]/.test(a) || !/^(naleko|talent-flow)\/[\w+=,.@-]+$/.test(a)).length).toBe(3);
  });

  test('AC-3 The budget action still names the same six bare role names, 100%, automatic', async () => {
    const now = readGuardrail();
    const list = listOf(now);
    const { addresses } = addressesOf(list.entries);
    expect.soft(list.problems, 'the list can be read (the action\'s roles come from it)').toEqual([]);
    const roles = rolesOf(now, addresses);
    expect.soft(roles.names, `the roles line is [for r in local.ai_lambda_role_names : basename(r)] (D-444.3), found: ${roles.value}`).not.toBeNull();
    expect.soft(sorted(roles.names ?? []), 'the six bare names, as the live action has them today').toEqual(sorted(SIX_ADDRESSES.map((a) => a.slice(a.lastIndexOf('/') + 1))));
    const action = blockOf('aws_budgets_budget_action', 'ai_brake') ?? '';
    expect.soft(action, 'the brake is the policy pepla-ai-brake').toContain('policy_arn=aws_iam_policy.ai_brake.arn');
    expect.soft(action, 'it runs as the budget role').toContain('execution_role_arn=aws_iam_role.ai_brake_budgets.arn');
    expect.soft(action, 'it fires at 100 percent of the budget').toContain('action_threshold{action_threshold_type="PERCENTAGE"action_threshold_value=100}');
    expect.soft(action, 'automatic').toContain('approval_model="AUTOMATIC"');
    expect.soft(action, 'on actual spend').toContain('notification_type="ACTUAL"');
    expect.soft(action, 'it attaches a policy').toContain('action_type="APPLY_IAM_POLICY"');
    expect.soft(action, 'on the AI budget').toContain('budget_name=aws_budgets_budget.ai.name');
    expect.soft(action, 'the subscriber is the alert address, by email').toContain('subscriber{address=var.alert_emailsubscription_type="EMAIL"}');
    expect.soft(action.split('roles=').length - 1, 'one roles line').toBe(1);
  });

  test('AC-4 Everything else in infra/ai_guardrail.tf is as on develop: the amounts, the services, the brake, the budget, the warnings', async () => {
    const now = readGuardrail();
    const saved = readSaved();
    const a = cut(now);
    const b = cut(saved);
    expect(a, 'the file has one role list and one roles line to take out').not.toBeNull();
    expect(b, 'the saved copy of develop 4a4c552 can be cut the same way').not.toBeNull();
    expect.soft(a === b, 'with the role list and the roles line taken out, the file is byte for byte develop 4a4c552').toBe(true);
    // The fix is in: the old list of bare names is gone (the line above holds the rest as on develop).
    const flat = now.replace(/\s+/g, '');
    expect.soft(flat.includes('aws_iam_role.naleko_ai_chat.name'), 'the old list of bare role names is gone (no entry ends in .name)').toBe(false);
    expect.soft(flat.includes('element(split("/"'), 'and so is the old way of cutting the TalentFlow name from the role address').toBe(false);
    // The values the card promises not to touch, read by name so a failure says which one.
    expect.soft(now, 'the brake is $20').toMatch(/variable "ai_brake_usd" \{[^}]*default\s*=\s*20\s*\}/s);
    expect.soft(now, 'the warnings are $5 and $15').toMatch(/variable "ai_warning_usd" \{[^}]*default\s*=\s*\[5, 15\]\s*\}/s);
    expect.soft(now, 'the budget is pepla-ai-spend').toContain('name         = "pepla-ai-spend"');
    expect.soft(now, 'the policy is pepla-ai-brake').toContain('name        = "pepla-ai-brake"');
    expect.soft(now, 'the brake denies Bedrock and Textract').toContain('Action   = ["bedrock:*", "textract:*"]');
    expect.soft((now.match(/\(Amazon Bedrock Edition\)"/g) ?? []).length, 'all five model services are still counted (a missing one would not count towards the $20)').toBe(5);
    expect.soft(GUARDRAIL.endsWith('infra/ai_guardrail.tf'), 'sanity: the file read is infra/ai_guardrail.tf').toBe(true);
  });
});
