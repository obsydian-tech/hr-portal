/**
 * NH-545 step A: what needs an HR person, and search, for the phone. Read only.
 *   GET /v1/phone/needs-you    what waits for this person, one list
 *   GET /v1/phone/search?q=    people, candidates, roles and questions
 * Order: HR by the ID token, the company of the token, then the company row (read once; a failed or missing row is a 500). Every part has its own right;
 * one the caller has no right to is left out, one that fails, is refused, is cut short or takes over 8 seconds is named in `missing`.
 * The log holds counts and kinds only: never a name, never what was typed.
 */
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { departmentsOf } from '../shared/departments.mjs';
import { feedbackDueOf } from '../shared/feedback-due-list.mjs';
import { askerName, peopleOf, readAsker, readNamed, searchRows, stillThere, tabRows, titleAndTopic } from '../shared/help-desk/reading.mjs';
import { recordsOf } from '../shared/help-desk/people.mjs';
import { hrOnly, json } from '../shared/hr-group.mjs';
import { modulesOfRow } from '../shared/modules.mjs';
import { actionsOf, isRecruitment, recruitmentItem } from '../shared/pending-actions.mjs';
import { matches, readCompany } from '../shared/people-list.mjs';
import { isOwnRecord, openRequests } from '../shared/person-requests.mjs';
import { callerId, isApprover, isRecruiter } from '../shared/recruitment-access.mjs';
import { listCandidates } from '../shared/recruitment-actions/candidate-list.mjs';
import { listOffers } from '../shared/recruitment-actions/offers.mjs';
import { roleRows, shapeRole } from '../shared/recruitment-actions/roles-read.mjs';
import { ownsRow, requireTenant, tenantKey } from '../shared/tenant.mjs';
import { waitingRows } from '../shared/waiting-documents.mjs';

const db = new DynamoDBClient({});
const PART_MS = 8000;
const MOST = 100;
const EACH = 10;
const noStore = (r) => ({ ...r, headers: { ...(r.headers ?? {}), 'Cache-Control': 'no-store' } });
const log = (message, extra) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const low = (s) => String(s ?? '').toLocaleLowerCase('en');

/** A shared part's answer, or an error when it is anything but 200. */
const good = (r) => { if (r?.statusCode !== 200) throw Object.assign(new Error('refused'), { name: 'PartRefused' }); return JSON.parse(r.body); };

/** { rows, cut } of one part, or null when it failed or took too long. */
async function within(kind, work) {
  let timer;
  try {
    return await Promise.race([work(), new Promise((_ok, no) => { timer = setTimeout(() => no(Object.assign(new Error('slow'), { name: 'PartTooSlow' })), PART_MS); })]);
  } catch (err) {
    log('PHONE_PART_FAILED', { kind, error: err?.name ?? 'Error' });
    return null;
  } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- what needs you

const item = (kind, id, title, since, due, more = {}) => ({ kind, id, title, since: since ?? null, due: due || null, ...more });
const STAGE = { APPLIED: 'Applied', SCREENING: 'Screening', INTERVIEW: 'Interview', OFFER: 'Offer', HIRED: 'Hired', NOT_HIRED: 'Not hired' };
const text = (v) => (typeof v === 'string' ? v.trim() : '');
/** The web's own titles (proposals.ts). */
function suggestionTitle(a) {
  const name = text(a.candidate_name);
  if (a.type === 'MOVE_STAGE') return `Move ${name} to ${STAGE[a.params?.to] ?? ''}`.trim();
  if (a.type === 'NOT_HIRED') return `${name} not hired`;
  if (a.type === 'DRAFT_OFFER') return `Draft offer for ${name}`;
  return `Add ${[text(a.params?.first_name), text(a.params?.last_name)].filter(Boolean).join(' ')} as a candidate`;
}

/** When each offer was sent and handed in: the list row does not say. */
async function offerTimes(tenantId) {
  const out = new Map();
  let start;
  do {
    const page = await db.send(new QueryCommand({
      TableName: process.env.STATE_TABLE_NAME, IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :pk', ExpressionAttributeValues: marshall({ ':pk': tenantKey(tenantId, 'OFFER') }),
      ProjectionExpression: 'tenant_id, offer_id, sent_at, submitted_at', ExclusiveStartKey: start,
    }));
    for (const i of page.Items ?? []) { const r = unmarshall(i); if (ownsRow(r, tenantId)) out.set(r.offer_id, r); }
    start = page.LastEvaluatedKey;
  } while (start);
  return out;
}
async function offers(ctx, state) {
  const all = [];
  let nextToken;
  do {
    const page = good(await listOffers({ tenantId: ctx.tenantId, personId: ctx.me, event: ctx.event }, { state, ...(nextToken ? { nextToken } : {}) }));
    all.push(...page.offers);
    nextToken = page.nextToken;
  } while (nextToken);
  return all.length ? { all, times: await offerTimes(ctx.tenantId) } : { all, times: new Map() };
}

/** The help desk's own check of the caller, then what they may read. null: no questions for them. */
async function questionCaller(ctx) {
  const desk = { tenantId: ctx.tenantId, sub: ctx.claims.sub, isHr: true };
  return await readAsker(desk) ? { desk, named: await readNamed(ctx.tenantId), people: peopleOf(ctx.tenantId) } : null;
}

const NEEDS = [
  ['document', () => true, async ({ tenantId }) => ({ rows: (await waitingRows(tenantId)).map(({ doc, name, start_date, arrived_at }) => item('document', doc.document_id, name, arrived_at, start_date, { document_type: doc.document_type, employee_id: doc.employee_id })) })],
  ['question', (c) => c.has('help_desk'), async (ctx) => {
    const c = await questionCaller(ctx);
    if (!c) return { rows: [] };
    const { rows, capped } = await tabRows(c.desk, c.named, 'hr');
    const now = await stillThere(c.desk, c.named, 'hr', rows);
    return { rows: now.map((h) => ({ ...item('question', h.question_id, '', h.asked_at, h.reply_by), fill: async () => ({ title: (await titleAndTopic(ctx.tenantId, h, c.named)).title, from: await askerName(c.people, h) }) })), cut: capped };
  }],
  ['offer_answer', (c) => c.has('recruitment') && c.recruiter, async (ctx) => {
    const { all, times } = await offers(ctx, 'SENT');
    return { rows: all.map((o) => item('offer_answer', o.offer_id, o.candidate_name, times.get(o.offer_id)?.sent_at)) };
  }],
  ['offer_approval', (c) => c.has('recruitment') && c.approver, async (ctx) => {
    const { all, times } = await offers(ctx, 'WAITING_APPROVAL');
    return { rows: all.filter((o) => !o.drafted_by_me).map((o) => item('offer_approval', o.offer_id, o.candidate_name, times.get(o.offer_id)?.submitted_at)) };
  }],
  ['suggestion', (c) => c.has('recruitment') && c.recruiter, async (ctx) => ({
    rows: (await actionsOf(ctx.tenantId)).filter(isRecruitment).map((a) => recruitmentItem(a, ctx.me)).filter((a) => a.status === 'PENDING_APPROVAL' && a.source.kind === 'BATSI' && !a.proposed_by_me)
      .map((a) => item('suggestion', a.action_id, suggestionTitle(a), a.created_at)),
  })],
  ['feedback', (c) => c.has('recruitment'), async (ctx) => {
    const { items, more } = good(await feedbackDueOf(ctx.tenantId, ctx.me));
    return { rows: items.map((i) => item('feedback', i.interview_id, [i.candidate_first, i.candidate_last].filter(Boolean).join(' '), i.at, i.due_at)), cut: more };
  }],
  ['request', () => true, async (ctx) => {
    const all = [];
    let start;
    do {
      const page = await openRequests(db, ctx.tenantId, start);
      all.push(...page.requests);
      start = page.last;
    } while (start);
    const people = await recordsOf(ctx.tenantId, all.map((r) => r.person_id), ['work_email']);
    return { rows: all.filter((r) => !isOwnRecord(people.get(r.person_id), ctx.claims)).map((r) => item('request', r.request_id, r.display_name, r.created_at, null, { person_id: r.person_id, request_type: r.request_type })) };
  }],
];
const at = (v) => { const t = Date.parse(v ?? ''); return Number.isNaN(t) ? Infinity : t; };
const inOrder = (a, b) => cmp(at(a.due), at(b.due)) || cmp(at(a.since), at(b.since)) || cmp(a.id, b.id);

async function needsYou(ctx) {
  const mine = NEEDS.filter(([, may]) => may(ctx));
  const missing = new Set();
  const all = [];
  const found = await Promise.all(mine.map(([kind, , read]) => within(kind, () => read(ctx))));
  found.forEach((part, i) => {
    if (!part || part.cut) missing.add(mine[i][0]);
    if (part) all.push(...part.rows);
  });
  all.sort(inOrder);
  let items = all.slice(0, MOST);
  // The first words of a question are read for the shown ones only, and count as part of the questions.
  const filled = await within('question', async () => { const out = []; for (let i = 0; i < items.length; i += 20) out.push(...await Promise.all(items.slice(i, i + 20).map(async ({ fill, ...x }) => (fill ? { ...x, ...await fill() } : x)))); return out; });
  let total = all.length;
  if (filled) items = filled;
  else { missing.add('question'); const rest = all.filter((x) => x.kind !== 'question'); total = rest.length; items = rest.slice(0, MOST); }
  log('PHONE_NEEDS_YOU', { total, kinds: Object.fromEntries(mine.map(([k]) => [k, all.filter((x) => x.kind === k).length])), missing: [...missing] });
  return json(200, { total, items, missing: [...missing], modules: ctx.modules, can: { recruiter: ctx.recruiter, approve_offers: ctx.approver } });
}

// ---------------------------------------------------------------- search

const hit = (kind, id, title, more) => ({ kind, id, title, ...more });
const SEARCH = [
  ['person', () => true, async (ctx, q) => {
    const { rows, capped } = await readCompany(ctx.tenantId);
    const typed = low(q).replace(/\s+/g, ' ');
    return {
      rows: rows.filter((r) => ['NEW', 'ACTIVE', 'ON_NOTICE'].includes(r.status) && matches(r, { status: 'not_left', department: null, q: typed }))
        .map((r) => hit('person', r.person_id, [r.preferred_name || r.first_name, r.last_name].filter(Boolean).join(' '), { department: r.department ?? null })),
      cut: capped,
    };
  }],
  ['candidate', (c) => c.has('recruitment') && c.recruiter, async (ctx, q) => {
    const all = [];
    let nextToken;
    do {
      const page = good(await listCandidates({ tenantId: ctx.tenantId, personId: ctx.me, event: ctx.event }, { search: q, ...(nextToken ? { nextToken } : {}) }));
      all.push(...page.candidates);
      nextToken = page.nextToken;
    } while (nextToken);
    return { rows: all.map((c) => hit('candidate', c.id, c.name, { stage: c.stage })) };
  }],
  ['role', (c) => c.has('recruitment') && c.recruiter, async (ctx, q) => {
    const found = (await roleRows(ctx.tenantId)).filter((r) => r.status === 'OPEN' && low(r.job_title).includes(low(q)));
    const { departments } = found.length ? await departmentsOf(ctx.tenantId) : { departments: [] };
    return { rows: found.map((r) => shapeRole(r, departments)).map((r) => hit('role', r.role_id, r.job_title, { department: r.department ?? null })) };
  }],
  ['question', (c) => c.has('help_desk') && c.long, async (ctx, q) => {
    const c = await questionCaller(ctx);
    if (!c) return { rows: [] };
    const out = new Map();
    let cut = false;
    let more = false;
    for (const tab of ['hr', 'employee']) {
      const { rows, capped } = await tabRows(c.desk, c.named, tab);
      const s = await searchRows(c.desk, c.named, tab, rows, q, { people: c.people });
      cut ||= capped;
      more ||= !s.searchedAll;
      for (const h of s.rows) { const t = await titleAndTopic(ctx.tenantId, h, c.named, s.first); out.set(h.question_id, hit('question', h.question_id, t.title, { from: await askerName(c.people, h), topic: t.topic?.name ?? null, asked_at: h.asked_at ?? null, due: h.reply_by || null })); }
    }
    return { rows: [...out.values()], cut, more };
  }],
];

async function search(ctx) {
  const raw = ctx.event.queryStringParameters?.q;
  const q = typeof raw === 'string' ? raw.trim() : '';
  if (q.length < 2 || q.length > 60) return json(400, { error: 'BAD_QUERY' });
  ctx.long = q.length >= 3;
  const mine = SEARCH.filter(([, may]) => may(ctx));
  const missing = [];
  const results = [];
  let more = false;
  const found = await Promise.all(mine.map(([kind, , read]) => within(kind, () => read(ctx, q))));
  const typed = low(q).replace(/\s+/g, ' ');
  const begins = (r) => (low(r.title).startsWith(typed) ? 0 : 1);
  found.forEach((part, i) => {
    if (!part || part.cut) missing.push(mine[i][0]);
    if (!part) return;
    if (part.more || part.rows.length > EACH) more = true;
    results.push(...part.rows.sort((a, b) => begins(a) - begins(b) || low(a.title).localeCompare(low(b.title), 'en') || cmp(a.id, b.id)).slice(0, EACH));
  });
  log('PHONE_SEARCH', { results: results.length, missing });
  return json(200, { results, missing, more });
}

// ---------------------------------------------------------------- the call

const ROUTES = { 'GET /v1/phone/needs-you': needsYou, 'GET /v1/phone/search': search };

async function answer(event) {
  const refused = hrOnly(event, 'Forbidden');
  if (refused) return refused;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const route = ROUTES[event.routeKey];
  if (!route) return json(404, { error: 'Not found' });
  try {
    // Read here and not through modulesOf, which answers "no modules" when its read fails.
    const row = (await db.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: { pk: { S: tenantKey(tenantId) }, sk: { S: 'PROFILE' } }, ConsistentRead: true }))).Item;
    if (!row) throw Object.assign(new Error('no company row'), { name: 'NoCompanyRow' });
    const modules = modulesOfRow(row) ?? [];
    return await route({ event, tenantId, claims: event.requestContext.authorizer.jwt.claims, me: callerId(event), modules, has: (m) => modules.includes(m), recruiter: isRecruiter(event), approver: isApprover(event) });
  } catch (err) {
    log('PHONE_FAILED', { error: err?.name ?? 'Error' });
    return json(500, { error: 'Something went wrong' });
  }
}
export const handler = async (event) => noStore(await answer(event));
