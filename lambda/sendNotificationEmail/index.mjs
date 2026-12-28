/**
 * sendNotificationEmail Lambda
 * NH ticket: NH-notification-emails
 *
 * Triggered by EventBridge events on the naleko-onboarding bus:
 *   - document.reviewed  (HR's decision: PASSED | FAILED)
 *   - document.waiting   (ONB-07: a document was read and waits for HR)
 *   - onboarding.completed
 *
 * Email routing:
 *   PASSED         → employee: "Your [doc type] has been approved ✓"
 *   FAILED         → employee: "Your [doc type] needs a new copy" (ONB-20; HR's reason is not in it)
 *   PASSED, FAILED → nothing for a test employee
 *   waiting        → the employee's HR partner, else HR_EMAIL: "Document to check: [name], [doc type]"
 *                    (nothing for a test employee)
 *   completed      → employee: "🎉 Onboarding complete — you're all set!", only when the employee is VERIFIED
 */

import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import postmark from 'postmark';
import { Logger } from '@aws-lambda-powertools/logger';
import { ownsItem, legacyCompany } from '../shared/tenant.mjs';
import { Tracer } from '@aws-lambda-powertools/tracer';
import { isRobotEmail } from '../shared/ai-guard.mjs';
import { modulesOf } from '../shared/modules.mjs';
import { companyName } from '../shared/company.mjs';
import { CompanyNameMissing, senderLine } from '../shared/sender.mjs';

const dynamo = new DynamoDBClient({ region: 'af-south-1' });
const logger = new Logger({ serviceName: 'sendNotificationEmail' });
const tracer = new Tracer({ serviceName: 'sendNotificationEmail' });

// BE-15: a setting that names one environment has no fallback value. A missing
// one stops the Lambda when it starts, with one clear line in the log.
function requireSetting(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing setting ${name}`);
    throw new Error(`Missing setting ${name}`);
  }
  return value;
}

const EMPLOYEES_TABLE = process.env.EMPLOYEES_TABLE || 'employees';
const DOCUMENTS_TABLE = process.env.DOCUMENTS_TABLE || 'documents';
const HR_EMAIL = requireSetting('HR_EMAIL');
const SENDER_EMAIL = requireSetting('POSTMARK_SENDER_EMAIL');
const LOGIN_URL = requireSetting('LOGIN_URL');

// Lazy-initialised Postmark client
let mailClient = null;
function getMailClient() {
  if (!mailClient && process.env.POSTMARK_API_TOKEN) {
    mailClient = new postmark.ServerClient(process.env.POSTMARK_API_TOKEN);
  }
  return mailClient;
}

// ─── DynamoDB helpers ────────────────────────────────────────────────────────

/** TEN-02: the employee only when they belong to the event's company (detail.tenant_id; the legacy company for an event without one). */
async function getEmployee(employeeId, tenantId) {
  const result = await dynamo.send(new GetItemCommand({
    TableName: EMPLOYEES_TABLE,
    Key: { employee_id: { S: employeeId } },
    ProjectionExpression: 'employee_id, email, first_name, last_name, hr_staff_email, stage, tenant_id',
  }));
  if (!result.Item) return null;
  if (!ownsItem(result.Item, tenantId ?? legacyCompany())) {
    logger.warn('Event company does not match the employee: nothing sent', { employee_id: employeeId });
    return null;
  }
  return {
    employee_id: result.Item.employee_id?.S,
    email:       result.Item.email?.S,
    first_name:  result.Item.first_name?.S || '',
    last_name:   result.Item.last_name?.S  || '',
    hr_staff_email: result.Item.hr_staff_email?.S || '',
    stage:       result.Item.stage?.S || '',
  };
}

async function getDocument(employeeId, documentId) {
  const result = await dynamo.send(new QueryCommand({
    TableName: DOCUMENTS_TABLE,
    KeyConditionExpression: 'employee_id = :eid AND document_id = :did',
    ExpressionAttributeValues: {
      ':eid': { S: employeeId },
      ':did': { S: documentId },
    },
    ProjectionExpression: 'document_id, document_type',
  }));
  if (!result.Items || result.Items.length === 0) return null;
  return {
    document_id:   result.Items[0].document_id?.S,
    document_type: result.Items[0].document_type?.S || 'document',
  };
}

// ─── Email helpers ───────────────────────────────────────────────────────────

/** Format document_type for display: "SA_ID" → "SA ID", "PAYSLIP" → "Payslip" */
function formatDocType(raw) {
  if (!raw) return 'document';
  return raw.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

const DOC_TYPE_NAMES = {
  NATIONAL_ID: 'National ID',
  BANK_CONFIRMATION: 'Bank confirmation',
  MATRIC_CERTIFICATE: 'Matric certificate',
  TERTIARY_QUALIFICATION: 'Tertiary qualification',
};
// ONB-20: the names the person sees for each type, as the rows on their checklist say them.
const KIT_TYPE_NAMES = {
  NATIONAL_ID: 'National ID',
  BANK_CONFIRMATION: 'Bank account confirmation letter',
  MATRIC_CERTIFICATE: 'Matric certificate',
  TERTIARY_QUALIFICATION: 'Tertiary qualifications',
};
const CHECK_WORDS = { MATCHES: 'Matches', NEEDS_A_LOOK: 'Needs a look', DOESNT_MATCH: "Doesn't match" };

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** NH-403: the company's name and sender line. No name: nothing is sent and the run is tried again. */
async function companySender(companyId, employeeId) {
  const company = await companyName(companyId);
  const from = senderLine(company, SENDER_EMAIL);
  if (!from) {
    logger.error('NO_COMPANY_NAME', { tenant_id: String(companyId ?? ''), employee_id: employeeId });
    throw new CompanyNameMissing();
  }
  return { company, from };
}

async function sendEmail({ from, to, subject, textBody, htmlBody }) {
  const client = getMailClient();
  if (!client) {
    logger.warn('Postmark client not initialised — POSTMARK_API_TOKEN missing', { to, subject });
    return;
  }
  try {
    await client.sendEmail({
      From:     from,
      To:       to,
      Subject:  subject,
      TextBody: textBody,
      HtmlBody: htmlBody,
    });
    logger.info('Email sent', { to, subject });
  } catch (err) {
    logger.error('Postmark sendEmail failed', { to, subject, error: err.message });
    throw err;
  }
}

// ─── Event handlers ──────────────────────────────────────────────────────────

async function handleDocumentReviewed(detail) {
  const { employee_id, document_id, decision } = detail;

  if (!employee_id || !decision) {
    logger.warn('document.reviewed missing required fields', { detail });
    return;
  }

  const employee = await getEmployee(employee_id, detail.tenant_id);
  if (!employee) {
    logger.warn('Employee not found', { employee_id });
    return;
  }

  // ONB-20: a test employee never gets a decision email, accepted or sent back.
  if (isRobotEmail(employee.email)) {
    logger.info('Decision email skipped: test employee', { employee_id });
    return;
  }

  // Fetch document for the human-readable doc type label
  let docTypeLabel = 'document';
  let docType = '';
  if (document_id) {
    const doc = await getDocument(employee_id, document_id);
    if (doc) {
      docType = doc.document_type;
      docTypeLabel = formatDocType(doc.document_type);
    }
  }

  const fullName = `${employee.first_name} ${employee.last_name}`.trim() || 'Employee';

  const companyId = detail.tenant_id ?? legacyCompany();

  switch (decision) {
    case 'PASSED': {
      const { company, from } = await companySender(companyId, employee_id);
      await sendEmail({
        from,
        to:      employee.email,
        subject: `✓ Your ${docTypeLabel} has been approved`,
        textBody: [
          `Hi ${employee.first_name || fullName},`,
          '',
          `Great news — your ${docTypeLabel} has been reviewed and approved.`,
          '',
          'If you have any remaining documents to upload, please log in to continue your onboarding.',
          '',
          `Login: ${LOGIN_URL}`,
          '',
          `${company} HR`,
        ].join('\n'),
        htmlBody: `
          <p>Hi ${escapeHtml(employee.first_name || fullName)},</p>
          <p>Great news — your <strong>${escapeHtml(docTypeLabel)}</strong> has been reviewed and <strong style="color:#16a34a">approved ✓</strong>.</p>
          <p>If you have any remaining documents to upload, please log in to continue your onboarding.</p>
          <p><a href="${LOGIN_URL}">Log in to HR Portal</a></p>
          <p>${escapeHtml(company)} HR</p>
        `,
      });
      break;
    }

    case 'FAILED': {
      // ONB-20: one email saying a document needs a new copy. HR's reason is not in it: the person
      // reads it after signing in. Every value that goes into the HTML is escaped.
      const typeName = KIT_TYPE_NAMES[docType];
      const firstName = employee.first_name.trim();
      // No approved words exist for a missing first name or an unknown document type: send nothing.
      if (!typeName || !firstName) {
        logger.warn('Sent-back email skipped: first name or document type missing', { employee_id, errorName: 'MissingEmailDetail' });
        return;
      }
      const { company, from } = await companySender(companyId, employee_id);
      await sendEmail({
        from,
        to:      employee.email,
        subject: `Your ${typeName} needs a new copy`,
        textBody: [
          `Hi ${firstName}. HR asked for a new copy of your ${typeName}. Sign in to see why and upload a new one.`,
          LOGIN_URL,
          '',
          company,
        ].join('\n'),
        htmlBody: `
          <p>Hi ${escapeHtml(firstName)}. HR asked for a new copy of your ${escapeHtml(typeName)}. Sign in to see why and upload a new one.</p>
          <p><a href="${escapeHtml(LOGIN_URL)}">${escapeHtml(LOGIN_URL)}</a></p>
          <p>${escapeHtml(company)}</p>
        `,
      });
      break;
    }

    default:
      logger.warn('Unknown decision — no email sent', { decision, employee_id, document_id });
  }
}

/**
 * ONB-07: HR hears once about every document that arrives, whatever Batsi found. The email carries the
 * person's name, the document type name and the check word, and nothing read from the document.
 */
async function handleDocumentWaiting(detail) {
  const { employee_id, document_type, check } = detail;
  if (!employee_id) {
    logger.warn('document.waiting missing employee_id', { detail });
    return;
  }

  const employee = await getEmployee(employee_id, detail.tenant_id);
  if (!employee) {
    logger.warn('Employee not found for document.waiting', { employee_id });
    return;
  }
  if (isRobotEmail(employee.email)) {
    logger.info('HR email skipped: test employee', { employee_id });
    return;
  }

  const fullName = `${employee.first_name} ${employee.last_name}`.trim() || 'Employee';
  const typeName = DOC_TYPE_NAMES[document_type] || formatDocType(document_type);
  const checkWord = CHECK_WORDS[check] || CHECK_WORDS.NEEDS_A_LOOK;
  const to = employee.hr_staff_email.trim() || HR_EMAIL;

  const { from } = await companySender(detail.tenant_id ?? legacyCompany(), employee_id);

  await sendEmail({
    from,
    to,
    subject: `Document to check: ${fullName}, ${typeName}`,
    textBody: [
      `${fullName} uploaded a ${typeName}.`,
      `Batsi's check: ${checkWord}.`,
      'The document waits for an HR decision before it counts.',
      `Sign in to Naleko People to decide: ${LOGIN_URL}`,
      '',
      'Naleko People',
    ].join('\n'),
    htmlBody: `
      <p>${escapeHtml(fullName)} uploaded a ${escapeHtml(typeName)}.</p>
      <p>Batsi's check: ${escapeHtml(checkWord)}.</p>
      <p>The document waits for an HR decision before it counts.</p>
      <p>Sign in to Naleko People to decide: <a href="${LOGIN_URL}">${LOGIN_URL}</a></p>
      <p>Naleko People</p>
    `,
  });
}

async function handleOnboardingCompleted(detail) {
  const { employee_id } = detail;
  if (!employee_id) {
    logger.warn('onboarding.completed missing employee_id', { detail });
    return;
  }

  const employee = await getEmployee(employee_id, detail.tenant_id);
  if (!employee) {
    logger.warn('Employee not found for onboarding.completed', { employee_id });
    return;
  }

  // ONB-07: Step Functions publishes this after the first document is read. Only a VERIFIED
  // employee (HR accepted the documents) hears that onboarding is complete.
  if (employee.stage !== 'VERIFIED') {
    logger.info('Onboarding complete email skipped: not verified', { employee_id, stage: employee.stage });
    return;
  }
  if (isRobotEmail(employee.email)) {
    logger.info('Onboarding complete email skipped: test employee', { employee_id });
    return;
  }

  const firstName = employee.first_name || 'there';

  const { company, from } = await companySender(detail.tenant_id ?? legacyCompany(), employee_id);

  await sendEmail({
    from,
    to:      employee.email,
    subject: '🎉 Onboarding complete — welcome to the team!',
    textBody: [
      `Hi ${firstName},`,
      '',
      'Congratulations — your onboarding is complete! All your documents have been verified and you are good to go.',
      '',
      `You can log in to the HR portal at any time here: ${LOGIN_URL}`,
      '',
      'Welcome aboard,',
      `${company} HR`,
    ].join('\n'),
    htmlBody: `
      <p>Hi ${escapeHtml(firstName)},</p>
      <p>🎉 <strong>Congratulations — your onboarding is complete!</strong></p>
      <p>All your documents have been verified and you are good to go.</p>
      <p><a href="${LOGIN_URL}">Log in to HR Portal</a></p>
      <p>Welcome aboard,<br>${escapeHtml(company)} HR</p>
    `,
  });
}

// ─── Main handler ────────────────────────────────────────────────────────────

export const handler = async (event) => {
  tracer.putAnnotation('operation', 'sendNotificationEmail');
  logger.info('Event received', { detailType: event['detail-type'], source: event.source });

  const detailType = event['detail-type'];
  const detail = event.detail || {};

  // NH-395 (D-395.9): only for a company that is ACTIVE with Onboarding on (the legacy company for an event with none);
  // otherwise nothing is read, written or sent, and one line names the company.
  const companyId = detail.tenant_id ?? legacyCompany();
  if (!(await modulesOf(companyId)).includes('onboarding')) {
    console.log(JSON.stringify({ message: 'Company off; nothing sent', tenant_id: String(companyId ?? '') }));
    return;
  }

  try {
    switch (detailType) {
      case 'document.reviewed':
        await handleDocumentReviewed(detail);
        break;
      case 'document.waiting':
        await handleDocumentWaiting(detail);
        break;
      case 'onboarding.completed':
        await handleOnboardingCompleted(detail);
        break;
      default:
        logger.warn('Unhandled detail-type', { detailType });
    }
  } catch (err) {
    logger.error('Handler error', { detailType, error: err.message, stack: err.stack });
    // Re-throw so EventBridge retries (if DLQ is configured)
    throw err;
  }
};
