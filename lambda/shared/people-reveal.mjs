/**
 * NH-370 / NH-372: the answer of a Show, for both routes that show a Hidden value (HR on a person's record, an employee on their own).
 * The caller has already recorded the Show and passes `open`, which decrypts one stored value. Nothing here reads or writes the table.
 */

const FAILED = { error: 'Something went wrong' };
const cents = (digits) => { const t = digits.replace(/^0+(?=\d)/, '').padStart(3, '0'); return `${t.slice(0, -2)}.${t.slice(-2)}`; };

/**
 * held: the stored ciphertext of the field; heldAlt: the optional annual ciphertext of a salary line; line: { period, currency, from } of a salary.
 * Returns { status, body }. A value that cannot be read gives 500 and no digits; a decrypt that throws is the caller's to catch.
 */
export async function shapeReveal({ field, held, heldAlt, line = {}, open, log = () => {} }) {
  const plain = await open(held);
  if (field === 'bank_account') {
    let b = {};
    try { b = JSON.parse(plain); } catch { throw new Error('bank value unreadable'); }
    return { status: 200, body: { field, bank: b.bank || null, branch: b.branch || null, type: b.type || null, account_number: b.account_number || null } };
  }
  if (field === 'salary') {
    if (!/^\d{1,15}$/.test(plain)) { log('PAY_VALUE_BAD'); return { status: 500, body: FAILED }; }
    if (line.period !== 'month' && line.period !== 'annum') log('PAY_PERIOD_UNKNOWN', { period: line.period });
    const amounts = [{ period: line.period, value: cents(plain) }];
    if (typeof heldAlt === 'string' && heldAlt !== '') {
      const alt = await open(heldAlt);
      if (!/^\d{1,15}$/.test(alt)) { log('PAY_VALUE_BAD'); return { status: 500, body: FAILED }; }
      amounts.push({ period: 'annum', value: cents(alt) });
    }
    return { status: 200, body: { field, currency: line.currency ?? null, effective_from: line.from, amounts } };
  }
  return { status: 200, body: { field, value: plain } };
}
