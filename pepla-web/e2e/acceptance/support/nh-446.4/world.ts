import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Timed } from '../nh-446.1/world';
import { CV_FN, R, eventFor, runEvent, type RouteName, type Who, type World } from '../nh-321/world';

/**
 * NH-446.4: one call of candidateCv, as timedCall of support/nh-446.1/world.ts (not changed): the same fake AWS, fault files and heap cap,
 * plus the third bar of this card, how much memory the process may use in all (memory.mjs). A call that crashes, runs past the runner's
 * 90 seconds or goes over that bar comes back as `thrown`.
 */
const load = (...path: string[]) => `--import ${pathToFileURL(join(__dirname, '..', ...path)).href}`;
const IMPORTS = [load('nh-442', 'faults.mjs'), load('nh-446', 'faults.mjs'), load('nh-446.4', 'memory.mjs')].join(' ');
export function barredCall(who: Who, route: RouteName, id: string, body: unknown, world: World, o: { heapMb: number; memoryMb: number }): Timed {
  const w = { s3Iam: 'cv', ...world, nh442: { refuseDelete: [], markers: [], throwAt: [] }, nh446: {}, nh4464: { memoryMb: o.memoryMb } } as World;
  const NODE_OPTIONS = `${IMPORTS} --max-old-space-size=${o.heapMb}`;
  const t = Date.now();
  try {
    return { run: runEvent(CV_FN, eventFor(who, { ...R[route], id, body }), w, { NODE_OPTIONS }), ms: Date.now() - t };
  } catch (e) {
    const { message, stderr } = e as { message?: string; stderr?: string };
    return { thrown: (/^MEMORY: .*$/m.exec(String(stderr ?? ''))?.[0] ?? String(message ?? e)).slice(0, 300), ms: Date.now() - t };
  }
}
