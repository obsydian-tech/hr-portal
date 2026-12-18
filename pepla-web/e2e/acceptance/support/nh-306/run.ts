import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LAMBDA, REPO, runHandler, type Fetch, type FetchRule, type ModelScript, type Run, type Tables } from '../chat-09/harness';
import { A, B, PEOPLE, baseTables, eventOf, plain, settings, type Person, type Who } from '../chat-02/world';
import { developBase } from '../ask-rec-02.1/world';

/**
 * NH-306 (ASK-REC-04 step A, spec onboarding-cards/specs/NH-306.md): the Recruitment assistant's program (talentFlowAiChat) answers the
 * onboarding door POST /agent/v1/ai-chat exactly as nalekoAiChat does. Test support only, no application code.
 *
 * Every run is CHAT-09's (support/chat-09/harness.ts, used as it is): the real handler in a fresh Node process against CHAT-05's fake AWS,
 * a fixed clock, a fake Agent API whose answers the test wrote (every call recorded, a call whose x-api-key is not the onboarding key is
 * answered 401), and a model that answers only from a script (every request body recorded). The people and the company list are
 * CHAT-02's (support/chat-02/world.ts). Nothing reaches AWS, an outside host or any AI service.
 *
 * The two programs get the settings Terraform gives them (infra/ai_chat.tf; talent-flow-lambdas.tf with rule 6's new ones), plus traps on
 * the one program: the Recruitment names (BEDROCK_MODEL_*) are a Sonnet id, the bare old names (MODEL_FAST, MODEL_SMART,
 * AGENT_API_BASE_URL) are ids and an address that must never be used, and AGENT_API_KEY_SECRET_NAME is the Recruitment key's secret.
 */
export { A, B, PEOPLE, baseTables, eventOf, plain, type Person, type Who, type Fetch, type FetchRule, type ModelScript, type Run, type Tables };

export const NALEKO = join(LAMBDA, 'nalekoAiChat', 'index.mjs');
export const ONE = join(LAMBDA, 'talentFlowAiChat', 'index.mjs');
export const ONB_ROUTE = 'POST /agent/v1/ai-chat';
export const REC_ROUTE = 'POST /agent/v1/talentflow/chat';
/** 10:00 on Thursday 19 Nov 2026 in South Africa (CHAT-09's today). */
export const NOW = '2026-11-19T08:00:00.000Z';

export const ONB_SECRET = 'naleko/agent/api-key';
export const REC_SECRET = 'talent-flow/agent/api-key';
export const ONB_KEY = 'agent-key-nh306-onboarding';
export const REC_KEY = 'agent-key-nh306-RECRUITMENT-never-sent';
export const HOST = { naleko: 'https://agent.example.test', one: 'https://onboarding-agent.nh306.example', wrong: 'https://WRONG-agent.nh306.example' };
export const MODEL = {
  fast: 'nh306-global-haiku-fast',
  smart: 'nh306-global-haiku-smart',
  sonnet: 'us.anthropic.claude-sonnet-nh306-RECRUITMENT-TRAP',
  never: 'nh306-NEVER-bare-MODEL_SMART',
  neverFast: 'nh306-NEVER-bare-MODEL_FAST',
};
export const ALIASES = JSON.stringify({ fast: MODEL.fast, smart: MODEL.smart });
/** Each program's own tables (rule 6, D-306.4). */
export const TABLE = {
  naleko: { audit: 'naleko-agent-audit', rate: 'NalekoAiRateLimit', cache: 'naleko-prompt-cache' },
  one: { audit: 'talent-flow-agent-audit', rate: 'talent-flow-ai-rate-limit', cache: 'talent-flow-prompt-cache' },
} as const;
export const CHATS = 'ask-batsi-chats';
export const PENDING = 'naleko-pending-actions';
export const TENANTS = 'naleko-people-dev-tenants';

export type Env = Record<string, string | undefined>;
/** nalekoAiChat's settings (Terraform's names in infra/ai_chat.tf), with this card's model ids. */
export const nalekoEnv = (extra: Env = {}): Env => settings('nalekoAiChat', { MODEL_FAST: MODEL.fast, MODEL_SMART: MODEL.smart, MODEL_ALIASES: ALIASES, AGENT_API_BASE_URL: HOST.naleko, ...extra });
/** talentFlowAiChat's settings: today's (talent-flow-lambdas.tf), rule 6's new ones, and the traps. */
export const oneEnv = (extra: Env = {}): Env => settings('talentFlowAiChat', {
  // Today's Recruitment names, set to ids the onboarding door must never use.
  BEDROCK_MODEL_FAST: MODEL.sonnet, BEDROCK_MODEL_SMART: MODEL.sonnet, AGENT_API_KEY_SECRET_NAME: REC_SECRET,
  // Rule 6's new settings.
  ONBOARDING_AGENT_API_BASE_URL: HOST.one, ONBOARDING_AGENT_API_KEY_SECRET_NAME: ONB_SECRET, AGENT_TENANT_ID: A,
  ONBOARDING_MODEL_FAST: MODEL.fast, ONBOARDING_MODEL_SMART: MODEL.smart, ONBOARDING_MODEL_ALIASES: ALIASES,
  // The bare old names nalekoAiChat reads (check F-1): set here only as traps.
  MODEL_SMART: MODEL.never, MODEL_FAST: MODEL.neverFast, AGENT_API_BASE_URL: HOST.wrong,
  ...extra,
});

export type Door = 'naleko' | 'one';
export const LABEL: Record<Door, string> = { naleko: 'nalekoAiChat (onboarding door today)', one: 'talentFlowAiChat on the onboarding door' };
export type Out = { run: Run; status: number | undefined; json: any; text: string };
export const outOf = (run: Run): Out => {
  const text = typeof run.response?.body === 'string' ? run.response.body : '';
  let json: any;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { run, status: run.response?.statusCode, json, text };
};
export const WHAT = (o: Out) => (o.run.error ? `crashed: ${o.run.error.message.slice(0, 300)}` : `status ${o.status}: ${o.text.slice(0, 300)}`);

export type AskOpts = {
  who?: Who | Person; question?: string; body?: Record<string, unknown>; query?: Record<string, string>; headers?: Record<string, string>; bedrock?: ModelScript; fetch?: Fetch; tables?: Tables;
  env?: Env; claims?: Record<string, unknown>; now?: string; route?: string | null; chatId?: string; screen?: Record<string, unknown>;
  /** Another copy of the handler (develop's, from baseLambda()). */
  file?: string;
};

/** The secrets both keys sit in. */
export const SECRETS = { [ONB_SECRET]: { AWSCURRENT: ONB_KEY }, [REC_SECRET]: { AWSCURRENT: REC_KEY } };
/** The fake Agent API: only the onboarding key is let in. */
export const agentApi = (rules: FetchRule[]): Fetch => ({ keys: [ONB_KEY], rules });

/** One question on one program. `route: null` sends an event with no route key at all. */
export function ask(door: Door, o: AskOpts = {}): Out {
  const body = o.body ?? { message: o.question ?? 'Who is starting soonest?', templateId: 'freeform', screenContext: o.screen ?? { view: 'today' }, ...(o.chatId ? { chatId: o.chatId } : {}) };
  const route = o.route === undefined ? ONB_ROUTE : o.route;
  const event = eventOf(o.who ?? 'a1', route ?? ONB_ROUTE, { body, query: o.query, headers: o.headers, claims: { 'cognito:username': 'user-a1', ...(o.claims ?? {}) } });
  if (route === null) { delete event.routeKey; delete event.requestContext.routeKey; }
  const run = runHandler(o.file ?? (door === 'naleko' ? NALEKO : ONE), event, {
    tables: o.tables ?? baseTables('on'),
    env: door === 'naleko' ? nalekoEnv(o.env) : oneEnv(o.env),
    bedrock: o.bedrock,
    fetch: o.fetch,
    now: o.now ?? NOW,
    secrets: SECRETS,
  });
  return outOf(run);
}
/** The same question, the same sign-in, the same rows, script and Agent API, on both programs. */
export const twin = (o: AskOpts = {}) => ({ n: ask('naleko', o), t: ask('one', o) });

// ---------------------------------------------------------------- reading a run

export const calls = (o: Out | Run) => (('run' in o ? o.run : o).calls as any[]);
export const modelCalls = (o: Out | Run) => calls(o).filter((c) => c.service === 'bedrock');
export const answerCalls = (o: Out | Run) => modelCalls(o).filter((c) => c.kind === 'answer');
export const httpCalls = (o: Out | Run) => calls(o).filter((c) => c.service === 'http');
export const dynamo = (o: Out | Run, table?: string) => calls(o).filter((c) => c.service === 'dynamodb' && (!table || c.table === table));
export const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const writes = (o: Out | Run, table?: string) => dynamo(o, table).filter((c) => WRITE.test(c.op));
/** Every call to an outside service (DynamoDB, Secrets Manager, the Agent API, the model, ...); log lines left out. */
export const outside = (o: Out | Run) => calls(o).filter((c) => c.service !== 'log');
export const logText = (o: Out | Run) => calls(o).filter((c) => c.service === 'log').map((c) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`).join('\n');
/** The tool names the model was offered on each answer call. */
export const toolsOffered = (o: Out | Run): string[][] => answerCalls(o).map((c) => (c.body?.tools ?? []).map((t: any) => t.name));
/** The system text of each answer call. */
export const systemTexts = (o: Out | Run): string[] => answerCalls(o).map((c) => (Array.isArray(c.body?.system) ? c.body.system.map((b: any) => b.text).join('\n') : String(c.body?.system ?? '')));
export const rows = (o: Out, table: string) => (o.run.tables[table] ?? []).map(plain);

// ---------------------------------------------------------------- comparing the two programs (ids and times aside)

const ULID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g;
/** Chat ids are made fresh each run: written as <ID>. */
export const noIds = (v: unknown): any => JSON.parse(JSON.stringify(v ?? null).replace(ULID, '<ID>'));
/** The answer as the browser gets it, the chat id and the time it took left out. */
export function answerOf(o: Out): any {
  const { chatId: _c, conversationId: _v, latencyMs: _l, ...rest } = o.json ?? {};
  return noIds(rest);
}
/** The rows a run wrote to a table (by name), ids left out, sorted. */
export const rowsOf = (o: Out, table: string) => noIds(rows(o, table)).map((r: any) => JSON.stringify(r)).sort();
/** The model calls: kind, model id and the request body, in order. */
export const modelOf = (o: Out) => noIds(modelCalls(o).map((c) => ({ kind: c.kind, modelId: c.modelId, body: c.body, refused: c.refused })));
/** The Agent API calls: method, path and query (the host left out), the key sent and the body. */
export const agentCallsOf = (o: Out) => httpCalls(o).map((c) => { const u = new URL(c.url); return { method: c.method, path: u.pathname + u.search, key: c.headers?.['x-api-key'], body: c.body }; });
/** The audit row(s), with the fields that carry ids or times left out. */
export function auditOf(o: Out, table: string): any[] {
  return rows(o, table).map((r) => {
    const { sk: _s, expiresAt: _e, latencyMs: _l, conversation_id: _c, bedrock_request_id: _b, ...rest } = r;
    let raw: any = rest['tool_outputs_raw'];
    try { raw = JSON.parse(String(raw)); for (const v of Object.values(raw ?? {}) as any[]) { delete v.called_at; delete v.latency_ms; } } catch { /* kept as it is */ }
    return noIds({ ...rest, tool_outputs_raw: raw });
  });
}
/** The hourly count rows (pk and count; the window end is the clock's). */
export const rateOf = (o: Out, table: string) => rows(o, table).map((r) => JSON.stringify(r)).sort();

// ---------------------------------------------------------------- source files (AC-9, AC-11)

/** Every .mjs file under a folder (node_modules and tests left out). */
export function mjsUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === 'tests' || e.startsWith('.')) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...mjsUnder(p));
    else if (/\.(mjs|js|cjs)$/.test(e) && !/\.(test|spec)\./.test(e)) out.push(p);
  }
  return out;
}
/** The import and re-export specifiers of a file (static and dynamic). */
export function importsOf(file: string): string[] {
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`])\/\/.*$/gm, '$1');
  return [
    ...[...src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]!),
    ...[...src.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]!),
    ...[...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]!),
  ];
}
/** A bare package name of a specifier (@scope/name or name), or null for a relative path or a Node module. */
export function packageOf(spec: string): string | null {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) return null;
  if (['crypto', 'fs', 'path', 'url', 'util', 'os', 'stream', 'buffer', 'events', 'zlib', 'http', 'https', 'assert'].includes(spec)) return null;
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

export { LAMBDA, REPO };
export const SHARED_ONB = join(LAMBDA, 'shared', 'batsi-onboarding');

// ---------------------------------------------------------------- develop's copy (AC-7, AC-9)

export { developBase };
let baseCache: string | undefined;
/**
 * The lambda/ folder as develop has it (the merge base of this change): nalekoAiChat, talentFlowAiChat and shared, unpacked from git into a
 * temporary folder, so the same run can be made on develop's code and on this change's. Once NH-306 is on develop the two are the same.
 */
export function baseLambda(): string {
  if (baseCache) return baseCache;
  const base = developBase();
  if (!base) throw new Error('develop is not known (git merge-base HEAD origin/develop)');
  const dir = mkdtempSync(join(tmpdir(), 'nh-306-base-'));
  const tar = execFileSync('git', ['archive', base, 'lambda/nalekoAiChat', 'lambda/talentFlowAiChat', 'lambda/shared'], { cwd: REPO, maxBuffer: 256 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  baseCache = join(dir, 'lambda');
  return baseCache;
}
export const baseFile = (program: 'nalekoAiChat' | 'talentFlowAiChat') => join(baseLambda(), program, 'index.mjs');

const FAKE = join(__dirname, '..', 'chat-05', 'fake-aws');
/** What a module file exports: name -> typeof, loaded under the fake AWS in a fresh Node process (nothing is called). */
export function exportsOf(file: string): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'nh-306-exports-'));
  writeFileSync(join(dir, 'world.json'), JSON.stringify({ tables: {} }));
  const code = `const m = await import(${JSON.stringify(pathToFileURL(file).href)}); console.log(JSON.stringify(Object.fromEntries(Object.keys(m).sort().map((k) => [k, typeof m[k]]))));`;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE, 'cjs-hook.cjs'), '--import', join(FAKE, 'register.mjs'), '--input-type=module', '-e', code], {
    cwd: dir, encoding: 'utf8', timeout: 30_000, env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: join(dir, 'world.json'), AWS_REGION: 'af-south-1', TZ: 'UTC' },
  });
  return JSON.parse(out.trim().split('\n').pop()!);
}
