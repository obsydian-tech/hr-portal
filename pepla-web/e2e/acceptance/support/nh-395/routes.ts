import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, blocks, stripComments, tfFiles } from '../infra-harness';

/**
 * NH-395 step A: every API route Terraform makes (infra/ and talent-flow-infra/), with the Lambda folder behind it, read as text:
 * route -> its integration -> the aws_lambda_function it invokes -> that function's function_name -> lambda/<function_name>/index.(m)js.
 * Child lock nh-395.5 (NH-306 step B): a function found by name (data.aws_lambda_function) is followed like a made one, and a route whose target is a
 * choice between integrations comes back once per integration, so the rule is asked of every program the route can lead to.
 * Nothing runs. A route whose Lambda cannot be found comes back with `fn: null`, so a test can refuse it rather than skip it.
 */
export type ApiRoute = { key: string; method: string; path: string; auth: string; fn: string | null; file: string | null; tf: string };

const unquote = (v: string | undefined): string => (v ?? '').trim().replace(/^"|"$/g, '');

export function apiRoutes(): ApiRoute[] {
  const files = [...tfFiles(join(REPO, 'infra')), ...tfFiles(join(REPO, 'talent-flow-infra'))];
  const resources = blocks(files, 'resource');
  const ofType = (t: string) => resources.filter((b) => b.labels[0] === t);
  // locals { name = "value" }: the TalentFlow folder names its functions through locals (talent-flow-infra/locals.tf).
  const locals = new Map<string, string>();
  for (const b of blocks(files, 'locals')) for (const [k, v] of attributes(stripComments(b.body))) if (/^"[^"$]*"$/.test(v.trim())) locals.set(k, unquote(v));
  const fnName = new Map<string, string>();
  for (const b of ofType('aws_lambda_function')) {
    const raw = (attributes(stripComments(b.body)).get('function_name') ?? '').trim();
    const local = /^local\.([A-Za-z0-9_]+)$/.exec(raw);
    fnName.set(b.labels[1]!, local ? locals.get(local[1]!) ?? raw : unquote(raw));
  }
  for (const b of blocks(files, 'data').filter((x) => x.labels[0] === 'aws_lambda_function')) fnName.set(`data.${b.labels[1]!}`, unquote(attributes(stripComments(b.body)).get('function_name')));
  const integration = new Map<string, string | null>();
  for (const b of ofType('aws_apigatewayv2_integration')) {
    const uri = attributes(stripComments(b.body)).get('integration_uri') ?? '';
    const m = /((?:data\.)?)aws_lambda_function\.([A-Za-z0-9_-]+)\.(invoke_arn|arn)/.exec(uri);
    integration.set(b.labels[1]!, m ? m[1]! + m[2]! : null);
  }
  const out: ApiRoute[] = [];
  for (const b of ofType('aws_apigatewayv2_route')) {
    const a = attributes(stripComments(b.body));
    const key = unquote(a.get('route_key'));
    const km = /^([A-Z]+)\s*(\/.*)$/.exec(key);
    const method = km ? km[1]! : key;
    const path = km ? km[2]! : '';
    const target = a.get('target') ?? '';
    const named = [...new Set([...target.matchAll(/aws_apigatewayv2_integration\.([A-Za-z0-9_-]+)\.id/g)].map((x) => x[1]!))];
    for (const im of named.length ? named : [null]) {
      const res = im ? integration.get(im) ?? null : null;
      let fn = res ? fnName.get(res) ?? null : null;
      if (fn && !/^[A-Za-z0-9_-]+$/.test(fn)) fn = null;
      let file: string | null = null;
      if (fn) for (const f of ['index.mjs', 'index.js']) if (!file && existsSync(join(REPO, 'lambda', fn, f))) file = join(REPO, 'lambda', fn, f);
      out.push({ key: `${method} ${path}`, method, path, auth: unquote(a.get('authorization_type')), fn, file, tf: b.file.replace(REPO + '/', '') });
    }
  }
  return out;
}

/** The handler's source with comments removed (strings kept). */
export function source(file: string): string {
  return stripComments(readFileSync(file, 'utf8'));
}
