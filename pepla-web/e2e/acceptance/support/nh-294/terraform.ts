import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO, attributes, blocks, stripComments, type Block } from '../infra-harness';

/**
 * NH-294: reading the Terraform for the prod-only "hiring manager email got no answer" alarm. Text only: no Terraform, no AWS.
 */
export { REPO };
export const LABEL = 'hm_it_send_unknown';
export const FUNCTION = 'notifyHiringManagerOnHire';
export const GROUP = `/aws/lambda/${FUNCTION}`;
export const MODULE = 'infra/modules/alarms';
export const MODULE_MAIN = `${MODULE}/main.tf`;
export const LOG_GROUP = 'aws_cloudwatch_log_group';
export const FILTER = 'aws_cloudwatch_log_metric_filter';
export const ALARM = 'aws_cloudwatch_metric_alarm';

export const rel = (file: string) => relative(REPO, file).split('\\').join('/');

/** Every .tf file under infra/ and talent-flow-infra/, modules and sub-folders included (never .terraform). */
export function allTf(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory()) {
        if (d.name !== '.terraform' && d.name !== 'node_modules') walk(join(dir, d.name));
      } else if (d.name.endsWith('.tf')) out.push(join(dir, d.name));
    }
  };
  walk(join(REPO, 'infra'));
  walk(join(REPO, 'talent-flow-infra'));
  return out.sort();
}

export const resources = (files = allTf()) => blocks(files, 'resource');
export const inModule = (b: Block) => rel(b.file).startsWith(`${MODULE}/`);
export const attrsOf = (b: Block | { body: string }) => attributes(b.body);
/** Names of the blocks nested directly in a block body (`metric_transformation`, `lifecycle`, ...). `x = { ... }` maps are not blocks. */
export function nestedBlocks(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  for (const line of body.split('\n')) {
    if (depth === 0) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*(?:"[^"]*"\s*)*\{/.exec(line);
      if (m) out.push(m[1]!);
    }
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        i++;
        while (i < line.length && line[i] !== '"') i += line[i] === '\\' ? 2 : 1;
      } else if ('{[('.includes(c!)) depth++;
      else if ('}])'.includes(c!)) depth--;
    }
  }
  return out;
}
/** The body of the one nested block called `name`, or undefined. */
export function nestedBody(body: string, name: string): string | undefined {
  const m = new RegExp(`^\\s*${name}\\s*\\{([^{}]*)\\}`, 'm').exec(body);
  return m?.[1];
}
/** The raw HCL value of an attribute as written (one line), e.g. `"\"SEND_UNKNOWN\""`. */
export function rawValue(b: Block, name: string): string | undefined {
  return new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, 'm').exec(b.body)?.[1];
}
/** The block's source text, comments kept (for the address check). */
export const sourceOf = (b: Block) => b.source.slice(b.start, b.start + b.raw.length);

/** A file's text without comments and without this card's three resources (log group, filter, alarm labelled LABEL), all whitespace removed. Any other resource, with LABEL or not, stays. */
export function withoutMine(source: string): string {
  const src = stripComments(source);
  const cuts: Array<[number, number]> = [];
  const re = /^[ \t]*resource[ \t]+"([^"]*)"[ \t]+"([^"]*)"[ \t]*\{/gm;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (let i = end; i < src.length; i++) {
      const c = src[i];
      if (c === '"') {
        i++;
        while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      } else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        end = i + 1;
        break;
      }
    }
    if (m[2] === LABEL && [LOG_GROUP, FILTER, ALARM].includes(m[1]!)) cuts.push([m.index, end]);
    re.lastIndex = end;
  }
  let out = src;
  for (const [a, z] of cuts.reverse()) out = out.slice(0, a) + out.slice(z);
  return out.replace(/\s+/g, '');
}
/** Does this text hold a resource labelled LABEL? */
export const holdsMine = (source: string | null) => source !== null && new RegExp(`^[ \\t]*resource[ \\t]+"[^"]*"[ \\t]+"${LABEL}"`, 'm').test(stripComments(source));

export const read = (path: string) => readFileSync(join(REPO, path), 'utf8');
