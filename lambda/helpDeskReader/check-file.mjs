/** NH-463: the separate program that checks one file. It is sent the bytes, answers { looked } when both looks are clean, then { done }. */
import { MAX_WORDS, checkPdf, checkWord, cleanWords, countOf, typeOf, wordWords } from '../shared/help-desk/files.mjs';
import { lookAt, pagesOf } from './read-pdf.mjs';
import { readSheet } from './read-sheet.mjs';
import { drawAgain, kindOf } from './photo.mjs';

const say = (m) => new Promise((ok) => { process.send(m, ok); });
async function check(b, document) {
  const photo = document ? null : kindOf(b);
  if (photo) return { photo: drawAgain(b), type: photo };
  const type = typeOf(b);
  if (type === 'old') return { code: 'PASSWORD' };
  if (!type) return { code: 'NOT_PDF_OR_WORD' };
  if (type === 'pdf') {
    checkPdf(b);
    const pdf = await lookAt(b);
    await say({ looked: { type, pages: pdf.numPages } });
    if (!document) return { words: null };
    const pages = (await pagesOf(pdf)).map(cleanWords);
    const words = pages.join('\f');
    return { words: pages.filter((p) => countOf(p) < 20).length * 2 > pages.length || Buffer.byteLength(words) > MAX_WORDS ? null : words };
  }
  const list = checkWord(b);
  await say({ looked: { type } });
  if (!document) return { words: null };
  const words = cleanWords(wordWords(list));
  return { words: countOf(words) < 20 || Buffer.byteLength(words) > MAX_WORDS ? null : words };
}
process.once('message', async (m) => {
  let done;
  if (m.sheet) {
    const codes = ['NOT_A_SHEET', 'NO_COLUMN', 'NO_ROWS', 'TOO_BIG'];
    try { done = readSheet(Buffer.from(m.bytes), m.sheet); } catch (e) { done = codes.includes(e?.code) ? { code: e.code, ...(e.columns ? { columns: e.columns } : {}) } : { code: 'BROKEN' }; }
    await say({ done });
    process.exit(0);
  }
  try { done = await check(Buffer.from(m.bytes), m.document); } catch (e) { done = { code: ['PASSWORD', 'RISKY', 'BROKEN', 'TOO_LARGE'].includes(e?.code) ? e.code : 'BROKEN' }; }
  await say({ done });
  process.exit(0);
});
