/**
 * AI-002 / NH-128: talentFlowAiChat unit tests
 * ESM — Lesson 12 pattern (jest.unstable_mockModule, mockReset)
 *
 * Scenarios:
 *   1. Missing staffId JWT claim → 401
 *   2. Rate limit exceeded → 429
 *   3. SIMPLE intent, cache hit → 200 COMPLETE (no Bedrock call)
 *   4. SIMPLE intent, Bedrock end_turn → 200 COMPLETE
 *   5. A write tool the model names is not offered → nothing parked, no pending action (ASK-REC-02)
 *   6. list_offers read tool → the shared offers read, company from the sign-in (ASK-REC-02)
 *   7. Bedrock ThrottlingException → retry → 502 after exhaustion
 *   8. Audit write failure → non-fatal, 200 returned
 */

import { jest, describe, test, expect, beforeAll, beforeEach } from '@jest/globals';

// ─── Shared mock functions ────────────────────────────────────────────────────

const mockDbSend      = jest.fn();
const mockBedrockSend = jest.fn();
const mockListOffers = jest.fn(async () => ({ statusCode: 200, body: JSON.stringify({ offers: [] }) }));

// ─── Module mocks ─────────────────────────────────────────────────────────────

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient:     jest.fn(() => ({ send: mockDbSend })),
  GetItemCommand:     jest.fn((args) => ({ _type: 'Get',    ...args })),
  PutItemCommand:     jest.fn((args) => ({ _type: 'Put',    ...args })),
  QueryCommand:       jest.fn((args) => ({ _type: 'Query',  ...args })),
  UpdateItemCommand:  jest.fn((args) => ({ _type: 'Update', ...args })),
}));

jest.unstable_mockModule('@aws-sdk/client-bedrock-runtime', () => ({
  BedrockRuntimeClient: jest.fn(() => ({ send: mockBedrockSend })),
  InvokeModelCommand:   jest.fn((args) => ({ _type: 'InvokeModel', ...args })),
}));

// Identity marshalling so tests use plain objects
jest.unstable_mockModule('@aws-sdk/util-dynamodb', () => ({
  marshall:   jest.fn((obj) => obj),
  unmarshall: jest.fn((obj) => obj),
}));

// MOD-01: the module switch is the shared helper's job (tested in shared/modules.test.mjs); here Recruitment is on.
jest.unstable_mockModule('../../shared/modules.mjs', () => ({
  MODULE_KEYS: ['onboarding', 'recruitment', 'ask_batsi'],
  modulesOf: async () => ['onboarding', 'recruitment', 'ask_batsi'],
  requireModule: async () => null,
}));

// ASK-REC-02: the Recruitment reads have their own acceptance tests (ask-rec-02); here they are stubbed so the shared code's AWS clients are not loaded.
jest.unstable_mockModule('../../shared/recruitment-actions/candidate-list.mjs', () => ({ listCandidates: jest.fn(async () => ({})) }));
jest.unstable_mockModule('../../shared/recruitment-actions/roles-read.mjs', () => ({ listRoles: jest.fn(async () => ({})) }));
jest.unstable_mockModule('../../shared/recruitment-actions/offers.mjs', () => ({ listOffers: (...a) => mockListOffers(...a) }));
jest.unstable_mockModule('../../shared/interview-scoring.mjs', () => ({ candidateRows: jest.fn(async () => []) }));
jest.unstable_mockModule('../../shared/recruitment-settings.mjs', () => ({ settingsForRead: jest.fn(async () => ({ settings: {} })), DEFAULTS: {}, REASONS: [] }));

jest.unstable_mockModule('../../shared/flag-people.mjs', () => ({ namesAPerson: () => false }));

// CHAT-02: the chat store has its own tests (shared/ask-batsi-chats.test.mjs); here it keeps what it is given.
const mockAppend = jest.fn(async ({ chatId }) => chatId ?? '01HZZZZZZZZZZZZZZZZZZZZZZZ');
jest.unstable_mockModule('../../shared/ask-batsi-chats.mjs', () => ({
  appendExchange: (...a) => mockAppend(...a),
  ChatNotFound: class ChatNotFound extends Error {},
  historyOf: async () => [],
  getHeader: async () => ({}),
  isChatId: (id) => typeof id === 'string' && /^[0-9A-Z]{26}$/.test(id),
  redactToolOutputs: (x) => x,
}));

// ─── Dynamic import (after all mocks declared) ───────────────────────────────

let handler;

beforeAll(async () => {
  ({ handler } = await import('../index.mjs'));
});

beforeEach(() => {
  mockDbSend.mockReset();
  mockBedrockSend.mockReset();
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

const TEN = 'ten_0123456789abcdefghijklmnop';

function makeEvent({ staffId = 'STAFF-001', body = {}, noStaffId = false, tenant = TEN } = {}) {
  return {
    requestContext: {
      authorizer: {
        jwt: {
          claims: { ...(noStaffId ? {} : { 'custom:staff_id': staffId }), 'cognito:groups': 'hr_staff,perm-recruitment', ...(tenant ? { tenant_id: tenant } : {}) },
        },
      },
    },
    body: JSON.stringify(body),
  };
}

/** Encode a Bedrock response body as Uint8Array. */
function bedrockBody(payload) {
  return new TextEncoder().encode(JSON.stringify(payload));
}

/** A minimal Bedrock end_turn response with a text block. */
function endTurnResponse(text = 'Pipeline looks healthy.') {
  return {
    body: bedrockBody({
      content:    [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage:       { input_tokens: 100, output_tokens: 20 },
    }),
    $metadata: { requestId: 'req-123' },
  };
}

/** A Bedrock tool_use response calling a read tool. */
function toolUseResponse(toolName, toolInput) {
  return {
    body: bedrockBody({
      content: [
        { type: 'text',     text: 'Let me check...' },
        { type: 'tool_use', id: 'tu-1', name: toolName, input: toolInput },
      ],
      stop_reason: 'tool_use',
      usage:       { input_tokens: 150, output_tokens: 30 },
    }),
    $metadata: { requestId: 'req-456' },
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('talentFlowAiChat', () => {

  test('1. Missing staffId JWT claim → 401', async () => {
    const res = await handler(makeEvent({ noStaffId: true }));
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).error).toMatch(/staff_id/i);
  });

  test('2. Rate limit exceeded → 429', async () => {
    // DynamoDB UpdateItem (rate limit check) throws ConditionalCheckFailedException
    mockDbSend.mockRejectedValueOnce(
      Object.assign(new Error('limit'), { name: 'ConditionalCheckFailedException' })
    );

    const res = await handler(makeEvent({
      body: { message: 'hello', templateId: 'freeform' },
    }));
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body)).toMatchObject({ error: expect.stringMatching(/rate limit/i) });
  });

  test('3. SIMPLE intent + cache hit → 200 COMPLETE (no Bedrock call)', async () => {
    // Rate limit passes
    mockDbSend.mockResolvedValueOnce({});  // UpdateItem (rate limit)

    // intent-classifier fast-path: templateId=candidate_status → SIMPLE (no Bedrock)
    // cache hit: getCached resolves with cached response
    mockDbSend.mockResolvedValueOnce({
      Item: { cacheKey: 'k', cachedResponse: 'Candidate is in INTERVIEW stage.', expiresAt: 9999999999 },
    });

    const res = await handler(makeEvent({
      body: { message: '', templateId: 'candidate_status', slots: { candidateId: 'CAND-001' } },
    }));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('COMPLETE');
    expect(body.cacheHit).toBe(true);
    expect(mockBedrockSend).not.toHaveBeenCalled();
  });

  test('4. SIMPLE intent, Bedrock end_turn → 200 COMPLETE', async () => {
    // Rate limit passes
    mockDbSend.mockResolvedValueOnce({});   // UpdateItem (rate limit)
    // Cache miss (GetItem returns no Item)
    mockDbSend.mockResolvedValueOnce({});   // getCached → cache miss
    // Bedrock classifier: templateId=pipeline_overview → fast-path SIMPLE, no Bedrock call
    // Bedrock main invocation → end_turn
    mockBedrockSend.mockResolvedValueOnce(endTurnResponse('Pipeline: 5 candidates in INTERVIEW.'));
    // Audit write
    mockDbSend.mockResolvedValueOnce({});   // PutItem for audit
    // Cache set
    mockDbSend.mockResolvedValueOnce({});   // PutItem for cache

    const res = await handler(makeEvent({
      body: { message: '', templateId: 'pipeline_overview' },
    }));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('COMPLETE');
    expect(body.message).toContain('Pipeline');
    expect(body.toolCallsMade).toHaveLength(0);
  });

  test('5. A write tool the model names is not offered: nothing parked, no pending action', async () => {
    mockDbSend.mockResolvedValueOnce({});   // UpdateItem (rate limit)
    mockDbSend.mockResolvedValueOnce({});   // cache miss
    mockBedrockSend.mockResolvedValueOnce({
      body: bedrockBody({ content: [{ type: 'text', text: 'TOOL_REQUIRED' }], usage: {} }),
      $metadata: {},
    });
    mockBedrockSend.mockResolvedValueOnce(toolUseResponse('schedule_interview', {
      candidateId: 'CAND-002', proposedDateTime: '2026-06-01T10:00:00Z', interviewType: 'TECHNICAL',
    }));
    mockBedrockSend.mockResolvedValueOnce(endTurnResponse('I cannot do that.'));
    mockDbSend.mockResolvedValueOnce({});   // audit write

    const res = await handler(makeEvent({
      body: { message: 'schedule a technical interview for CAND-002', templateId: 'freeform' },
    }));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('COMPLETE');
    expect(body.pendingAction).toBeUndefined();
    const puts = mockDbSend.mock.calls.filter(([cmd]) => cmd._type === 'Put' && /pending/i.test(String(cmd.TableName)));
    expect(puts).toHaveLength(0);
  });

  test('1b. A token without a company → 403, nothing read, written or sent to the model', async () => {
    const res = await handler(makeEvent({ tenant: null }));
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body)).toEqual({ error: 'Forbidden' });
    expect(mockDbSend).not.toHaveBeenCalled();
    expect(mockBedrockSend).not.toHaveBeenCalled();
  });

  test('6. list_offers read tool → the shared offers read, company from the sign-in', async () => {
    mockDbSend.mockResolvedValueOnce({});   // UpdateItem (rate limit)
    mockDbSend.mockResolvedValueOnce({});   // cache miss
    mockBedrockSend.mockResolvedValueOnce(toolUseResponse('list_offers', {}));
    mockBedrockSend.mockResolvedValueOnce(endTurnResponse('No offers.'));
    mockDbSend.mockResolvedValueOnce({});   // audit write

    const res = await handler(makeEvent({
      body: { message: '', templateId: 'config_recommendation', slots: { configType: 'SCORING_WEIGHTS' } },
    }));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('COMPLETE');
    expect(body.toolCallsMade).toHaveLength(1);
    expect(body.toolCallsMade[0].tool).toBe('list_offers');
    expect(mockListOffers).toHaveBeenCalledTimes(1);
    // The company is the sign-in's: the read gets it from the token, never from the model.
    expect(mockListOffers.mock.calls[0][0].tenantId).toBe(TEN);
  });

  test('7. Bedrock ThrottlingException exhausted → 502', async () => {
    // Rate limit passes
    mockDbSend.mockResolvedValueOnce({});
    // Cache miss
    mockDbSend.mockResolvedValueOnce({});

    // All Bedrock calls throw ThrottlingException (exhausts retries)
    const throttleErr = Object.assign(new Error('throttled'), { name: 'ThrottlingException' });
    mockBedrockSend.mockRejectedValue(throttleErr);

    const res = await handler(makeEvent({
      body: { message: 'pipeline overview please', templateId: 'pipeline_overview' },
    }));
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body).error).toMatch(/AI service error/i);
  }, 30_000); // allow for backoff delays in test

  test('8. Audit write failure → non-fatal, 200 still returned', async () => {
    // Rate limit passes
    mockDbSend.mockResolvedValueOnce({});
    // Cache miss
    mockDbSend.mockResolvedValueOnce({});
    // Bedrock end_turn
    mockBedrockSend.mockResolvedValueOnce(endTurnResponse('All SLAs on track.'));
    // Audit PutItem fails
    mockDbSend.mockRejectedValueOnce(new Error('DynamoDB connection timeout'));

    const res = await handler(makeEvent({
      body: { message: '', templateId: 'sla_status', slots: { workflowId: 'WF-001' } },
    }));
    // Response should still be 200 — audit failure is non-fatal
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).status).toBe('COMPLETE');
  });
});
