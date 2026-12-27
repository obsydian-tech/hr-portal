import { attributes, stripComments } from '../infra-harness';
import { NEW_LABEL, SWITCH } from './door';

/**
 * Child locks be-17.6 and chat-15.26 (NH-306 step B): what step B changes that two older locked tests pinned.
 *
 * - be-17 AC-6 compares the whole route block of POST /agent/v1/ai-chat with a copy from 629ae93. Step B changes its target into a
 *   choice and makes it wait for the new permission. `beforeNh306b` puts develop's target back only when the target is exactly that choice
 *   (switch on: the new integration; off: the old one) and depends_on is exactly the new permission. Anything else stays as it is, and fails.
 * - chat-15 AC-12 lists every new resource. `isNh306bResource` names step B's two, by exact type and label.
 * nh-306-b.spec.ts judges the change itself.
 */
const full = (label: string) => `"integrations/\${aws_apigatewayv2_integration.${label}.id}"`;
const TARGET = `var.${SWITCH}?${full(NEW_LABEL)}:${full('naleko_ai_chat')}`;
const WAITS = `[aws_lambda_permission.${NEW_LABEL}]`;

/** The route block, squashed, with step B's exact target and wait taken back to develop's (unchanged when they are not exact). */
export function beforeNh306b(labels: string[], raw: string): string {
  const plain = stripComments(raw).replace(/\s+/g, '');
  if (labels.join('.') !== 'aws_apigatewayv2_route.naleko_ai_chat') return plain;
  const a = attributes(stripComments(raw).slice(raw.indexOf('{') + 1, raw.lastIndexOf('}')));
  if (a.get('target') !== TARGET || a.get('depends_on') !== WAITS) return plain;
  const target = `target=${TARGET}`;
  const waits = `depends_on=${WAITS}`;
  if (plain.split(target).length !== 2 || plain.split(waits).length !== 2) return plain;
  return plain.replace(target, () => `target=${full('naleko_ai_chat')}`).replace(waits, '');
}

const NH306B_RESOURCES = [`infra/aws_apigatewayv2_integration.${NEW_LABEL}`, `infra/aws_lambda_permission.${NEW_LABEL}`];
export const isNh306bResource = (address: string): boolean => NH306B_RESOURCES.includes(address);
