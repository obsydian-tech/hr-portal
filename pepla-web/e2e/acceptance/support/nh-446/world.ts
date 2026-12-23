import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CV_FN, R, eventFor, runEvent, type RouteName, type Run, type Who, type World } from '../nh-321/world';
import { FAULT_NAME, FAULT_TEXT, type Faults } from '../nh-442/world';

/**
 * NH-446: NH-321's world and fake AWS (support/nh-321/, not changed) with NH-442's aimed faults (support/nh-442/faults.mjs, not changed)
 * and one more of this card's own (./faults.mjs: a read that hands back a byte too few or too many). Data and plumbing only; the rules
 * live in nh-446.spec.ts. Nothing reaches AWS or any AI. All data is invented.
 */
export type Faults446 = Faults & { body?: 'cut' | 'pad' };
const ENV = { NODE_OPTIONS: `--import ${pathToFileURL(join(__dirname, '..', 'nh-442', 'faults.mjs')).href} --import ${pathToFileURL(join(__dirname, 'faults.mjs')).href}` };
const withFaults = (world: World, f: Faults446): World =>
  ({
    ...world,
    nh442: { refuseDelete: f.refuseDelete ?? [], markers: f.markers ?? [], throwAt: (f.throwAt ?? []).map((t) => ({ name: FAULT_NAME, message: FAULT_TEXT, status: 500, ...t })) },
    nh446: { body: f.body },
  }) as World;

/** One call of candidateCv, with the candidateCv role's S3 lines and the faults asked. */
export const call = (who: Who, route: RouteName, id: string, body: unknown, world: World, faults: Faults446 = {}): Run =>
  runEvent(CV_FN, eventFor(who, { ...R[route], id, ...(body === undefined ? {} : { body }) }), withFaults({ s3Iam: 'cv', ...world }, faults), ENV);
