import { existsSync } from 'node:fs';
import { join } from 'node:path';
/**
 * NH-367: the person record table's name on dev (infra/ makes naleko-people-<environment>-core-people; talent-flow-infra's
 * local.tf_core_people_table names it for manageOffers). The older offer harnesses (child locks rec-05.8, rec-06.4, rec-06.1.4, rec-16.12)
 * give it to the Lambda as CORE_PEOPLE_TABLE and hold it, empty, in their fake world, so an accept can write the record.
 */
export const CORE_PEOPLE_DEV = 'naleko-people-dev-core-people';

/**
 * NH-367 appends exactly four items to the accept's one transaction, after REC-06.1's five (the email lock keeps index 4): the person's
 * PROFILE, EMP and JOB items and the OFFER link (no HIST: NH-366 writes none, spec check F-2). nh-367.spec.ts AC-1 judges the items
 * themselves; the older counts (child locks rec-06.4, rec-06.1.4) take five plus these four, and still judge the first five as before.
 */
export const NH367_ITEMS = 4;

/**
 * True once NH-367's build is in the tree (its module lambda/shared/people-hand-over.mjs exists). The older counts take NH-367's four items,
 * rows and grant only then, so they hold both on develop before the build and after it: before, exactly as they were; after, exactly
 * the old shape plus NH-367's. nh-367.spec.ts AC-9 refuses a build that changes offers.mjs or Terraform without that module.
 */
export const nh367Built = (): boolean => existsSync(join(__dirname, '..', '..', '..', '..', '..', 'lambda', 'shared', 'people-hand-over.mjs'));
export const nh367Items = (): number => (nh367Built() ? NH367_ITEMS : 0);
