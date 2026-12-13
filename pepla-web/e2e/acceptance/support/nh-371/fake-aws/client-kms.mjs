// KMS whose ciphertext is base64 of "kms:" + the plain text, so Decrypt undoes Encrypt. Every call is recorded.
// NH-371 (code added only): Encrypt records the KeyId and the plain text it was given and, with world.kmsKey set, answers a ciphertext of that key
// (kms:<key>|<plain>, as the tests' ct() makes); world.kmsEncryptFail makes every Encrypt throw.
// NH-370 (code added only): Decrypt records the KeyId it was given. With world.kmsKey set, a ciphertext made for another key, and a Decrypt
// with no KeyId, fail as KMS does for a symmetric key whose ciphertext is not under the key asked for; world.kmsFail makes every Decrypt throw.
import { calls, world } from './world.mjs';
export class DecryptCommand { constructor(input) { this.input = input; } }
export class EncryptCommand { constructor(input) { this.input = input; } }
export class KMSClient {
  async send(cmd) {
    if (cmd instanceof EncryptCommand) {
      const plain = Buffer.from(cmd.input.Plaintext).toString('utf8');
      calls.push({ service: 'kms', op: 'Encrypt', keyId: cmd.input.KeyId, plain, context: cmd.input.EncryptionContext });
      if (world.kmsEncryptFail) throw Object.assign(new Error('fake KMS: the key is unavailable'), { name: 'KMSInternalException' });
      const blob = world.kmsKey ? `kms:${cmd.input.KeyId}|${plain}` : 'kms:' + plain;
      return { CiphertextBlob: new Uint8Array(Buffer.from(blob, 'utf8')), KeyId: cmd.input.KeyId };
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
      if (!text.startsWith('kms:')) throw new Error('fake KMS: not a ciphertext this key made');
      return { Plaintext: new TextEncoder().encode(text.slice(4)) };
    }
    throw new Error('fake KMS: only Encrypt and Decrypt are supported');
  }
}
