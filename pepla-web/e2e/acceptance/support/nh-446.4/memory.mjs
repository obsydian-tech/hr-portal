// NH-446.4: the third bar. Loaded with NODE_OPTIONS --import into the process that runs the handler. When that process ends having used more
// memory in all than world.nh4464.memoryMb, it ends as a failure and says so. Counts everything, also what lies outside the V8 heap: data
// unpacked by zlib does, so the 96 MB heap bar cannot see it. Read from /proc (Linux, where the acceptance tests run); elsewhere it says nothing.
import { readFileSync } from 'node:fs';
import { world } from '../nh-321/fake-aws/world.mjs';

const { memoryMb } = world.nh4464;
process.on('exit', () => {
  let status = '';
  try { status = readFileSync('/proc/self/status', 'utf8'); } catch { return; }
  const usedMb = Math.round(Number(/^VmHWM:\s*(\d+) kB/m.exec(status)?.[1] ?? 0) / 1024);
  if (usedMb <= memoryMb) return;
  process.stderr.write(`MEMORY: the process used ${usedMb} MB in all, more than ${memoryMb} MB\n`);
  process.exitCode = 1;
});
