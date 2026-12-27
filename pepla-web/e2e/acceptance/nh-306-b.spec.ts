import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes, stripComments, type Block } from './support/infra-harness';
import {
  BUILD_FILES, CARD, NEW_LABEL, ROUTE_KEY, SWITCH, address, attrs, blockMap, bothStacks, changedFiles, diskText, doorWith, doors, infraBlocks, locals, named,
  nested, onboardingPermissions, ownPullRequest, programOf, settingsFiles, settingsText, startCommit, textAt, usesSwitch,
} from './support/nh-306-b/door';
import { owners } from './support/nh-436-b/bus';

/**
 * NH-306 · ASK-REC-04 step B · the onboarding chat door goes to the one program (red, live AI route).
 * Lock acceptance-lock/nh-306-b: AC-1 to AC-6 of /mnt/project-files/onboarding-cards/specs/NH-306-step-B.md (spec check round 2 passed 27 Dec).
 * Where the spec is silent, cards/nh-306-b.md says what these tests take (T-306B.1 up).
 *
 * AC-1 to AC-5 read Terraform as text: no Terraform runs, nothing calls AWS or any AI, and the app is not opened. They give the switch a value
 * themselves, both ways, and never read it from env/dev.tfvars, so the rollback (dev.tfvars set to false) stays green. "This card's own pull
 * request only" lines stop once the build has merged. AC-6 is the one pepla-dev test: the new permission and a real sign-in.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const keysOf = (b: Block): string[] => [...attrs(b).keys()].sort();
const API = 'aws_apigatewayv2_api.agent_api';
const AUTHORIZER = 'agent_api_cognito_jwt';
const AI_SKIPPED_LABEL = 'AI skipped: this is test data (cost guardrail). Nothing was sent to an AI service.';

/** The sign-in check in front of the door, the same whatever the switch says. */
function expectSignInCheck(route: Block): void {
  const a = attrs(route);
  expect.soft([a.get('api_id'), a.get('authorization_type'), a.get('authorizer_id')], 'the door is on the agent API, behind the same Cognito sign-in check as before').toEqual([`${API}.id`, '"JWT"', `aws_apigatewayv2_authorizer.${AUTHORIZER}.id`]);
  const auth = named('aws_apigatewayv2_authorizer', AUTHORIZER);
  expect.soft(auth.map((b) => attrs(b).get('authorizer_type')), 'that check is the one Cognito token check').toEqual(['"JWT"']);
}

test.describe('NH-306 step B: the onboarding chat door goes to the one program (reads files, at 1280)', () => {
  test('AC-1 Switch on: the ai-chat route, defined once, leads to talentFlowAiChat behind the same Cognito sign-in check', async ({}, ti) => {
    once(ti.project.name);
    expect(doors().map((b) => address(b)), `one route has the key ${ROUTE_KEY}, under its old name`).toEqual(['aws_apigatewayv2_route.naleko_ai_chat']);
    const on = doorWith(true);
    expect(on.program.name, `switch on: the door leads to talentFlowAiChat (it leads to ${on.program.ref} through ${address(on.integration)})`).toBe('talentFlowAiChat');
    expectSignInCheck(on.route);
    expect.soft(nested(on.route), 'the route has no block inside it (a lifecycle block that ignores the target would leave the door where it is)').toEqual([]);
    expect.soft(keysOf(on.route), 'and only its target and what it waits for are new').toEqual(['api_id', 'authorization_type', 'authorizer_id', 'depends_on', 'route_key', 'target']);
    // The new integration is the old one but for the program.
    const a = attrs(on.integration);
    expect.soft([a.get('api_id'), a.get('integration_type'), a.get('payload_format_version')], 'the new integration: same API, same type, same payload version').toEqual([`${API}.id`, '"AWS_PROXY"', '"2.0"']);
    expect.soft(keysOf(on.integration), 'and nothing else is set on it').toEqual(['api_id', 'integration_type', 'integration_uri', 'payload_format_version']);
    expect.soft(nested(on.integration), 'and it has no block inside it').toEqual([]);
  });

  test('AC-2 Switch off: the route leads to nalekoAiChat; the switch is off by default and no settings file but dev\'s sets it', async ({}, ti) => {
    once(ti.project.name);
    const declared = infraBlocks('variable').filter((b) => b.labels[0] === SWITCH);
    expect(declared.length, `infra/ declares the switch ${SWITCH} once`).toBe(1);
    const v = attrs(declared[0]!);
    expect.soft([v.get('type'), v.get('default')], 'true or false, and off when nobody sets it').toEqual(['bool', 'false']);

    const off = doorWith(false);
    expect(off.program.name, `switch off: the door leads to nalekoAiChat (it leads to ${off.program.ref} through ${address(off.integration)})`).toBe('nalekoAiChat');
    expect.soft(address(off.integration), 'through the old integration').toBe('aws_apigatewayv2_integration.naleko_ai_chat');
    expectSignInCheck(off.route);
    expect.soft(doorWith(true).program.name, 'and the switch is what moves it').not.toBe(off.program.name);

    // No other place gives the switch a value.
    const names = (text: string) => text.includes(SWITCH); // TF_VAR_<switch> and -var <switch>=... too
    const files = settingsFiles();
    expect(files, 'the settings files are found').toContain('infra/env/dev.tfvars');
    expect.soft(files.filter((f) => f !== 'infra/env/dev.tfvars' && names(settingsText(f))), 'no settings file but dev\'s names the switch').toEqual([]);
    const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d).filter((e) => e !== 'node_modules').flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? walk(p) : [p]; }) : []);
    const runners = [join(REPO, '.github'), join(REPO, 'scripts')].flatMap(walk).filter((f) => names(readFileSync(f, 'utf8')));
    expect.soft(runners.map((f) => f.slice(REPO.length + 1)), 'no workflow or script passes the switch on its own').toEqual([]);
    const dev = attributes(settingsText('infra/env/dev.tfvars'));
    if (dev.has(SWITCH)) expect.soft(['true', 'false'], 'dev\'s value is true or false').toContain(dev.get(SWITCH));
    // Own pull request only: the rollback sets this to false and must stay green.
    if (ownPullRequest()) expect.soft(dev.get(SWITCH), 'this pull request switches it on for dev').toBe('true');
  });

  test('AC-3 Exactly one new invoke permission: API Gateway, talentFlowAiChat, this API, POST on this one path; the route waits for it', async ({}, ti) => {
    once(ti.project.name);
    const found = onboardingPermissions();
    expect(found.map((b) => address(b)), 'infra/ gives one invoke permission on talentFlowAiChat').toHaveLength(1);
    const p = found[0]!;
    const a = attrs(p);
    expect.soft(programOf(a.get('function_name'), ['function_name']).name, 'it is on talentFlowAiChat').toBe('talentFlowAiChat');
    expect.soft([a.get('action'), a.get('principal')], 'API Gateway may invoke, nothing more').toEqual(['"lambda:InvokeFunction"', '"apigateway.amazonaws.com"']);
    expect.soft(a.get('source_arn'), 'from this API, POST, this one path').toBe(`"\${${API}.execution_arn}/*/POST/agent/v1/ai-chat"`);
    expect.soft(keysOf(p), 'and nothing else is set on it').toEqual(['action', 'function_name', 'principal', 'source_arn', 'statement_id']);
    // Two permissions of one program with one id: the second cannot be made.
    const ids = bothStacks('resource').filter((b) => b.labels[0] === 'aws_lambda_permission').map((b) => attrs(b).get('statement_id'));
    expect.soft(a.get('statement_id'), 'its id is plain text').toMatch(/^"[A-Za-z0-9_-]+"$/);
    expect.soft(ids.filter((x) => x === a.get('statement_id')).length, 'its id is its own').toBe(1);
    const waits = (attrs(doors()[0]!).get('depends_on') ?? '').replace(/^\[|\]$/g, '').split(',').filter(Boolean);
    expect.soft(waits, 'the route waits for it, so the door never answers 500 in between').toContain(address(p));
    // LOCK-PINS: allow/nh-306-b.json declares these five lines and nothing else.
    const decl = JSON.parse(readFileSync(join(REPO, 'pepla-web', 'e2e', 'acceptance', 'allow', `${CARD}.json`), 'utf8'));
    expect.soft([decl.card, decl.files ?? [], decl.permission_lines ?? []], 'the declaration is this card\'s, with IAM lines only').toEqual([CARD, [], []]);
    const owner = `infra/${address(p)}`;
    expect.soft((decl.iam ?? []).map((l: { role: string; line: string }) => `${l.role} ${l.line}`).sort(), 'it declares exactly this permission').toEqual((owners()[owner]?.lines ?? []).map((l) => `${owner} ${l}`).sort());
  });

  test('AC-4 Nothing is lost: the old function, role, integration and permission are still there, and neither they nor the new two depend on the switch', async ({}, ti) => {
    once(ti.project.name);
    const old = (type: string) => named(type, 'naleko_ai_chat');
    const olds = ['aws_lambda_function', 'aws_iam_role', 'aws_iam_role_policy', 'aws_apigatewayv2_integration', 'aws_lambda_permission'].map((t) => ({ t, found: old(t) }));
    for (const { t, found } of olds) expect(found.length, `${t}.naleko_ai_chat is still there`).toBe(1);
    const at = (type: string) => attrs(old(type)[0]!);
    expect.soft([at('aws_lambda_function').get('function_name'), at('aws_lambda_function').get('role')], 'the old program runs as its old role').toEqual(['"nalekoAiChat"', 'aws_iam_role.naleko_ai_chat.arn']);
    expect.soft(at('aws_iam_role_policy').get('role'), 'the old role keeps its rights').toMatch(/^aws_iam_role\.naleko_ai_chat\.(name|id)$/);
    expect.soft(at('aws_apigatewayv2_integration').get('integration_uri'), 'the old integration leads to the old program').toBe('aws_lambda_function.naleko_ai_chat.invoke_arn');
    expect.soft([at('aws_lambda_permission').get('function_name'), at('aws_lambda_permission').get('source_arn')], 'the agent API may still invoke the old program').toEqual(['aws_lambda_function.naleko_ai_chat.function_name', `"\${${API}.execution_arn}/*/*"`]);
    expect.soft(existsSync(join(REPO, 'lambda', 'nalekoAiChat', 'index.mjs')), 'the old program\'s code is still there').toBe(true);

    const news = [...named('aws_apigatewayv2_integration', NEW_LABEL), ...named('aws_lambda_permission', NEW_LABEL)];
    expect(news.map((b) => address(b)), 'the new integration and the new permission').toEqual([`aws_apigatewayv2_integration.${NEW_LABEL}`, `aws_lambda_permission.${NEW_LABEL}`]);
    for (const b of [...olds.map((o) => o.found[0]!), ...news, ...doors()]) {
      expect.soft(['count', 'for_each'].filter((k) => attrs(b).has(k)), `${address(b)} is always made, once`).toEqual([]);
      if (b.labels[0] !== 'aws_apigatewayv2_route') expect.soft(usesSwitch(b.body), `${address(b)} does not depend on the switch`).toBe(false);
    }
    // The switch moves one thing: the route's target.
    const users = [...infraBlocks('resource'), ...infraBlocks('data'), ...infraBlocks('module')].filter((b) => usesSwitch(b.body)).map((b) => address(b));
    expect.soft(users, 'only the route uses the switch').toEqual(['aws_apigatewayv2_route.naleko_ai_chat']);
  });

  test('AC-5 The $20 brake still covers talentFlowAiChat, and this pull request changes nothing but the switch, the route, the new integration and the new permission', async ({}, ti) => {
    once(ti.project.name);
    const list = locals().get('ai_lambda_role_names') ?? '';
    expect.soft(list, 'the brake list holds talentFlowAiChat\'s role').toMatch(/[[,]data\.aws_lambda_function\.talentflow_ai_chat\.role[,\]]/);
    expect.soft(named('aws_lambda_function', 'talentflow_ai_chat', 'data').map((b) => attrs(b).get('function_name')), 'found by the program\'s own name').toEqual(['"talentFlowAiChat"']);
    const brake = infraBlocks('resource').filter((b) => b.labels[0] === 'aws_budgets_budget_action');
    expect.soft(brake.filter((b) => /\blocal\.ai_lambda_role_names\b/.test(b.body)).length, 'the brake is put on that list').toBe(1);

    if (!ownPullRequest()) return; // later cards may change these files; the rollback is a later pull request
    const start = startCommit();
    const changed = changedFiles(start);
    expect.soft(changed.filter((f) => !BUILD_FILES.includes(f) && !f.startsWith('pepla-web/e2e/acceptance/')), 'no file changes but the three infra files and the tests').toEqual([]);
    const seen = { added: [] as string[], gone: [] as string[], moved: [] as string[] };
    for (const f of ['infra/ai_chat.tf', 'infra/variables.tf']) {
      const was = blockMap(textAt(start, f));
      const now = blockMap(diskText(f));
      for (const [k, t] of now) { if (!was.has(k)) seen.added.push(k); else if (was.get(k) !== t) seen.moved.push(k); }
      for (const k of was.keys()) if (!now.has(k)) seen.gone.push(k);
    }
    expect.soft(seen.added.sort(), 'added: the switch, the integration and the permission').toEqual([`resource aws_apigatewayv2_integration.${NEW_LABEL}`, `resource aws_lambda_permission.${NEW_LABEL}`, `variable ${SWITCH}`]);
    expect.soft(seen.gone, 'nothing is taken away').toEqual([]);
    expect.soft(seen.moved, 'one block changes: the route').toEqual(['resource aws_apigatewayv2_route.naleko_ai_chat']);
    const before = attributes(stripComments(textAt(start, 'infra/env/dev.tfvars')));
    const after = attributes(settingsText('infra/env/dev.tfvars'));
    const other = [...new Set([...before.keys(), ...after.keys()])].filter((k) => k !== SWITCH && before.get(k) !== after.get(k));
    expect.soft(other, 'no other dev setting changes').toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-6 (pepla-dev)

test('AC-6 On pepla-dev: the onboarding door answers the HR robot with the AI-skipped answer and refuses the employee robot with its own words @pepla-dev', async ({ page }, ti) => {
  test.skip(!ON_DEV, 'pepla-dev only: the new permission and a real sign-in, which no stand-in can show.');
  test.skip(ti.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
  test.setTimeout(3 * 60_000);
  const { devEnv } = await import('./support/ten-02/dev');
  const { region, clientId } = devEnv();
  const agent = (process.env['E2E_AGENT_API_URL'] ?? '').replace(/\/+$/, '');
  expect(agent, 'the agent API address is set (E2E_AGENT_API_URL)').toMatch(/^https:\/\//);
  const hr = await askTheDoor(page, agent, await tokenOf(page, region, clientId, 'E2E_HR'));
  expect(hr.status, 'the HR robot is answered (500 here means API Gateway may not invoke the program)').toBe(200);
  expect([hr.body.message, hr.body.status], 'with the AI-skipped answer: no model call').toEqual([AI_SKIPPED_LABEL, 'AI_DISABLED']);
  const employee = await askTheDoor(page, agent, await tokenOf(page, region, clientId, 'E2E_EMP'));
  expect([employee.status, employee.body], 'the employee robot is refused in the onboarding door\'s words, not the Recruitment door\'s').toEqual([403, { error: 'Only HR can use Batsi chat' }]);
});

async function tokenOf(page: Page, region: string, clientId: string, who: 'E2E_HR' | 'E2E_EMP'): Promise<string> {
  const [email, password] = [process.env[`${who}_EMAIL`], process.env[`${who}_PASSWORD`]];
  expect(Boolean(email && password), `the ${who} test login is set`).toBe(true);
  const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
    data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: email, PASSWORD: password } }),
  });
  expect(r.status(), `the ${who} robot signs in at Cognito`).toBe(200);
  return ((await r.json()) as { AuthenticationResult: { IdToken: string } }).AuthenticationResult.IdToken;
}

async function askTheDoor(page: Page, agent: string, token: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await page.request.post(`${agent}/agent/v1/ai-chat`, { headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, data: { message: 'hello' }, failOnStatusCode: false });
  const text = await r.text();
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { body = { notJson: text.slice(0, 200) }; }
  return { status: r.status(), body };
}
