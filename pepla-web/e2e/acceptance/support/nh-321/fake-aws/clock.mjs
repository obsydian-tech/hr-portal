// NH-321: copied from ../../rec-08/fake-aws unchanged.
// REC-08: new. A fake clock. When the world names a moment (world.now, ISO), Date starts there and runs on from it, so a
// handler's "today", "now plus 24 months" and "within 24 hours" are judged against a day the test chose. Nothing else changes.
import { world } from './world.mjs';
if (world.now) {
  const RealDate = Date;
  const start = RealDate.parse(world.now);
  if (!Number.isFinite(start)) throw new Error(`REC-08 harness: world.now is not a date: ${world.now}`);
  const t0 = RealDate.now();
  const now = () => start + (RealDate.now() - t0);
  class FakeDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(now()); else super(...args); }
    static now() { return now(); }
  }
  globalThis.Date = FakeDate;
}
