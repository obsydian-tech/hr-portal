import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CV_FN, R, eventFor, runEvent, type RouteName, type Run, type Who, type World } from '../nh-321/world';

/**
 * NH-446.1: one call of candidateCv against NH-321's fake AWS (support/nh-321/, not changed), with NH-442's and NH-446's fault files loaded
 * and no fault asked, as support/nh-446/world.ts does, plus two things of this card: how long the call took, and an optional cap on the
 * V8 heap of the process that runs the handler (--max-old-space-size). A call that crashes or runs past the runner's 90 seconds is caught
 * and handed back as `thrown`, so a test can say what happened. Data and plumbing only; the rules live in nh-446.1.spec.ts.
 */
const IMPORTS = `--import ${pathToFileURL(join(__dirname, '..', 'nh-442', 'faults.mjs')).href} --import ${pathToFileURL(join(__dirname, '..', 'nh-446', 'faults.mjs')).href}`;
export type Timed = { run?: Run; thrown?: string; ms: number };
export function timedCall(who: Who, route: RouteName, id: string, body: unknown, world: World, o: { heapMb?: number } = {}): Timed {
  const w = { s3Iam: 'cv', ...world, nh442: { refuseDelete: [], markers: [], throwAt: [] }, nh446: {} } as World;
  const NODE_OPTIONS = `${IMPORTS}${o.heapMb ? ` --max-old-space-size=${o.heapMb}` : ''}`;
  const t = Date.now();
  try {
    const run = runEvent(CV_FN, eventFor(who, { ...R[route], id, ...(body === undefined ? {} : { body }) }), w, { NODE_OPTIONS });
    return { run, ms: Date.now() - t };
  } catch (e) {
    return { thrown: String((e as Error).message ?? e).slice(0, 300), ms: Date.now() - t };
  }
}
