/**
 * NH-433: the last-HR rule for the role move route (adminUpdateUser). Same rule as NH-397 step A (adminOfferApprovers):
 * someone other than `exceptId` counts as an HR holder of `tenantId` when they are in the hr_staff group (every page read),
 * their sign-in is CONFIRMED and not disabled, and their Member rows name exactly this one company.
 * Writes nothing. Throws when the group list or the company list cannot be read, so the caller never assumes another holder exists.
 */
import { CognitoIdentityProviderClient, ListUsersInGroupCommand } from '@aws-sdk/client-cognito-identity-provider';
import { listHrMembers } from './hr-group.mjs';
import { companiesOf } from './membership.mjs';

const cognito = new CognitoIdentityProviderClient({});
const attrOf = (list, name) => (list ?? []).find((a) => a.Name === name)?.Value;

/** True when someone other than the target (skipped by sub `exceptId` or by email `exceptEmail`) holds HR in `tenantId`. */
export async function otherHrHolder(tenantId, exceptId, exceptEmail) {
  const members = await listHrMembers(cognito, ListUsersInGroupCommand, process.env.COGNITO_POOL_ID);
  const skipEmail = String(exceptEmail ?? '').trim().toLowerCase();
  for (const u of members) {
    const sub = attrOf(u.Attributes, 'sub');
    const email = String(attrOf(u.Attributes, 'email') ?? '').trim().toLowerCase();
    if (!sub || sub === exceptId || (skipEmail !== '' && email === skipEmail) || u.UserStatus !== 'CONFIRMED' || u.Enabled === false) continue;
    const mine = await companiesOf(sub);
    if (mine.length === 1 && mine[0] === tenantId) return true;
  }
  return false;
}
