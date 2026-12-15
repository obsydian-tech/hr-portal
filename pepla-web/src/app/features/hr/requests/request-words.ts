/** NH-373 (D-373B.6): the words for each kind of change request. The emails keep their own copy in lambda/shared/person-requests.mjs. */
export const DETAIL: Record<string, string> = { bank_account: 'bank account', legal_name: 'legal name', id_number: 'ID number', tax_number: 'tax number', date_of_birth: 'date of birth' };
export const detailOf = (type: string) => DETAIL[type] ?? 'details';
