import { ALL_KEYS, linkPath, type Answer, type Call, type Frame, type Key, type Listed, type People, type PersonView, type Picture, type Reach, type Seen, type Who } from './judge';

/**
 * NH-398 (MT-12) · the side-by-side walk, written once and run two ways (D-398.1, TEN-04's shape):
 *  - on pepla-dev (AC-9), the io is the real browser and the real routes (dev-io.ts);
 *  - in the no-backend run, the io is the model world (model.ts), with and without planted leaks.
 * The walk decides nothing; it collects what each login sees and the judge (judge.ts) decides.
 * What it may change (D-398.4, D-398.13): only company B's colour and logo, only when B has none, only as admin-b, only in the 1280
 * instance. No write as a company A login, nothing deleted. It keeps only the path of the upload link, never the address.
 */

/** Company B's drawn blue from the journeys page (D-398.4, Q-398.4). The colour B gets only when its card has none. */
export const B_COLOUR = '00668D';

export type Api = Call['api'];
export interface Io {
  readonly width: 'desktop' | 'phone';
  /** Everything sent, recorded by the io itself (method, api, path, body keys; never a body value or a signed address). */
  readonly calls: Call[];
  /** Signs in through the sign-in page; the company id from the sign-in, "my company" as the page itself read it, the frame. */
  enter(who: Who): Promise<{ tenant: string; answer: Answer; frame: Frame | null }>;
  /** A route of the given API, with that login's own sign-in. */
  send(who: Who, api: Exclude<Api, 'storage'>, method: string, path: string, body?: Record<string, unknown>): Promise<Answer>;
  /** The PUT into the waiting place, from the browser on the app's address. Only the status comes back. */
  upload(who: Who, link: { url: string; headers: Record<string, string> }, bytes: Uint8Array): Promise<number>;
  /** Every person of the login's company, through GET /v1/people (all pages). */
  list(who: Key): Promise<Listed[]>;
  /** Opens People on screen as that login: the names the page shows. */
  people(who: Key): Promise<string[]>;
  /** Opens one person's address on screen as that login. */
  person(who: Key, id: string): Promise<PersonView>;
  /** AC-10: the named items on the screen now open (phone only). */
  reach(prefix: string, items: string[]): Promise<Reach[]>;
  /** AC-11: checks no sign-in address shows outside the masked parts, then saves the picture. */
  picture(name: string): Promise<Picture>;
  wait(ms: number): Promise<void>;
  log(line: string): void;
}

const hasColour = (a: Answer) => !!a.body?.colour;
const hasLogo = (a: Answer) => !!a.body?.logo;

async function giveColour(io: Io): Promise<void> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const d = await io.send('adminB', 'employees', 'GET', '/v1/admin/company/details');
    if (d.status !== 200) { io.log(`colour: the details read answered ${d.status}`); return; }
    if (d.body?.colour) { io.log('colour: company B has one now; left as it is'); return; }
    const r = await io.send('adminB', 'employees', 'PATCH', '/v1/admin/company/details', { version: d.body?.version, colour: B_COLOUR });
    io.log(`colour: save answered ${r.status}`);
    if (r.status !== 409) return; // 409: read again, do not fail (D-398.4)
  }
}

async function giveLogo(io: Io, bytes: Uint8Array): Promise<void> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const now = await io.send('adminB', 'employees', 'GET', '/v1/company');
    // A failed read says nothing about the logo: never upload on it (D-398.4).
    if (now.status !== 200) { io.log(`logo: the company read answered ${now.status}`); return; }
    if (now.body?.logo) { io.log('logo: company B has one now; left as it is'); return; }
    const l = await io.send('adminB', 'employees', 'POST', '/v1/admin/company/logo/upload-link', { contentType: 'image/png', fileSize: bytes.length });
    if (l.status !== 200) { io.log(`logo: the link answered ${l.status}`); return; }
    const put = await io.upload('adminB', { url: String(l.body?.url ?? ''), headers: (l.body?.headers ?? {}) as Record<string, string> }, bytes);
    if (put !== 200) { io.log(`logo: the upload answered ${put}`); return; }
    const saved = await io.send('adminB', 'employees', 'POST', '/v1/admin/company/logo', { uploadId: l.body?.uploadId });
    io.log(`logo: save answered ${saved.status}`);
    if (saved.status !== 409) return;
  }
}

/** The whole walk. `logo` is the sample PNG kept with the tests. */
export async function walk(io: Io, logo: Uint8Array): Promise<Seen> {
  const desktop = io.width === 'desktop';
  const seen: Seen = { width: io.width, first: {}, entered: {}, calls: io.calls, notes: [] };
  const log = io.log.bind(io);
  io.log = (line: string) => { seen.notes.push(line); log(line); };

  // Step 2 first: admin-b gives company B a look when it has none (1280 instance only; the 390 instance only reads).
  const first = await io.enter('adminB');
  seen.first.adminB = first.answer;
  if (desktop) {
    if (!hasColour(first.answer)) await giveColour(io);
    if (!hasLogo(first.answer)) await giveLogo(io, logo);
  }

  // Step 1 and 3: each login signs in and its frame is read. At 390 only hr and hr-b (AC-10).
  const keys: Key[] = desktop ? ALL_KEYS : ['hr', 'hrB'];
  for (const k of keys) {
    let e = await io.enter(k);
    // L-6: at 390, company B may not have its look yet when the 1280 instance has not written it. Wait up to 2 minutes, then let the judge say so.
    for (let n = 0; !desktop && k === 'hrB' && n < 8 && !(hasColour(e.answer) && hasLogo(e.answer)); n++) {
      await io.wait(15_000);
      e = await io.enter(k);
    }
    seen.entered[k] = e;
  }

  // Step 4: People, and each company's person opened by the other company's HR.
  const listed = { hr: await io.list('hr'), hrB: await io.list('hrB') };
  const people: { hr?: People; hrB?: People } = {};
  const reach: Reach[] = [];
  const pictures: Picture[] = [];
  people.hr = { api: listed.hr, screen: await io.people('hr') };
  if (!desktop) reach.push(...await io.reach('hr People', ['company name', 'heading']));
  pictures.push(await io.picture(desktop ? 'a-people-1280' : 'a-people-390'));
  const bPerson = listed.hrB[0];
  const hrOnB = bPerson ? { ...await io.person('hr', bPerson.id), name: bPerson.name } : undefined;
  if (!desktop && bPerson) reach.push(...await io.reach('hr not found', ['company name', 'heading', 'Back to People']));
  people.hrB = { api: listed.hrB, screen: await io.people('hrB') };
  if (!desktop) reach.push(...await io.reach('hrB People', ['company name', 'logo', 'heading']));
  if (desktop) pictures.push(await io.picture('b-people-1280'));
  else pictures.push(await io.picture('b-people-390'));
  const aPerson = listed.hr[0];
  const hrBOnA = aPerson ? { ...await io.person('hrB', aPerson.id), name: aPerson.name } : undefined;
  if (!desktop && aPerson) {
    reach.push(...await io.reach('hrB not found', ['company name', 'logo', 'heading', 'Back to People']));
    pictures.push(await io.picture('b-opens-a-390'));
  }
  seen.people = people;
  seen.opened = { hrBOnA, hrOnB };
  if (!desktop) seen.reach = reach;
  seen.pictures = pictures;

  // Steps 5 and 6: the service checks run once, at 1280 (D-398.5).
  if (desktop) {
    const details = await io.send('adminB', 'employees', 'GET', '/v1/admin/company/details');
    const company = await io.send('adminB', 'employees', 'GET', '/v1/company');
    const reply = await io.send('adminB', 'employees', 'GET', '/v1/admin/company/reply-address');
    const l = await io.send('adminB', 'employees', 'POST', '/v1/admin/company/logo/upload-link', { contentType: 'image/png', fileSize: logo.length });
    // The link is never used here, and only its path is kept (AC-5).
    const link = { status: l.status, path: linkPath(l.body?.url), keys: Object.keys(l.body ?? {}).sort() };
    seen.adminB = { details, company, reply, link };

    await io.enter('paused');
    const candidates = await io.send('paused', 'talentFlow', 'GET', '/v1/candidates');
    const tiles = await io.send('paused', 'talentFlow', 'GET', '/v1/intelligence/tiles');
    const chats = await io.send('paused', 'agent', 'GET', '/v1/chats');
    const modules = await io.send('paused', 'employees', 'GET', '/v1/company/modules');
    seen.paused = { candidates: candidates.status, tiles: tiles.status, chats: chats.status, modules };
  }
  return seen;
}
