/** NH-463: look 2, the PDF as a reader sees it, and its words page by page. It fetches nothing. */
import { getDocumentProxy } from 'unpdf';
import { Refused, okPdfAddress } from '../shared/help-desk/files.mjs';

const no = (code) => { throw new Refused(code); };
const badLink = (a) => (a?.unsafeUrl ? !okPdfAddress(a.unsafeUrl) : false);

export async function lookAt(bytes) {
  let pdf;
  try { pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 }); } catch (e) { no(e?.name === 'PasswordException' ? 'PASSWORD' : 'BROKEN'); }
  if (await pdf.getJSActions()) no('RISKY');
  const files = await pdf.getAttachments();
  if (files && Object.keys(files).length) no('RISKY');
  const walk = (list) => { for (const x of list ?? []) { if (badLink(x)) no('RISKY'); walk(x.items); } };
  walk(await pdf.getOutline());
  for (let i = 1; i <= pdf.numPages; i += 1) {
    const page = await pdf.getPage(i);
    if (await page.getJSActions()) no('RISKY');
    for (const a of await page.getAnnotations()) if (a.actions || a.subtype === 'FileAttachment' || badLink(a)) no('RISKY');
    page.cleanup();
  }
  return pdf;
}

export async function pagesOf(pdf) {
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i += 1) {
    const page = await pdf.getPage(i);
    pages.push((await page.getTextContent()).items.map((x) => (x.str ?? '') + (x.hasEOL ? '\n' : '')).join(''));
    page.cleanup();
  }
  return pages;
}
