/**
 * NH-52: Unit tests for tool-resolver.mjs
 *
 * Test coverage:
 *  1. URL construction — all 6 read tools build the correct URL
 *  2. staff_id scoping (NH-53) — list_employees & query_audit_log always include staffId
 *  3. HITL gate — onboard_new_employee never calls agentPost / agentGet
 *  4. Unknown tool — resolveToolCall throws a descriptive error
 *  5. agentPost called for assess_employee_risk (not agentGet)
 */

import { jest } from '@jest/globals';

// ─── Mock Secrets Manager ────────────────────────────────────────────────────
jest.unstable_mockModule('@aws-sdk/client-secrets-manager', () => {
  const GetSecretValueCommand = jest.fn().mockImplementation((args) => args);
  const SecretsManagerClient  = jest.fn().mockImplementation(() => ({
    send: jest.fn().mockResolvedValue({ SecretString: 'test-api-key-123' }),
  }));
  return { SecretsManagerClient, GetSecretValueCommand };
});

// ─── Mock the shared Recruitment files (REC-10): they reach DynamoDB and have their own acceptance tests ─────
jest.unstable_mockModule('../../shared/recruitment-access.mjs', () => ({ isRecruiter: jest.fn(() => false), callerId: jest.fn(() => 'p1') }));
jest.unstable_mockModule('../../shared/modules.mjs', () => ({ requireModule: jest.fn(async () => null) }));
jest.unstable_mockModule('../../shared/proposals.mjs', () => ({ proposeAction: jest.fn(async () => ({ error_code: 'UNAVAILABLE' })) }));
jest.unstable_mockModule('../../shared/recruitment-actions/candidate-list.mjs', () => ({ listCandidates: jest.fn(async () => ({})) }));
jest.unstable_mockModule('../../shared/recruitment-actions/roles-read.mjs', () => ({ listRoles: jest.fn(async () => ({})) }));

// ─── Mock fetch ───────────────────────────────────────────────────────────────
const mockFetch = jest.fn();
global.fetch = mockFetch;

function mockOkJson(payload) {
  mockFetch.mockResolvedValueOnce({
    ok:   true,
    json: async () => payload,
  });
}

// ─── Import module under test (AFTER mocks) ──────────────────────────────────
const { resolveToolCall, TOOL_MAP, agentGet, agentPost } = await import('../tool-resolver.mjs');

// ─── Constants ────────────────────────────────────────────────────────────────
const CONTEXT = { staffId: 'AS00004' };
const BASE    = 'https://fou21cj8tj.execute-api.af-south-1.amazonaws.com/agent/v1';

beforeEach(() => {
  mockFetch.mockReset();
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. URL construction
// ─────────────────────────────────────────────────────────────────────────────

describe('URL construction', () => {
  test('list_employees — reads the company list with limit only (CHAT-09)', async () => {
    mockOkJson([]);
    await resolveToolCall('list_employees', { limit: 10 }, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/employees?limit=200`);
  });

  test('list_employees — no limit reads the same way (CHAT-09)', async () => {
    mockOkJson([]);
    await resolveToolCall('list_employees', {}, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/employees?limit=200`);
  });

  test('get_employee — builds correct path', async () => {
    mockOkJson({ id: 'EMP-0000012' });
    await resolveToolCall('get_employee', { id: 'EMP-0000012' }, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/employees/EMP-0000012`);
  });

  test('list_verifications — with status and limit', async () => {
    mockOkJson([]);
    await resolveToolCall('list_verifications', { status: 'FAILED', limit: 20 }, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/verifications?status=FAILED&limit=20`);
  });

  test('list_verifications — no args produces empty qs', async () => {
    mockOkJson([]);
    await resolveToolCall('list_verifications', {}, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/verifications`);
  });

  test('get_verification_summary — builds correct path', async () => {
    mockOkJson({ summary: 'ok' });
    await resolveToolCall('get_verification_summary', { id: 'VER-001' }, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/verifications/VER-001/summary`);
  });

  test('query_audit_log — includes employeeId and staffId', async () => {
    mockOkJson([]);
    await resolveToolCall('query_audit_log', { employeeId: 'EMP-0000012' }, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/audit-log?employeeId=EMP-0000012&staffId=AS00004`);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. staff_id scoping (NH-53)
// ─────────────────────────────────────────────────────────────────────────────

describe('NH-53: staff_id scoping', () => {
  test('list_employees URL never carries a person or company from the model args', async () => {
    mockOkJson([]);
    // Simulate Claude trying to inject a different staffId via args — must be ignored
    await resolveToolCall('list_employees', { limit: 5, created_by: 'EVIL-INJECT' }, CONTEXT);
    const [url] = mockFetch.mock.calls[0];
    expect(url).not.toContain('EVIL-INJECT');
    expect(url).not.toContain('created_by');
  });

  test('query_audit_log URL always contains staffId from context', async () => {
    mockOkJson([]);
    await resolveToolCall('query_audit_log', { employeeId: 'EMP-X' }, { staffId: 'HR-CLERK-99' });
    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('staffId=HR-CLERK-99');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. HITL gate
// ─────────────────────────────────────────────────────────────────────────────

describe('HITL gate: onboard_new_employee', () => {
  test('returns hitl: true', async () => {
    const result = await resolveToolCall('onboard_new_employee', {
      firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com',
      department: 'Engineering', role: 'Engineer',
    }, CONTEXT);
    expect(result.hitl).toBe(true);
  });

  test('returns draft with submitted fields', async () => {
    const result = await resolveToolCall('onboard_new_employee', {
      firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com',
      department: 'Engineering', role: 'Engineer', phoneNumber: '+27821234567',
    }, CONTEXT);
    // NH-58: draft keys are snake_case to match the createEmployee Lambda.
    expect(result.draft).toEqual({
      first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com',
      department: 'Engineering', job_title: 'Engineer', phone: '+27821234567',
    });
  });

  test('NEVER calls fetch (agentPost / agentGet not invoked)', async () => {
    await resolveToolCall('onboard_new_employee', {
      firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com',
      department: 'Engineering', role: 'Engineer',
    }, CONTEXT);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('phone defaults to an empty string when not provided', async () => {
    const result = await resolveToolCall('onboard_new_employee', {
      firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com',
      department: 'Engineering', role: 'Engineer',
    }, CONTEXT);
    expect(result.draft.phone).toBe('');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Unknown tool
// ─────────────────────────────────────────────────────────────────────────────

describe('Unknown tool', () => {
  test('answers UNKNOWN_TOOL and runs nothing', async () => {
    await expect(
      resolveToolCall('delete_all_employees', {}, CONTEXT)
    ).resolves.toEqual({ error_code: 'UNKNOWN_TOOL' });
  });

  test('a name that is only on the object prototype is still unknown', async () => {
    await expect(
      resolveToolCall('constructor', {}, CONTEXT)
    ).resolves.toEqual({ error_code: 'UNKNOWN_TOOL' });
  });
});


// ─────────────────────────────────────────────────────────────────────────────
// 5. assess_employee_risk uses POST
// ─────────────────────────────────────────────────────────────────────────────

describe('HTTP method correctness', () => {
  test('assess_employee_risk uses POST', async () => {
    mockOkJson({ riskBand: 'LOW' });
    await resolveToolCall('assess_employee_risk', { id: 'EMP-0000012' }, CONTEXT);
    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/employees/EMP-0000012/assess-risk`);
    expect(opts.method).toBe('POST');
  });

  test('list_employees uses GET', async () => {
    mockOkJson([]);
    await resolveToolCall('list_employees', {}, CONTEXT);
    const [, opts] = mockFetch.mock.calls[0];
    expect(opts.method).toBe('GET');
  });

  test('all calls include x-api-key header', async () => {
    mockOkJson([]);
    await resolveToolCall('list_employees', {}, CONTEXT);
    const [, opts] = mockFetch.mock.calls[0];
    expect(opts.headers?.['x-api-key']).toBe('test-api-key-123');
  });
});
