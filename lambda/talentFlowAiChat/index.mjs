/**
 * AI-002 / NH-128: talentFlowAiChat Lambda — Bedrock InvokeModel + tool resolution pipeline.
 *
 * Flow:
 *   1. Extract staffId from Cognito JWT (401 if missing)
 *   2. Hourly rate limit check (429 if exceeded)
 *   3. Classify intent → select model (Haiku vs Sonnet)
 *   4. Prompt cache lookup (SIMPLE intents only)
 *   5. Build XML user message + run agentic loop
 *   6. Sanitise PII from Claude's final response
 *   7. Write audit record (fire-and-forget)
 *   8. Return AiChatResponse: { message, toolCallsMade, conversationId, structuredData }
 *
 * PII defence: pii-sanitiser.mjs applied to user input + tool responses + Claude output.
 * No Powertools — console.log(JSON.stringify({...})) throughout.
 * No SecretsManager — tool-resolver queries DynamoDB directly.
 */

import { BedrockRuntimeClient, InvokeModelCommand }           from '@aws-sdk/client-bedrock-runtime';
import { guardAi, isRobotCaller, markRobot, aiSwitchedOff, AI_SKIPPED_LABEL, AI_OFF_LABEL } from '../shared/ai-guard.mjs';
import { DynamoDBClient, PutItemCommand, UpdateItemCommand }   from '@aws-sdk/client-dynamodb';
import { createHash }                                          from 'node:crypto';
import { marshall }                                            from '@aws-sdk/util-dynamodb';
import { resolveToolCall, TOOL_DEFINITIONS }                   from './tool-resolver.mjs';
import { inGroup } from '../shared/hr-group.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { requireModule } from '../shared/modules.mjs';
import { redactNumbers } from '../shared/pii-redact.mjs';
import { appendExchange, ChatNotFound, historyOf, getHeader, isChatId, redactToolOutputs } from '../shared/ask-batsi-chats.mjs';
import { sanitisePii }                                         from './pii-sanitiser.mjs';
import { classifyIntent, selectModel }                         from './intent-classifier.mjs';
import { buildCacheKey, getCached, setCached }                 from './cache.mjs';
import { notesSummary, summariseNotes }                    from './notes-summary.mjs';
// ASK-REC-02 step A: the Recruitment assistant's access check, tools, today's date and answer blocks.
import { isRecruiter, isManager, callerId } from '../shared/recruitment-access.mjs';
import { todayWritten, todayInJohannesburg } from '../shared/due-date.mjs';
import { withoutPrivate } from '../shared/answer-text.mjs';
import { OFFERED_TOOL_DEFINITIONS, HIRING_MANAGER_TOOL_DEFINITIONS } from './tool-resolver.mjs';
import { SHOW_RECORDS_TOOL, checkShow, answerBlocks } from './answer-views.mjs';
import { makeOnboardingChat } from '../shared/batsi-onboarding/chat.mjs';
import { makeAgentApi } from '../shared/batsi-onboarding/tool-resolver.mjs';
const OFFERED_TOOLS = [...OFFERED_TOOL_DEFINITIONS, SHOW_RECORDS_TOOL];
const OFFERED_NAMES = OFFERED_TOOL_DEFINITIONS.map((t) => t.name);
// NH-305 rule 3: the hiring manager's tools, built in one place and passed to the model and to resolveToolCall every round.
const HM_TOOLS = [...HIRING_MANAGER_TOOL_DEFINITIONS, SHOW_RECORDS_TOOL];
const HM_NAMES = HIRING_MANAGER_TOOL_DEFINITIONS.map((t) => t.name);
const toolsFor = (asker) => (asker === 'hiringManager' ? { tools: HM_TOOLS, names: HM_NAMES } : { tools: OFFERED_TOOLS, names: OFFERED_NAMES });

const bedrock = guardAi(new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? 'af-south-1' }), 'bedrock');
const dynamo  = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'af-south-1' });

// Env vars (all resolved from process.env — no hard-coded values)
const AGENT_AUDIT_TABLE_NAME = process.env.AGENT_AUDIT_TABLE_NAME ?? 'talent-flow-agent-audit';
const RATE_LIMIT_TABLE_NAME  = process.env.RATE_LIMIT_TABLE_NAME  ?? 'talent-flow-ai-rate-limit';

// Model IDs resolved from env (set by Terraform)
const MODEL_SMART = process.env.BEDROCK_MODEL_SMART ?? '';
const MODEL_FAST  = process.env.BEDROCK_MODEL_FAST  ?? MODEL_SMART;

const MAX_TOKENS      = 2048;
const MAX_TOOL_ROUNDS = 5;

// Token budget / context guards
const MAX_TOOL_RESPONSE_CHARS = 8000;    // ≈ 2 000 tokens
const MAX_CONTEXT_CHARS       = 180_000; // ≈ 45 000 tokens

// History summarisation: every N user turns using MODEL_FAST
const SUMMARISE_EVERY_N_TURNS = 8;

// Per-staff-id hourly rate limit
const RATE_LIMIT_RPH = parseInt(process.env.RATE_LIMIT_RPH ?? '50', 10);

// ─── Rate limiting ────────────────────────────────────────────────────────────

function hashStaffId(staffId) {
  return createHash('sha256').update(staffId).digest('hex').slice(0, 16);
}

async function checkRateLimit(staffId) {
  const now         = Date.now();
  const windowStart = Math.floor(now / 3_600_000) * 3600;
  const expiresAt   = windowStart + 3600;
  const pk          = `rateLimit#${staffId}#${windowStart}`;

  try {
    await dynamo.send(new UpdateItemCommand({
      TableName: RATE_LIMIT_TABLE_NAME,
      Key: { pk: { S: pk }, sk: { S: 'COUNT' } },
      UpdateExpression:
        'ADD requestCount :one SET expiresAt = if_not_exists(expiresAt, :exp)',
      ConditionExpression:
        'attribute_not_exists(requestCount) OR requestCount < :limit',
      ExpressionAttributeValues: {
        ':one':   { N: '1' },
        ':limit': { N: String(RATE_LIMIT_RPH) },
        ':exp':   { N: String(expiresAt) },
      },
    }));
    return null; // allowed
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      const retryAfter = expiresAt - Math.floor(now / 1000);
      console.log(JSON.stringify({
        event:           'rate_limited',
        session_id_hash: hashStaffId(staffId),
        retryAfter,
      }));
      return retryAfter;
    }
    // Fail open so legit users aren't blocked by IAM / network errors
    console.error(JSON.stringify({ event: 'rate_limit_check_failed', error: err?.name ?? 'Error' }));
    return null;
  }
}

// ─── Audit record ─────────────────────────────────────────────────────────────

async function writeAuditRecord({
  staffId, templateId, intentClass, modelId,
  promptSummary, responseSummary, toolCallsMade, latencyMs, status,
  inputTokens, outputTokens, cacheHit,
  conversationId, guardrailAction, bedrockRequestId, employeesAccessed,
  toolOutputsRaw,
}) {
  const now       = new Date();
  const expiresAt = Math.floor(now.getTime() / 1000) + 90 * 24 * 60 * 60; // +90 days (POPIA)
  const truncate  = (s, n = 200) => (typeof s === 'string' ? s.slice(0, n) : s);

  const item = {
    pk:                  `talentflow#${staffId}`,
    sk:                  now.toISOString(),
    date:                now.toISOString().slice(0, 10),
    actor_type:          'AI_AGENT',
    staffId,
    templateId,
    intentClass:         intentClass ?? 'UNKNOWN',
    modelId,
    conversation_id:     conversationId,
    bedrock_request_id:  bedrockRequestId,
    guardrail_action:    guardrailAction ?? 'NONE',
    employees_accessed:  redactNumbers(JSON.stringify(employeesAccessed ?? [])),
    // CHAT-02: the audit record holds masked text only.
    promptSummary:       truncate(typeof promptSummary === 'string' ? redactNumbers(promptSummary) : promptSummary),
    responseSummary:     truncate(typeof responseSummary === 'string' ? redactNumbers(responseSummary) : responseSummary),
    toolCallsMade:       JSON.stringify(toolCallsMade),
    tool_outputs_raw:    toolOutputsRaw ? JSON.stringify(redactToolOutputs(toolOutputsRaw)) : '{}',
    latencyMs,
    inputTokens,
    outputTokens,
    cacheHit:            cacheHit ?? false,
    status,
    expiresAt,
  };
  try {
    await dynamo.send(new PutItemCommand({
      TableName: AGENT_AUDIT_TABLE_NAME,
      Item:      marshall(item, { removeUndefinedValues: true }),
    }));
  } catch (err) {
    console.error(JSON.stringify({ event: 'audit_write_error', error: err?.name ?? 'Error' }));
  }
}

// ─── Tool-response truncator ──────────────────────────────────────────────────

function truncateToolResponse(content) {
  if (content.length <= MAX_TOOL_RESPONSE_CHARS) return content;
  const omitted = content.length - MAX_TOOL_RESPONSE_CHARS;
  console.warn(JSON.stringify({
    event:          'tool_response_truncated',
    original_chars: content.length,
    kept_chars:     MAX_TOOL_RESPONSE_CHARS,
    omitted_chars:  omitted,
  }));
  return content.slice(0, MAX_TOOL_RESPONSE_CHARS) + ` [TRUNCATED: ${omitted} chars omitted]`;
}

// ─── System prompt ────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are Batsi, a recruitment assistant for South African companies.
You help Recruiters with questions about their company's roles, candidates, interviews, panel scores, offers and Batsi's flags.

Rules:
- Only answer recruitment questions. Politely decline all other requests.
- Use only what the lookups return. If a lookup has no answer, say plainly that you could not find it. Do not guess.
- Never rank candidates, never order them by score, never say who is the best or the weakest, and never suggest hiring or not hiring anyone. You may give facts, counts, dates and the panel's average score for one candidate's interviews.
- You never see the panel's notes. When someone asks what the panel wrote about an interview, call summarise_interview_notes with that interview's id. The screen shows the summary; you do not see it, so say in one short sentence that it is shown.
- "Waiting on me" means: the asker's own candidates that are overdue or due soon, Not hired decisions waiting on HR, decisions needed, offer approvals waiting, and offers sent back to the asker.
- When asked which interviews need feedback, list the feedback overdue flags and say that these are the overdue ones.
- An offer expires this week when it is sent and its expiry date is from today to Sunday.
- Never show ID numbers, phone numbers, bank account numbers, email addresses or salaries.
- Use the stage words Applied, Screening, Interview, Offer, Hired and Not hired.
- Today's date is given in <today>. Use it for words like today, Monday, this week and soonest. A week runs from Monday to Sunday.
- When the answer is about records, call show_records once, last, and say in one short sentence what it shows. The screen draws the table, facts or list.
- Write plain sentences. Do not use Markdown or tables.
- If a lookup fails, say so in plain words. Never show tool names, record ids or error codes.
- Write dates as the lookups write them, for example 10 Nov 2026.
- You change nothing yourself. A proposal only waits for a different Recruiter to approve it.
- Always act for the signed-in Recruiter. Never act for anyone else.`;

// ─── Template → message synthesiser ──────────────────────────────────────────

function synthesiseMessage(templateId, slots) {
  const slotSummary = Object.entries(slots ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');

  const base = {
    candidate_status:      `Show me the current status for candidate ${slots?.candidateId ?? ''}.`,
    pipeline_overview:     `Give me a pipeline overview${slots?.stage ? ` for the ${slots.stage} stage` : ''}.`,
    vote_summary:          `Summarise reviewer votes for candidate ${slots?.candidateId ?? ''}.`,
    sla_status:            `Show the SLA status for workflow ${slots?.workflowId ?? ''}.`,
    evaluation_risk:       `Assess evaluation risk for candidate ${slots?.candidateId ?? ''}.`,
    sla_prediction:        `Predict SLA risk for workflow ${slots?.workflowId ?? ''}.`,
    config_recommendation: `Recommend config changes for ${slots?.configType ?? 'scoring weights'}.`,
  };
  return base[templateId] ?? `Execute the ${templateId} task. ${slotSummary}`.trim();
}

// ─── XML prompt builder ───────────────────────────────────────────────────────

function buildUserMessage(templateId, slots, screenContext, staffId, userMessage) {
  const slotsXml = Object.entries(slots ?? {})
    .map(([k, v]) => `  <${k}>${v}</${k}>`)
    .join('\n');

  return `<today>${todayWritten()}</today>
<context>
  <staff_id>${staffId}</staff_id>
  <current_view>${screenContext?.view ?? 'unknown'}</current_view>
  <candidate_in_focus>${screenContext?.candidateId ?? 'none'}</candidate_in_focus>
</context>
<task>
  <template_id>${templateId ?? 'freeform'}</template_id>
</task>
${slotsXml ? `<slots>\n${slotsXml}\n</slots>\n` : ''}<message>${userMessage}</message>`;
}

// ─── History summariser ───────────────────────────────────────────────────────

async function maybeSummariseHistory(messages) {
  const userTurns = messages.filter(m => m.role === 'user').length;
  if (userTurns === 0 || userTurns % SUMMARISE_EVERY_N_TURNS !== 0) return messages;

  try {
    const historyText = messages
      .map(m => `${m.role.toUpperCase()}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
      .join('\n\n');

    const summaryPayload = {
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens:        300,
      messages: [{
        role: 'user',
        content:
          'Summarise the following TalentFlow HR recruitment assistant conversation concisely. ' +
          'Preserve: key candidate IDs mentioned, actions taken, pending approvals, and any SLA flags. ' +
          'Output plain text only — no markdown headers.\n\n' + historyText,
      }],
    };

    const res     = await invokeBedrockWithRetry({
      modelId:     MODEL_FAST,
      contentType: 'application/json',
      accept:      'application/json',
      body:        JSON.stringify(summaryPayload),
    });
    const parsed  = JSON.parse(new TextDecoder().decode(res.body));
    const summary = parsed.content?.find(b => b.type === 'text')?.text ?? '';

    if (!summary) throw new Error('empty summary from Bedrock');

    console.log(JSON.stringify({
      event:            'history_summarised',
      turns_summarised: userTurns,
      model_id:         MODEL_FAST,
      summary_chars:    summary.length,
    }));

    return [
      { role: 'user',      content: `[Conversation summary — ${userTurns} turns]: ${summary}` },
      { role: 'assistant', content: 'Understood. I have the context from the prior conversation.' },
    ];
  } catch (err) {
    console.warn(JSON.stringify({ event: 'history_summarise_failed', error: err?.name ?? 'Error' }));
    return messages;
  }
}

// ─── Bedrock helpers ──────────────────────────────────────────────────────────

// NH-306: the one model call of this program's chat; both doors use it (the onboarding door through sendModel).
function sendModel(input) {
  return bedrock.send(new InvokeModelCommand(input));
}

async function invokeBedrockWithRetry(input, maxRetries = 3) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await sendModel(input);
    } catch (err) {
      if (err.name === 'ThrottlingException' && attempt < maxRetries) {
        const base  = Math.min(1000 * Math.pow(2, attempt), 10000);
        const delay = Math.floor(Math.random() * base);
        console.warn(JSON.stringify({ event: 'bedrock_throttle_retry', attempt, delay_ms: delay }));
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }
}

async function invokeClaude(messages, modelId, tools) {
  const payload = {
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens:        MAX_TOKENS,
    system: [
      {
        type: 'text',
        text: SYSTEM_PROMPT,
        cache_control: { type: 'ephemeral' },
      },
    ],
    tools,
    messages,
  };

  const res    = await invokeBedrockWithRetry({
    modelId,
    contentType: 'application/json',
    accept:      'application/json',
    body:        JSON.stringify(payload),
  });
  const text   = new TextDecoder().decode(res.body);
  const parsed = JSON.parse(text);
  parsed._bedrockRequestId = res.$metadata?.requestId ?? null;
  return parsed;
}

// ─── Agentic loop ─────────────────────────────────────────────────────────────

async function runAgenticLoop(messages, context, modelId) {
  const offer = toolsFor(context.asker);
  const toolCallsMade  = [];
  let   structuredData = {};
  let   round          = 0;
  let   show           = null;

  let totalInputTokens     = 0;
  let totalOutputTokens    = 0;
  let cacheHit             = false;
  let lastBedrockRequestId = null;
  const employeesAccessed  = new Set();
  const toolOutputsRaw     = {};

  while (round < MAX_TOOL_ROUNDS) {
    round++;

    // Context window guard
    const totalChars = messages.reduce((acc, m) => acc + JSON.stringify(m).length, 0);
    if (totalChars > MAX_CONTEXT_CHARS && messages.length > 11) {
      const trimmed = messages.length - 11;
      messages.splice(1, trimmed);
      console.warn(JSON.stringify({
        event:            'context_trimmed',
        messages_removed: trimmed,
        chars_before:     totalChars,
      }));
    }

    const response = await invokeClaude(messages, modelId, offer.tools);
    lastBedrockRequestId = response._bedrockRequestId ?? lastBedrockRequestId;

    const usage = response.usage ?? {};
    totalInputTokens  += usage.input_tokens  ?? 0;
    totalOutputTokens += usage.output_tokens ?? 0;
    if ((usage.cache_read_input_tokens ?? 0) > 0) cacheHit = true;

    console.log(JSON.stringify({
      event:             'bedrock_invocation',
      round,
      model_id:          modelId,
      input_tokens:      usage.input_tokens              ?? 0,
      output_tokens:     usage.output_tokens             ?? 0,
      cache_read_tokens: usage.cache_read_input_tokens   ?? 0,
      cache_hit:         (usage.cache_read_input_tokens  ?? 0) > 0,
      stop_reason:       response.stop_reason,
    }));

    messages.push({ role: 'assistant', content: response.content });

    if (response.stop_reason === 'end_turn') {
      const textBlock = response.content.find(b => b.type === 'text');
      return { finalText: textBlock?.text ?? '', toolCallsMade, structuredData,
               totalInputTokens, totalOutputTokens, cacheHit,
               lastBedrockRequestId, employeesAccessed: [...employeesAccessed],
               toolOutputsRaw, show };
    }

    if (response.stop_reason === 'tool_use') {
      const toolUseBlocks     = response.content.filter(b => b.type === 'tool_use');
      const toolResultContent = [];

      for (const block of toolUseBlocks) {
        const { id: toolUseId, name: toolName, input: toolArgs } = block;
        if (toolName === 'show_records') {
          const checked = checkShow(toolArgs);
          if (checked.ok) show = { view: checked.view, limit: checked.limit };
          toolResultContent.push({ type: 'tool_result', tool_use_id: toolUseId, ...(checked.ok ? {} : { is_error: true }), content: checked.ok ? JSON.stringify({ shown: true }) : checked.reason });
          continue;
        }
        console.log(JSON.stringify({ event: 'tool_call', toolName }));

        const _candidateId = toolArgs?.candidateId ?? toolArgs?.id ?? null;
        if (_candidateId) employeesAccessed.add(_candidateId);

        let result;
        let isError           = false;
        const _toolCalledAt   = new Date().toISOString();
        const _toolStart      = Date.now();

        try {
          result = await resolveToolCall(toolName, toolArgs, context, offer.names);
        } catch (err) {
          console.warn(JSON.stringify({ event: 'tool_call_failed', toolName, error: err?.name ?? 'Error' }));
          result  = { error: err.message };
          isError = true;
        }

        toolCallsMade.push({ toolName, toolArgs, result, isError });

        const _toolLatency    = Date.now() - _toolStart;
        const _rawResponseStr = JSON.stringify(result ?? {});
        const _truncated      = _rawResponseStr.length > 2048;
        const _toolKey        = `${toolName}#${Object.keys(toolOutputsRaw).filter(k => k.startsWith(toolName)).length}`;
        toolOutputsRaw[_toolKey] = {
          called_at:  _toolCalledAt,
          request:    toolArgs,
          response:   _truncated ? { _truncated: true, preview: _rawResponseStr.slice(0, 2048) } : (result ?? {}),
          truncated:  _truncated,
          http_status: isError ? 500 : 200,
          latency_ms:  _toolLatency,
        };

        // Pre-LLM PII sanitisation on tool response
        const rawContent = JSON.stringify(withoutPrivate(result ?? {}));
        const { sanitised: sanitisedContent, matchedPatterns } = sanitisePii(rawContent);
        if (matchedPatterns.length > 0) {
          console.warn(JSON.stringify({
            event:              'pii_sanitised_tool_response',
            tool_name:          toolName,
            replacements_count: matchedPatterns.length,
            patterns_fired:     matchedPatterns,
          }));
        }

        const truncatedContent = truncateToolResponse(sanitisedContent);

        toolResultContent.push({
          type:         'tool_result',
          tool_use_id:  toolUseId,
          ...(isError ? { is_error: true } : {}),
          content:      truncatedContent,
        });
      }

      messages.push({ role: 'user', content: toolResultContent });
      continue;
    }

    // Unexpected stop reason
    console.warn(JSON.stringify({ event: 'unexpected_stop_reason', stop_reason: response.stop_reason }));
    const textBlock = response.content?.find(b => b.type === 'text');
    return { finalText: textBlock?.text ?? '', toolCallsMade, structuredData,
             totalInputTokens, totalOutputTokens, cacheHit,
             lastBedrockRequestId, employeesAccessed: [...employeesAccessed],
             toolOutputsRaw, show };
  }

  console.warn(JSON.stringify({ event: 'max_tool_rounds_reached', rounds: round }));
  return {
    finalText: 'I was unable to complete the request within the allowed number of steps. Please try again with a more specific question.',
    totalInputTokens, totalOutputTokens, cacheHit,
    toolCallsMade, structuredData,
    lastBedrockRequestId,
    employeesAccessed: [...employeesAccessed],
    toolOutputsRaw, show,
  };
}

// ─── Lambda handler ───────────────────────────────────────────────────────────

/** CHAT-02: a chat that could not be stored. Only the error name is logged, never the text. */
function storeFailure(err, headers) {
  if (err instanceof ChatNotFound) {
    return { statusCode: 404, headers, body: JSON.stringify({ error: 'Not found' }) };
  }
  console.error(JSON.stringify({ event: 'chat_store_error', error: err?.name ?? 'Error' }));
  return { statusCode: 500, headers, body: JSON.stringify({ error: 'Something went wrong' }) };
}

// INT-UI-07: the notes summary has its own handler file and shares only the hourly rate limit. It runs before any chat step.
const NOTES_SUMMARY_ROUTE = 'POST /agent/v1/talentflow/interviews/{id}/notes-summary';

// NH-306 (ASK-REC-04 step A): this program also answers the onboarding door, exactly as nalekoAiChat does, with the onboarding code in
// lambda/shared/batsi-onboarding/ and its own ONBOARDING_ settings. Its own AGENT_API_KEY_SECRET_NAME (the Recruitment key) and
// BEDROCK_MODEL_* are never used there. Any other route key is the Recruitment door, as before.
const ONBOARDING_ROUTE = 'POST /agent/v1/ai-chat';
const consoleLogger = {
  info: (m, x) => console.info(JSON.stringify({ message: m, ...(x ?? {}) })),
  warn: (m, x) => console.warn(JSON.stringify({ message: m, ...(x ?? {}) })),
  error: (m, x) => console.error(JSON.stringify({ message: m, ...(x ?? {}) })),
};
let onboardingDoor = null;
function onboarding() {
  onboardingDoor ??= makeOnboardingChat({
    sendModel,
    logger: consoleLogger,
    models: {
      fast: process.env.ONBOARDING_MODEL_FAST,
      smart: process.env.ONBOARDING_MODEL_SMART,
      aliases: (() => { try { return JSON.parse(process.env.ONBOARDING_MODEL_ALIASES ?? '{}'); } catch { return {}; } })(),
    },
    agentApi: makeAgentApi({ baseUrl: process.env.ONBOARDING_AGENT_API_BASE_URL, secretName: process.env.ONBOARDING_AGENT_API_KEY_SECRET_NAME }),
    agentTenantId: process.env.AGENT_TENANT_ID,
    rateLimitRph: RATE_LIMIT_RPH,
    rateLimitSortKey: 'COUNT',
  });
  return onboardingDoor;
}

export const handler = async (event) => {
  if (event.routeKey === NOTES_SUMMARY_ROUTE) return notesSummary(event, { checkRateLimit });
  if (event.routeKey === ONBOARDING_ROUTE) return onboarding()(event);
  const start = Date.now();

  // 1. Extract staffId from Cognito JWT
  const claims  = event.requestContext?.authorizer?.jwt?.claims ?? {};
  const hr = inGroup(claims, 'hr_staff', 'naleko-talentflow-hr');
  // NH-305 rule 1: a hiring manager is a manager who is not a Recruiter (the sign-in's groups only).
  const managerKind = isManager(event) && !isRecruiter(event);
  if (!hr && !managerKind) {
    return { statusCode: 403, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: "You don't have access to Ask Batsi." }) };
  }
  // TEN-03: after the group check, the company check. The company is the sign-in's.
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  let staffId;
  let asker;
  if (managerKind) {
    // NH-305 rule 2: the hiring manager's person key is the staff id, else sub.
    staffId = claims['custom:staff_id'] || claims.sub;
    asker = 'hiringManager';
    if (typeof staffId !== 'string' || staffId === '') {
      return { statusCode: 403, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: "You don't have access to Ask Batsi." }) };
    }
  } else {
    staffId = claims['custom:staff_id'];
    if (!staffId) {
      console.warn(JSON.stringify({ event: 'missing_staff_id' }));
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Missing staff_id claim in JWT' }),
      };
    }
    // ASK-REC-02 rule 1: a Recruiter, from the sign-in alone, then Recruitment on for the company, both before the robot answer.
    if (!isRecruiter(event)) {
      return { statusCode: 403, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: "You don't have access to Ask Batsi." }) };
    }
    asker = 'recruiter';
  }
  const recruitmentOff = await requireModule(event, 'recruitment');
  if (recruitmentOff) return recruitmentOff;

  // AI cost guardrail: test logins (robots) never reach the AI; people do.
  const robot = isRobotCaller(claims);
  markRobot(robot);
  if (robot || aiSwitchedOff()) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message:         robot ? AI_SKIPPED_LABEL : AI_OFF_LABEL,
        toolCallsMade:   [],
        conversationId:  `${staffId}-${Date.now()}`,
        structuredData:  {},
        latencyMs:       Date.now() - start,
        guardrailAction: 'AI_DISABLED',
        status:          'AI_DISABLED',
        cacheHit:        false,
      }),
    };
  }

  // CHAT-02: after the robot and AI-off answers, Ask Batsi is a per-company switch, OFF until an admin turns it on.
  const switchedOff = await requireModule(event, 'ask_batsi');
  if (switchedOff) return switchedOff;

  // 2. Hourly rate limit check
  const retryAfter = await checkRateLimit(staffId);
  if (retryAfter !== null) {
    return {
      statusCode: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': String(retryAfter) },
      body: JSON.stringify({ error: 'Rate limit exceeded. Please try again later.', retryAfter }),
    };
  }

  // 3. Parse request body
  let body;
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid JSON body' }),
    };
  }

  const {
    message: userMessage = '',
    templateId           = 'freeform',
    slots                = {},
    screenContext        = {},
    chatId: requestedChatId,   // CHAT-02: history comes from the stored chat, never from the caller
    followUpText         = '',
  } = body;

  const effectiveMessage =
    (templateId === 'follow_up' ? followUpText : userMessage).trim()
    || synthesiseMessage(templateId, slots);

  console.log(JSON.stringify({ event: 'ai_chat_request', staffId, templateId, screenContext }));

  // 4. Build messages
  const userXml = buildUserMessage(templateId, slots, screenContext, staffId, effectiveMessage);
  const jsonHeaders = { 'Content-Type': 'application/json' };
  let chatId = null;
  let rawHistory = [];
  if (requestedChatId !== undefined && requestedChatId !== null) {
    if (!isChatId(requestedChatId)) {
      return { statusCode: 404, headers: jsonHeaders, body: JSON.stringify({ error: 'Not found' }) };
    }
    try {
      const header = await getHeader(tenantId, staffId, requestedChatId);
      // NH-305 rule 10: a chat keeps the kind it was started with (no asker = a Recruiter's).
      if (!header || header.assistant !== 'recruitment' || (header.asker ?? 'recruiter') !== asker) {
        return { statusCode: 404, headers: jsonHeaders, body: JSON.stringify({ error: 'Not found' }) };
      }
      chatId = requestedChatId;
      rawHistory = await historyOf(tenantId, staffId, chatId);
    } catch (err) {
      return storeFailure(err, jsonHeaders);
    }
  }
  const summarisedHistory = await maybeSummariseHistory(rawHistory);
  const messages = [
    ...summarisedHistory,
    { role: 'user', content: userXml },
  ];

  // 5. Classify intent → select model
  const { intentClass, classifierTokens, error: classifyError } =
    await classifyIntent(effectiveMessage, templateId);
  const selectedModelId = selectModel(intentClass);

  console.log(JSON.stringify({
    event:             'intent_classified',
    intent_class:      intentClass,
    model_id:          selectedModelId,
    template_id:       templateId,
    classifier_tokens: classifierTokens,
    ...(classifyError ? { classify_error: classifyError } : {}),
  }));

  // 6. Prompt cache lookup (SIMPLE only)
  let cacheHitResponse = null;
  // CHAT-02: only a chat's first question may use the cache, and the key carries the company.
  const cacheKey = intentClass === 'SIMPLE' && !chatId
    ? buildCacheKey(SYSTEM_PROMPT, effectiveMessage, selectedModelId, tenantId, { day: todayInJohannesburg(), person: callerId(event), kind: asker })
    : null;

  if (cacheKey) {
    cacheHitResponse = await getCached(cacheKey);
    if (cacheHitResponse) {
      console.log(JSON.stringify({ event: 'prompt_cache', cache_hit: true, model_id: selectedModelId }));
      const pii = sanitisePii(cacheHitResponse);
      let savedId;
      try {
        savedId = await appendExchange({
          tenantId, staffId, chatId, assistant: 'recruitment', asker,
          question: redactNumbers(effectiveMessage),
          answer:   redactNumbers(pii.sanitised),
        });
      } catch (err) {
        return storeFailure(err, jsonHeaders);
      }
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message:         redactNumbers(pii.sanitised),
          toolCallsMade:   [],
          chatId:          savedId,
          conversationId:  savedId,
          structuredData:  {},
          latencyMs:       Date.now() - start,
          guardrailAction: pii.fired ? 'MASKED' : 'NONE',
          status:          'COMPLETE',
          cacheHit:        true,
        }),
      };
    }
    console.log(JSON.stringify({ event: 'prompt_cache', cache_hit: false, model_id: selectedModelId }));
  }

  // 7. Agentic loop
  const context = { staffId, tenantId, event, asker, checkRateLimit, summariseNotes };
  let loopResult;
  try {
    loopResult = await runAgenticLoop(messages, context, selectedModelId);
  } catch (err) {
    console.error(JSON.stringify({ event: 'bedrock_pipeline_error', error: err?.name ?? 'Error' }));
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'AI service error' }),
    };
  }

  const latencyMs = Date.now() - start;
  console.log(JSON.stringify({
    event:         'ai_chat_complete',
    latencyMs,
    toolCallsMade: loopResult.toolCallsMade.length,
    intent_class:  intentClass,
    model_id:      selectedModelId,
    input_tokens:  loopResult.totalInputTokens  ?? 0,
    output_tokens: loopResult.totalOutputTokens ?? 0,
    cache_hit:     loopResult.cacheHit          ?? false,
  }));

  // 8. PII sanitisation on Claude's final narrative
  const pii = sanitisePii(loopResult.finalText);
  if (pii.fired) {
    console.warn(JSON.stringify({ event: 'pii_sanitised_response', matchedPatterns: pii.matchedPatterns }));
  }

  // Check if any write tool was intercepted (PENDING_APPROVAL)
  const pendingApprovalResult = loopResult.toolCallsMade.find(
    t => t.result?.status === 'PENDING_APPROVAL' && typeof t.result?.actionId === 'string'   // a propose tool's answer (action_id) is not a parked action
  );

  const blocks = answerBlocks(redactNumbers(pii.sanitised), loopResult.toolCallsMade, loopResult.show);
  // CHAT-02: store the exchange (masked) before answering.
  let savedChatId;
  try {
    savedChatId = await appendExchange({
      tenantId, staffId, chatId, assistant: 'recruitment', asker, blocks,
      question: redactNumbers(effectiveMessage),
      answer:   redactNumbers(pii.sanitised),
      tools:    [...new Set(loopResult.toolCallsMade.map(t => t.toolName))],
      proposalIds: loopResult.toolCallsMade.map(t => t.result?.actionId).filter(id => typeof id === 'string'),
    });
  } catch (err) {
    return storeFailure(err, jsonHeaders);
  }

  const response = {
    message:         redactNumbers(pii.sanitised),
    toolCallsMade:   loopResult.toolCallsMade.map(t => ({ tool: t.toolName, isError: t.isError })),
    chatId:          savedChatId,
    conversationId:  savedChatId,
    structuredData:  {},
    ...(blocks.length ? { blocks } : {}),
    latencyMs,
    guardrailAction: pii.fired ? 'MASKED' : 'NONE',
    status:          pendingApprovalResult ? 'PENDING_APPROVAL' : 'COMPLETE',
    ...(pendingApprovalResult ? {
      pendingAction: {
        actionId:    pendingApprovalResult.result.actionId,
        type:        pendingApprovalResult.toolArgs?.toolName ?? pendingApprovalResult.toolName,
        message:     pendingApprovalResult.result.message,
      },
    } : {}),
  };

  // Cache SIMPLE responses on miss (no tool calls, not pending)
  if (cacheKey && response.status === 'COMPLETE' && loopResult.toolCallsMade.length === 0) {
    void setCached(cacheKey, loopResult.finalText);
  }

  // Fire-and-forget audit write
  void writeAuditRecord({
    staffId,
    templateId,
    intentClass,
    modelId:           selectedModelId,
    promptSummary:     effectiveMessage,
    responseSummary:   pii.sanitised,
    toolCallsMade:     response.toolCallsMade,
    latencyMs,
    status:            response.status,
    inputTokens:       loopResult.totalInputTokens    ?? 0,
    outputTokens:      loopResult.totalOutputTokens   ?? 0,
    cacheHit:          loopResult.cacheHit            ?? false,
    conversationId:    response.conversationId,
    guardrailAction:   response.guardrailAction,
    bedrockRequestId:  loopResult.lastBedrockRequestId,
    employeesAccessed: loopResult.employeesAccessed   ?? [],
    toolOutputsRaw:    loopResult.toolOutputsRaw      ?? {},
  });

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(response),
  };
};
