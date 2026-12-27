// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-374: copied from ../../nh-376/fake-aws (code added only, marked "NH-374").
// NH-376: copied from ../../nh-395/fake-aws (code added only, marked "NH-376").
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
