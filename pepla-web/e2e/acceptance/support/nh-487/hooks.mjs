const CLIENT = new URL('./client-dynamodb.mjs', import.meta.url).href;
// Child lock nh-487.2 (NH-490, added): Step Functions too, so that what a start asks for is recorded (./client-sfn.mjs).
const SFN = new URL('./client-sfn.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier === '@aws-sdk/client-sfn') return { url: SFN, shortCircuit: true };
  return specifier === '@aws-sdk/client-dynamodb' ? { url: CLIENT, shortCircuit: true } : next(specifier, context);
}
