import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { TestInfo } from '@playwright/test';
import { SCRATCH, WIDTHS } from '../journey-harness';

/**
 * HELP-02.8 (10 Dec 2026): when help-02 AC-8 finds that two help runs differ, say where.
 *
 * The 10 Dec nightly failed AC-8 twice with phone 01 and 03 at 0.11% (line 0.1%), and nobody could
 * see the two pictures. This does not change the rule: help-retake.py still decides. It only
 * explains a red, for every picture whose bytes differ between run 1 and run 2:
 *   - the count, measured exactly as help-retake.py measures it (compare -fuzz 2% -metric AE),
 *   - the box around every differing pixel (device pixels, WIDTHxHEIGHT+LEFT+TOP),
 *   - the separate areas inside that box (when ImageMagick can list them),
 * and attaches run 1, run 2, the difference picture and a close-up to the test report.
 * Anything that goes wrong here is written into the message; it never hides the red.
 */

const FUZZ = '2%';
const LINE = 0.001; // help-retake.py: at most 0.1% of the pixels may differ

export type Box = { width: number; height: number; left: number; top: number };

export type PictureChange = {
  /** e.g. phone/who-is-starting/01-hr-home.png */
  path: string;
  kind: 'differs' | 'only in run 1' | 'only in run 2' | 'video differs' | 'file differs';
  differ?: number;
  total?: number;
  verdict?: 'same' | 'CHANGED';
  box?: Box | null;
  areas?: Box[];
  error?: string;
};

function run(cmd: string, args: string[]): { code: number; out: string; err: string } {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.error) return { code: -1, out: '', err: String(r.error.message) };
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

function has(cmd: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;
}

/** The ImageMagick command that crops and lists areas: `magick` (7) or `convert` (6); null when neither is there. */
function editor(): string | null {
  if (has('magick')) return 'magick';
  if (has('convert')) return 'convert';
  return null;
}

export function parseBox(text: string): Box | null {
  const m = /^(\d+)x(\d+)([+-]\d+)([+-]\d+)$/.exec(text.trim());
  if (!m) return null;
  return { width: Number(m[1]), height: Number(m[2]), left: Number(m[3]), top: Number(m[4]) };
}

export const boxText = (b: Box): string => `${b.width}x${b.height}+${b.left}+${b.top}`;

/** Files under <dir>/<width>/<folder>/, as width/folder/name. */
function files(dir: string, folder: string): string[] {
  const out: string[] = [];
  for (const w of WIDTHS) {
    const d = join(dir, w, folder);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) out.push(`${w}/${folder}/${f}`);
  }
  return out.sort();
}

/** Same measure as help-retake.py same_pixels(). */
export function measure(a: string, b: string): { differ: number; total: number } {
  const r = run('compare', ['-fuzz', FUZZ, '-metric', 'AE', a, b, 'null:']);
  const differ = Number.parseFloat(r.err.trim().split(/\s+/)[0] ?? '');
  const size = run('identify', ['-format', '%w %h', b]);
  const [w, h] = size.out.trim().split(/\s+/).map(Number);
  if (!Number.isFinite(differ) || !w || !h) throw new Error(`compare said "${r.err.trim().slice(0, 160)}", identify said "${(size.out + size.err).trim().slice(0, 160)}"`);
  return { differ, total: w * h };
}

/** White where the two pictures differ by more than the fuzz, black elsewhere; and the box around the white. */
function mask(a: string, b: string, out: string): Box | null {
  const r = run('compare', ['-fuzz', FUZZ, '-metric', 'AE', '-highlight-color', 'white', '-lowlight-color', 'black', '-compose', 'src', a, b, out]);
  if (!existsSync(out)) throw new Error(`compare made no mask (${r.err.trim().slice(0, 200)})`);
  const box = run('identify', ['-format', '%@', out]);
  return parseBox(box.out);
}

/** The separate white areas of the mask (8-connected), largest first, at most 12. */
function areas(tool: string, maskFile: string): Box[] {
  const r = run(tool, [maskFile, '-define', 'connected-components:verbose=true', '-connected-components', '8', 'null:']);
  const found: { box: Box; area: number }[] = [];
  for (const line of (r.out + '\n' + r.err).split('\n')) {
    // "  3: 30x20+40+600 55.0,610.0 600 gray(255)"  (ImageMagick 6 and 7 both print this shape)
    const m = /^\s*\d+:\s+(\d+x\d+[+-]\d+[+-]\d+)\s+\S+\s+(\d+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const colour = m[3]!.replace(/\s/g, '');
    if (!/(255,255,255|gray\(255\)|white|gray\(100%\)|srgb\(100%,100%,100%\))/.test(colour)) continue;
    const box = parseBox(m[1]!);
    if (box) found.push({ box, area: Number(m[2]) });
  }
  return found.sort((x, y) => y.area - x.area).slice(0, 12).map((f) => f.box);
}

/** Run 1 | run 2 | mask, side by side, around the box with some room. */
function closeUp(tool: string, a: string, b: string, maskFile: string, box: Box, out: string): void {
  const pad = 24;
  const left = Math.max(0, box.left - pad);
  const top = Math.max(0, box.top - pad);
  const g = `${box.width + 2 * pad}x${box.height + 2 * pad}+${left}+${top}`;
  const part = (f: string) => ['(', f, '-crop', g, '+repage', ')'];
  run(tool, [...part(a), ...part(b), ...part(maskFile), '-background', 'magenta', '-splice', '4x0', '+append', out]);
}

/** Compares the two help runs' files and attaches what differs. Never throws. */
export async function explainRetakeChange(one: string, two: string, folder: string, info: TestInfo): Promise<string> {
  const lines: string[] = [];
  try {
    const work = join(SCRATCH, 'help-02.8');
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    const tool = editor();
    const a = new Set(files(one, folder));
    const b = new Set(files(two, folder));
    const changes: PictureChange[] = [];
    for (const path of [...new Set([...a, ...b])].sort()) {
      if (!b.has(path)) { changes.push({ path, kind: 'only in run 1' }); continue; }
      if (!a.has(path)) { changes.push({ path, kind: 'only in run 2' }); continue; }
      const fa = join(one, path);
      const fb = join(two, path);
      if (readFileSync(fa).equals(readFileSync(fb))) continue;
      if (path.endsWith('.webm')) { changes.push({ path, kind: 'video differs' }); continue; }
      if (!path.endsWith('.png')) { changes.push({ path, kind: 'file differs' }); continue; }
      const c: PictureChange = { path, kind: 'differs' };
      changes.push(c);
      const stem = path.replace(/\.png$/, '').replace(/[/]/g, '-');
      await info.attach(`${stem}-run-1.png`, { path: fa, contentType: 'image/png' });
      await info.attach(`${stem}-run-2.png`, { path: fb, contentType: 'image/png' });
      try {
        const m = measure(fa, fb);
        c.differ = m.differ;
        c.total = m.total;
        c.verdict = m.differ <= m.total * LINE ? 'same' : 'CHANGED';
        const diff = join(work, `${stem}-difference.png`);
        run('compare', ['-fuzz', FUZZ, fa, fb, diff]);
        if (existsSync(diff)) await info.attach(`${stem}-difference.png`, { path: diff, contentType: 'image/png' });
        const maskFile = join(work, `${stem}-mask.png`);
        c.box = m.differ > 0 ? mask(fa, fb, maskFile) : null;
        if (c.box && tool) {
          c.areas = areas(tool, maskFile);
          const near = join(work, `${stem}-close-up.png`);
          closeUp(tool, fa, fb, maskFile, c.box, near);
          if (existsSync(near)) await info.attach(`${stem}-close-up.png`, { path: near, contentType: 'image/png' });
        }
      } catch (e) {
        c.error = e instanceof Error ? e.message : String(e);
      }
    }
    const report = changes.map(describeChange);
    await info.attach('help-02.8-what-moved.txt', { body: report.join('\n') || 'no file differs between the two runs', contentType: 'text/plain' });
    lines.push(
      '',
      `What differs between help run 1 and help run 2 (measured like help-retake.py: compare -fuzz ${FUZZ} -metric AE, line 0.1%; boxes in device pixels, WIDTHxHEIGHT+LEFT+TOP):`,
      ...(report.length ? report.map((l) => `- ${l}`) : ['- no file differs between the two runs']),
      'Attached to this test for each picture above: run 1, run 2, and where they could be made, the difference picture and a close-up (run 1 | run 2 | differing pixels in white).',
    );
  } catch (e) {
    lines.push('', `Could not explain the change: ${e instanceof Error ? e.message : String(e)}`);
  }
  return lines.join('\n');
}

export function describeChange(c: PictureChange): string {
  if (c.kind !== 'differs') return `${c.path}: ${c.kind}`;
  if (c.error) return `${c.path}: bytes differ, could not measure: ${c.error}`;
  const pct = ((c.differ! / c.total!) * 100).toFixed(4);
  const where = c.box ? `box ${boxText(c.box)}` : 'no pixel past the 2% colour fuzz';
  const parts = c.areas && c.areas.length ? `; areas ${c.areas.map(boxText).join(', ')}` : '';
  return `${c.path}: ${Math.round(c.differ!)} of ${c.total} pixels differ (${pct}%), ${c.verdict}; ${where}${parts}`;
}
