import { test as captureTest } from '../rec-ui-03/capture';
import { test as ownTest } from '../rec-ui-03/own';
import { ON_DEV } from '../fixtures';
import type { InterviewsFake } from '../int-ui/interviews';
import type { OwnFake } from '../rec-ui-03/own';

/**
 * NH-302 step A, screens: the shared fakes of REC-UI-03 step 2 (HR's capture sheet over INT-UI's interviews list, support/rec-ui-03/capture.ts)
 * and step 4 (the panel member's own page, support/rec-ui-03/own.ts), both unchanged files, made to send `decider_name` the way the server will
 * (rule A1). Test support only, no application code.
 *
 *   sheetTest  capture.ts's fixtures and `deciders`: candidate id -> the value the interviews list answer carries as its top-level
 *              `decider_name`. A candidate not in the map gets no key at all (the list as develop sends it). The answer, the key included,
 *              is still checked against api/openapi.yaml by INTERVIEWS' own check (InterviewList is a closed object), so the list must
 *              describe the field.
 *   pageTest   own.ts's fixtures and `deciders`: interview id -> the value GET /v1/interviews/{id} carries as `decider_name` on a 200. An
 *              interview not in the map gets no key. Still checked against api/openapi.yaml by the fake's own check.
 *
 * A value may be anything a test needs to send (a name, null, '', spaces, a number, a list), so a page is judged on what it does with
 * each. A value the file does not allow (a number, a list) is not checked against the file; everything else in the answer still is.
 */
export const ABSENT = Symbol('no decider_name key');
type Deciders = Map<string, unknown>;
/** A value api/openapi.yaml allows (a string or null). Any other value is sent unchecked, as REC-UI-03 step 4's scripted reads are. */
const inFile = (v: unknown) => typeof v === 'string' || v === null;

function sendWithDecider(fake: InterviewsFake, deciders: Deciders): void {
  const f = fake as unknown as { send: (route: unknown, call: { path: string }, status: number, body: any, checked?: boolean) => Promise<void> };
  const send = f.send.bind(fake);
  f.send = (route, call, status, body, checked = true) => {
    const id = decodeURIComponent(/\/v1\/candidates\/([^/]+)\/interviews$/.exec(call.path)?.[1] ?? '');
    if (status === 200 && body && typeof body === 'object' && Array.isArray(body.interviews) && deciders.has(id) && deciders.get(id) !== ABSENT) {
      const v = deciders.get(id);
      body = { ...body, decider_name: v };
      checked = checked && inFile(v);
    }
    return send(route, call, status, body, checked);
  };
}
function readWithDecider(fake: OwnFake, deciders: Deciders): void {
  const f = fake as unknown as { send: (route: unknown, call: { method: string; interviewId: string }, status: number, body: any, checked?: boolean) => Promise<void> };
  const send = f.send.bind(fake);
  f.send = (route, call, status, body, checked = true) => {
    if (call.method === 'GET' && status === 200 && body && typeof body === 'object' && deciders.has(call.interviewId) && deciders.get(call.interviewId) !== ABSENT) {
      const v = deciders.get(call.interviewId);
      body = { ...body, decider_name: v };
      checked = checked && inFile(v);
    }
    return send(route, call, status, body, checked);
  };
}
export const sheetTest = captureTest.extend<{ deciders: Deciders }>({
  deciders: [
    async ({ interviews }, use) => {
      const map: Deciders = new Map();
      if (!ON_DEV && interviews) sendWithDecider(interviews, map);
      await use(map);
    },
    { auto: true },
  ],
});
export const pageTest = ownTest.extend<{ deciders: Deciders }>({
  deciders: [
    async ({ own }, use) => {
      const map: Deciders = new Map();
      if (!ON_DEV && own) readWithDecider(own, map);
      await use(map);
    },
    { auto: true },
  ],
});
export type { Deciders };
