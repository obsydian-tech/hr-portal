/**
 * NH-398 (MT-12) · the judge (D-398.1): plain code, no browser. It reads what the side-by-side walk saw (walk.ts) and names every failure.
 * On pepla-dev the walk feeds it the real screens and answers; in the no-backend run the same judge is fed the model world (model.ts)
 * and its planted leaks. Company names are never written here (D-398.3): the truth for each login is its own "my company" answer.
 * Each failure starts with the criterion it belongs to ("AC-1 ...", "AC-9 step 1 ..."), so a test can ask for its own.
 * A failure line never holds a sign-in address, a token, the upload link's address or any X-Amz- value (AC-5, AC-11).
 */

export type Key = 'hr' | 'tf' | 'hrB' | 'adminB' | 'managerB';
export type Who = Key | 'paused';
export const A_KEYS: Key[] = ['hr', 'tf'];
export const B_KEYS: Key[] = ['hrB', 'adminB', 'managerB'];
export const ALL_KEYS: Key[] = ['hr', 'tf', 'hrB', 'adminB', 'managerB'];
/** Child lock nh-398.1: logins checked through the API only, with no screen frame. manager-b (manager group only) is signed out by the
 *  app because company B has no Recruitment (NH-301), so its "my company" is read with its own token and it has no frame to judge. */
export const API_ONLY: Key[] = ['managerB'];
export const companyOfKey = (k: Key): 'A' | 'B' => (A_KEYS.includes(k) ? 'A' : 'B');

export type Answer = { status: number; body: any };
/** One signed-in frame as the screen draws it. `bar` is the top bar's colour (six upper-case hex), `styled` the company colour style. */
export type Frame = { title: string; text: string; logos: string[]; bar: string | null; styled: boolean; scheme: 'light' | 'dark' };
export type Entered = { tenant: string; answer: Answer; frame: Frame | null };
export type Listed = { id: string; name: string };
export type People = { screen: string[]; api: Listed[] };
export type PersonView = { heading: string | null; back: boolean; text: string };
/** One item on a phone screen: AC-10. */
export type Reach = { what: string; visible: boolean; inside: boolean; underBar: boolean; covered: boolean };
/** `addresses`: which of the five logins' sign-in addresses were visible outside the masked parts (login keys, never the address). */
export type Picture = { name: string; saved: boolean; addresses: string[] };
/** One call the walk sent, as the io recorded it (never the address of a signed link, never a body value). */
export type Call = { who: Who; method: string; api: 'employees' | 'talentFlow' | 'agent' | 'storage'; path: string; bodyKeys: string[] };
export type LinkSeen = { status: number; path: string; keys: string[] };

export type Seen = {
  width: 'desktop' | 'phone';
  /** company B's "my company" as admin-b first read it, before any write (D-398.4). */
  first: { adminB?: Answer };
  entered: Partial<Record<Key, Entered>>;
  adminB?: { details: Answer; company: Answer; reply: Answer; link: LinkSeen };
  people?: { hr?: People; hrB?: People };
  opened?: { hrBOnA?: PersonView & { name: string }; hrOnB?: PersonView & { name: string } };
  paused?: { candidates: number; tiles: number; chats: number; modules: Answer };
  reach?: Reach[];
  pictures?: Picture[];
  calls: Call[];
  /** Every line the walk printed. */
  notes: string[];
};

export const NOT_FOUND = 'This person could not be found.';
export const BACK = 'Back to People';
export const SEP = ' · ';
export const PICTURES: Record<'desktop' | 'phone', string[]> = {
  desktop: ['a-people-1280', 'b-people-1280'],
  phone: ['b-people-390', 'b-opens-a-390', 'a-people-390'],
};
/** AC-10: what must be in reach at 390, for hr and hr-b, on People and on the "could not be found" page. */
export const PHONE_ITEMS = ['hr People: company name', 'hr People: heading', 'hrB People: company name', 'hrB People: logo', 'hrB People: heading',
  'hrB not found: company name', 'hrB not found: logo', 'hrB not found: heading', 'hrB not found: Back to People',
  'hr not found: company name', 'hr not found: heading', 'hr not found: Back to People'];

const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? null));
const hex = (s: unknown): string | null => (typeof s === 'string' && /^#?[0-9A-F]{6}$/i.test(s) ? s.replace('#', '').toUpperCase() : null);
type Colour = { light: string | null; dark: string | null } | null;
const colourOf = (a: Answer | undefined): Colour => {
  const c = a?.body?.colour;
  if (!c || typeof c !== 'object') return null;
  return { light: hex(c.light?.header), dark: hex(c.dark?.header) };
};
const logoOf = (a: Answer | undefined): string | null => (typeof a?.body?.logo?.header === 'string' ? a.body.logo.header : null);
const logoIdOf = (address: string | null): string | null => (address ? /\/logos\/[^/]+\/([0-9a-f]{32})\//.exec(address)?.[1] ?? null : null);
const nameOf = (a: Answer | undefined): string => (typeof a?.body?.name === 'string' ? a.body.name.trim() : '');
const headerFor = (c: Colour, scheme: 'light' | 'dark'): string | null => (c ? (scheme === 'dark' ? c.dark : c.light) : null);

/** The company as its logins saw it: one id, one answer (the first login that entered). */
function company(seen: Seen, keys: Key[]): { tenant: string; answer?: Answer; name: string; colour: Colour; logo: string | null } {
  const e = keys.map((k) => seen.entered[k]).find((x) => x);
  return { tenant: e?.tenant ?? '', answer: e?.answer, name: nameOf(e?.answer), colour: colourOf(e?.answer), logo: logoOf(e?.answer) };
}

/** Values of company A that must never show for company B, and the reverse: id, name, colour headers, logo id. */
function markersOf(c: ReturnType<typeof company>, other: ReturnType<typeof company>): string[] {
  const out = [c.tenant, c.name, c.colour?.light, c.colour?.dark, logoIdOf(c.logo)].filter((x): x is string => !!x);
  // A value the other company holds too is a data problem (AC-1, AC-2 name it), not a leak to look for here.
  const theirs = [other.tenant, other.name, other.colour?.light, other.colour?.dark, logoIdOf(other.logo)];
  return out.filter((m) => !theirs.includes(m) && !(other.name && other.name.includes(m)));
}

export function judge(seen: Seen): string[] {
  const f: string[] = [];
  const A = company(seen, A_KEYS);
  const B = company(seen, B_KEYS);
  const writer = seen.width === 'desktop';
  const entered = (Object.entries(seen.entered) as Array<[Key, Entered]>);

  // ---------------------------------------------------------------- AC-9 step 1: each login lands in its own company
  for (const [k, e] of entered) {
    const how = API_ONLY.includes(k) ? ' (read through the API, no screen)' : ' (the page\'s own read)';
    if (!/^ten_[0-9a-z]{26}$/.test(e.tenant)) f.push(`AC-9 step 1 ${k}: the sign-in carries no company id`);
    if (e.answer.status !== 200) f.push(`AC-9 step 1 ${k}: "my company"${how} answered ${e.answer.status}${e.answer.status === 0 ? ' (no answer came)' : ''}`);
  }
  // Child lock nh-398.1: an API-only login's "my company" names company B, as B's screen-checked logins read it, and holds nothing of A.
  const Bscreen = company(seen, B_KEYS.filter((k) => !API_ONLY.includes(k)));
  for (const k of API_ONLY) {
    const e = seen.entered[k];
    if (!e || e.answer.status !== 200) continue;
    const got = nameOf(e.answer);
    const mine = companyOfKey(k) === 'A' ? A : Bscreen;
    if (got && mine.name && got !== mine.name) f.push(`AC-9 step 1 ${k}: "my company" (read through the API) names "${got}", not "${mine.name}" as its company's other logins read it`);
    const body = text(e.answer.body);
    const kinds = [['id', A.tenant], ['name', A.name], ['colour', A.colour?.light], ['colour', A.colour?.dark], ['logo id', logoIdOf(A.logo)]] as const;
    if (companyOfKey(k) === 'B') for (const [kind, v] of kinds) if (v && markersOf(A, Bscreen).includes(v) && body.includes(v)) f.push(`AC-9 step 1 ${k}: "my company" (read through the API) holds company A's ${kind}`);
  }
  for (const keys of [A_KEYS, B_KEYS]) {
    const ids = new Set(keys.map((k) => seen.entered[k]?.tenant).filter(Boolean));
    if (ids.size > 1) f.push(`AC-9 step 1 the logins of company ${keys === A_KEYS ? 'A' : 'B'} (${keys.join(', ')}) land in more than one company`);
  }
  if (A.tenant && B.tenant && A.tenant === B.tenant) f.push('AC-9 step 1 a company B login lands in company A (same company id)');

  // ---------------------------------------------------------------- AC-1 name
  if (A.name && B.name && A.name === B.name) f.push('AC-1 the two companies have the same name on dev');
  for (const [k, e] of entered) {
    const own = nameOf(e.answer);
    const other = companyOfKey(k) === 'A' ? B.name : A.name;
    if (!own) { f.push(`AC-1 ${k}: "my company" answers no name (it answered ${e.answer.status})`); continue; }
    if (!e.frame) { if (!API_ONLY.includes(k)) f.push(`AC-1 ${k}: no frame was read`); continue; }
    const at = e.frame.title.lastIndexOf(SEP);
    if (at < 0) f.push(`AC-1 ${k}: the tab title has no company name`);
    else if (e.frame.title.slice(at + SEP.length) !== own) f.push(`AC-1 ${k}: the tab title does not end with its own company's name`);
    if (!e.frame.text.includes(own)) f.push(`AC-1 ${k}: the frame does not show its own company's name`);
    if (other && other !== own && !own.includes(other)) {
      if (e.frame.text.includes(other)) f.push(`AC-1 ${k}: the frame shows the other company's name`);
      if (e.frame.title.includes(other)) f.push(`AC-1 ${k}: the tab title shows the other company's name`);
    }
  }

  // ---------------------------------------------------------------- AC-2 colour
  if (A.colour && B.colour && (A.colour.light === B.colour.light || A.colour.dark === B.colour.dark)) {
    f.push('AC-2 data problem: both companies hold the same colour on dev');
  }
  if (B.answer && !B.colour) {
    if (writer) f.push('AC-2 company B\'s "my company" answers no colour after the walk gave it one');
    else seen.notes.push('AC-2 not judged at 390: company B has no colour yet (the 1280 instance gives it)');
  }
  for (const [k, e] of entered) {
    if (!e.frame) continue;
    const own = colourOf(e.answer);
    const theirs = companyOfKey(k) === 'A' ? B.colour : A.colour;
    const want = headerFor(own, e.frame.scheme);
    if (want) {
      if (!e.frame.styled || e.frame.bar !== want) f.push(`AC-2 ${k}: the frame does not use its own company's colour`);
    } else if (own === null && e.frame.styled) f.push(`AC-2 ${k}: the frame carries a company colour, but its company has none`);
    const other = headerFor(theirs, e.frame.scheme);
    if (other && other !== want && e.frame.bar === other) f.push(`AC-2 ${k}: the frame uses the other company's colour`);
  }

  // ---------------------------------------------------------------- AC-3 logo
  if (B.answer && !B.logo) {
    if (writer) f.push('AC-3 company B\'s "my company" answers no logo after the walk gave it one');
    else seen.notes.push('AC-3 not judged at 390: company B has no logo yet (the 1280 instance gives it)');
  }
  for (const [k, e] of entered) {
    const own = logoOf(e.answer);
    const mine = companyOfKey(k) === 'A' ? A : B;
    const other = companyOfKey(k) === 'A' ? B : A;
    if (own && mine.tenant && !own.includes(`/logos/${mine.tenant}/`)) f.push(`AC-3 ${k}: its own logo address does not hold its own company id`);
    if (!e.frame) continue;
    if (own && !e.frame.logos.includes(own)) f.push(`AC-3 ${k}: the frame shows no logo, but its company has one`);
    for (const src of e.frame.logos) {
      if (other.tenant && src.includes(other.tenant)) f.push(`AC-3 ${k}: the frame shows a logo address holding the other company's id`);
      else if (src !== own) f.push(`AC-3 ${k}: the frame shows a logo that is not its own company's`);
    }
  }

  // ---------------------------------------------------------------- AC-4 people and the other company's person
  const pa = seen.people?.hr;
  const pb = seen.people?.hrB;
  if (seen.people) {
    if (!pa?.api.length) f.push('AC-4 company A\'s People list is empty (nothing to judge)');
    if (!pb?.api.length) f.push('AC-4 company B\'s People list is empty (nothing to judge)');
    const shared = (pb?.api ?? []).filter((p) => (pa?.api ?? []).some((q) => q.id === p.id)).length;
    if (shared) f.push(`AC-4 the two companies' People lists share ${shared} person(s): one company's list holds the other's people`);
    const crossScreen = (x?: People, y?: People) => (x?.screen ?? []).filter((n) => (y?.api ?? []).some((q) => q.name === n) && !(x?.api ?? []).some((q) => q.name === n)).length;
    if (crossScreen(pb, pa)) f.push('AC-4 company B\'s People page shows a name from company A\'s list');
    if (crossScreen(pa, pb)) f.push('AC-4 company A\'s People page shows a name from company B\'s list');
    for (const [k, p] of [['hr', pa], ['hrB', pb]] as const) if (p && !p.screen.length) f.push(`AC-4 ${k}: the People page shows no one`);
  }
  for (const [k, v] of [['hr-b opening a company A person', seen.opened?.hrBOnA], ['hr opening a company B person', seen.opened?.hrOnB]] as const) {
    if (!seen.opened) break;
    if (!v) { f.push(`AC-4 ${k}: not opened`); continue; }
    if (v.heading !== NOT_FOUND) f.push(`AC-4 ${k}: the page does not say "${NOT_FOUND}"`);
    if (!v.back) f.push(`AC-4 ${k}: no "${BACK}" link`);
    if (v.name && v.text.includes(v.name)) f.push(`AC-4 ${k}: the page shows the person's name`);
  }

  // ---------------------------------------------------------------- AC-5 company B's own answers (admin-b)
  if (writer && !seen.adminB) f.push('AC-5 admin-b\'s four reads were not made');
  if (seen.adminB) {
    const aMarks = markersOf(A, B);
    const parts: Array<[string, Answer | LinkSeen]> = [['details', seen.adminB.details], ['my company', seen.adminB.company], ['reply address', seen.adminB.reply], ['upload link', seen.adminB.link]];
    for (const [what, a] of parts) {
      if (a.status !== 200) f.push(`AC-5 admin-b ${what}: answered ${a.status}`);
      const t = 'body' in a ? text(a.body) : `${a.path} ${a.keys.join(' ')}`;
      const kinds = [['id', A.tenant], ['name', A.name], ['colour', A.colour?.light], ['colour', A.colour?.dark], ['logo id', logoIdOf(A.logo)]] as const;
      for (const [kind, v] of kinds) if (v && aMarks.includes(v) && t.includes(v)) f.push(`AC-5 admin-b ${what}: holds company A's ${kind}`);
      if (B.tenant && /ten_[0-9a-z]{26}/.test(t) && (t.match(/ten_[0-9a-z]{26}/g) ?? []).some((id) => id !== B.tenant)) f.push(`AC-5 admin-b ${what}: holds a company id that is not company B's`);
    }
    if (B.tenant && !seen.adminB.link.path.includes(`/${B.tenant}/`)) f.push('AC-5 admin-b upload link: its path does not hold company B\'s id');
  }
  const kept = text({ ...seen, notes: [] }) + seen.notes.join('\n');
  if (/x-amz-/i.test(kept)) f.push('AC-5 what the walk kept or printed holds an X-Amz- value');
  if (/https?:\/\/[^\s"]*\/waiting\//i.test(kept) || /[?&](Signature|Credential|Expires)=/i.test(kept)) f.push('AC-5 what the walk kept or printed holds the upload link\'s address');

  // ---------------------------------------------------------------- AC-6 paused
  if (writer && !seen.paused) f.push('AC-6 the paused company\'s reads were not made');
  if (seen.paused) {
    const p = seen.paused;
    if (p.candidates !== 403) f.push(`AC-6 paused GET /v1/candidates answered ${p.candidates}, not 403`);
    if (p.tiles !== 403) f.push(`AC-6 paused GET /v1/intelligence/tiles answered ${p.tiles}, not 403`);
    if (p.chats !== 403) f.push(`AC-6 paused GET /v1/chats answered ${p.chats}, not 403`);
    if (p.modules.status !== 200 || text(p.modules.body) !== text({ modules: [] })) f.push('AC-6 paused GET /v1/company/modules did not answer { "modules": [] }');
  }

  // ---------------------------------------------------------------- AC-7 writes
  const before = seen.first.adminB;
  const hadColour = !!colourOf(before);
  const hadLogo = !!logoOf(before);
  let colourWrites = 0;
  let logoSaves = 0;
  for (const c of seen.calls) {
    const m = c.method.toUpperCase();
    if (m === 'GET') continue;
    const what = `${m} ${c.api === 'storage' ? '(storage)' : c.path}`;
    if (m === 'DELETE') { f.push(`AC-7 ${c.who}: a DELETE was sent (${what})`); continue; }
    if (c.who === 'hr' || c.who === 'tf') { f.push(`AC-7 ${c.who}: a company A login sent a write (${what})`); continue; }
    if (c.who !== 'adminB') { f.push(`AC-7 ${c.who}: only admin-b may write (${what})`); continue; }
    if (!writer) { f.push(`AC-7 the 390 instance sent a write (${what})`); continue; }
    if (m === 'PATCH' && c.path === '/v1/admin/company/details') {
      colourWrites++;
      if (c.bodyKeys.some((x) => x !== 'version' && x !== 'colour')) f.push('AC-7 admin-b: the details write changes more than the colour');
      if (hadColour) f.push('AC-7 admin-b: company B\'s colour was replaced (it had one)');
    } else if (m === 'POST' && c.path === '/v1/admin/company/logo/upload-link') {
      // a link is a read of the waiting place (AC-5), not a change to the card
    } else if (m === 'PUT' && c.api === 'storage') {
      if (hadLogo) f.push('AC-7 admin-b: a logo was uploaded although company B had one');
    } else if (m === 'POST' && c.path === '/v1/admin/company/logo') {
      logoSaves++;
      if (hadLogo) f.push('AC-7 admin-b: company B\'s logo was replaced (it had one)');
    } else f.push(`AC-7 admin-b: a write the walk may not send (${what})`);
  }
  if (colourWrites > 2) f.push(`AC-7 admin-b: ${colourWrites} colour writes (one, and one more after a 409, at most)`);
  if (logoSaves > 2) f.push(`AC-7 admin-b: ${logoSaves} logo saves (one, and one more after a 409, at most)`);

  // ---------------------------------------------------------------- AC-10 phone
  if (seen.width === 'phone') {
    const got = seen.reach ?? [];
    for (const what of PHONE_ITEMS) {
      if (what.endsWith('logo') && !B.logo) continue; // judged with AC-3's note: B has no logo yet
      const r = got.find((x) => x.what === what);
      if (!r) { f.push(`AC-10 ${what}: not checked`); continue; }
      if (!r.visible) f.push(`AC-10 ${what}: not visible`);
      if (!r.inside) f.push(`AC-10 ${what}: cut off at the side`);
      if (r.underBar) f.push(`AC-10 ${what}: under the top bar`);
      if (r.covered) f.push(`AC-10 ${what}: covered or clipped`);
    }
  }

  // ---------------------------------------------------------------- AC-11 pictures
  if (seen.pictures) {
    for (const name of PICTURES[seen.width]) {
      const p = seen.pictures.find((x) => x.name === name);
      if (!p) f.push(`AC-11 picture ${name}: not taken`);
      else if (p.addresses.length) f.push(`AC-11 picture ${name}: a sign-in address (${p.addresses.join(', ')}) shows outside the masked parts, so it was not saved`);
      else if (!p.saved) f.push(`AC-11 picture ${name}: not saved`);
    }
  }
  return f;
}

/** Only the path of a signed link (AC-5): the address's host, query and signature are never kept. */
export function linkPath(url: unknown): string {
  try { return new URL(String(url)).pathname; } catch { return ''; }
}
