/**
 * NH-374 (ER-10): the keyed hash of a bank account number, and the key. bank_hash = "v1:" + hex(HMAC-SHA256(key, "v1|" + company + "|" + digits)).
 * The company is inside the hashed text, so one number in two companies gives two hashes. Node crypto only (no SDK here: the caller passes the reader).
 * Never a number, a hash or the key in a log line.
 */
import { createHmac } from 'node:crypto';

const KEEP_MS = 15 * 60 * 1000;
let kept = null;

/** The account number with every non-digit removed, leading zeros kept; null when it is not 6 to 16 digits. */
export function bankDigits(raw) {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length >= 6 && d.length <= 16 ? d : null;
}

export function bankHash(key, tenantId, digits) {
  return `v1:${createHmac('sha256', key).update(`v1|${tenantId}|${digits}`).digest('hex')}`;
}

const missing = (reason) => {
  console.warn(JSON.stringify({ level: 'WARN', message: 'BANK_HASH_KEY_MISSING', reason }));
  return { key: null, reason };
};

/** The key from the secret named in BANK_HASH_SECRET_ID. `read(secretId)` answers the secret's string or throws. Only a good key is kept (15 minutes). */
export async function bankKey(read, now = Date.now(), secretId) {
  if (kept && now - kept.at < KEEP_MS) return { key: kept.key };
  const id = secretId ?? process.env.BANK_HASH_SECRET_ID;
  if (!id) return missing('NO_SETTING');
  let value;
  try { value = await read(id); } catch (e) {
    return missing(e?.name === 'ResourceNotFoundException' ? 'NOT_FOUND' : e?.name === 'AccessDeniedException' ? 'DENIED' : 'FAILED');
  }
  if (typeof value !== 'string' || value === '') return missing('NO_VALUE');
  const text = value.trim();
  const key = /^[A-Za-z0-9+/]+={0,2}$/.test(text) ? Buffer.from(text, 'base64') : null;
  if (!key || key.length < 32) return missing('BAD_VALUE');
  kept = { key, at: now };
  return { key };
}

/** The hash of a typed or stored account number for one company, or null (no key, or not a number of 6 to 16 digits). */
export async function hashFor(read, tenantId, raw) {
  const digits = bankDigits(raw);
  if (!digits) return null;
  const { key } = await bankKey(read);
  return key ? bankHash(key, tenantId, digits) : null;
}
