import { API_ONLY, A_KEYS, B_KEYS, NOT_FOUND, BACK, SEP, PICTURES, type Answer, type Call, type Frame, type Key, type Listed, type PersonView, type Picture, type Reach, type Who } from './judge';
import type { Io } from './walk';

/**
 * NH-398 · the model world for the no-backend run (D-398.1): two companies, the paused one, and every route the walk sends, answered the
 * way develop's handlers answer them. A planted leak (Leak) makes one part of it wrong, as a real leak would; the judge must name it.
 * The io records every call itself, so AC-7 judges what was really sent, not what the walk says it sent.
 */

export type Leak =
  // AC-1
  | 'bTitleNamesA' | 'bTitleWrongName' | 'aFrameNamesB' | 'noCompanyInTitle' | 'sameName' | 'bFrameNoName'
  // AC-2
  | 'bFrameColourOfA' | 'bFrameWrongShade' | 'aFrameColourOfB' | 'aBarOfB' | 'sameColour' | 'bFrameNoColour' | 'aStyledWithoutColour'
  // AC-3
  | 'bFrameLogoOfA' | 'aFrameLogoOfB' | 'bFrameNoLogo' | 'bLogoAddressOfA'
  // AC-4
  | 'bListHoldsA' | 'aListHoldsB' | 'bScreenShowsA' | 'bOpensA' | 'aOpensB' | 'noBackLink' | 'otherNotFoundWords'
  // AC-5
  | 'linkPathOfA' | 'linkPathNoCompany' | 'detailsColourOfA' | 'replyNameOfA' | 'companyIdOfA'
  // AC-6
  | 'pausedCandidates' | 'pausedTiles' | 'pausedChats' | 'pausedModules'
  // AC-9 step 1 (child lock nh-398.1: manager-b's "my company", read through the API)
  | 'managerBInA' | 'managerBNamesA' | 'managerBFails' | 'managerBNoAnswer' | 'managerBTokenOfA' | 'managerBLogoElsewhere'
  // AC-10
  | 'backUnderBar' | 'headingHidden' | 'logoClipped'
  // AC-11
  | 'addressInPicture';

export type Company = { tenant: string; name: string; colour: string | null; logoId: string | null; people: Listed[]; version: number };
export type ModelWorld = { A: Company; B: Company; paused: { tenant: string }; leaks: Set<Leak>; logoBase: string; uploads: Map<string, string>; colourConflicts: number; logoConflicts: number; bReadFails: boolean };

/** The server's own shade maths is not copied: a colour's header shade in the model is the hex itself (light) and a fixed other (dark). */
const shades = (hex: string) => ({ use: 'everywhere', light: { header: hex, header_text: 'FFFFFF', bold: hex, hovered: hex, pressed: hex }, dark: { header: `${hex.slice(0, 4)}99`, header_text: '000000', bold: hex, hovered: hex, pressed: hex } });

export function makeWorld(opts: { aName?: string; bName?: string; aColour?: string | null; bColour?: string | null; bLogo?: boolean; aLogo?: boolean; leaks?: Leak[]; colourConflicts?: number; logoConflicts?: number; bReadFails?: boolean } = {}): ModelWorld {
  const A: Company = {
    tenant: 'ten_01jaaaaaaaaaaaaaaaaaaaaaaa', name: opts.aName ?? 'Sunbird Bakery', colour: opts.aColour ?? null, logoId: opts.aLogo ? 'a'.repeat(32) : null, version: 3,
    people: [{ id: 'p-a-1', name: 'Thandi Mokoena' }, { id: 'p-a-2', name: 'Agent Walk-Test' }, { id: 'p-a-3', name: 'Pieter van Wyk' }],
  };
  const B: Company = {
    tenant: 'ten_b2e2ec0mpanyb00000000000da', name: opts.bName ?? 'Mokoena Logistics', colour: opts.bColour ?? null, logoId: opts.bLogo ? 'b'.repeat(32) : null, version: 1,
    people: [{ id: 'p-b-1', name: 'Lerato Dube' }, { id: 'p-b-2', name: 'Other Walk-Test' }],
  };
  return { A, B, paused: { tenant: 'ten_d4p4usedc0mpanyd00000000ab' }, leaks: new Set(opts.leaks ?? []), logoBase: 'https://logos.model.invalid', uploads: new Map(), colourConflicts: opts.colourConflicts ?? 0, logoConflicts: opts.logoConflicts ?? 0, bReadFails: opts.bReadFails ?? false };
}

const companyAnswer = (w: ModelWorld, c: Company): Answer => ({
  status: 200,
  body: {
    name: c.name, paused: false,
    ...(c.colour ? { colour: (({ use, light, dark }) => ({ use, light, dark }))(shades(c.colour)) } : {}),
    ...(c.logoId ? { logo: { header: `${w.logoBase}/logos/${c.tenant}/${c.logoId}/header.png`, large: `${w.logoBase}/logos/${c.tenant}/${c.logoId}/large.png` } } : {}),
  },
});

export class ModelIo implements Io {
  readonly calls: Call[] = [];
  readonly printed: string[] = [];
  private at: { who: Key; page: 'people' | 'person' } | null = null;
  constructor(readonly world: ModelWorld, readonly width: 'desktop' | 'phone' = 'desktop') {}

  private has(l: Leak) { return this.world.leaks.has(l); }
  private companyOf(who: Who): Company {
    if (who === 'managerB' && this.has('managerBInA')) return this.world.A;
    return who === 'paused' ? { ...this.world.A, tenant: this.world.paused.tenant } : A_KEYS.includes(who as Key) ? this.world.A : this.world.B;
  }
  private other(c: Company): Company { return c === this.world.A ? this.world.B : this.world.A; }
  private record(who: Who, method: string, api: Call['api'], path: string, body?: Record<string, unknown>) {
    this.calls.push({ who, method, api, path, bodyKeys: Object.keys(body ?? {}).sort() });
  }

  private frameOf(who: Key, c: Company): Frame {
    const w = this.world;
    const isB = c === w.B;
    const o = this.other(c);
    let name = c.name;
    let title = `Today${SEP}${name}`;
    if (isB && this.has('bTitleNamesA')) title = `Today${SEP}${o.name}`;
    if (isB && this.has('bTitleWrongName')) title = `Today${SEP}Someone Else Ltd`;
    if (this.has('noCompanyInTitle')) title = 'Today';
    let text = `${name} home ${name} Today People`;
    if (!isB && this.has('aFrameNamesB')) text += ` ${o.name}`;
    if (isB && this.has('bFrameNoName')) text = 'Today People';
    const own = companyAnswer(w, c).body;
    let bar: string | null = own.colour ? own.colour.light.header : 'FFFFFF';
    let styled = !!own.colour;
    if (isB && this.has('bFrameColourOfA') && o.colour) { bar = shades(o.colour).light.header; styled = true; }
    if (!isB && this.has('aFrameColourOfB') && o.colour) { bar = shades(o.colour).light.header; styled = true; }
    if (isB && this.has('bFrameNoColour')) { bar = 'FFFFFF'; styled = false; }
    if (isB && this.has('bFrameWrongShade')) { bar = 'ABCDEF'; styled = true; }
    if (!isB && this.has('aBarOfB') && o.colour) bar = shades(o.colour).light.header; // painted, with no company style
    if (!isB && this.has('aStyledWithoutColour')) styled = true;
    let logos: string[] = own.logo ? [own.logo.header] : [];
    const otherLogo = o.logoId ? `${w.logoBase}/logos/${o.tenant}/${o.logoId}/header.png` : null;
    if (isB && this.has('bFrameLogoOfA') && otherLogo) logos = [otherLogo];
    if (!isB && this.has('aFrameLogoOfB') && otherLogo) logos = [otherLogo];
    if (isB && this.has('bFrameNoLogo')) logos = [];
    void who;
    return { title, text, logos, bar, styled, scheme: 'light' };
  }

  async enter(who: Who) {
    const c = this.companyOf(who);
    const answer = who === 'paused' ? { status: 200, body: { name: 'Company D (paused)', paused: true } } : companyAnswer(this.world, c);
    if (c === this.world.B && this.has('bLogoAddressOfA') && answer.body.logo) answer.body.logo.header = answer.body.logo.header.replace(c.tenant, this.world.A.tenant);
    if (this.has('sameName') && c === this.world.B) answer.body.name = this.world.A.name;
    if (this.has('sameColour') && this.world.A.colour && c === this.world.B) answer.body.colour = companyAnswer(this.world, this.world.A).body.colour;
    if (who !== 'paused') this.at = null;
    const failed = who === 'adminB' && this.world.bReadFails;
    // Child lock nh-398.1: as on dev, the app signs manager-b out (company B has no Recruitment), so it has no frame.
    const frame = who === 'paused' || API_ONLY.includes(who as Key) ? null : this.frameOf(who as Key, c);
    if (who === 'managerB' && this.has('managerBTokenOfA')) return { tenant: this.world.A.tenant, answer, frame };
    if (who === 'managerB' && this.has('managerBLogoElsewhere')) answer.body.logo = { header: `${this.world.logoBase}/logos/ten_01cccccccccccccccccccccccc/${'c'.repeat(32)}/header.png` };
    if (who === 'managerB' && this.has('managerBNamesA')) answer.body.name = this.world.A.name;
    if (who === 'managerB' && this.has('managerBFails')) return { tenant: c.tenant, answer: { status: 500, body: { error: 'Server error' } }, frame };
    if (who === 'managerB' && this.has('managerBNoAnswer')) return { tenant: c.tenant, answer: { status: 0, body: null }, frame };
    if (frame && c === this.world.B && this.has('bLogoAddressOfA')) frame.logos = frame.logos.map((l) => l.replace(c.tenant, this.world.A.tenant));
    if (frame && this.has('sameName') && c === this.world.B) { frame.title = `Today${SEP}${this.world.A.name}`; frame.text = `${this.world.A.name} home`; }
    if (frame && this.has('sameColour') && this.world.A.colour && c === this.world.B) { frame.bar = shades(this.world.A.colour).light.header; frame.styled = true; }
    return { tenant: c.tenant, answer: failed ? { status: 500, body: { error: 'Server error' } } : answer, frame };
  }

  async send(who: Who, api: Exclude<Call['api'], 'storage'>, method: string, path: string, body?: Record<string, unknown>): Promise<Answer> {
    this.record(who, method, api, path, body);
    const w = this.world;
    const c = this.companyOf(who);
    const admin = who === 'adminB' || who === 'tf';
    const route = `${api} ${method} ${path}`;
    if (who === 'paused') {
      if (route === 'talentFlow GET /v1/candidates') return { status: this.has('pausedCandidates') ? 200 : 403, body: this.has('pausedCandidates') ? { candidates: [] } : { error: 'Company paused' } };
      if (route === 'talentFlow GET /v1/intelligence/tiles') return { status: this.has('pausedTiles') ? 200 : 403, body: {} };
      if (route === 'agent GET /v1/chats') return { status: this.has('pausedChats') ? 200 : 403, body: {} };
      if (route === 'employees GET /v1/company/modules') return { status: 200, body: { modules: this.has('pausedModules') ? ['onboarding'] : [] } };
      return { status: 404, body: { error: 'Not found' } };
    }
    switch (route) {
      case 'employees GET /v1/company': {
        if (who === 'adminB' && w.bReadFails) return { status: 500, body: { error: 'Server error' } };
        const a = companyAnswer(w, c);
        if (this.has('companyIdOfA') && a.body.logo) a.body.logo.header = a.body.logo.header.replace(c.tenant, w.A.tenant);
        return a;
      }
      case 'employees GET /v1/admin/company/details': {
        if (!admin) return { status: 403, body: { error: 'Forbidden' } };
        const colour = this.has('detailsColourOfA') && w.A.colour ? w.A.colour : c.colour;
        return { status: 200, body: { details: { name: c.name, country: 'ZA', registration_number: null, address: null, size: null }, version: c.version, ...(colour ? { colour: { hex: colour, ...shades(colour) } } : {}), history: [] } };
      }
      case 'employees PATCH /v1/admin/company/details': {
        if (!admin) return { status: 403, body: { error: 'Forbidden' } };
        if (w.colourConflicts > 0) { w.colourConflicts--; c.version++; return { status: 409, body: { error: 'CHANGED' } }; } // someone saved first
        if (body?.['version'] !== c.version) return { status: 409, body: { error: 'CHANGED' } };
        c.version++;
        if ('colour' in (body ?? {})) c.colour = (body?.['colour'] as string | null) ?? null;
        return { status: 200, body: { version: c.version } };
      }
      case 'employees GET /v1/admin/company/reply-address': {
        if (!admin) return { status: 403, body: { error: 'Forbidden' } };
        return { status: 200, body: this.has('replyNameOfA') ? { confirmed: { address: 'hr@example.invalid', at: '2026-12-20T08:00:00Z', company: w.A.name }, waiting: null } : { confirmed: null, waiting: null } };
      }
      case 'employees POST /v1/admin/company/logo/upload-link': {
        if (!admin) return { status: 403, body: { error: 'Forbidden' } };
        const id = `0000aaaa-bbbb-4ccc-8ddd-${String(w.uploads.size + 1).padStart(12, '0')}`;
        const tenant = this.has('linkPathOfA') ? w.A.tenant : this.has('linkPathNoCompany') ? 'shared' : c.tenant;
        w.uploads.set(id, tenant);
        return { status: 200, body: { url: `https://waiting.model.invalid/waiting/${tenant}/${id}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=MODELKEY&X-Amz-Signature=deadbeef`, uploadId: id, expiresIn: 900, headers: { 'Content-Type': 'image/png' } } };
      }
      case 'employees POST /v1/admin/company/logo': {
        if (!admin) return { status: 403, body: { error: 'Forbidden' } };
        const id = String(body?.['uploadId'] ?? '');
        if (!w.uploads.has(`put:${id}`)) return { status: 404, body: { error: 'Not found' } };
        if (w.logoConflicts > 0) { w.logoConflicts--; return { status: 409, body: { error: 'CHANGED', logo: null } }; }
        c.logoId = 'c'.repeat(32);
        return { status: 200, body: { logo: companyAnswer(w, c).body.logo } };
      }
      default:
        return { status: 404, body: { error: 'Not found' } };
    }
  }

  async upload(who: Who, link: { url: string; headers: Record<string, string> }, bytes: Uint8Array): Promise<number> {
    this.calls.push({ who, method: 'PUT', api: 'storage', path: '(signed link)', bodyKeys: [] });
    const id = /\/waiting\/[^/]+\/([^/?]+)/.exec(link.url)?.[1] ?? '';
    if (!this.world.uploads.has(id) || !bytes.length) return 403;
    this.world.uploads.set(`put:${id}`, 'done');
    return 200;
  }

  async list(who: Key): Promise<Listed[]> {
    this.calls.push({ who, method: 'GET', api: 'employees', path: '/v1/people', bodyKeys: [] });
    const c = this.companyOf(who);
    const out = [...c.people];
    if (c === this.world.B && this.has('bListHoldsA')) out.push(this.world.A.people[1]!);
    if (c === this.world.A && this.has('aListHoldsB')) out.push(this.world.B.people[0]!);
    return out;
  }

  async people(who: Key): Promise<string[]> {
    this.at = { who, page: 'people' };
    const c = this.companyOf(who);
    const out = (await this.list(who)).map((p) => p.name);
    this.calls.pop(); // the screen's own read is the app's, not the walk's
    if (c === this.world.B && this.has('bScreenShowsA')) out.push(this.world.A.people[0]!.name);
    return out;
  }

  async person(who: Key, id: string): Promise<PersonView> {
    this.at = { who, page: 'person' };
    const c = this.companyOf(who);
    const target = [...this.world.A.people, ...this.world.B.people].find((p) => p.id === id);
    const theirs = !c.people.some((p) => p.id === id);
    const leak = theirs && ((c === this.world.B && this.has('bOpensA')) || (c === this.world.A && this.has('aOpensB')));
    if (leak || (target && !theirs)) return { heading: target?.name ?? '', back: false, text: `${target?.name} Overview Personal` };
    if (this.has('otherNotFoundWords')) return { heading: 'We could not find that page', back: true, text: `People We could not find that page ${BACK}` };
    return { heading: NOT_FOUND, back: !this.has('noBackLink'), text: `People ${NOT_FOUND} ${this.has('noBackLink') ? '' : BACK}` };
  }

  async reach(prefix: string, items: string[]): Promise<Reach[]> {
    return items.map((what) => ({
      what: `${prefix}: ${what}`, visible: !(this.has('headingHidden') && what === 'heading'), inside: !(this.has('logoClipped') && what === 'logo'),
      underBar: this.has('backUnderBar') && what === BACK, covered: false,
    }));
  }

  async picture(name: string): Promise<Picture> {
    const leak = this.has('addressInPicture') && name === PICTURES[this.width][0];
    return { name, saved: !leak, addresses: leak ? ['hr'] : [] };
  }

  async wait(): Promise<void> {}
  log(line: string): void { this.printed.push(line); }
}

export const B_LOGIN_KEYS = B_KEYS;
