// INT-UI-07: registered AFTER ../../chat-02/fake-aws/register.mjs, so these hooks run first. They send only the Bedrock client to
// bedrock-notes.mjs (a model scripted per run, with stop reasons and errors) and pass every other name on to CHAT-02's hooks.
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
