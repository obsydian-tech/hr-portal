const CLIENT = new URL('./client-dynamodb.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  return specifier === '@aws-sdk/client-dynamodb' ? { url: CLIENT, shortCircuit: true } : next(specifier, context);
}
