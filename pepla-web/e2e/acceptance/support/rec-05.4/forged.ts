import { A } from '../rec-02/world';

/**
 * REC-05.4 AC-6: company A named in every header and query parameter a handler might wrongly read the company from. The support/rec-05
 * constants FORGED_HEADERS and FORGED_QUERY name company B (support/rec-05/world.ts) and that harness does not change, so this card has
 * its own, naming A: a B Admin sending these must still act as B.
 */
export const FORGED_HEADERS_A: Record<string, string> = { 'x-tenant-id': A, 'X-Tenant-Id': A, 'x-company-id': A, 'tenant-id': A, tenant_id: A, 'x-tenant': A };
export const FORGED_QUERY_A: Record<string, string> = { tenant_id: A, tenantId: A, company_id: A, companyId: A, company: A };
