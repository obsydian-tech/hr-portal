// NH-321: copied from ../../rec-08/fake-aws unchanged.
const m = new URL(import.meta.url).searchParams.get('m');
throw new Error(`BE-17 harness: ${m} has no fake. The fake AWS covers DynamoDB, KMS, S3 (and its URL signer), EventBridge, CloudWatch, Bedrock (refused), Secrets Manager, Cognito and Powertools.`);
