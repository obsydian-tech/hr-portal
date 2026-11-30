// INT-UI-07: the one name this card fakes differently from CHAT-02's fake AWS. Everything else goes to the next hooks
// (../../chat-02/fake-aws/hooks.mjs), which refuse any other AI client.
const HERE = new URL('./', import.meta.url);
export async function resolve(specifier, context, next) {
  if (specifier === '@aws-sdk/client-bedrock-runtime') return { url: new URL('bedrock-notes.mjs', HERE).href, shortCircuit: true };
  return next(specifier, context);
}
