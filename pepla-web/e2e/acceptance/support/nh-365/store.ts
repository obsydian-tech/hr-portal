import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * NH-365: a stand-in core-people table that runs the builder's commands the way DynamoDB does (AC-8, AC-12).
 * TransactWriteItems is all or nothing: every ConditionExpression is judged on the items as they were before the
 * transaction, one failed condition cancels it and writes nothing, and one transaction may not touch an item twice.
 * UpdateItem on a missing item starts from its key, as DynamoDB does. Unused or missing expression names and
 * values are refused, as DynamoDB refuses them. A key attribute may not be changed by an update.
 * The expression readers are copied from rec-16's fake (fake-aws/expression.mjs, update.mjs).
 */
export type AV = Record<string, any>;
export type Item = Record<string, AV>;
export class Refused extends Error { constructor(public code: string, message: string) { super(message); this.name = code; } }

let readers: { compile: (e: string, n?: unknown, v?: unknown) => (row: Item) => boolean; applyUpdate: (i: Item, e: string, n?: unknown, v?: unknown) => Item } | undefined;
export async function loadReaders() {
  if (!readers) {
    const ex = await import(pathToFileURL(join(__dirname, 'fake-aws', 'expression.mjs')).href);
    const up = await import(pathToFileURL(join(__dirname, 'fake-aws', 'update.mjs')).href);
    readers = { compile: ex.compile, applyUpdate: up.applyUpdate };
  }
  return readers;
}

const keyText = (k: Item) => `${k['pk']?.S}|${k['sk']?.S}`;

function usedTokens(texts: (string | undefined)[], prefix: string): Set<string> {
  const re = prefix === '#' ? /#[A-Za-z0-9_]+/g : /:[A-Za-z0-9_]+/g;
  return new Set(texts.flatMap((t) => [...String(t ?? '').matchAll(re)].map((m) => m[0])));
}
function checkExpressions(op: string, p: any) {
  const texts = [p.ConditionExpression, p.UpdateExpression];
  const names = usedTokens(texts, '#');
  const values = usedTokens(texts, ':');
  for (const n of Object.keys(p.ExpressionAttributeNames ?? {})) if (!names.has(n)) throw new Refused('ValidationException', `${op}: ExpressionAttributeNames has ${n} that is not used`);
  for (const v of Object.keys(p.ExpressionAttributeValues ?? {})) if (!values.has(v)) throw new Refused('ValidationException', `${op}: ExpressionAttributeValues has ${v} that is not used`);
  for (const n of names) if (!(n in (p.ExpressionAttributeNames ?? {}))) throw new Refused('ValidationException', `${op}: ${n} is not defined`);
  for (const v of values) if (!(v in (p.ExpressionAttributeValues ?? {}))) throw new Refused('ValidationException', `${op}: ${v} is not defined`);
  // `status` and `version` are DynamoDB reserved words: used bare, DynamoDB refuses the expression.
  for (const t of texts) if (t && /(^|[^#:\w])(status|version)\b/i.test(t.replace(/"[^"]*"/g, ''))) throw new Refused('ValidationException', `${op}: reserved word used without a name: ${t}`);
}

export class Store {
  items = new Map<string, Item>();
  constructor(public table: string) {}
  get(pk: string, sk: string): Item | undefined { return this.items.get(`${pk}|${sk}`); }
  all(): Item[] { return [...this.items.values()]; }
  snapshot(): string { return JSON.stringify([...this.items.entries()].sort()); }

  /** Runs one command: { TransactItems }, an UpdateItem ({ Key, UpdateExpression }) or a PutItem ({ Item }). Throws Refused. */
  async run(cmd: any): Promise<void> {
    const { compile, applyUpdate } = await loadReaders();
    const ops: { kind: string; p: any }[] = cmd.TransactItems
      ? cmd.TransactItems.map((t: any) => { const k = Object.keys(t); if (k.length !== 1) throw new Refused('ValidationException', 'one action per transaction item'); return { kind: k[0]!, p: t[k[0]!] }; })
      : cmd.UpdateExpression ? [{ kind: 'Update', p: cmd }] : cmd.Item ? [{ kind: 'Put', p: cmd }] : (() => { throw new Refused('ValidationException', 'not a write command'); })();
    if (cmd.TransactItems && ops.length > 25) throw new Refused('ValidationException', 'more than 25 items in one transaction');
    const touched = new Set<string>();
    for (const { kind, p } of ops) {
      if (!['Put', 'Update', 'ConditionCheck', 'Delete'].includes(kind)) throw new Refused('ValidationException', `unknown action ${kind}`);
      if (p.TableName !== this.table) throw new Refused('ResourceNotFoundException', `table ${p.TableName}`);
      const key = kind === 'Put' ? { pk: p.Item?.pk, sk: p.Item?.sk } : p.Key;
      if (!key?.pk?.S || !key?.sk?.S) throw new Refused('ValidationException', `${kind}: no pk/sk`);
      const kt = keyText(key);
      if (touched.has(kt)) throw new Refused('ValidationException', 'Transaction request cannot include multiple operations on one item');
      touched.add(kt);
      checkExpressions(kind, p);
    }
    const reasons = ops.map(({ p, kind }) => {
      const key = kind === 'Put' ? { pk: p.Item.pk, sk: p.Item.sk } : p.Key;
      const cur = this.items.get(keyText(key));
      if (!p.ConditionExpression) return 'None';
      return compile(p.ConditionExpression, p.ExpressionAttributeNames, p.ExpressionAttributeValues)(cur ?? {}) ? 'None' : 'ConditionalCheckFailed';
    });
    if (reasons.some((r) => r !== 'None')) throw new Refused(cmd.TransactItems ? 'TransactionCanceledException' : 'ConditionalCheckFailedException', `cancelled [${reasons.join(', ')}]`);
    for (const { kind, p } of ops) {
      if (kind === 'Put') this.items.set(keyText({ pk: p.Item.pk, sk: p.Item.sk }), structuredClone(p.Item));
      else if (kind === 'Update') {
        const cur = this.items.get(keyText(p.Key)) ?? structuredClone(p.Key);
        const next = applyUpdate(cur, p.UpdateExpression, p.ExpressionAttributeNames, p.ExpressionAttributeValues);
        if (JSON.stringify(next['pk']) !== JSON.stringify(p.Key.pk) || JSON.stringify(next['sk']) !== JSON.stringify(p.Key.sk)) throw new Refused('ValidationException', 'an update changed a key attribute');
        this.items.set(keyText(p.Key), next);
      } else if (kind === 'Delete') this.items.delete(keyText(p.Key));
    }
  }

  /** A Query on a global secondary index (sparse: only items that carry the hash key, and the range key if the index has one). */
  queryIndex(hash: string, range: string | undefined, hashValue: string): Item[] {
    return this.all().filter((i) => i[hash]?.S === hashValue && (range === undefined || i[range] !== undefined));
  }
}

/** Plain value of an attribute value (S, N as number, BOOL, NULL, M, L). */
export function plain(a: AV | undefined): any {
  if (a === undefined) return undefined;
  if ('S' in a) return a.S;
  if ('N' in a) return Number(a.N);
  if ('BOOL' in a) return a.BOOL;
  if ('NULL' in a) return null;
  if ('M' in a) return Object.fromEntries(Object.entries(a.M as Item).map(([k, v]) => [k, plain(v)]));
  if ('L' in a) return (a.L as AV[]).map(plain);
  return a;
}
export const unmarshall = (i: Item) => Object.fromEntries(Object.entries(i).map(([k, v]) => [k, plain(v)]));
