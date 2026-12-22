/**
 * NH-435 (N-4): a stored value of a person is tied to that person. A value made after NH-435 is encrypted with the company and the person as its
 * encryption context, so it opens only for them, on every route, also after approval has copied it to the record. A value made before (and a
 * value an HR edit or the OCR mirror wrote) has no context: when KMS says the context does not fit, the value is tried once without one.
 */
export const contextOf = (tenantId, personId) => ({ tenant_id: tenantId, person_id: personId });

/**
 * decrypt: sends one Decrypt (the handler's own KMS client). bound: false for a value the routes have always opened without a context.
 * Returns the plain text. Any KMS error other than InvalidCiphertextException is thrown as it is, with no second try.
 */
export async function openValue({ decrypt, keyId, ciphertext, tenantId, personId, field, bound, log = () => {} }) {
  const blob = Buffer.from(ciphertext, 'base64');
  const run = async (EncryptionContext) => {
    const out = await decrypt({ KeyId: keyId, CiphertextBlob: blob, ...(EncryptionContext ? { EncryptionContext } : {}) });
    return Buffer.from(out.Plaintext).toString('utf8');
  };
  if (!bound) return run(null);
  try {
    return await run(contextOf(tenantId, personId));
  } catch (e) {
    if (e?.name !== 'InvalidCiphertextException') throw e;
  }
  const plain = await run(null);
  log('VALUE_OPENED_WITHOUT_CONTEXT', { tenant_id: tenantId, person_id: personId, field });
  return plain;
}
