import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, blocks, stripComments } from '../infra-harness';
import { STACKS, filesOf, policyLines, resourcesOf } from '../rec-04/iam';

/**
 * NH-435: the Terraform the proof-file tests read: the documents bucket's lifecycle rules (AC-4) and the IAM lines of the three roles that
 * tag or close a proof file (AC-11). Judges content (the rule's filter, tag and days; the action, resource and conditions of a line), never
 * the text of the file or a whole role list (standing line 14).
 */
export { REPO, STACKS, policyLines };
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');

export type Rule = {
  id: string; status: string;
  /** The rule-level `prefix` outside any filter (the old shape): must never be used. */
  ruleLevelPrefix: string | undefined;
  /** `filter {}` with nothing in it. */
  emptyFilter: boolean;
  /** The prefix of the filter, whether written `filter { prefix = ... }` or `filter { and { prefix = ... } }`. */
  prefix: string | undefined;
  /** The tags of the filter (`and { tags = { k = "v" } }` or `filter { tag { key value } }`), as "k=v". */
  tags: string[];
  expirationDays: number | undefined; expiredDeleteMarker: boolean; noncurrentDays: number | undefined; transitions: number; other: string[];
};

/** The bodies of the blocks called `name` that sit directly inside `body` (depth 0), in order. */
export function nested(body: string, name: string): string[] {
  const out: string[] = [];
  const src = stripComments(body);
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"') { i++; while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1; continue; }
    if (depth === 0) {
      const m = new RegExp(`^[ \\t]*${name}[ \\t]*\\{`, 'm').exec(src.slice(i));
      const atLineStart = i === 0 || src[i - 1] === '\n';
      if (atLineStart && m && m.index === 0) {
        const open = i + m[0].length - 1;
        let d = 0; let j = open;
        for (; j < src.length; j++) {
          const ch = src[j]!;
          if (ch === '"') { j++; while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1; continue; }
          if (ch === '{') d++; else if (ch === '}') { d--; if (d === 0) break; }
        }
        out.push(src.slice(open + 1, j));
        i = j;
        continue;
      }
    }
    if (c === '{') depth++; else if (c === '}') depth--;
  }
  return out;
}
const unq = (v: string | undefined): string | undefined => (v === undefined ? undefined : v.replace(/^"|"$/g, ''));
const tagsOf = (body: string): string[] => {
  const t = attributes(body).get('tags');
  const fromMap = t ? [...t.matchAll(/([A-Za-z0-9_-]+)="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`) : [];
  const fromBlocks = nested(body, 'tag').map((b) => { const a = attributes(b); return `${unq(a.get('key'))}=${unq(a.get('value'))}`; });
  return [...fromMap, ...fromBlocks].sort();
};
/** The lifecycle rules of every aws_s3_bucket_lifecycle_configuration that names `aws_s3_bucket.document_uploads` (or the bucket by name), in both stacks. */
export function bucketConfigs(): { stack: string; label: string; rules: Rule[] }[] {
  return STACKS.flatMap((stack) => resourcesOf(stack, 'aws_s3_bucket_lifecycle_configuration')
    .filter((b) => /aws_s3_bucket\.document_uploads\b|document_uploads_bucket|document-ocr-verification-uploads|document-uploads/.test(attributes(b.body).get('bucket') ?? ''))
    .map((b) => ({ stack, label: b.labels[1]!, rules: nested(b.body, 'rule').map((body): Rule => {
      const a = attributes(body);
      const filter = nested(body, 'filter');
      const f = filter[0] ?? '';
      const and = nested(f, 'and')[0];
      const exp = nested(body, 'expiration')[0];
      const non = nested(body, 'noncurrent_version_expiration')[0];
      const eattr = exp ? attributes(exp) : undefined;
      const days = eattr?.get('days');
      return {
        id: unq(a.get('id')) ?? '', status: unq(a.get('status')) ?? '', ruleLevelPrefix: unq(a.get('prefix')),
        emptyFilter: filter.length === 1 && f.trim() === '', prefix: unq((and ? attributes(and) : attributes(f)).get('prefix')),
        tags: tagsOf(and ?? f), expirationDays: days === undefined ? undefined : Number(days), expiredDeleteMarker: eattr?.get('expired_object_delete_marker') === 'true',
        noncurrentDays: non ? Number(attributes(non).get('noncurrent_days')) : undefined, transitions: nested(body, 'transition').length,
        other: nested(body, 'abort_incomplete_multipart_upload').map(() => 'abort_incomplete_multipart_upload'),
      };
    }) })));
}
/** Every lifecycle configuration resource in either stack, whatever its bucket (to see none sits on the documents bucket by another name). */
export const allLifecycleResources = () => STACKS.flatMap((stack) => resourcesOf(stack, 'aws_s3_bucket_lifecycle_configuration').map((b) => ({ stack, label: b.labels[1]!, bucket: attributes(b.body).get('bucket') ?? '' })));

export const PREFIX = '${aws_s3_bucket.document_uploads.arn}/person-requests/*';
export const KEY = 'module.kms_pii.key_arn';
export const VIA_S3 = '{"StringEquals":{"kms:ViaService":"s3.af-south-1.amazonaws.com","kms:EncryptionContext:aws:s3:arn":"aws_s3_bucket.document_uploads.arn"}}';
export const VIA_DDB = '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name"}}';
/** The lines of one role's policy that touch S3 or the key through S3, as policyLines prints them. */
export const s3Lines = (label: string): string[] => (policyLines()[`infra/${label}`]?.pairs ?? []).filter((l) => /^Allow s3:/.test(l) || /kms:ViaService":"s3\./.test(l)).sort();
/** The lines that reach the key some other way (direct, or through DynamoDB). */
export const keyOtherLines = (label: string): string[] => (policyLines()[`infra/${label}`]?.pairs ?? []).filter((l) => /^Allow kms:/.test(l) && !/kms:ViaService":"s3\./.test(l)).sort();

/** What each of the three roles holds for S3 after NH-435: today's lines and the new ones (D-435.2, AC-11). */
export const S3_EXPECTED: Record<string, string[]> = {
  my_request_proof_link: [`Allow s3:PutObject ${PREFIX} null`, `Allow s3:PutObjectTagging ${PREFIX} null`, `Allow kms:GenerateDataKey ${KEY} ${VIA_S3}`],
  my_requests: [`Allow s3:GetObject ${PREFIX} null`, `Allow s3:PutObject ${PREFIX} null`, `Allow s3:PutObjectTagging ${PREFIX} null`, `Allow kms:Decrypt ${KEY} ${VIA_S3}`, `Allow kms:GenerateDataKey ${KEY} ${VIA_S3}`],
  person_request_decide: [`Allow s3:GetObject ${PREFIX} null`, `Allow s3:PutObject ${PREFIX} null`, `Allow s3:PutObjectTagging ${PREFIX} null`, `Allow kms:Decrypt ${KEY} ${VIA_S3}`, `Allow kms:GenerateDataKey ${KEY} ${VIA_S3}`],
};
/** The lines of those roles that reach the key by any other way: exactly what NH-373 gave them (nothing direct is added). */
export const KEY_OTHER_EXPECTED: Record<string, string[]> = {
  my_request_proof_link: [`Allow kms:Decrypt ${KEY} ${VIA_DDB}`, `Allow kms:DescribeKey ${KEY} ${VIA_DDB}`],
  my_requests: [`Allow kms:Decrypt ${KEY} ${VIA_DDB}`, `Allow kms:DescribeKey ${KEY} ${VIA_DDB}`, `Allow kms:Encrypt ${KEY} null`, `Allow kms:GenerateDataKey ${KEY} ${VIA_DDB}`],
  person_request_decide: [`Allow kms:Decrypt ${KEY} ${VIA_DDB}`, `Allow kms:DescribeKey ${KEY} ${VIA_DDB}`, `Allow kms:GenerateDataKey ${KEY} ${VIA_DDB}`],
};
export { blocks, filesOf, resourcesOf };
