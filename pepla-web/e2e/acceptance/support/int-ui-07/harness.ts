import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAMBDA, REPO, logLines, type Run, type Row, type Tables } from '../chat-02/lambda-harness';
import { AI_OFF_LABEL, AI_SKIPPED_LABEL, TENANTS, TF_AUDIT, av, eventOf, plain, type Ask, type Person } from '../chat-02/world';

/**
 * INT-UI-07 step A (Jira NH-276, red; lock acceptance-lock/int-ui-07): the companies, people, rows and the runner of
 * int-ui-07.spec.ts. Spec: /mnt/project-files/onboarding-cards/specs/INT-UI-07.md (spec check rounds 1 and 2 passed 30 Nov).
 *
 * It runs the real talentFlowAiChat handler (lambda/talentFlowAiChat/index.mjs) once per call, in a fresh Node process, against
 * CHAT-02's fake AWS (../chat-02/fake-aws, used as it is, nothing edited), with one more module hook (./fake-aws) that answers the
 * Bedrock client from a script in the world (fake-aws/bedrock-notes.mjs): text, stop reasons and errors the test writes. A model
 * call with no script is refused and recorded. Nothing here reaches AWS, Bedrock or any AI service.
 *
 * The model id is the setting BEDROCK_MODEL_FAST the test gives (MODEL_FAST below), never a real id.
 */
export { AI_OFF_LABEL, AI_SKIPPED_LABEL, TENANTS, TF_AUDIT, av, plain };
export const CHAT02_FAKE = join(__dirname, '..', 'chat-02', 'fake-aws');
const OWN_FAKE = join(__dirname, 'fake-aws');
export const HANDLER = join(LAMBDA, 'talentFlowAiChat', 'index.mjs');
export const NOTES_FILE = join(LAMBDA, 'talentFlowAiChat', 'notes-summary.mjs');
export { REPO };

export const ROUTE = 'POST /agent/v1/talentflow/interviews/{id}/notes-summary';
export const CHAT_ROUTE = 'POST /agent/v1/talentflow/chat';
export const MODEL_FAST = 'intui07-model-fast';
export const MODEL_SMART = 'intui07-model-smart';
export const STATE = 'talent-flow-state';
export const CONFIG = 'talent-flow-config';
export const CHATS = 'ask-batsi-chats';
export const RATE = 'talent-flow-ai-rate-limit';
export const CACHE = 'talent-flow-prompt-cache';
export const PENDING = 'talent-flow-pending-actions';

// ---------------------------------------------------------------- companies and people

export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const NAMES: Record<string, string> = { [A]: 'CO-MARK Mokoena Bakeries', [B]: 'CO-MARK Bontle Logistics' };
export const MODS = { all: ['onboarding', 'recruitment', 'ask_batsi'], noBatsi: ['onboarding', 'recruitment'], noRecruitment: ['onboarding', 'ask_batsi'] } as const;

const P = (c: string, sub: string, staff: string | undefined, groups: string[]): Person => ({ c, sub, staff, groups });
export const WHO = {
  /** A Recruiter: hr_staff AND perm-recruitment. */
  recA: P(A, 'sub-a-rec', 'STAFF-A-REC', ['hr_staff', 'perm-recruitment']),
  /** An old TalentFlow HR name (counts as a Recruiter until TEN-06, D-REC-1.3). */
  oldHrA: P(A, 'sub-a-oldhr', 'STAFF-A-OLDHR', ['naleko-talentflow-hr']),
  recB: P(B, 'sub-b-rec', 'STAFF-B-REC', ['hr_staff', 'perm-recruitment']),
  /** Outside hr_staff / naleko-talentflow-hr. */
  employeeA: P(A, 'sub-a-emp', 'STAFF-A-EMP', ['employee']),
  adminA: P(A, 'sub-a-admin', 'STAFF-A-ADMIN', ['admin']),
  /** hr_staff without perm-recruitment. */
  hrNoTickA: P(A, 'sub-a-hr', 'STAFF-A-HR', ['hr_staff']),
  /** The hiring manager named on the candidate; the level's decider is HR_OR_HM (they decide). */
  hmDecidesA: P(A, 'sub-a-hm', 'STAFF-A-HM', ['manager', 'perm-recruitment']),
  /** A hiring manager who is not the candidate's (does not decide). */
  hmOtherA: P(A, 'sub-a-hm2', 'STAFF-A-HM2', ['manager']),
  /** On the interview's panel, hr_staff, not a Recruiter. */
  panelA: P(A, 'sub-a-panel', 'STAFF-A-PANEL', ['hr_staff']),
  /** Robots: the group, and separately the test-only email domain. */
  robotA: P(A, 'sub-a-robot', 'STAFF-A-ROBOT', ['hr_staff', 'perm-recruitment', 'e2e-robots']),
  noStaffA: P(A, 'sub-a-nostaff', undefined, ['hr_staff', 'perm-recruitment']),
} as const;
export type Who = keyof typeof WHO;
export const ROBOT_EMAIL = 'pepla-e2e-hr@blackhole.postmarkapp.com';

// ---------------------------------------------------------------- rows

export const CAND = 'cand-intui07-a1';
export const CAND2 = 'cand-intui07-a2';
/** Ids as scheduleInterview writes them (a UUID; request-key.mjs randomUUID). */
export const IV = '3f1c2b9e-7a41-4d6e-9b0a-1c2d3e4f5a61';
export const IV_OTHER = '8b2d4f60-1e3a-4c5b-9d7e-2f3a4b5c6d71';
export const IV2 = 'c0ffee00-1111-4222-8333-444455556666';

/** Strings that must never reach the model, a log line, an audit row or an answer other than where a test says. */
export const MARK = {
  candFirst: 'NAME-MARK-Nomvula', candLast: 'NAME-MARK-Khumalo', candEmail: 'nomvula.mark@example.test', role: 'ROLE-MARK Forklift driver',
  member: 'NAME-MARK-Sipho', memberEmail: 'sipho.mark@example.test', guest: 'NAME-MARK-Guest Lindiwe', guestEmail: 'lindiwe.guest.mark@example.test',
  hr: 'NAME-MARK-Thandi', voterMember: 'sub-a-panel', voterCaptured: 'sub-a-p2', guestId: 'GUEST#g-mark-1',
} as const;
export const NOTE = {
  member: 'NOTE-MARK-1 Strong on the forklift checks and calm under pressure.',
  guest: 'NOTE-MARK-2 Asked good questions about shifts, a little unsure on routes.',
  otherIv: 'NOTE-MARK-OTHER this note belongs to another interview',
  bStamped: 'NOTE-MARK-B this note is stamped with company B',
} as const;

const scoresAv = (n: number) => ({ technical: n, communication: n });
export function candidate(id = CAND, c = A, extra: Record<string, any> = {}): Row {
  return av({
    PK: `CANDIDATE#${id}`, SK: 'SAGA', candidateId: id, tenant_id: c, firstName: MARK.candFirst, lastName: MARK.candLast, email: MARK.candEmail,
    stage: 'INTERVIEW', role_title: MARK.role, hiringManagerId: WHO.hmDecidesA.sub, level: 'L2', ...extra,
  });
}
export function interview(id = IV, cand = CAND, c = A, status = 'COMPLETED', extra: Record<string, any> = {}): Row {
  return av({
    PK: `CANDIDATE#${cand}`, SK: `INTERVIEW#${id}`, interviewId: id, candidateId: cand, tenantId: c, tenant_id: c, interviewType: 'TECHNICAL',
    scheduledAt: '2026-11-20T08:00:00.000Z', panelMemberIds: [MARK.voterMember, MARK.voterCaptured], votesRequired: 2, votesSubmitted: 2, status,
    guest_email: MARK.guestEmail, guest_name: MARK.guest, createdAt: '2026-11-18T08:00:00.000Z', sequence: 1, booked_by: WHO.recA.sub,
    criteria_snapshot: [{ key: 'technical', label: 'Technical' }, { key: 'communication', label: 'Communication' }], ...extra,
  });
}
export type VoteIn = { voter: string; comment?: string | null; createdAt?: string; rating?: string; guest?: boolean; onBehalf?: boolean; iv?: string; cand?: string; c?: string; legacy?: boolean };
export function vote(v: VoteIn): Row {
  const iv = v.iv ?? IV;
  const cand = v.cand ?? CAND;
  return av({
    PK: `CANDIDATE#${cand}`, SK: `VOTE#${v.voter}#${iv}`, voterId: v.voter, candidateId: cand, interviewId: iv, tenant_id: v.c ?? A,
    ...(v.legacy ? { overall: 7 } : { scores: scoresAv(4), rating: v.rating ?? 'YES', scale: { min: 1, max: 5 } }),
    ...(v.comment === undefined ? {} : { comment: v.comment }),
    ...(v.guest ? { guest: true, guest_name: MARK.guest, guest_email: MARK.guestEmail } : {}),
    ...(v.onBehalf ? { on_behalf: true, entered_by: WHO.recA.sub, entered_by_name: MARK.hr } : v.legacy ? {} : { on_behalf: false }),
    ...(v.createdAt ? { createdAt: v.createdAt } : {}),
  });
}
/** The guard row each new vote writes beside it (begins with VOTED#, not VOTE#). */
export const voted = (voter: string, iv = IV, cand = CAND, c = A): Row => av({ PK: `CANDIDATE#${cand}`, SK: `VOTED#${iv}#${voter}`, tenant_id: c, createdAt: '2026-11-20T09:00:00.000Z' });

/**
 * The AC-2 interview: three votes (a panel member, a guest, one captured by HR), two with comments, one empty. The member voted
 * first in time but sorts after the guest by key, so a page in key order differs from createdAt order.
 */
export function happyVotes(): Row[] {
  return [
    vote({ voter: MARK.voterMember, comment: NOTE.member, createdAt: '2026-11-20T08:50:00.000Z', rating: 'YES' }),
    vote({ voter: MARK.guestId, comment: NOTE.guest, createdAt: '2026-11-20T09:20:00.000Z', rating: 'NO', guest: true }),
    vote({ voter: MARK.voterCaptured, comment: '', createdAt: '2026-11-20T09:05:00.000Z', rating: 'STRONG_YES', onBehalf: true }),
    voted(MARK.voterMember), voted(MARK.guestId), voted(MARK.voterCaptured),
  ];
}

export function tenantRow(c: string, modules: readonly string[] | undefined, founding = false): Row {
  return av({ pk: `TENANT#${c}`, sk: 'PROFILE', tenant_id: c, status: 'ACTIVE', name: NAMES[c], founding, ...(modules ? { modules: new Set(modules) } : {}) });
}
/** Recruitment settings rows: a decider of HR_OR_HM for the level (a correct build never reads them, D10). */
const settingsRows = (c: string): Row[] => [av({ PK: `TENANT#${c}`, SK: 'SETTINGS#ACTIVE', tenant_id: c, DECIDER: { L2: 'HR_OR_HM' }, PANEL_CONFIG: { hrMayEnterForMember: true } })];

export type WorldIn = { a?: readonly string[] | undefined; b?: readonly string[] | undefined; state?: Row[]; extra?: Tables };
/** Every table the handler may touch. Company A and B both have every module unless told. State: the AC-2 candidate unless given. */
export function tables(w: WorldIn = {}): Tables {
  return {
    [TENANTS]: [tenantRow(A, 'a' in w ? w.a : MODS.all, true), tenantRow(B, 'b' in w ? w.b : MODS.all)],
    [STATE]: w.state ?? [candidate(), interview(), ...happyVotes()],
    [CONFIG]: [...settingsRows(A), ...settingsRows(B)],
    [CHATS]: [], [TF_AUDIT]: [], [RATE]: [], [CACHE]: [], [PENDING]: [],
    ...(w.extra ?? {}),
  };
}

// ---------------------------------------------------------------- running

function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const range = /range_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (name && hash) out[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return out;
}
const INDEXES = terraformIndexes();

/** The settings Terraform gives talentFlowAiChat today (talent-flow-lambdas.tf), with test values. */
export function settings(extra: Record<string, string | undefined> = {}): Record<string, string> {
  const all: Record<string, string | undefined> = {
    TENANTS_TABLE: TENANTS, CHATS_TABLE: CHATS, STATE_TABLE_NAME: STATE, CONFIG_TABLE_NAME: CONFIG, AGENT_AUDIT_TABLE_NAME: TF_AUDIT,
    RATE_LIMIT_TABLE_NAME: RATE, PENDING_ACTIONS_TABLE_NAME: PENDING, BEDROCK_MODEL_FAST: MODEL_FAST, BEDROCK_MODEL_SMART: MODEL_SMART,
    AGENT_API_KEY_SECRET_NAME: 'naleko/agent/api-key', EVENTBRIDGE_BUS_NAME: 'talent-flow-bus', PROMPT_CACHE_TABLE_NAME: CACHE,
    AWS_ACCOUNT_ID: '000000000000', ENVIRONMENT: 'dev', RATE_LIMIT_RPH: '50', ...extra,
  };
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(all)) if (v !== undefined) out[k] = v;
  return out;
}

export type ModelAnswer = { text?: string; content?: unknown[]; stop_reason?: string } | { error: { name: string; message?: string; status?: number } };
export type Out = { run: Run; status: number | undefined; json: any; text: string; headers: Record<string, string> };
export type Opts = { tables?: Tables; env?: Record<string, string | undefined>; model?: ModelAnswer[] | null; fail?: { service: 'dynamodb'; ops?: string[]; message: string; name?: string } };

/** Runs the handler once with `event` (any route). `model` is the script of answers; none means every send is refused. */
export function runEvent(event: unknown, o: Opts = {}): Out {
  const dir = mkdtempSync(join(tmpdir(), 'int-ui-07-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = { indexes: INDEXES, tables: structuredClone(o.tables ?? tables()), secrets: {}, pageSize: 4, cognito: { users: [] }, ...(o.fail ? { fail: o.fail } : {}), ...(o.model ? { notesModel: { answers: structuredClone(o.model) } } : {}) };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(event));
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(CHAT02_FAKE, 'cjs-hook.cjs'), '--import', join(CHAT02_FAKE, 'register.mjs'), '--import', join(OWN_FAKE, 'register.mjs'), join(CHAT02_FAKE, 'run.mjs'), HANDLER, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 45_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'intui07-fake', AWS_SECRET_ACCESS_KEY: 'intui07-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings(o.env) },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  const r = JSON.parse(line.slice('@@TEN03@@'.length));
  const run: Run = { response: r.response, error: r.error, calls: r.calls, tables: r.tables };
  const text = typeof run.response?.body === 'string' ? run.response.body : '';
  let json: any;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(run.response?.headers ?? {})) headers[k.toLowerCase()] = String(v);
  return { run, status: run.response?.statusCode, json, text, headers };
}

/** A signed-in person asking for the summary of interview `id`. */
export function summarise(who: Who | Person, id: string = IV, o: Opts = {}, a: Ask = {}): Out {
  return runEvent(eventOf(typeof who === 'string' ? WHO[who] : who, ROUTE, { ...a, path: { id, ...(a.path ?? {}) } }), o);
}
/** The default answer of a working model. */
export const ANSWER = 'ANSWER-MARK The panel agrees the candidate is careful; one member was unsure about route planning.';
export const ok = (text = ANSWER): ModelAnswer[] => [{ text, stop_reason: 'end_turn' }];

// ---------------------------------------------------------------- reading a run

export const modelCalls = (run: Run) => (run.calls as any[]).filter((c) => c.service === 'bedrock');
export const dynamoCalls = (run: Run, table?: string) => (run.calls as any[]).filter((c) => c.service === 'dynamodb' && (!table || c.table === table));
export const WRITE_OPS = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const allWrites = (run: Run) => dynamoCalls(run).filter((c) => WRITE_OPS.test(c.op));
export const logs = (run: Run) => logLines(run.calls).join('\n');
/** Every other outside call (HTTP, Lambda, events, secrets...). */
export const otherCalls = (run: Run) => (run.calls as any[]).filter((c) => !['dynamodb', 'log', 'bedrock'].includes(c.service));
export const auditRows = (t: Tables) => (t[TF_AUDIT] ?? []).map(plain);

/** The text of every user part the model got, joined (string content or text blocks). */
export function userText(body: any): string {
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  return msgs.filter((m: any) => m?.role === 'user').map((m: any) => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p: any) => (typeof p?.text === 'string' ? p.text : JSON.stringify(p))).join('\n') : JSON.stringify(m.content))).join('\n');
}
export function systemText(body: any): string {
  const s = body?.system;
  return typeof s === 'string' ? s : Array.isArray(s) ? s.map((p: any) => (typeof p?.text === 'string' ? p.text : JSON.stringify(p))).join('\n') : s === undefined ? '' : JSON.stringify(s);
}
/** A short reading of a run for failure messages (no row text). */
export const WHAT = (o: Out) => `status ${o.status}, body ${o.text.slice(0, 160)}${o.run.error ? `, threw ${o.run.error.name}: ${o.run.error.message.slice(0, 160)}` : ''}`;

/** The rate limit row that says the person has used the hour (both this hour and the next, so a run across the hour still sees it). */
export function usedUp(staff: string, limit = 50): Row[] {
  const w = Math.floor(Date.now() / 3_600_000) * 3600;
  // nh-451: the table's true keys (pk and sk COUNT, talent-flow-dynamodb.tf).
  return [w, w + 3600].map((win) => av({ pk: `rateLimit#${staff}#${win}`, sk: 'COUNT', requestCount: limit, expiresAt: win + 3600 }));
}
