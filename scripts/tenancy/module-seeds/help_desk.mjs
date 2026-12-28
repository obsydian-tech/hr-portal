/**
 * NH-458 (HD-01): the HR help desk seed. The ready-made pack does not exist yet, so set-modules refuses to switch the module on in prod.
 * HD-03 adds the pack and sets available to true.
 */
export const available = false;
export default async function seed() {
  return { written: 0 };
}
