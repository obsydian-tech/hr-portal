/** NH-464: keeps what a signed link was made with (which headers it holds the sender to, and for how long) on nh-458's record of it. */
import '../nh-458/stand-in/aws.mjs';
import { state } from '../nh-458/stand-in/aws.mjs';

const base = globalThis.__nh458.offer;
globalThis.__nh458.offer = (pkg, name) => {
  const real = base(pkg, name);
  if (name !== 'getSignedUrl') return real;
  return async (client, command, options = {}) => {
    const url = await real(client, command, options);
    const link = state.calls.findLast((c) => c.op.startsWith('link:'));
    link.input = { ...link.input, signed: [...(options.signableHeaders ?? [])].map((h) => h.toLowerCase()).sort(), seconds: options.expiresIn ?? 900 };
    return url;
  };
};
