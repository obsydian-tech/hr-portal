import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

/**
 * NH-387 (MT-01) design system reader for AC-1 to AC-6. It reads the design system as a whole tree at two refs: the ref the app was synced
 * at before this card (OLD_REF, 08f4186, design system PR 78) and the ref of this card's design system PR (NEW_REF). The tree comes from
 * GitHub's tar download (the same place `npm run design-system:sync` reads), or, before the design system PR has merged, from a local
 * checkout named in `NH_387_DS_DIR` (`git archive <ref>`), which is how the test writer and the lock check ran it on the practice build.
 * Nothing here pins a file's text or a hash (standing line 14): the tests look for words and classes, and compare the four pinned kit
 * files of AC-6 between the two refs.
 */
export const REPO = 'obsydian-tech/pepla-design-system';
export const OLD_REF = '08f418630f667fd5f1fc9fe8d12da3daaf45faa8';
/** The merged design system PR of NH-387 (cards/nh-387.md names it). `NH_387_DS_REF` overrides it for a practice run. */
export const NEW_REF = process.env['NH_387_DS_REF'] || '0a95cdca6c9a3344cecc2a39cadb36bc9b2a6c00';

const trees = new Map<string, string>();

/** The design system tree at `ref`, unpacked once per test process. */
export function tree(ref: string): string {
  const hit = trees.get(ref);
  if (hit) return hit;
  const dir = mkdtempSync(join(tmpdir(), 'nh387-ds-'));
  const local = process.env['NH_387_DS_DIR'];
  if (local) {
    execFileSync('sh', ['-c', 'git -C "$0" archive "$1" | tar -x -C "$2"', local, ref, dir], { stdio: ['ignore', 'ignore', 'pipe'] });
  } else {
    const url = `https://codeload.github.com/${REPO}/tar.gz/${ref}`;
    execFileSync('sh', ['-c', 'curl -fsSL --retry 3 "$0" | tar -xz -C "$1" --strip-components=1', url, dir], { stdio: ['ignore', 'ignore', 'pipe'] });
  }
  if (!existsSync(join(dir, 'project'))) throw new Error(`nh-387: no project/ folder in the design system at ${ref}`);
  trees.set(ref, dir);
  return dir;
}

/** A file's text at a ref, or null when the file is not there. */
export function read(ref: string, path: string): string | null {
  const p = join(tree(ref), path);
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
}

/** Every file under `folder` (relative to the repo root) at `ref` whose name ends with one of `ends`. */
export function files(ref: string, folder: string, ends: string[]): string[] {
  const root = tree(ref);
  const out: string[] = [];
  const walk = (d: string): void => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (ends.some((e) => n.endsWith(e))) out.push(relative(root, p));
    }
  };
  walk(join(root, folder));
  return out.sort();
}

/** The `<section data-screen="...">` blocks of a kit file, by screen name. */
export function screens(htmlText: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /<section\b[^>]*\bdata-screen="([^"]+)"[^>]*>/g;
  const starts: { name: string; at: number }[] = [];
  for (let m = re.exec(htmlText); m; m = re.exec(htmlText)) starts.push({ name: m[1], at: m.index });
  starts.forEach((s, i) => out.set(s.name, htmlText.slice(s.at, i + 1 < starts.length ? starts[i + 1].at : htmlText.length)));
  return out;
}

/** Text as a reader sees it: tags out, entities for quotes and spaces folded, whitespace folded. */
export function words(htmlText: string): string {
  return htmlText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&rsquo;|&#8217;|&#x2019;/g, '’').replace(/&lsquo;|&#8216;/g, '‘')
    .replace(/&ldquo;|&#8220;/g, '“').replace(/&rdquo;|&#8221;/g, '”').replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

/** Straight and curly apostrophes and quotes as one, for phrase searches. */
export const fold = (s: string): string => s.replace(/[’‘`]/g, "'").replace(/[“”«»]/g, '"');

/** Every `pp-*` class a component stylesheet defines (from `project/components.css` at the ref). */
export function definedClasses(ref: string): Set<string> {
  const css = read(ref, 'project/components.css') ?? '';
  return new Set([...css.matchAll(/\.(pp-[a-z0-9_-]+)/g)].map((m) => m[1]));
}

/** The kit layout classes every kit may use besides components (`project/styles.css` and the layout group). */
export function layoutClasses(ref: string): Set<string> {
  const out = new Set<string>();
  for (const f of ['project/styles.css', 'project/site.css', 'project/tokens/base.css']) {
    const css = read(ref, f) ?? '';
    for (const m of css.matchAll(/\.(pp-[a-z0-9_-]+)/g)) out.add(m[1]);
  }
  return out;
}

/** The `pp-*` classes used in an html text, each with one place it is used. */
export function usedClasses(htmlText: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of htmlText.matchAll(/class="([^"]*)"/g)) {
    for (const c of m[1].split(/\s+/)) if (c.startsWith('pp-') && !out.has(c)) out.set(c, m[0].slice(0, 120));
  }
  return out;
}
