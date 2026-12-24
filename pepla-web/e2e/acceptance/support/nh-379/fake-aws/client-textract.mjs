// NH-379: new, in place of textract-refused.mjs for this card. DetectDocumentText answers what world.ai.textract scripts (ai-script.mjs):
// an entry { lines: [...] } is one page whose LINE blocks hold those texts, each with its WORD blocks. Each try records the client's
// region, its own maxAttempts and time limit, how many bytes it was given and whether they are the file's bytes byte for byte.
import { calls, world } from './world.mjs';
import { tryScript } from './ai-script.mjs';
class Command { constructor(input) { this.input = input; } }
export class AnalyzeDocumentCommand extends Command { get op() { return 'AnalyzeDocument'; } }
export class DetectDocumentTextCommand extends Command { get op() { return 'DetectDocumentText'; } }
export class AnalyzeIDCommand extends Command { get op() { return 'AnalyzeID'; } }
const bytesOf = (doc) => (doc?.Bytes ? Buffer.from(doc.Bytes) : null);
export class TextractClient {
  constructor(config = {}) { this.config = config; }
  async send(cmd, opts) {
    if (cmd.op !== 'DetectDocumentText') {
      calls.push({ service: 'textract', op: cmd.op, unexpected: true });
      throw new Error(`NH-379 harness: Textract ${cmd.op} was called; the reader uses DetectDocumentText only`);
    }
    return tryScript('textract', this, cmd, opts, (c) => {
      const b = bytesOf(c.input?.Document);
      const files = Object.values(world.s3?.objects ?? {}).filter((o) => o.body).map((o) => Buffer.from(o.body, 'base64'));
      return { bytes: b ? b.length : null, sameAsFile: Boolean(b && files.some((f) => f.equals(b))), s3Object: c.input?.Document?.S3Object ? `${c.input.Document.S3Object.Bucket}/${c.input.Document.S3Object.Name}` : null };
    }, (a) => {
      const blocks = [{ BlockType: 'PAGE', Id: 'page-1' }];
      (a.lines ?? []).forEach((text, i) => {
        blocks.push({ BlockType: 'LINE', Id: `line-${i + 1}`, Text: text, Confidence: 99 });
        String(text).split(/\s+/).filter(Boolean).forEach((w, j) => blocks.push({ BlockType: 'WORD', Id: `word-${i + 1}-${j + 1}`, Text: w, Confidence: 99 }));
      });
      return { Blocks: blocks, DocumentMetadata: { Pages: a.pages ?? 1 }, $metadata: { httpStatusCode: 200 } };
    });
  }
  destroy() {}
}
