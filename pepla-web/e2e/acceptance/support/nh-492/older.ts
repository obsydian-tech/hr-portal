import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Child locks of NH-492 (cards/nh-492.md): what the older locks may let through, and nothing more.
 *
 * - onb-10 AC-9 and onb-20 AC-8 hold a hash of lambda/generateDocumentUploadUrl/index.mjs. withoutNh492 takes NH-492's two edits out, only when
 *   both are there, each exactly once, as edits.json has them (made from the practice build). Anything else is returned as it is, so those hashes
 *   still fail on any other change.
 * - ten-04 AC-5 holds a copy of the route's description. isNh492Types lets exactly one difference through: this route's list of types, and only
 *   when it is now the four.
 */
const FILE = 'lambda/generateDocumentUploadUrl/index.mjs';
const EDITS = JSON.parse(readFileSync(join(__dirname, 'edits.json'), 'utf8')) as [string, string][];

export function withoutNh492(file: string, src: string): string {
  if (file.replace(/^\.?\//, '') !== FILE) return src;
  if (!EDITS.every(([mine]) => src.split(mine).length === 2)) return src;
  return EDITS.reduce((s, [mine, was]) => s.replace(mine, () => was), src);
}

export const FOUR = ['NATIONAL_ID', 'BANK_CONFIRMATION', 'MATRIC_CERTIFICATE', 'TERTIARY_QUALIFICATION'];
export const ROUTE_PATH = '/v1/employees/{employee_id}/documents/upload-url';

/** The list of types the description gives for this route's documentType. */
export const typesOf = (paths: Record<string, any>): unknown =>
  paths[ROUTE_PATH]?.post?.requestBody?.content?.['application/json']?.schema?.properties?.documentType?.enum;
/** The same types, in any order, each once. */
export const isTheFour = (types: unknown): boolean => Array.isArray(types) && JSON.stringify([...types].sort()) === JSON.stringify([...FOUR].sort());

export const isNh492Types = (change: string, paths: Record<string, any>): boolean =>
  change === `POST ${ROUTE_PATH}.requestBody.content.application/json.schema.properties.documentType.enum` && isTheFour(typesOf(paths));
