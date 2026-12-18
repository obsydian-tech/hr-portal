// NH-393: new. The real jpeg-js, loaded from where the handler's file would load it, with decode and encode recorded first
// (decode with the options it was given). hooks.mjs sends `import ... from 'jpeg-js'` here with the importing file in ?from=.
import { createRequire } from 'node:module';
import { calls } from './world.mjs';
const from = new URL(import.meta.url).searchParams.get('from');
const real = createRequire(from)('jpeg-js');
export const decode = (data, opts) => { calls.push({ service: 'spy', op: 'jpeg.decode', opts: opts ?? null }); return real.decode(data, opts); };
export const encode = (...a) => { calls.push({ service: 'spy', op: 'jpeg.encode' }); return real.encode(...a); };
export default { ...real, decode, encode };
