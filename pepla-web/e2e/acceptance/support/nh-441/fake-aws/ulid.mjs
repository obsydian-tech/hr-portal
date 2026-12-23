// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// TEN-03: new. The `ulid` package, made predictable: 26 upper-case characters, counting up.
// REC-12: the count starts from the clock, so two handler runs (each a fresh process) never make the same id.
let n = Date.now() % 1e9;
export function ulid() { n += 1; return ('01REC12FAKEULID' + String(n).padStart(11, '0')).slice(0, 26); }
export default { ulid };
