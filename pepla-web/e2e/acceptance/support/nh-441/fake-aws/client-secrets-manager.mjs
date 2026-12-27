// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-374: copied from ../../nh-376/fake-aws (rewritten, marked "NH-374": the answers a real Secrets Manager gives, and each way it fails).
// TEN-01: Secrets Manager answers from world.secrets (secret id -> { AWSCURRENT, AWSPENDING? }), as the agent
// key authorizer reads it. A stage it does not hold is ResourceNotFoundException, as AWS answers. Every call is recorded.
// NH-374: world.secretFail = 'denied' (AccessDeniedException), 'timeout' (TimeoutError), 'throttled' (ThrottlingException) fails every call after it is
// recorded; a secret held as { AWSCURRENT: null } answers with no SecretString (a binary-only secret). The recorded call carries the SecretId.
import { calls, world, awsError } from './world.mjs';
class Command { constructor(input) { this.input = input; } }
export class GetSecretValueCommand extends Command { get op() { return 'GetSecretValue'; } }
export class SecretsManagerClient {
  constructor(config = {}) { this.config = config; }
  async send(cmd) {
    const stage = cmd?.input?.VersionStage ?? 'AWSCURRENT';
    calls.push({ service: 'secretsmanager', op: `${cmd?.op ?? 'unknown'} ${stage}`, secretId: cmd?.input?.SecretId });
    // world.secretFailTimes = n: only the first n calls fail (a read that fails once, then works).
    const failing = world.secretFail && (world.secretFailTimes === undefined || (world.secretFailSeen = (world.secretFailSeen ?? 0) + 1) <= world.secretFailTimes);
    if (failing && world.secretFail === 'denied') throw awsError('AccessDeniedException', 'User is not authorized to perform: secretsmanager:GetSecretValue');
    if (failing && world.secretFail === 'timeout') throw awsError('TimeoutError', 'Connection timed out');
    if (failing && world.secretFail === 'throttled') throw awsError('ThrottlingException', 'Rate exceeded');
    const secret = (world.secrets ?? {})[cmd?.input?.SecretId];
    if (!secret || !(stage in secret)) throw awsError('ResourceNotFoundException', `Secrets Manager can't find the specified secret value for staging label: ${stage}`);
    if (secret[stage] === null) return { VersionStages: [stage], SecretBinary: new Uint8Array(32) };
    return { SecretString: secret[stage], VersionStages: [stage] };
  }
  destroy() {}
}
