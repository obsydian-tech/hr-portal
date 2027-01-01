/**
 * NH-545: the documents still waiting for an HR decision (ONB-13's rule, moved out of getDocumentVerifications). No check is read here:
 * the web's route adds it, the phone never gets it. Of an employee only the name and the start date are read.
 */
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { companyRows } from './company-rows.mjs';
import { hasFile } from './required-documents.mjs';
import { ownsItem } from './tenant.mjs';

const db = new DynamoDBClient({});
const FIELDS = ['employee_id', 'document_id', 'document_type', 'ocr_status', 'verification_id', 'hr_reviewed_at', 'upload_timestamp', 'uploaded_at', 'ocr_started_at', 'ocr_completed_at'];
const PERSON = ['employee_id', 'tenant_id', 'first_name', 'last_name', 'planned_start_date'];

/** Oldest first, no date last, then document_id: { doc, name, start_date, arrived_at }. */
export async function waitingRows(tenantId) {
  const waiting = (await companyRows('documents', tenantId, { project: FIELDS })).map((item) => unmarshall(item)).filter((doc) => !doc.hr_reviewed_at && hasFile(doc));
  const people = new Map();
  await Promise.all([...new Set(waiting.map((doc) => doc.employee_id))].map(async (id) => {
    const res = await db.send(new QueryCommand({
      TableName: 'employees', KeyConditionExpression: '#employee_id = :id', ExpressionAttributeValues: { ':id': { S: id } },
      ProjectionExpression: PERSON.map((f) => `#${f}`).join(', '), ExpressionAttributeNames: Object.fromEntries(PERSON.map((f) => [`#${f}`, f])), Select: 'SPECIFIC_ATTRIBUTES',
    }));
    people.set(id, ownsItem(res.Items?.[0], tenantId) ? unmarshall(res.Items[0]) : null);
  }));
  const rows = waiting.map((doc) => {
    const p = people.get(doc.employee_id);
    return { doc, name: p ? `${p.first_name} ${p.last_name}`.trim() : 'Unknown', start_date: p?.planned_start_date || null, arrived_at: doc.upload_timestamp ?? doc.uploaded_at ?? null };
  });
  return rows.sort((a, b) => {
    if (a.arrived_at !== b.arrived_at) {
      if (a.arrived_at === null) return 1;
      if (b.arrived_at === null) return -1;
      return Date.parse(a.arrived_at) - Date.parse(b.arrived_at) || (a.arrived_at < b.arrived_at ? -1 : 1);
    }
    return a.doc.document_id < b.doc.document_id ? -1 : a.doc.document_id > b.doc.document_id ? 1 : 0;
  });
}
