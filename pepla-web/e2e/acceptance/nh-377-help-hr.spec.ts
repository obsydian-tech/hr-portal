import { helpRun, runJourney } from './support/journey-harness';
import { cardSuite } from './support/nh-377-help-suite';

/**
 * NH-377 · Help pictures for the employee record, HR's part (Jira NH-377, ER-13): J1 "HR finds a person", J2 "HR changes a job" and
 * J3 "HR decides a change request". One test per acceptance criterion (AC-1 to AC-9), written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-377.md (21 Dec 2026; spec check r2). The tests are in support/nh-377-help-suite.ts,
 * shared with nh-377-help-me.spec.ts (J4 and J5); the card's data and the recorder are in support/nh-377-help.ts. Where the spec is
 * silent, cards/nh-377-help.md says what these tests take (T-377.x).
 *
 * These files are locked once accepted: see ./README.md and cards/nh-377-help.md.
 */
// The journey runners and the picture tool are named here, in the spec file itself: CI's picker (scripts/ci/pick-acceptance-specs.py) reads
// only the text of the spec files to know which ones run one test at a time and need ImageMagick (T-377.17; AC-2 checks it).
cardSuite('hr', ['J1', 'J2', 'J3'], 'nh-377-help-hr.spec.ts', { helpRun, runJourney, pictureTool: 'compare' });
