import type { DocumentType, MyDocument } from '../../core/start/my-documents.service';

/** NH-334 (D-334.2): the one rule for the line under Documents, on Today and on My onboarding. Words as ONB-19 made them. */
export const DOCUMENT_LINES = {
  both: 'Upload your ID and your bank letter.',
  id: 'Upload your ID.',
  bank: 'Upload your bank letter.',
};

/** The two required documents the pages ask for, in this order. */
export const ASKED: readonly DocumentType[] = ['NATIONAL_ID', 'BANK_CONFIRMATION'];

/** The required documents still to give: not uploaded, or sent back. */
export function missingRequired(documents: readonly MyDocument[]): Array<{ type: DocumentType; sentBack: boolean }> {
  const byType = new Map(documents.map((d) => [d.type, d]));
  return ASKED.flatMap((type) => {
    const d = byType.get(type);
    const state = d?.state ?? 'NOT_UPLOADED';
    if (!d || !d.required || (state !== 'NOT_UPLOADED' && state !== 'SENT_BACK')) return [];
    return [{ type, sentBack: state === 'SENT_BACK' }];
  });
}

/** The line for what is left, or null when nothing is. */
export function documentsLine(missing: ReadonlyArray<{ type: DocumentType }>): string | null {
  if (!missing.length) return null;
  if (missing.length > 1) return DOCUMENT_LINES.both;
  return missing[0]!.type === 'NATIONAL_ID' ? DOCUMENT_LINES.id : DOCUMENT_LINES.bank;
}
