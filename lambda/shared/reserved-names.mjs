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
// Entries that ordinary words can hold by chance ("Absalom", "Budgetbucks", "Riverbank"). Any entry under six letters counts as one too.
const BY_CHANCE = new Set(['bank', 'banking', 'bankers', 'building society', 'ab bank', 'om bank', 'getbucks', 'sasfin']);
const WORDS = new Set(['bank', 'banking', 'bankers', 'building society']);
// What may be run together with a by-chance entry: "fnbonline", "ABSAGROUP", "myfnbzambia".
const AROUND = ('access account accounts admin africa agent agents alert alerts app apps bank banking bankers botswana bulawayo business capetown capital card cards care careers cash ' +
  'client clients co commercial company connect corporate credit customer customers debit department dept digital direct division durban efiling enquiries filing finance financial ' +
  'forex fund funds global gov government group harare head help helpdesk hr holdings home hq info insurance international invest investment investments jobs johannesburg joburg ' +
  'lesotho life limited loan loans login ltd lusaka malawi mobile money mozambique my namibia national new office official online pay payment payments payroll pension ' +
  'people personal plc portal premier pretoria private pty recruitment refund refunds returns rewards rsa sa savings secure security service services site smart south ' +
  'southern staff support swaziland eswatini tax taxes team the trust update verification verify wallet wealth web za zam zambia zim zimbabwe zm zw').split(' ');
// Look-alikes, each letter by how it looks in its own case: capitals before the text is made small, small letters as they are.
const FROM = 'ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ' + 'АВЕЅІЈКМНОРСТУҮХӀԚԜ' + 'αβγεηικνορτυχω' + 'авеѕіјкмнорстуүхһӏԁԛԝ';
const TO = 'ABEZHIKMNOPTYX' + 'ABESIJKMHOPCTYYXIQW' + 'abyenikvoptuxw' + 'abesijkmhopctyyxhldqw';
const LOOKS = new Map([...FROM].map((c, i) => [c, TO[i]]));

// \p{Default_Ignorable_Code_Point} also drops U+3164, U+FFA0, U+115F and U+1160: blank on screen but counted as letters.
// A capital I and a small l look the same, so both are read as i, in the entries too.
const fold = (text) => [...text.normalize('NFKD').replace(/[\p{M}\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, '')].map((c) => LOOKS.get(c) ?? c).join('').toLowerCase().replace(/l/g, 'i');
// A digit, or a character that is not one of our letters, ends a word.
const wordsOf = (text) => fold(text).match(/\p{Script=Latin}+|\p{N}+/gu) ?? [];
const ENTRIES = new Map(RESERVED_NAMES.map((n) => [fold(n.replace(/ /g, '')), n]));
const LONGEST = Math.max(...[...ENTRIES.keys()].map((k) => k.length));
const ANYWHERE = [...ENTRIES].filter(([k, n]) => k.length >= 6 && !BY_CHANCE.has(n));
const NEAR = [...ENTRIES].filter(([, n]) => !WORDS.has(n));
const PARTS = AROUND.map(fold);

/** The places in the word that can be reached from its start (or, with end, its end) in whole AROUND words. */
function reach(word, end) {
  const ok = new Set([end ? word.length : 0]);
  for (const at of ok) for (const p of PARTS) {
    if (end ? word.endsWith(p, at) && at >= p.length : word.startsWith(p, at)) ok.add(end ? at - p.length : at + p.length);
  }
  return ok;
}
function insideOf(word) {
  const hits = [];
  // "Capitech" and "Investech" are not Capitec and Investec: c and h are one sound there.
  for (const [k, n] of ANYWHERE) for (let i = word.indexOf(k); i >= 0; i = word.indexOf(k, i + 1)) if (!(k.endsWith('c') && word[i + k.length] === 'h')) hits.push([i, i + k.length, n]);
  let before, after;
  for (const [k, n] of NEAR) for (let i = word.indexOf(k); i >= 0; i = word.indexOf(k, i + 1)) {
    before ??= reach(word, false); after ??= reach(word, true);
    if (before.has(i) && after.has(i + k.length)) hits.push([i, i + k.length, n]);
  }
  // A name inside a longer listed name is not a second one ("African Bank" in "AfricanBankingCorporation").
  return hits.filter(([a, b]) => !hits.some(([c, d]) => c <= a && d >= b && d - c > b - a)).map(([, , n]) => n);
}

export function reservedIn(name) {
  const raw = String(name ?? '').normalize('NFKC');
  const shown = senderName(raw);
  // "NalekoPeople" and "ABSAGroup" are two words each.
  const split = (t) => t.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  const caps = (t) => split(t).replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2');
  const found = new Set();
  for (const text of new Set([raw, shown, split(raw), split(shown), caps(raw), caps(shown)])) {
    const words = wordsOf(text);
    for (let i = 0; i < words.length; i++) {
      for (const n of insideOf(words[i])) found.add(n);
      for (let j = i, run = ''; j < words.length && (run += words[j]).length <= LONGEST; j++) if (ENTRIES.has(run)) found.add(ENTRIES.get(run));
    }
  }
  return [...found].sort();
}
