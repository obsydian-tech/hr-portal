/**
 * NH-54: nalekoAiChat Lambda: the onboarding Ask Batsi chat (door POST /agent/v1/ai-chat).
 *
 * NH-306: the chat itself now lives in lambda/shared/batsi-onboarding/chat.mjs, so talentFlowAiChat can answer the same door with the
 * same code. This file is still the handler: it gives the chat this program's own Bedrock client (wrapped in guardAi), logger and
 * settings, under the names Terraform sets here today (infra/ai_chat.tf).
 *
 * PII defence: pii-sanitiser.mjs (NH-56) applied to user input before Bedrock call.
 * No Bedrock Guardrail — CreateGuardrail 403 on af-south-1 (NH-49/NH-50).
 */

import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { guardAi } from '../shared/ai-guard.mjs';
import { Logger } from '@aws-lambda-powertools/logger';
import { makeOnboardingChat } from '../shared/batsi-onboarding/chat.mjs';
import { makeAgentApi } from '../shared/batsi-onboarding/tool-resolver.mjs';
import { requireTenant } from '../shared/tenant.mjs';

const aliases = (() => {
  try { return JSON.parse(process.env.MODEL_ALIASES ?? '{}'); } catch { return {}; }
})();

const bedrock = guardAi(new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? 'af-south-1' }), 'bedrock');

export const handler = makeOnboardingChat({
  sendModel: (input) => bedrock.send(new InvokeModelCommand(input)),
  logger: new Logger({ serviceName: 'nalekoAiChat' }),
  models: { fast: process.env.MODEL_FAST, smart: process.env.MODEL_SMART, aliases },
  agentApi: makeAgentApi({
    baseUrl: process.env.AGENT_API_BASE_URL ?? 'https://fou21cj8tj.execute-api.af-south-1.amazonaws.com',
    secretName: process.env.AGENT_API_KEY_SECRET_NAME ?? 'naleko/agent/api-key',
  }),
  agentTenantId: process.env.AGENT_TENANT_ID,
  rateLimitRph: parseInt(process.env.RATE_LIMIT_RPH ?? '50', 10),
  // TEN-04: this route's company comes from the sign-in (scripts/ci/routes-match-openapi.mjs reads this folder for the call).
  requireTenant: (event) => requireTenant(event),
});
