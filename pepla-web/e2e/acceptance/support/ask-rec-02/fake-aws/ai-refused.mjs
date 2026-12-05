// ASK-REC-02: copied from ../../rec-14/fake-aws (code added only; see bedrock-scripted.mjs, lambda-run.mjs, world.mjs KEYS, run.mjs).
const m = new URL(import.meta.url).searchParams.get('m');
throw new Error(`BE-17 harness: this Lambda imported ${m}. Nothing automated may call paid AI.`);
