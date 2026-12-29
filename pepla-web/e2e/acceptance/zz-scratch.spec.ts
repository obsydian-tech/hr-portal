import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';
import * as company from '../fixtures/help-company';
import { CARD, checksADocumentReference, watcher } from './support/help-03';
import { helpRun, pictureDiff, projectUse, WIDTHS } from './support/journey-harness';
import { readFileSync as read } from 'node:fs';
import { WEB } from './support/journey-harness';

void CARD; void company; void read; void projectUse; void WIDTHS;

const STATIC = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/61.0.3163.100 Safari/537.36';

test('diag: help-03 picture 01 against its reference, many times', async ({ page, browser }) => {
  test.setTimeout(40 * 60_000);
  const env = readFileSync(join(WEB, 'src', 'environments', 'environment.ts'), 'utf8');
  const docApi = /documentUploadApiUrl:\s*'([^']+)'/.exec(env)![1]!;
  const id = /\b\d{13}\b/.exec(readFileSync(join(WEB, 'e2e', 'fixtures', 'help-company.ts'), 'utf8'))![0];
  let printed = 0;
  for (let h = 0; h < 3; h++) {
    const run = await helpRun('hr-checks-a-document.e2e.ts', 'checks-a-document', `diag-${h}`, watcher(id, docApi));
    const shots = run.events
      .filter((e) => (e.type as string) === 'shot' && e.width > 500)
      .sort((a, b) => a.seq - b.seq)
      .map((e) => { const [x = 0, y = 0, mx = 0, my = 0] = e.name.split(',').map(Number); return { x, y, mx, my }; });
    const journey = readFileSync(join(run.dir, 'desktop', 'checks-a-document', '01-documents-to-check.png'));
    for (let n = 0; n < 12; n++) {
      const mode = n % 2 ? 'static' : 'as-today';
      const b = mode === 'as-today' ? browser : ({
        newContext: async (o: object) => {
          const c = await browser.newContext(o);
          await c.route((u) => u.hostname === 'fonts.googleapis.com' && u.pathname === '/css2', async (r) => r.fulfill({ response: await r.fetch({ headers: { ...r.request().headers(), 'user-agent': STATIC } }) }));
          return c;
        },
      } as unknown as typeof browser);
      const ref = await checksADocumentReference(b, 'desktop', id, shots);
      const parts: string[] = [];
      for (const [part, region] of Object.entries(ref.regions[0])) parts.push(`${part}=${(await pictureDiff(page, journey, ref.pictures[0], { cssWidth: ref.cssWidth, region })).toFixed(6)} ${JSON.stringify(region)}`);
      const whole = await pictureDiff(page, journey, ref.pictures[0], { content: true });
      console.log('DIAG', h, n, mode, `whole=${whole.toFixed(5)}`, parts.join(' '));
      if (whole > 0.005 && printed < 2) {
        printed++;
        console.log('PNG-REF', h, n, mode, ref.pictures[0].toString('base64'));
        console.log('PNG-JOURNEY', h, n, journey.toString('base64'));
      }
    }
  }
});
