import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { A, LAMBDA, type Ask, type Caller } from './world';

/**
 * NH-395 step A: one valid request for every write route of the spec's section 4 table, sent by a caller of company A who holds the
 * role the route asks for. With no paused mark, each one gets past the role, company and body checks and reaches AWS today (the
 * "control" run of AC-A5 proves it, so a refusal with the mark is the pause and nothing else). Invented people and ids.
 */
export type WriteCase = { route: string; fn: string; caller: Caller; ask: Ask };

export const SUB = {
  hr: '5e0c1a95-0395-4a11-9b0e-hr0000000001', emp: '5e0c1a95-0395-4a11-9b0e-emp000000002', admin: '5e0c1a95-0395-4a11-9b0e-adm000000003',
  it: '5e0c1a95-0395-4a11-9b0e-it0000000004', mgr: '5e0c1a95-0395-4a11-9b0e-mgr000000005', owner: '5e0c1a95-0395-4a11-9b0e-own000000006',
};
export const MAIL = {
  hr: 'lindiwe.khumalo@sunbird-nh395.example', emp: 'sipho.ndlovu@sunbird-nh395.example', admin: 'thandeka.mokoena@sunbird-nh395.example',
  it: 'kagiso.molefe@sunbird-nh395.example', mgr: 'pieter.vanwyk@sunbird-nh395.example', owner: 'nomsa.dube@sunbird-nh395.example',
};
export const HR: Caller = { sub: SUB.hr, email: MAIL.hr, groups: ['hr_staff', 'perm-recruitment'] };
export const EMP: Caller = { sub: SUB.emp, email: MAIL.emp, groups: ['employee'] };
export const ADMIN: Caller = { sub: SUB.admin, email: MAIL.admin, groups: ['admin', 'perm-it'] };
export const IT: Caller = { sub: SUB.it, email: MAIL.it, groups: ['naleko-it-provisioning', 'perm-it'] };
export const MGR: Caller = { sub: SUB.mgr, email: MAIL.mgr, groups: ['manager'] };

const PERSON = 'per-0395-0000-0000-0001';
const REQ = 'req_0193b3c1-0000-7000-8000-000000000395';
const EMPLOYEE = 'EMP-0395-0001';
const VERIFICATION = 'ver-0395-0001';
const TASK = 'task-0395-0001';
const BUNDLE = 'bundle-0395-0001';
const KEY = (n: string) => ({ 'idempotency-key': `0b5e0395-0000-4000-8000-${n.padStart(12, '0')}` });

export const WRITES: WriteCase[] = [
  // Records
  { route: 'PATCH /v1/people/{id}', fn: 'personUpdate', caller: HR, ask: { path: { id: PERSON }, body: { expected_version: 3, set: { preferred_name: 'Lindi' } } } },
  { route: 'POST /v1/people/{id}/job-changes', fn: 'personChangeJob', caller: HR, ask: { path: { id: PERSON }, body: { expected_version: 3, effective_from: '2026-12-20', reason: 'Promotion', job: { job_title: 'Team lead' } } } },
  { route: 'POST /v1/people/{id}/requests/{request_id}/decide', fn: 'personRequestDecide', caller: HR, ask: { path: { id: PERSON, request_id: REQ }, body: { decision: 'decline', reason: 'The proof does not match.' } } },
  { route: 'POST /v1/me/requests', fn: 'myRequests', caller: EMP, ask: { body: { request_type: 'legal_name', value: { first_name: 'Sipho', last_name: 'Ndlovu-Mbeki' }, proof_id: 'prf_abcdefghijklmnopqrstuvwxya' } } },
  { route: 'POST /v1/me/requests/{request_id}/cancel', fn: 'myRequests', caller: EMP, ask: { path: { request_id: REQ } } },
  { route: 'POST /v1/me/requests/proof-link', fn: 'myRequestProofLink', caller: EMP, ask: { body: { request_type: 'legal_name', fileName: 'marriage-certificate.pdf', contentType: 'application/pdf', fileSize: 20480 } } },
  { route: 'PATCH /v1/me/details', fn: 'updateMyDetails', caller: EMP, ask: { body: { version: 2, phone: '081 234 5678' } } },
  // Onboarding
  { route: 'POST /v1/employees', fn: 'createEmployee', caller: HR, ask: { headers: KEY('1'), body: { firstName: 'Ayanda', lastName: 'Zulu', email: 'ayanda.zulu@sunbird-nh395.example', phone: '+27821234567', department: 'Operations', jobTitle: 'Baker', startDate: '2027-01-11', hrPartnerSub: SUB.hr } } },
  { route: 'POST /v1/employees/{id}/invite', fn: 'resendInvite', caller: HR, ask: { path: { id: EMPLOYEE } } },
  { route: 'POST /v1/employees/{employee_id}/documents/upload-url', fn: 'generateDocumentUploadUrl', caller: HR, ask: { path: { employee_id: EMPLOYEE }, body: { documentType: 'NATIONAL_ID', fileName: 'id.pdf', contentType: 'application/pdf', fileSize: 20480 } } },
  { route: 'POST /v1/me/documents/upload-url', fn: 'createMyUploadLink', caller: EMP, ask: { body: { documentType: 'NATIONAL_ID', fileName: 'id.pdf', contentType: 'application/pdf', fileSize: 20480 } } },
  { route: 'PATCH /v1/verifications/{id}/review', fn: 'reviewDocumentVerification', caller: HR, ask: { path: { id: VERIFICATION }, headers: KEY('2'), body: { decision: 'PASSED', notes: 'Looks right' } } },
  { route: 'POST /v1/verifications/{id}/external', fn: 'triggerExternalVerification', caller: HR, ask: { path: { id: VERIFICATION }, body: {} } },
  { route: 'POST /v1/me/consent', fn: 'recordConsent', caller: EMP, ask: { body: { version: '2026-11' } } },
  { route: 'POST /v1/employees/{id}/assess-risk', fn: 'classifyOnboardingRisk', caller: HR, ask: { path: { id: EMPLOYEE } } },
  { route: 'POST /v1/it/tasks/{taskId}/claim', fn: 'claimItTask', caller: ADMIN, ask: { path: { taskId: TASK } } },
  { route: 'POST /v1/it/tasks/{taskId}/release', fn: 'releaseItTask', caller: IT, ask: { path: { taskId: TASK }, body: { reason: 'busy' } } },
  { route: 'POST /v1/it/tasks/{taskId}/complete', fn: 'completeItTask', caller: IT, ask: { path: { taskId: TASK }, body: { assetReference: 'ASSET-1', fulfilmentMethod: 'ISSUED' } } },
  { route: 'POST /v1/provisioning/bundles', fn: 'createProvisioningBundle', caller: ADMIN, ask: { body: { candidateId: 'CAND-0395', candidateName: 'Ayanda Zulu', candidateRole: 'Baker', startDate: '2027-01-11', items: [{ type: 'LAPTOP', label: 'Laptop', queue: 'Laptops' }] } } },
  { route: 'POST /v1/provisioning/bundles/{bundleId}/approve', fn: 'approveProvisioningBundle', caller: ADMIN, ask: { path: { bundleId: BUNDLE } } },
  { route: 'PATCH /v1/provisioning/bundles/{bundleId}', fn: 'updateProvisioningBundle', caller: ADMIN, ask: { path: { bundleId: BUNDLE }, body: { department: 'Operations' } } },
  // Admin
  { route: 'POST /v1/admin/users', fn: 'adminCreateUser', caller: ADMIN, ask: { body: { email: 'ayanda.zulu@sunbird-nh395.example', givenName: 'Ayanda', familyName: 'Zulu', role: 'employee', permissions: [] } } },
  { route: 'PUT /v1/admin/users/{userId}', fn: 'adminUpdateUser', caller: ADMIN, ask: { path: { userId: SUB.emp }, body: { role: 'manager', permissions: [] } } },
  { route: 'DELETE /v1/admin/users/{userId}', fn: 'adminDeactivateUser', caller: ADMIN, ask: { path: { userId: SUB.emp } } },
  { route: 'POST /v1/admin/company/departments', fn: 'manageDepartments', caller: ADMIN, ask: { headers: KEY('3'), body: { name: 'Bakery floor' } } },
  { route: 'PATCH /v1/admin/company/departments/{id}', fn: 'manageDepartments', caller: ADMIN, ask: { path: { id: 'dep_01MA0EM4HE85HCYP78RBVA43ZD' }, body: { name: 'Bakery floor', expected_version: 1 } } },
  { route: 'PATCH /v1/admin/company/details', fn: 'manageCompany', caller: ADMIN, ask: { body: { version: 1, colour: '00668D' } } },
  { route: 'PUT /v1/admin/company/offer-approvers/{personId}', fn: 'adminOfferApprovers', caller: ADMIN, ask: { path: { personId: SUB.mgr }, body: { approve_offers: true } } },
  { route: 'PUT /v1/admin/company/ask-batsi', fn: 'adminSetAskBatsi', caller: ADMIN, ask: { body: { enabled: true } } },
  // Ask Batsi chats: deleting is not module-gated (CHAT-02 keeps it open while the switch is off), so it refuses here (T-395.1).
  { route: 'DELETE /v1/chats', fn: 'askBatsiChats', caller: HR, ask: {} },
  { route: 'DELETE /v1/chats/{id}', fn: 'askBatsiChats', caller: HR, ask: { path: { id: 'conv_01JNH395CHAT0000000000000A' } } },
];

export const handlerOf = (fn: string): string => {
  const mjs = join(LAMBDA, fn, 'index.mjs');
  return existsSync(mjs) ? mjs : join(LAMBDA, fn, 'index.js');
};
export { A };
