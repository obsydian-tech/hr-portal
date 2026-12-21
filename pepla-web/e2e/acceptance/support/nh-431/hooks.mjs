// NH-431: the one extra module hook (see register.mjs). Hooks registered later run first, so this one sees the name before NH-394's
// hooks.mjs. Only '@aws-sdk/client-dynamodb' is sent to ./refuse-plan.mjs; that file imports the fake client by its own path, so the
// name is never seen twice. Every other name goes on to NH-394's hooks unchanged.
const PLAN = new URL('./refuse-plan.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier === '@aws-sdk/client-dynamodb' && context.parentURL !== PLAN) return { url: PLAN, shortCircuit: true };
  return next(specifier, context);
}
