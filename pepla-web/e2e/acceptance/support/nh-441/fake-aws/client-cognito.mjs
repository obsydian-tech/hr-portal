// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-374: copied from ../../nh-376/fake-aws (code added only, marked "NH-374").
// NH-376: copied from ../../nh-395/fake-aws (code added only, marked "NH-376").
// NH-395: copied from ../../nh-390-b/fake-aws unchanged.
// NH-390-b: copied from ../../nh-390/fake-aws (code added only, each piece marked "NH-390-b"): ListUserPools, and, when world.cognito.pools
// ({ <pool id>: { name, users } }) is set, ListUsers answers the users of the pool named by UserPoolId (the check tool reads two pools).
// NH-390: copied from ../../nh-388/fake-aws (code added only, each piece marked "NH-390"): AdminDeleteUser; a sign-in's id (its sub) works
// as its username, as Cognito allows; AdminGetUser answers UserCreateDate; sub numbers never repeat after a delete; the pool's group list
// (world.cognito.groups) refuses a group Terraform does not make; world.existsOnCreate makes AdminCreateUser answer "already exists" for an
// address the earlier AdminGetUser did not find (a race).
// TEN-03: copied from ../../onb-18/fake-aws (ONB-18 lock) and only added to: every user has a `sub` (kept, or made
// as sub-<n> at AdminCreateUser and returned in its User.Attributes, as Cognito does); AdminGetUser answers it; and
// ListUsers answers a pool page (60 at most, PaginationToken) with an optional exact Filter `name = "value"` on
// email or sub, as the backfill and the invite path ask.
// ONB-18: copied from ../../onb-04.2/fake-aws (ONB-04.2 lock) unchanged. A user's `enabled: false` (Cognito's
// Enabled) is answered by AdminGetUser and ListUsersInGroup; a disabled user cannot sign in.
//
// ONB-04.2: copied from ../../onb-04/fake-aws (ONB-04 lock) and only added to: AdminListGroupsForUser answers the
// groups the fake already keeps for a user ({ Groups: [{ GroupName, UserPoolId }] }, UserNotFoundException for
// no user), as Cognito does. AdminSetUserPassword(Permanent: true) already makes the user CONFIRMED.
//
// ONB-04 (from ONB-03's): Cognito's user pool API over world.cognito.users
// ({ username, enabled?, attributes, groups, status?, password?, tempPassword? }).
// Supports AdminCreateUser, AdminGetUser, AdminSetUserPassword, AdminAddUserToGroup and ListUsersInGroup
// (60 users a page at most, NextToken to carry on; a Limit over 60 is refused). Every call is recorded.
// The pool is the one in COGNITO_POOL_ID; any other pool is ResourceNotFoundException.
//
// ONB-04 adds a user status, as Cognito keeps one:
//   - AdminCreateUser makes the user FORCE_CHANGE_PASSWORD. Cognito makes its own one-time value, which nobody
//     sees: the fake keeps none. A TemporaryPassword passed by the caller is kept as `tempPassword`, so a test
//     can see that one was given. A user in FORCE_CHANGE_PASSWORD cannot sign in with any password.
//   - AdminSetUserPassword checks the pool's password rules (12 or more characters, lower case, upper case, a
//     number, a symbol) and refuses a weaker one with InvalidPasswordException, as the pool does. Permanent: true
//     makes the user CONFIRMED with that password; Permanent: false keeps them FORCE_CHANGE_PASSWORD.
//   - world.cognitoFail: a list of operation names that fail with InternalErrorException (a 500 from Cognito).
//   - signIn(username, password) (exported for the harness): true only for a CONFIRMED user with that password.
import { world, calls, awsError } from './world.mjs';
world.cognito ??= { users: [] };
world.cognito.users ??= [];
export const PAGE_MAX = 60;
class Command { constructor(input) { this.input = input; } }
export class AdminCreateUserCommand extends Command { get op() { return 'AdminCreateUser'; } }
export class AdminGetUserCommand extends Command { get op() { return 'AdminGetUser'; } }
export class AdminSetUserPasswordCommand extends Command { get op() { return 'AdminSetUserPassword'; } }
export class AdminAddUserToGroupCommand extends Command { get op() { return 'AdminAddUserToGroup'; } }
export class ListUsersInGroupCommand extends Command { get op() { return 'ListUsersInGroup'; } }
export class ListUsersCommand extends Command { get op() { return 'ListUsers'; } }
export class AdminListGroupsForUserCommand extends Command { get op() { return 'AdminListGroupsForUser'; } }
export class AdminDeleteUserCommand extends Command { get op() { return 'AdminDeleteUser'; } } // NH-390
export class ListUserPoolsCommand extends Command { get op() { return 'ListUserPools'; } } // NH-390-b
// NH-395 (code added only): the other user changes the admin and approver routes make; recorded, and applied to the user when there is one.
export class AdminRemoveUserFromGroupCommand extends Command { get op() { return 'AdminRemoveUserFromGroup'; } }
export class AdminDisableUserCommand extends Command { get op() { return 'AdminDisableUser'; } }
export class AdminEnableUserCommand extends Command { get op() { return 'AdminEnableUser'; } }
export class AdminUpdateUserAttributesCommand extends Command { get op() { return 'AdminUpdateUserAttributes'; } }
export class AdminUserGlobalSignOutCommand extends Command { get op() { return 'AdminUserGlobalSignOut'; } }
export class UsernameExistsException extends Error { constructor(o = {}) { super(o.message ?? 'User account already exists'); this.name = 'UsernameExistsException'; } }
export class UserNotFoundException extends Error { constructor(o = {}) { super(o.message ?? 'User does not exist.'); this.name = 'UserNotFoundException'; } }
export class InvalidPasswordException extends Error { constructor(o = {}) { super(o.message ?? 'Password does not conform to policy'); this.name = 'InvalidPasswordException'; } }

// Cognito usernames in this pool are not case-sensitive.
const byName = (name) => world.cognito.users.find((u) => String(u.username).toLowerCase() === String(name ?? '').toLowerCase()) ?? world.cognito.users.find((u) => u.sub && u.sub === name) // NH-390: the sub works as a username
  // NH-376 (code added only): the email is an alias in the Naleko pool (infra/cognito.tf username_attributes = ["email"]), so an Admin call
  // with the email finds the sign-in too, in any letter case. world.cognito.noAlias turns that off.
  ?? (world.cognito.noAlias ? undefined : world.cognito.users.find((u) => String(u.attributes?.email ?? '').toLowerCase() === String(name ?? '').toLowerCase() && String(name ?? '').includes('@')));
const attrs = (u) => Object.entries({ ...(u.sub ? { sub: u.sub } : {}), ...(u.attributes ?? {}) }).map(([Name, Value]) => ({ Name, Value }));

/** The pool's password policy (infra/cognito.tf): 12+, lower, upper, number, symbol. */
export function meetsPolicy(p) {
  return typeof p === 'string' && p.length >= 12 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p);
}

export function signIn(username, password) {
  const u = byName(username);
  return !!u && u.enabled !== false && u.status === 'CONFIRMED' && typeof u.password === 'string' && u.password === password;
}

function failing(op) {
  // NH-376 (code added only): world.cognitoFailOnce = { op, name, times? } fails that operation `times` times (default 1) with that error name.
  const once = world.cognitoFailOnce;
  if (once && once.op === op && (once.done ?? 0) < (once.times ?? 1)) {
    once.done = (once.done ?? 0) + 1;
    const e = awsError(once.name ?? 'TooManyRequestsException', `fake Cognito: ${op} refused (${once.name ?? 'TooManyRequestsException'})`);
    e.$fault = 'client';
    throw e;
  }
  if ((world.cognitoFail ?? []).includes(op)) {
    const e = awsError('InternalErrorException', `fake Cognito: ${op} is unavailable`);
    e.$fault = 'server';
    e.$metadata = { httpStatusCode: 500 };
    throw e;
  }
}

export class CognitoIdentityProviderClient {
  constructor() { this.config = {}; }
  async send(cmd) {
    await new Promise((r) => setImmediate(r));
    const i = cmd.input ?? {};
    calls.push({ service: 'cognito', op: cmd.op, input: i });
    if (cmd.op !== 'ListUserPools' && !world.cognito.pools && i.UserPoolId !== process.env.COGNITO_POOL_ID) throw awsError('ResourceNotFoundException', `User pool ${i.UserPoolId} does not exist.`);
    failing(cmd.op);
    // NH-390-b: the pool check above is skipped for ListUserPools and, when world.cognito.pools is set, ListUsers checks the pool itself.
    if (cmd.op === 'AdminCreateUser') {
      if (byName(i.Username) || world.existsOnCreate) throw new UsernameExistsException(); // NH-390: existsOnCreate
      world.cognito.seq = (world.cognito.seq ?? 0) + 1; // NH-390: sub numbers never repeat
      const u = { username: i.Username, sub: `sub-${world.cognito.seq}-new`, created: new Date().toISOString(), enabled: true, attributes: Object.fromEntries((i.UserAttributes ?? []).map((a) => [a.Name, a.Value])), groups: [], status: 'FORCE_CHANGE_PASSWORD' };
      if (i.TemporaryPassword !== undefined) u.tempPassword = i.TemporaryPassword;
      world.cognito.users.push(u);
      return { User: { Username: i.Username, UserStatus: 'FORCE_CHANGE_PASSWORD', Enabled: true, Attributes: attrs(u) } };
    }
    if (cmd.op === 'AdminGetUser') {
      const u = byName(i.Username);
      if (!u) throw new UserNotFoundException();
      return { Username: u.username, UserAttributes: attrs(u), Enabled: u.enabled !== false, UserStatus: u.status ?? 'CONFIRMED', UserCreateDate: u.created ?? '2026-10-01T08:00:00.000Z' }; // NH-390: UserCreateDate
    }
    if (cmd.op === 'AdminSetUserPassword') {
      const u = byName(i.Username);
      if (!u) throw new UserNotFoundException();
      if (!meetsPolicy(i.Password)) throw new InvalidPasswordException({ message: 'Password did not conform with policy' });
      if (i.Permanent) { u.password = i.Password; u.status = 'CONFIRMED'; delete u.tempPassword; }
      else { u.tempPassword = i.Password; u.status = 'FORCE_CHANGE_PASSWORD'; }
      return {};
    }
    if (cmd.op === 'AdminAddUserToGroup') {
      const u = byName(i.Username);
      if (!u) throw new UserNotFoundException();
      if (world.cognito.groups && !world.cognito.groups.includes(i.GroupName)) throw awsError('ResourceNotFoundException', `Group not found: ${i.GroupName}`); // NH-390
      if (!u.groups.includes(i.GroupName)) u.groups.push(i.GroupName);
      return {};
    }
    if (['AdminRemoveUserFromGroup', 'AdminDisableUser', 'AdminEnableUser', 'AdminUpdateUserAttributes', 'AdminUserGlobalSignOut'].includes(cmd.op)) { // NH-395
      const u = byName(i.Username);
      if (!u) throw new UserNotFoundException();
      if (cmd.op === 'AdminRemoveUserFromGroup') u.groups = u.groups.filter((g) => g !== i.GroupName);
      if (cmd.op === 'AdminDisableUser') u.enabled = false;
      if (cmd.op === 'AdminEnableUser') u.enabled = true;
      if (cmd.op === 'AdminUpdateUserAttributes') for (const a of i.UserAttributes ?? []) u.attributes = { ...(u.attributes ?? {}), [a.Name]: a.Value };
      return {};
    }
    if (cmd.op === 'AdminDeleteUser') { // NH-390
      const u = byName(i.Username);
      if (!u) throw new UserNotFoundException();
      world.cognito.users.splice(world.cognito.users.indexOf(u), 1);
      return {};
    }
    if (cmd.op === 'AdminListGroupsForUser') {
      const u = byName(i.Username);
      if (!u) throw new UserNotFoundException();
      return { Groups: (u.groups ?? []).map((GroupName) => ({ GroupName, UserPoolId: i.UserPoolId })) };
    }
    if (cmd.op === 'ListUsersInGroup') {
      if (!i.GroupName) throw awsError('InvalidParameterException', 'GroupName is required');
      if (i.Limit !== undefined && (i.Limit < 1 || i.Limit > PAGE_MAX)) throw awsError('InvalidParameterException', `1 validation error detected: Value '${i.Limit}' at 'limit' failed to satisfy constraint: Member must have value less than or equal to ${PAGE_MAX}`);
      const members = world.cognito.users.filter((u) => u.groups.includes(i.GroupName));
      const size = Math.min(i.Limit ?? PAGE_MAX, PAGE_MAX);
      let from = 0;
      if (i.NextToken) {
        from = Number(Buffer.from(String(i.NextToken), 'base64url').toString('utf8').replace(/^page:/, ''));
        if (!Number.isInteger(from) || from < 0) throw awsError('InvalidParameterException', 'Invalid NextToken');
      }
      const page = members.slice(from, from + size);
      const out = {
        Users: page.map((u) => ({ Username: u.username, Attributes: attrs(u), Enabled: u.enabled !== false, UserStatus: u.status ?? 'CONFIRMED', UserCreateDate: '2026-10-01T08:00:00.000Z', UserLastModifiedDate: '2026-10-01T08:00:00.000Z' })),
      };
      if (from + size < members.length) out.NextToken = Buffer.from(`page:${from + size}`).toString('base64url');
      return out;
    }
    if (cmd.op === 'ListUserPools') { // NH-390-b
      const pools = Object.entries(world.cognito.pools ?? {}).map(([Id, p]) => ({ Id, Name: p.name }));
      const size = Math.min(i.MaxResults ?? PAGE_MAX, PAGE_MAX);
      const from = i.NextToken ? Number(Buffer.from(String(i.NextToken), 'base64url').toString('utf8').replace(/^page:/, '')) : 0;
      const out = { UserPools: pools.slice(from, from + size) };
      if (from + size < pools.length) out.NextToken = Buffer.from(`page:${from + size}`).toString('base64url');
      return out;
    }
    if (cmd.op === 'ListUsers') {
      if (i.Limit !== undefined && (i.Limit < 1 || i.Limit > PAGE_MAX)) throw awsError('InvalidParameterException', 'Limit must be 60 or less');
      let users = world.cognito.users;
      if (world.cognito.pools) { // NH-390-b
        const pool = world.cognito.pools[i.UserPoolId];
        if (!pool) throw awsError('ResourceNotFoundException', `User pool ${i.UserPoolId} does not exist.`);
        users = pool.users;
      }
      if (i.Filter) {
        const m = /^\s*(email|sub|username)\s*=\s*"([^"]*)"\s*$/.exec(i.Filter);
        if (!m) throw awsError('InvalidParameterException', `fake Cognito: filter not supported: ${i.Filter}`);
        users = users.filter((u) => (m[1] === 'sub' ? u.sub : m[1] === 'username' ? u.username : u.attributes?.email) === m[2]);
      }
      const size = Math.min(i.Limit ?? PAGE_MAX, PAGE_MAX);
      const from = i.PaginationToken ? Number(Buffer.from(String(i.PaginationToken), 'base64url').toString('utf8').replace(/^page:/, '')) : 0;
      const page = users.slice(from, from + size);
      const out = { Users: page.map((u) => ({ Username: u.username, Attributes: attrs(u), Enabled: u.enabled !== false, UserStatus: u.status ?? 'CONFIRMED' })) };
      if (from + size < users.length) out.PaginationToken = Buffer.from(`page:${from + size}`).toString('base64url');
      return out;
    }
    throw new Error(`fake Cognito: ${cmd.op} is not supported`);
  }
  destroy() {}
}
