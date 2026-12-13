/**
 * NH-390 (MT-04): createCompany. No web address: no API route, no function URL. It is started only by someone allowed to invoke
 * it (Naleko's guided script today, MT-10's sign-up function later). The event IS the request: { action, ... }.
 *   create   { name, country, firstName, lastName, email, createdBy }  -> { ok, tenantId, adminSub }   (no link, no email)
 *   send     { tenantId }  the first link and the email (also the resend)  -> { ok, mode, sentTo, expiresAt, link? }
 *   check    { tenantId }  read only                                       -> { ok, complete, parts }
 *   cleanup  { email }     deletes one stuck sign-in, or refuses            -> { ok, deleted }
 * Every answer is { ok: true, ... } or { ok: false, refused: <code>, message } (a plain refusal) or { ok: false, failed: true, message }.
 */
import { Logger } from '@aws-lambda-powertools/logger';
import { isRobotEmail } from '../shared/ai-guard.mjs';
import { CompanyRefused, checkCompany, cleanupSignIn, createCompany, sendFirstLink } from '../shared/create-company.mjs';

const MODE = process.env.COMPANY_ADMIN_EMAIL_MODE;
if (MODE !== 'TEST_ADDRESS' && MODE !== 'ADMIN') throw new Error('Missing setting COMPANY_ADMIN_EMAIL_MODE (TEST_ADDRESS or ADMIN)');
if (!isRobotEmail(process.env.COMPANY_ADMIN_TEST_EMAIL ?? '')) throw new Error('Missing setting COMPANY_ADMIN_TEST_EMAIL (a @blackhole.postmarkapp.com address)');

const logger = new Logger({ serviceName: 'createCompany' });

export const handler = async (event) => {
  if (event?.requestContext || event?.rawPath || event?.httpMethod) return { ok: false, refused: 'NOT_FOR_THE_WEB', message: 'Not available here' };
  const action = event?.action;
  try {
    if (action === 'create') {
      const made = await createCompany(event, 'naleko-script');
      logger.info('Company created', { tenantId: made.tenantId, result: 'created' });
      return { ok: true, ...made };
    }
    if (action === 'send') return { ok: true, ...(await sendFirstLink(event)) };
    if (action === 'check') return { ok: true, ...(await checkCompany(event)) };
    if (action === 'cleanup') return { ok: true, ...(await cleanupSignIn(event)) };
    return { ok: false, refused: 'BAD_INPUT', message: 'Unknown action' };
  } catch (e) {
    if (e instanceof CompanyRefused) return { ok: false, refused: e.code, message: e.message };
    logger.error('Create company failed', { action: String(action), error: e?.name ?? 'Error', tenantId: typeof event?.tenantId === 'string' ? event.tenantId : '' });
    return { ok: false, failed: true, ...(action === 'send' ? { linkSent: false } : {}), message: action === 'send' ? 'Company made, link not sent' : 'Something went wrong' };
  }
};
