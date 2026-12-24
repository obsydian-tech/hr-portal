// NH-435: copied from ../../nh-373/fake-aws (code added only, each piece marked "NH-435": a ciphertext made with an EncryptionContext reads
// kms:<key>@<context>|<plain> and opens only with that same context; one made without reads kms:<key>|<plain> and opens only with none, as
// KMS does (InvalidCiphertextException). Decrypt records the context it was given.)
// NH-373: copied from ../../nh-372/fake-aws (code added only, marked "NH-373": Encrypt records its KeyId and the plain text it was
// given (test data only), and with world.kmsKey set makes a ciphertext under the key it was asked for, kms:<key>|<plain>, so the
// stand-in Decrypt opens it only with that key; world.kmsEncryptFail makes every Encrypt throw).
// KMS whose ciphertext is base64 of "kms:" + the plain text, so Decrypt undoes Encrypt. Every call is recorded.
// NH-370 (code added only): Decrypt records the KeyId it was given. With world.kmsKey set, a ciphertext made for another key, and a Decrypt
// with no KeyId, fail as KMS does for a symmetric key whose ciphertext is not under the key asked for; world.kmsFail makes every Decrypt throw.
import { calls, world } from './world.mjs';
/** NH-435: "@" + the context as sorted JSON, or nothing. */
export const ctxText = (c) => (c && Object.keys(c).length ? `@${JSON.stringify(Object.fromEntries(Object.entries(c).sort(([a], [b]) => (a < b ? -1 : 1))))}` : '');
export class DecryptCommand { constructor(input) { this.input = input; } }
export class EncryptCommand { constructor(input) { this.input = input; } }
export class KMSClient {
  async send(cmd) {
    if (cmd instanceof EncryptCommand) {
      const plain = Buffer.from(cmd.input.Plaintext).toString('utf8');
      // NH-373 (code added only).
      calls.push({ service: 'kms', op: 'Encrypt', keyId: cmd.input.KeyId, plain, context: cmd.input.EncryptionContext });
      if (world.kmsEncryptFail) throw Object.assign(new Error('fake KMS: the key is unavailable'), { name: 'KMSInternalException' });
      // NH-435 (code added only): the context is part of the ciphertext.
      if (world.kmsKey || cmd.input.EncryptionContext) return { CiphertextBlob: new Uint8Array(Buffer.from(`kms:${cmd.input.KeyId}${ctxText(cmd.input.EncryptionContext)}|${plain}`, 'utf8')), KeyId: cmd.input.KeyId };
      return { CiphertextBlob: new Uint8Array(Buffer.from('kms:' + plain, 'utf8')), KeyId: cmd.input.KeyId };
    }
    if (cmd instanceof DecryptCommand) {
      calls.push({ service: 'kms', op: 'Decrypt', keyId: cmd.input.KeyId, context: cmd.input.EncryptionContext }); // NH-435: context
      if (world.kmsFail) throw Object.assign(new Error('fake KMS: the key is unavailable'), { name: 'KMSInternalException' });
      let text = Buffer.from(cmd.input.CiphertextBlob).toString('utf8');
      // NH-435 (code added only): the context the ciphertext was made with must be the one this call gives, byte for byte (keys sorted).
      const made = /^kms:[^|@]*(?:@([^|]*))?\|/.exec(text);
      if (made && (made[1] ?? '') !== ctxText(cmd.input.EncryptionContext).replace(/^@/, '')) {
        throw Object.assign(new Error('fake KMS: the encryption context does not match'), { name: 'InvalidCiphertextException' });
      }
      text = text.replace(/^(kms:[^|@]*)@[^|]*\|/, '$1|');
      if (world.kmsKey) {
        // A ciphertext reads kms:<key>|<plain>. It opens only when the call names that key.
        const m = /^kms:([^|]*)\|([\s\S]*)$/.exec(text);
        if (!m || cmd.input.KeyId !== world.kmsKey || m[1] !== world.kmsKey) throw Object.assign(new Error('fake KMS: the ciphertext is not under this key'), { name: 'IncorrectKeyException' });
        text = `kms:${m[2]}`;
      }
      if (!text.startsWith('kms:')) throw new Error('fake KMS: not a ciphertext this key made');
      return { Plaintext: new TextEncoder().encode(text.slice(4)) };
    }
    throw new Error('fake KMS: only Encrypt and Decrypt are supported');
  }
}
