/**
 * NH-321: the test files, made byte by byte here (nothing is read from disk). A ZIP is written as Word writes one: local entries, then the
 * central directory, then the end-of-central-directory record. Entries are stored, not packed. All content is invented.
 *
 * NH-446.3 (child lock nh-321.5): only plain, simple files are accepted, so `pdf()` is a real one-page PDF with a right table of places, and the
 * Word parts have real content types, links and text that go with the parts in the file.
 */
import { crc32 } from 'node:zlib';
import { contentTypes, links, linksTo, mainLinks, partText, sizedPdf } from '../nh-446.3/plain';

export type Entry = { name: string; data?: Buffer; flags?: number };

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

/** A ZIP of the entries. `zip64` writes the ZIP64 markers (0xFFFF / 0xFFFFFFFF) with a ZIP64 record and locator; `comment` adds an archive comment. */
export function zip(entries: Entry[], o: { zip64?: boolean; comment?: string } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  const names = entries.map((e) => e.name);
  const text = (name: string) => (name === '[Content_Types].xml' ? contentTypes(names) : name === '_rels/.rels' ? mainLinks(names) : name === 'word/_rels/document.xml.rels' ? links(linksTo(names)) : partText(name));
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = e.data ?? Buffer.from(text(e.name), 'utf8');
    const flags = e.flags ?? 0;
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(flags), u16(0), u16(0), u16(0x21), u32(crc32(data)), u32(data.length), u32(data.length), u16(name.length), u16(0), name, data]);
    centrals.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(flags), u16(0), u16(0), u16(0x21), u32(crc32(data)), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const comment = Buffer.from(o.comment ?? '', 'latin1');
  const parts = [...locals, cd];
  if (o.zip64) {
    const rec = Buffer.concat([u32(0x06064b50), u32(44), u32(0), u32(0), u16(45), u16(45), u32(0), u32(0), u32(entries.length), u32(0), u32(entries.length), u32(0), u32(cd.length), u32(0), u32(offset), u32(0)]);
    const loc = Buffer.concat([u32(0x07064b50), u32(0), u32(offset + cd.length), u32(0), u32(1)]);
    parts.push(rec, loc, Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(0xffff), u16(0xffff), u32(0xffffffff), u32(0xffffffff), u16(comment.length), comment]));
  } else {
    parts.push(Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cd.length), u32(offset), u16(comment.length), comment]));
  }
  return Buffer.concat(parts);
}

/** The parts every ordinary Word file has. */
export const WORD_PARTS: Entry[] = [
  { name: '[Content_Types].xml' }, { name: '_rels/.rels' }, { name: 'word/document.xml' }, { name: 'word/_rels/document.xml.rels' },
  { name: 'word/styles.xml' }, { name: 'docProps/core.xml' },
];
/** A picture inside the file, so the file is bigger than the two ranges together (the reads can be told apart). */
export const PICTURE: Entry = { name: 'word/media/image1.png', data: Buffer.alloc(100 * 1024, 7) };

/** An ordinary .docx: the Word parts and a 100 KB picture. */
export const docx = (extra: Entry[] = []) => zip([...WORD_PARTS.slice(0, 2), PICTURE, ...WORD_PARTS.slice(2), ...extra]);
/** A plain one-page PDF of `size` bytes (at least about 850), padded in a stream, so two PDFs can have the same size and different bytes. */
export function pdf(size = 1200, mark = 'A'): Buffer {
  return sizedPdf(size, { head: '%PDF-1.4\n', fill: mark, padAt: 6 });
}

/** Every file the file check must refuse, with the type it is sent as. */
export function badFiles(): { what: string; bytes: Buffer; type: 'pdf' | 'docx' }[] {
  const many = Array.from({ length: 400 }, (_x, i): Entry => ({ name: `word/fonts/font-${String(i).padStart(4, '0')}-${'x'.repeat(150)}.odttf`, data: Buffer.from('tiny') }));
  return [
    { what: 'a renamed program (MZ) sent as a PDF', bytes: Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), Buffer.alloc(2000, 1)]), type: 'pdf' },
    { what: 'a renamed program (MZ) sent as Word', bytes: Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), Buffer.alloc(2000, 1)]), type: 'docx' },
    { what: 'a .docx holding word/vbaProject.bin (a .docm)', bytes: docx([{ name: 'word/vbaProject.bin', data: Buffer.alloc(300, 3) }]), type: 'docx' },
    { what: 'a .docx holding vbaProject.bin outside word/', bytes: docx([{ name: 'customXml/vbaProject.bin', data: Buffer.alloc(300, 3) }]), type: 'docx' },
    { what: 'a .docx holding word/vbaData.xml', bytes: docx([{ name: 'word/vbaData.xml' }]), type: 'docx' },
    { what: 'a ZIP with no word/document.xml', bytes: zip([WORD_PARTS[0]!, WORD_PARTS[1]!, PICTURE, WORD_PARTS[4]!]), type: 'docx' },
    { what: 'a ZIP with no [Content_Types].xml', bytes: zip([WORD_PARTS[1]!, PICTURE, WORD_PARTS[2]!, WORD_PARTS[4]!]), type: 'docx' },
    { what: 'a ZIP with word/embeddings/x.bin', bytes: docx([{ name: 'word/embeddings/x.bin', data: Buffer.alloc(300, 4) }]), type: 'docx' },
    { what: 'a ZIP with a part under word/activeX/', bytes: docx([{ name: 'word/activeX/activeX1.xml' }]), type: 'docx' },
    { what: 'a ZIP with one entry carrying the encryption flag', bytes: zip([...WORD_PARTS.slice(0, 2), PICTURE, { name: 'word/document.xml', flags: 1 }, ...WORD_PARTS.slice(3)]), type: 'docx' },
    { what: 'an encrypted Word file (starts D0 CF 11 E0)', bytes: Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(4000, 9)]), type: 'docx' },
    { what: 'a ZIP whose central directory starts before the last 64 KB', bytes: zip([...WORD_PARTS, ...many]), type: 'docx' },
    { what: 'a ZIP64 record', bytes: zip([...WORD_PARTS.slice(0, 2), PICTURE, ...WORD_PARTS.slice(2)], { zip64: true }), type: 'docx' },
    { what: 'a PDF sent as Word', bytes: pdf(1500), type: 'docx' },
    { what: 'a Word file sent as a PDF', bytes: docx(), type: 'pdf' },
    { what: 'a file whose first bytes are not %PDF- (a space first)', bytes: Buffer.concat([Buffer.from(' '), pdf(1499)]), type: 'pdf' },
  ];
}
