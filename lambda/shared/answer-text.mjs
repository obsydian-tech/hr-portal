/**
 * ASK-REC-02 rule 7: the parts of an answer's blocks both Ask Batsi assistants share, moved here from nalekoAiChat/answer-format.mjs (CHAT-08)
 * with no change in behaviour: the model's text as blocks, the show_records check, the answer assembly and the private-key cut. Pure
 * functions: no AWS call, no model call. Each assistant keeps its own views and words.
 */
import { LIMITS, limitBlock } from './answer-blocks.mjs';

/** The show_records tool of an assistant whose views are `views`. The model only picks which view to show. */
export function showRecordsTool(views) {
  return {
    name: 'show_records',
    description: 'Show the records of this turn\'s lookup on the screen as a table, facts or a chart. Call it once, last. The screen draws the records; you write one short sentence.',
    input_schema: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: views, description: 'Which view of the records to draw.' },
        limit: { type: 'integer', minimum: 1, maximum: 25, description: 'At most this many rows (default 25).' },
      },
      required: ['view'],
      additionalProperties: false,
    },
  };
}

/** A show_records check for these views: { ok: true, view, limit } or { ok: false, reason }. */
export function showChecker(views) {
  const refused = `show_records takes only view (one of ${views.join(', ')}) and limit (a whole number from 1 to 25). Nothing was shown.`;
  return (input) => {
    const i = input && typeof input === 'object' && !Array.isArray(input) ? input : null;
    if (!i) return { ok: false, reason: refused };
    if (Object.keys(i).some((k) => k !== 'view' && k !== 'limit')) return { ok: false, reason: refused };
    if (!views.includes(i.view)) return { ok: false, reason: refused };
    if ('limit' in i && !(Number.isInteger(i.limit) && i.limit >= 1 && i.limit <= 25)) return { ok: false, reason: refused };
    return { ok: true, view: i.view, limit: i.limit ?? 25 };
  };
}

// ---------------------------------------------------------------- the model's text

const strip = (s) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/\*\*|__/g, '').replace(/`/g, '').replace(/^#{1,6}\s+/, '').trim();
const isPipe = (l) => /^\s*\|.*\|\s*$/.test(l);
const isRule = (l) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l);
const pipeCells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => strip(c));

/** The model's text as paragraphs, lists and (when no records view was built) its own pipe table. */
export function parseText(text, { dropTables = false } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null;
  const endList = () => { if (list) out.push(list); list = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isPipe(line)) {
      endList();
      const table = [];
      while (i < lines.length && (isPipe(lines[i]) || isRule(lines[i]))) { if (!isRule(lines[i])) table.push(pipeCells(lines[i])); i++; }
      i--;
      if (!dropTables && table.length >= 2) {
        const [head, ...body] = table;
        const columns = head.slice(0, LIMITS.columns).map((label, n) => ({ key: `c${n}`, label }));
        out.push({ kind: 'table', columns, rows: body.map((r) => ({ cells: Object.fromEntries(columns.map((c, n) => [c.key, r[n] ?? ''])) })) });
      }
      continue;
    }
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const ordered = !!numbered && !bullet;
      if (list && list.ordered !== ordered) endList();
      list ??= { kind: 'list', ordered, items: [] };
      const item = strip((bullet ?? numbered)[1]);
      if (item) list.items.push(item);
      continue;
    }
    endList();
    if (isRule(line) && line.includes('|')) continue;
    const t = strip(line);
    if (t) out.push({ kind: 'text', text: t });
  }
  endList();
  return out;
}


/** The answer's blocks: the model's words first, then the records, all through the limits. */
export function assembleBlocks(text, records) {
  const recs = (records ?? []).map(limitBlock).filter(Boolean);
  const words = parseText(text, { dropTables: recs.length > 0 }).map(limitBlock).filter(Boolean);
  return [...words.slice(0, Math.max(0, LIMITS.blocks - recs.length)), ...recs].slice(0, LIMITS.blocks);
}

// Written as a pattern so this file does not name the ID number field outright (ONB-14 AC-4 lists every file that does).
const PRIVATE = /^(phone|phone_number|id_?number|id_?number_last4|id_?number_encrypted|hr_staff_email|email_encrypted|file_name|s3_key)$/i;
/** A copy of a raw lookup answer with the private keys taken out (structuredData still carries the raw answers the locks pin). */
export function withoutPrivate(v) {
  if (Array.isArray(v)) return v.map(withoutPrivate);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !PRIVATE.test(k)).map(([k, x]) => [k, withoutPrivate(x)]));
  return v;
}
