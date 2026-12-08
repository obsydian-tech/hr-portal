// NH-289: the TEN-02 fake AWS (../../ten-02/fake-aws, TEN-02 lock), used as it is, with one file of this card's own in front of it:
// client-dynamodb.mjs, which can make the owner write on the employees table fail or race (see that file). Every other import
// resolves exactly as ../../ten-02/fake-aws/hooks.mjs resolves it, so nothing reaches AWS, Postmark or any AI service.
import { resolve as ten02 } from '../../ten-02/fake-aws/hooks.mjs';
const HERE = new URL('./', import.meta.url);
export async function resolve(specifier, context, next) {
  if (specifier === '@aws-sdk/client-dynamodb') return { url: new URL('client-dynamodb.mjs', HERE).href, shortCircuit: true };
  return ten02(specifier, context, next);
}
