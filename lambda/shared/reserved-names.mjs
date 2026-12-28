/**
 * NH-482: company names nobody may take for themselves: banks, and Naleko's own names. Imports only sender.mjs (no AWS package).
 * reservedIn(name) answers the reserved entries the name holds, [] for none. It compares how a name READS: letter case, accents,
 * invisible characters, punctuation, spaces between letters and look-alike Greek and Cyrillic letters make no difference.
 */
import { senderName } from './sender.mjs';

export const RESERVED_NAMES = [
  // Words
  'bank', 'banking', 'bankers', 'building society',
  // Banks known by a name without the separate word "bank"
  'absa', 'agribank', 'bancabc', 'capitec', 'cbz', 'citibank', 'ecobank', 'empowerbank', 'finbond', 'firstrand', 'fnb', 'getbucks', 'goldman sachs', 'gotyme',
  'hsbc', 'idbz', 'innbucks', 'investec', 'jpmorgan', 'metbank', 'natsave', 'nedbank', 'posb', 'postbank', 'rmb', 'sasfin', 'stanbic', 'standard chartered',
  'tymebank', 'ubank', 'wesbank', 'zanaco', 'zicb', 'zimbank',
  // Full names that hold one of the words: a company that already has the word may not take these
  'ab bank', 'access bank', 'afc commercial bank', 'african bank', 'african banking corporation', 'bank of china', 'bank of communications', 'bank of taiwan',
  'bank of zambia', 'bank zero', 'bidvest bank', 'central africa building society', 'china construction bank', 'deutsche bank', 'discovery bank', 'enl mutual bank',
  'fbc bank', 'fbc building society', 'first alliance bank', 'first capital bank', 'first national bank', 'gbs mutual bank', 'indo zambia bank',
  'infrastructure development bank', 'national building society', 'nmb bank', 'om bank', 'peoples own savings bank', 'rand merchant bank', 'reserve bank',
  'standard bank', 'state bank of india', 'steward bank', 'united bank for africa', 'zambia industrial commercial bank', 'zambia national commercial bank', 'zb bank',
  // Tax offices: South Africa, Zambia, Zimbabwe
  'sars', 'zra', 'zimra', 'south african revenue service', 'south african revenue services', 'zambia revenue authority', 'zimbabwe revenue authority',
  // Naleko's own
  'naleko', 'nalekopeople', 'obsydian',
];
const ENTRIES = new Map(RESERVED_NAMES.map((n) => [n.replace(/ /g, ''), n]));
const LONGEST = Math.max(...[...ENTRIES.keys()].map((k) => k.length));
// Look-alikes, each letter by how it looks in its own case: capitals before the text is made small, small letters as they are.
const FROM = 'ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ' + 'АВЕЅІЈКМНОРСТУҮХӀԚԜ' + 'αβγεηικνορτυχω' + 'авеѕіјкмнорстуүхһӏԁԛԝ';
const TO = 'ABEZHIKMNOPTYX' + 'ABESIJKMHOPCTYYXIQW' + 'abyenikvoptuxw' + 'abesijkmhopctyyxhldqw';
const LOOKS = new Map([...FROM].map((c, i) => [c, TO[i]]));

// \p{Default_Ignorable_Code_Point} also drops U+3164, U+FFA0, U+115F and U+1160: blank on screen but counted as letters.
const fold = (text) => [...text.normalize('NFKD').replace(/[\p{M}\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, '')].map((c) => LOOKS.get(c) ?? c).join('').toLowerCase();
const wordsOf = (text) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function reservedIn(name) {
  const raw = String(name ?? '').normalize('NFKC');
  const shown = senderName(raw);
  const split = (t) => t.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  const found = new Set();
  const forms = [raw, shown, split(raw), split(shown)];
  // A capital I looks like a small l ("NaIeko"); so do Greek capital Iota U+0399, Cyrillic capital I U+0406 and Cyrillic palochka U+04C0.
  for (const text of [...forms, ...forms.map((t) => t.replace(/[I\u0399\u0406\u04c0]/g, 'l'))]) {
    const words = wordsOf(text);
    for (let i = 0; i < words.length; i++) {
      for (let j = i, run = ''; j < words.length && (run += words[j]).length <= LONGEST; j++) if (ENTRIES.has(run)) found.add(ENTRIES.get(run));
    }
  }
  return [...found].sort();
}
