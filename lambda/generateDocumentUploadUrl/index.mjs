import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { DynamoDBClient, PutItemCommand, GetItemCommand } from "@aws-sdk/client-dynamodb";
import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import { isHrOrOwner, isIdToken } from '../shared/hr-group.mjs';
import { groupsOf } from '../shared/document-check.mjs';
import { requireTenant, ownsItem, notFound } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';

// Newer AWS SDK versions (the Lambda runtime's) add a CRC32 checksum of an
// EMPTY body to presigned URLs by default. The browser then PUTs the real file,
// the checksum no longer matches, and S3 answers 400 (BadDigest). Only add a
// checksum when S3 requires one, so the presigned PUT works from the browser.
const s3 = new S3Client({ region: "af-south-1", requestChecksumCalculation: "WHEN_REQUIRED" });
const dynamodb = new DynamoDBClient({ region: "af-south-1" });

const logger = new Logger({ serviceName: 'generateDocumentUploadUrl' });
const tracer = new Tracer({ serviceName: 'generateDocumentUploadUrl' });

const BUCKET_NAME = process.env.UPLOAD_BUCKET ?? "document-ocr-verification-uploads";
const DOCUMENTS_TABLE = "documents";
const EMPLOYEES_TABLE = "employees";
const URL_EXPIRY_SECONDS = 900; // 15 minutes

const ALLOWED_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/jpg",
];

// NH-492: the same four as the app's own route (shared/upload-link.mjs).
const DOCUMENT_TYPES = ["NATIONAL_ID", "BANK_CONFIRMATION", "MATRIC_CERTIFICATE", "TERTIARY_QUALIFICATION"];

const handlerFn = async (event) => {
  logger.info('Handler invoked', {
    employeeId: event.pathParameters?.employee_id,
    httpMethod: event.requestContext?.http?.method,
  });
  tracer.putAnnotation('operation', 'generateDocumentUploadUrl');
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  const NOT_YOURS = 'You can only upload documents to your own record';
  if (!claims) return errorResponse(403, NOT_YOURS);
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return { ...refusal, headers: corsHeaders() };
  const paused = refuseWhilePaused(event);
  if (paused) return { ...paused, headers: corsHeaders() };

  try {
    const employeeId = event.pathParameters?.employee_id;
    if (!employeeId) {
      return errorResponse(400, "Missing path parameter: employee_id");
    }

    const body = event.body ? JSON.parse(event.body) : {};
    const { documentType, fileName, contentType } = body;

    if (!documentType || !fileName) {
      return errorResponse(400, "Missing required fields: documentType, fileName");
    }

    if (!DOCUMENT_TYPES.includes(documentType)) {
      return errorResponse(400, `documentType must be one of: ${DOCUMENT_TYPES.join(', ')}`);
    }

    const resolvedContentType = contentType || deriveContentType(fileName);
    if (!ALLOWED_CONTENT_TYPES.includes(resolvedContentType)) {
      return errorResponse(400, `Unsupported content type: ${resolvedContentType}. Allowed: ${ALLOWED_CONTENT_TYPES.join(', ')}`);
    }

    // NH-498: the name must be text, as on the app's own route; nothing is read or written before this.
    if (typeof fileName !== 'string') {
      return errorResponse(400, "fileName must be text");
    }

    // Validate employee exists, and that the caller is HR or that person
    const employee = await readEmployee(employeeId, tenantId);
    const isHr = isIdToken(claims) && groupsOf(claims).includes('hr_staff');
    if (!employee) {
      return isHr ? { ...notFound(), headers: corsHeaders() } : errorResponse(403, NOT_YOURS);
    }
    if (!isHrOrOwner(claims, employee)) return errorResponse(403, NOT_YOURS);

    // Generate document ID and S3 key
    const documentId = `doc_${Date.now()}`;
    const timestamp = new Date().toISOString();
    const s3Key = `uploads/${employeeId}/${documentType}/${documentId}_${cleanFileName(fileName)}`;

    // Write document record to DynamoDB as PENDING (before upload)
    await dynamodb.send(new PutItemCommand({
      TableName: DOCUMENTS_TABLE,
      Item: {
        employee_id:      { S: employeeId },
        document_id:      { S: documentId },
        document_type:    { S: documentType },
        s3_key:           { S: s3Key },
        file_name:        { S: fileName.slice(0, 200) },
        upload_timestamp: { S: timestamp },
        ocr_status:       { S: "PENDING" },
        verification_id:  { NULL: true },
        tenant_id:        { S: tenantId },
      },
    }));

    logger.info('Document record created', { documentId, documentType });

    // Generate presigned PUT URL
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: s3Key,
      ContentType: resolvedContentType,
    });

    const url = await getSignedUrl(s3, command, { expiresIn: URL_EXPIRY_SECONDS });

    logger.info('Presigned PUT URL generated', { documentId, expiresIn: URL_EXPIRY_SECONDS });

    return {
      statusCode: 200,
      headers: corsHeaders(),
      body: JSON.stringify({
        url,
        document_id: documentId,
        s3_key:      s3Key,
        expires_in:  URL_EXPIRY_SECONDS,
      }),
    };

  } catch (err) {
    logger.error('Unexpected error', { errorName: err?.name ?? 'Error' });
    return errorResponse(500, "Internal server error");
  }
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** TEN-02: the employee within the caller's company, or null (missing and another company's are the same). */
async function readEmployee(employeeId, tenantId) {
  const result = await dynamodb.send(new GetItemCommand({
    TableName: EMPLOYEES_TABLE,
    Key: { employee_id: { S: employeeId } },
    ProjectionExpression: 'email, user_sub, tenant_id',
  }));
  return ownsItem(result.Item, tenantId) ? { email: result.Item.email?.S ?? '', user_sub: result.Item.user_sub?.S ?? '' } : null;
}

/**
 * NH-498: the file name part of the S3 key, cleaned as cleanFileName in shared/upload-link.mjs does for the
 * app's own route (onb-06: this program does not import that file). Every character outside A-Z a-z 0-9 . _ -
 * becomes an underscore, at most 100 characters with a short extension kept, never empty, so the key always
 * has exactly four "/" parts, which is what processDocumentOCR reads.
 */
function cleanFileName(name) {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '_');
  if (cleaned === '') return 'file';
  if (cleaned.length <= 100) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 && cleaned.length - dot <= 11 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, 100 - ext.length) + ext;
}

function deriveContentType(fileName) {
  const ext = (String(fileName).split('.').pop() || '').toLowerCase();
  const map = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
  return map[ext] || 'application/octet-stream';
}

function corsHeaders() {
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}

function errorResponse(statusCode, message) {
  return {
    statusCode,
    headers: corsHeaders(),
    body: JSON.stringify({ error: message }),
  };
}

export const handler = tracer.captureAsyncFunction ? tracer.captureAsyncFunction(handlerFn) : handlerFn;
