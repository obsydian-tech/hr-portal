// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-374: copied from ../../nh-376/fake-aws (code added only, marked "NH-374").
// NH-376: copied from ../../nh-395/fake-aws (code added only, marked "NH-376").
// NH-395: copied from ../../nh-373/fake-aws unchanged.
// NH-373: copied from ../../nh-372/fake-aws (code added only, marked "NH-373": Encrypt records its KeyId and the plain text it was
// given (test data only), and with world.kmsKey set makes a ciphertext under the key it was asked for, kms:<key>|<plain>, so the
// stand-in Decrypt opens it only with that key; world.kmsEncryptFail makes every Encrypt throw).
// KMS whose ciphertext is base64 of "kms:" + the plain text, so Decrypt undoes Encrypt. Every call is recorded.
// NH-370 (code added only): Decrypt records the KeyId it was given. With world.kmsKey set, a ciphertext made for another key, and a Decrypt
// with no KeyId, fail as KMS does for a symmetric key whose ciphertext is not under the key asked for; world.kmsFail makes every Decrypt throw.
import { calls, world } from './world.mjs';
export class DecryptCommand { constructor(input) { this.input = input; } }
export class EncryptCommand { constructor(input) { this.input = input; } }
export class KMSClient {
  async send(cmd) {
    if (cmd instanceof EncryptCommand) {
      const plain = Buffer.from(cmd.input.Plaintext).toString('utf8');
      // NH-373 (code added only).
      calls.push({ service: 'kms', op: 'Encrypt', keyId: cmd.input.KeyId, plain, context: cmd.input.EncryptionContext });
      if (world.kmsEncryptFail) throw Object.assign(new Error('fake KMS: the key is unavailable'), { name: 'KMSInternalException' });
      if (world.kmsKey) return { CiphertextBlob: new Uint8Array(Buffer.from(`kms:${cmd.input.KeyId}|${plain}`, 'utf8')), KeyId: cmd.input.KeyId };
      return { CiphertextBlob: new Uint8Array(Buffer.from('kms:' + plain, 'utf8')), KeyId: cmd.input.KeyId };
    }
    if (cmd instanceof DecryptCommand) {
      calls.push({ service: 'kms', op: 'Decrypt', keyId: cmd.input.KeyId });
      if (world.kmsFail) throw Object.assign(new Error('fake KMS: the key is unavailable'), { name: 'KMSInternalException' });
      let text = Buffer.from(cmd.input.CiphertextBlob).toString('utf8');
      if (world.kmsKey) {
        // A ciphertext reads kms:<key>|<plain>. It opens only when the call names that key.
        const m = /^kms:([^|]*)\|([\s\S]*)$/.exec(text);
        if (!m || cmd.input.KeyId !== world.kmsKey || m[1] !== world.kmsKey) throw Object.assign(new Error('fake KMS: the ciphertext is not under this key'), { name: 'IncorrectKeyException' });
        text = `kms:${m[2]}`;
      }
      // NH-374: with no world.kmsKey a ciphertext that names a key (kms:<key>|<plain>) opens without one (the back-fill script asks for no KeyId, as KMS allows for a symmetric key).
      else { const m2 = /^kms:[^|]*\|([\s\S]*)$/.exec(text); if (m2) text = `kms:${m2[1]}`; }
      if (!text.startsWith('kms:')) throw new Error('fake KMS: not a ciphertext this key made');
      return { Plaintext: new TextEncoder().encode(text.slice(4)) };
    }
    throw new Error('fake KMS: only Encrypt and Decrypt are supported');
  }
}
