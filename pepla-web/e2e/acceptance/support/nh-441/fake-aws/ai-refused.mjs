// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
const m = new URL(import.meta.url).searchParams.get('m');
throw new Error(`BE-17 harness: this Lambda imported ${m}. Nothing automated may call paid AI.`);
