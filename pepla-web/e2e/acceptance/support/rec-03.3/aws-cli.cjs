// REC-03.3 (NH-257): a stand-in for the aws command line on the fold script's PATH (the runner in ./world.ts puts a two-line `aws`
// wrapper in front of this file). It writes each call's arguments to REC033_AWS_LOG, so a test can see whether the script asked
// which account it reaches. It answers only `aws sts get-caller-identity` from world.sts, in JSON or as --query X --output text, as
// support/rec-03/fake-aws/bin/aws does. With world.awsFails it answers nothing and exits 255 (no sign-in, no network). Anything
// else is refused with exit 254, so the script cannot reach AWS through the command line. Nothing here is application code.
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (process.env.REC033_AWS_LOG) appendFileSync(process.env.REC033_AWS_LOG, JSON.stringify(args) + '\n');
const world = JSON.parse(readFileSync(process.env.TEN03_WORLD, 'utf8'));
if (world.awsFails) {
  process.stderr.write('Unable to locate credentials. You can configure credentials by running "aws configure".\n');
  process.exit(255);
}
const who = world.sts ?? { Account: '424556617428', Arn: 'arn:aws:sts::424556617428:assumed-role/rec033-operator/rec033-test', UserId: 'AROAREC033FAKE:rec033-test' };
if (args[0] === 'sts' && args[1] === 'get-caller-identity') {
  const q = args.indexOf('--query');
  const field = q >= 0 ? args[q + 1] : undefined;
  if (field) process.stdout.write(String(who[field] ?? '') + '\n');
  else process.stdout.write(JSON.stringify({ UserId: who.UserId ?? 'AROAREC033FAKE:rec033-test', Account: who.Account, Arn: who.Arn }) + '\n');
  process.exit(0);
}
process.stderr.write('REC-03.3 fake aws: only "sts get-caller-identity" is answered here\n');
process.exit(254);
