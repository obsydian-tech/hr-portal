/** NH-464: how the words of a sheet are tidied, and when two questions are the same one. Used by the reader and by HR's calls. */
export const tidyLong = (s) => s.replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f-\x9f]/g, ' ').trim();
export const tidyLine = (s) => tidyLong(s).replace(/\s+/g, ' ');
export const tidyRow = (r) => ({ row: r.row, question: tidyLine(r.question), answer: tidyLong(r.answer), topic: tidyLine(r.topic) });
/** The same words: capitals, the number of spaces and the two ways of storing an accent do not count. */
export const sameWords = (s) => tidyLine(s).normalize('NFC').toLowerCase().normalize('NFC');
