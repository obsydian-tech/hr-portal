// NH-393: new. The real pngjs, loaded from where the handler's file would load it, with every use recorded first: a new PNG, and
// PNG.sync.read / PNG.sync.write. hooks.mjs sends `import ... from 'pngjs'` here with the importing file in ?from=.
import { createRequire } from 'node:module';
import { calls } from './world.mjs';
const from = new URL(import.meta.url).searchParams.get('from');
const real = createRequire(from)('pngjs');
class PNG extends real.PNG {
  constructor(...a) { calls.push({ service: 'spy', op: 'pngjs.new' }); super(...a); }
}
PNG.sync = {
  read: (...a) => { calls.push({ service: 'spy', op: 'pngjs.sync.read' }); return real.PNG.sync.read(...a); },
  write: (...a) => { calls.push({ service: 'spy', op: 'pngjs.sync.write' }); return real.PNG.sync.write(...a); },
};
PNG.adjustGamma = real.PNG.adjustGamma;
PNG.bitblt = real.PNG.bitblt;
export { PNG };
export default { ...real, PNG };
