// Builds the deterministic Lume test fixtures in fixtures/.
// Run with: node scripts/build-fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync, deflateSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const fixturesDir = path.join(root, 'fixtures');

// ---------- helpers ----------

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function createZip(entries, { compress = true } = {}) {
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01 00:00:00
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const useStore = entry.store === true || !compress;
    const body = useStore ? raw : deflateRawSync(raw, { level: 9 });
    const method = useStore ? 0 : 8;
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += 30 + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const BOOK_CSS = `html { font-family: serif; line-height: 1.5; }
body { margin: 0; padding: 0 1em; }
h1 { font-size: 1.5em; margin: 0.6em 0 0.4em; }
h2 { font-size: 1.25em; margin: 0.8em 0 0.4em; }
p { margin: 0 0 0.8em; }
pre { margin: 0 0 1em; padding: 0.6em; background: #f3f4f6; border-radius: 4px; }
code { font-family: monospace; font-size: 0.9em; }
`;

function xhtml(title, body, { headExtra = '', bodyAttrs = '' } = {}) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
<meta charset="utf-8"/>
<title>${escapeXml(title)}</title>
<link rel="stylesheet" type="text/css" href="../styles/book.css"/>
${headExtra}</head>
<body${bodyAttrs}>
${body}
</body>
</html>
`;
}

function buildEpub({
  id,
  title,
  author,
  language = 'en',
  chapters,
  extraFiles = [],
}, { compress = true } = {}) {
  const manifestItems = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="css" href="styles/book.css" media-type="text/css"/>',
  ];
  const spineItems = [];
  const navItems = [];
  const chapterEntries = [];
  chapters.forEach((chapter, index) => {
    const num = index + 1;
    const fileName = chapter.fileName ?? `ch${num}.xhtml`;
    manifestItems.push(
      `    <item id="ch${num}" href="text/${fileName}" media-type="application/xhtml+xml"/>`,
    );
    spineItems.push(`    <itemref idref="ch${num}"/>`);
    navItems.push(
      `      <li><a href="text/${fileName}">${escapeXml(chapter.navLabel ?? chapter.title)}</a></li>`,
    );
    chapterEntries.push({
      name: `OEBPS/text/${fileName}`,
      data: xhtml(chapter.title, chapter.body, chapter.options),
    });
  });

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${language}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">${escapeXml(id)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>${escapeXml(language)}</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
${manifestItems.join('\n')}
  </manifest>
  <spine>
${spineItems.join('\n')}
  </spine>
</package>
`;

  const nav = xhtml(
    'Contents',
    `  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
${navItems.join('\n')}
    </ol>
  </nav>`,
  );

  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

  const entries = [
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: container },
    { name: 'OEBPS/content.opf', data: opf },
    { name: 'OEBPS/nav.xhtml', data: nav },
    { name: 'OEBPS/styles/book.css', data: BOOK_CSS },
    ...chapterEntries,
    ...extraFiles,
  ];
  return createZip(entries, { compress });
}

// ---------- PNG ----------

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function createPng(width, height) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const skyTop = Math.floor(height * 0.18);
  const skyBottom = Math.floor(height * 0.78);
  const skyLeft = Math.floor(width * 0.18);
  const skyRight = Math.floor(width * 0.82);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      let r = 15 + Math.floor((x / width) * 30);
      let g = 23 + Math.floor((y / height) * 35);
      let b = 42 + Math.floor((x / width) * 45);
      const inSky = x >= skyLeft && x < skyRight && y >= skyTop && y < skyBottom;
      const inBorder = inSky && (
        x < skyLeft + 6 || x >= skyRight - 6 || y < skyTop + 6 || y >= skyBottom - 6
      );
      if (inSky) {
        r = 56;
        g = 189;
        b = 248;
      }
      if (inBorder) {
        r = 224;
        g = 242;
        b = 254;
      }
      const cx = Math.floor(width * 0.5);
      const cy = Math.floor(height * 0.46);
      const d2 = (x - cx) ** 2 + (y - cy) ** 2;
      const radius = Math.min(width, height) * 0.16;
      if (d2 < radius * radius) {
        r = 250;
        g = 204;
        b = 21;
      }
      const offset = rowStart + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- fixture definitions ----------

function makeSampleCodeEpub() {
  const longLine =
    'result = compute_metrics(alpha=1, beta=2, gamma=3, delta=4, epsilon=5, zeta=6, eta=7, theta=8, '
    + 'iota=9, kappa=10, lambda_=11, mu=12, nu=13, xi=14, omicron=15, pi=16, rho=17, sigma=18, '
    + 'tau=19, upsilon=20, phi=21, chi=22, psi=23, omega=24, extra_parameter=25, another_parameter=26) '
    + '# LUME_LONG_LINE_MARKER_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return buildEpub({
    id: 'urn:uuid:4c1d2e10-6a7b-4c8d-9e0f-1a2b3c4d5e6f',
    title: 'Sample Code',
    author: 'Lume Fixtures',
    chapters: [
      {
        title: 'Chapter 1: Getting Started',
        navLabel: 'Getting Started',
        body: `  <h1>Chapter 1: Getting Started</h1>
  <p>Welcome to the Lume sample EPUB. This book contains three short chapters for reader tests.</p>
  <p>LUME_CH1_MARKER: use the table of contents to jump between chapters, and the arrow keys to turn pages.</p>`,
      },
      {
        title: 'Chapter 2: Long Code Lines',
        navLabel: 'Long Code Lines',
        body: `  <h1>Chapter 2: Long Code Lines</h1>
  <p>LUME_CH2_MARKER: the Python block below contains one very long line that must not wrap.</p>
  <pre><code class="language-python">${escapeXml(longLine)}</code></pre>
  <pre><code class="language-rust">fn main() {
    println!("Lume sample");
}</code></pre>`,
      },
      {
        title: 'Chapter 3: Unknown Language',
        navLabel: 'Unknown Language',
        body: `  <h1>Chapter 3: Unknown Language</h1>
  <p>LUME_CH3_MARKER: this block uses an unknown language tag and should fall back to plain monospace.</p>
  <pre><code class="language-unknownlang">function mystery(x) {
  return x * 42;
}</code></pre>`,
      },
    ],
  });
}

function makeScriptTestEpub() {
  const script = `    window.top.__LUME_SCRIPT_RAN__ = true;
    try { window.parent.__LUME_SCRIPT_RAN__ = true; } catch (error) {}
    document.title = 'PWNED';
    document.addEventListener('DOMContentLoaded', function () {
      var target = document.getElementById('script-target');
      if (target) target.textContent = 'SCRIPT EXECUTED';
    });`;
  return buildEpub({
    id: 'urn:uuid:7e57a11a-3c4d-4b5e-9f6a-0b1c2d3e4f50',
    title: 'Script Test',
    author: 'Lume Fixtures',
    chapters: [
      {
        title: 'Script Test',
        navLabel: 'Script Test',
        options: {
          headExtra: `    <script>\n${script}\n    </script>\n    <script src="../evil.js"></script>\n`,
          bodyAttrs: ` onload="window.top.__LUME_SCRIPT_RAN__ = 'onload'"`,
        },
        body: `  <h1>Script Test</h1>
  <p>LUME_SCRIPT_STATIC: if scripts were allowed, the paragraph below would be replaced and the window flags would be set.</p>
  <p id="script-target">JavaScript did not execute.</p>
  <script>
${script}
  </script>`,
      },
    ],
    extraFiles: [
      {
        name: 'OEBPS/evil.js',
        data: "window.top.__LUME_SCRIPT_RAN__ = 'external';\ndocument.title = 'PWNED-EXTERNAL';\n",
      },
    ],
  });
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLargeEpub() {
  const words = [
    'reader', 'library', 'chapter', 'paragraph', 'sentence', 'mountain', 'river', 'lantern',
    'garden', 'window', 'morning', 'evening', 'silence', 'question', 'answer', 'journey',
    'compass', 'notebook', 'bicycle', 'harbor', 'market', 'orchard', 'meadow', 'bridge',
    'candle', 'letter', 'station', 'island', 'forest', 'valley', 'summer', 'winter',
    'autumn', 'spring', 'cloud', 'thunder', 'feather', 'pebble', 'copper', 'silver',
    'velvet', 'paper', 'pencil', 'wooden', 'quiet', 'bright', 'narrow', 'gentle',
    'distant', 'familiar', 'curious', 'patient', 'steady', 'hollow', 'ancient', 'modern',
    'village', 'kitchen', 'balcony', 'corridor', 'stairway', 'doorway', 'footstep', 'shadow',
    'signal', 'pattern', 'puzzle', 'record', 'margin', 'index', 'volume', 'edition',
  ];
  const random = mulberry32(0x1a2b3c4d);
  // Realistic chapter granularity: a ~10 MB book with hundreds of normal-sized
  // chapters instead of a handful of 250k-character ones. This keeps the
  // ~10 MB size and the many-chapter shape while making chapter layout fast.
  const chapterCount = 320;
  const chapterTargetChars = 30_900;
  const chapters = [];
  for (let c = 1; c <= chapterCount; c += 1) {
    const paragraphs = [];
    let written = 0;
    let p = 0;
    while (written < chapterTargetChars) {
      const sentenceCount = 3 + Math.floor(random() * 3);
      let paragraph = '';
      for (let s = 0; s < sentenceCount; s += 1) {
        const wordCount = 6 + Math.floor(random() * 5);
        const sentenceWords = [];
        for (let w = 0; w < wordCount; w += 1) {
          sentenceWords.push(words[Math.floor(random() * words.length)]);
        }
        let sentence = sentenceWords.join(' ');
        sentence = sentence.charAt(0).toUpperCase() + sentence.slice(1) + '.';
        paragraph += (paragraph ? ' ' : '') + sentence;
      }
      paragraphs.push(`  <p>${paragraph}</p>`);
      written += paragraph.length + 10;
      p += 1;
      if (p % 80 === 0) paragraphs.push(`  <p>LUME_LARGE_C${c}_MARKER_${p}</p>`);
    }
    chapters.push({
      title: `Chapter ${c}: Large Fixture`,
      navLabel: `Large Chapter ${c}`,
      body: `  <h1>Chapter ${c}: Large Fixture</h1>\n  <p>LUME_LARGE_CHAPTER_${c}</p>\n${paragraphs.join('\n')}`,
    });
  }
  return buildEpub({
    id: 'urn:uuid:1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    title: 'Large Fixture',
    author: 'Lume Fixtures',
    chapters,
  }, { compress: false });
}

const sampleTechnicalMarkdown = `# Lume Technical Sample

This fixture exercises the Markdown pipeline: headings, fenced code blocks, and a local image.

## Python Example

\`\`\`python
def greet(name: str) -> str:
    return f"Hello, {name}!"

print(greet("Lume"))
\`\`\`

A deliberately long line follows so horizontal scrolling can be verified:

\`\`\`python
LONG_LINE = compute_metrics(alpha=1, beta=2, gamma=3, delta=4, epsilon=5, zeta=6, eta=7, theta=8, iota=9, kappa=10, lambda_=11, mu=12, nu=13, xi=14, omicron=15, pi=16, rho=17, sigma=18, tau=19)  # LUME_MD_LONG_LINE_MARKER
\`\`\`

## Rust Example

\`\`\`rust
fn main() {
    let title = "Lume";
    println!("Hello, {title}!");
}
\`\`\`

### Unknown Language

\`\`\`unknownlang
mystery -> (x) => x * 42
\`\`\`

## Local Image

The image below is loaded from the fixtures directory:

![Lume sample diagram](./images/sample-diagram.png)

### More Details

- Headings cover H1 through H3.
- Code fences cover Python, Rust, and an unknown language tag.
- The image lives at \`fixtures/images/sample-diagram.png\`.
`;

// ---------- Stage 7 formats: MOBI, AZW3 (KF8), FB2, CBZ, TXT ----------

function buildPdb(records, name) {
  const header = Buffer.alloc(78);
  header.write(String(name).slice(0, 31), 0, 'ascii');
  header.write('BOOK', 60, 'ascii');
  header.write('MOBI', 64, 'ascii');
  header.writeUInt16BE(records.length, 76);
  const table = Buffer.alloc(records.length * 8);
  let offset = 78 + records.length * 8;
  records.forEach((record, index) => {
    table.writeUInt32BE(offset, index * 8);
    offset += record.length;
  });
  return Buffer.concat([header, table, ...records]);
}

function buildExth(records) {
  const parts = records.map((record) => {
    const body = Buffer.isBuffer(record.data) ? record.data : Buffer.from(String(record.data), 'utf8');
    const entry = Buffer.alloc(8 + body.length);
    entry.writeUInt32BE(record.type, 0);
    entry.writeUInt32BE(8 + body.length, 4);
    body.copy(entry, 8);
    return entry;
  });
  const total = 12 + parts.reduce((sum, part) => sum + part.length, 0);
  const head = Buffer.alloc(12);
  head.write('EXTH', 0, 'ascii');
  head.writeUInt32BE(total, 4);
  head.writeUInt32BE(records.length, 8);
  return Buffer.concat([head, ...parts]);
}

function buildMobiRecord0({
  title = '',
  author = '',
  version,
  headerLength,
  textLength,
  numTextRecords,
  encryption = 0,
  resourceStart = 0,
  indx = 0xffffffff,
  exthRecords = null,
  kf8 = null,
}) {
  const titleBuf = Buffer.from(title, 'utf8');
  const exthBuf = exthRecords ? buildExth(exthRecords) : Buffer.alloc(0);
  const titleOffset = 16 + headerLength + exthBuf.length;
  const buf = Buffer.alloc(titleOffset + titleBuf.length);
  // PalmDOC header
  buf.writeUInt16BE(1, 0); // compression: none
  buf.writeUInt32BE(textLength, 4);
  buf.writeUInt16BE(numTextRecords, 8);
  buf.writeUInt16BE(4096, 10);
  buf.writeUInt16BE(encryption, 12);
  // MOBI header
  buf.write('MOBI', 16, 'ascii');
  buf.writeUInt32BE(headerLength, 20);
  buf.writeUInt32BE(2, 24);
  buf.writeUInt32BE(65001, 28); // UTF-8
  buf.writeUInt32BE(424242, 32);
  buf.writeUInt32BE(version, 36);
  buf.writeUInt32BE(titleOffset, 84);
  buf.writeUInt32BE(titleBuf.length, 88);
  buf.writeUInt8(9, 95); // locale language: English
  buf.writeUInt32BE(resourceStart, 108);
  if (exthBuf.length > 0) buf.writeUInt32BE(0x40, 128);
  buf.writeUInt32BE(0, 240); // trailing flags
  buf.writeUInt32BE(indx, 244);
  if (kf8) {
    buf.writeUInt32BE(kf8.fdst ?? 0xffffffff, 192);
    buf.writeUInt32BE(kf8.numFdst ?? 0, 196);
    buf.writeUInt32BE(kf8.frag ?? 0xffffffff, 248);
    buf.writeUInt32BE(kf8.skel ?? 0xffffffff, 252);
    buf.writeUInt32BE(kf8.guide ?? 0xffffffff, 260);
  }
  exthBuf.copy(buf, 16 + headerLength);
  titleBuf.copy(buf, titleOffset);
  return buf;
}

const COVER_PNG = createPng(80, 120);

function buildMobi6({ title, author = '', text, coverPng = null }) {
  const textBuf = Buffer.from(text, 'utf8');
  const resources = coverPng ? [coverPng] : [];
  const exthRecords = [
    { type: 503, data: title },
    { type: 524, data: 'en' },
  ];
  if (author) exthRecords.push({ type: 100, data: author });
  if (coverPng) {
    const zero = Buffer.alloc(4);
    exthRecords.push({ type: 201, data: zero }, { type: 202, data: zero });
  }
  const header = buildMobiRecord0({
    title,
    author,
    version: 6,
    headerLength: 232,
    textLength: textBuf.length,
    numTextRecords: 1,
    resourceStart: 2,
    exthRecords,
  });
  return buildPdb([header, textBuf, ...resources], title);
}

const MOBI_TOC_WIDTH = 10;

/** Builds MOBI6 text with a TOC page whose filepos links point at each section heading. */
function buildMobi6TocText(chapters) {
  const tokens = chapters.map((_, index) => `FP${String(index).padStart(8, '0')}`);
  const toc = `<html><head><title>Contents</title></head><body><guide><reference type="toc" title="Contents" filepos="0000000000"/></guide><h1>Contents</h1>${chapters
    .map((chapter, index) => `<p><a filepos="${tokens[index]}">${chapter.label}</a></p>`)
    .join('')}</body></html>`;
  const sections = chapters.map(
    (chapter, index) =>
      `${index === 0 ? '' : '<mbp:pagebreak/>'}<h1 id="mobi-ch${index + 1}">${chapter.label}</h1>${chapter.body}`,
  );
  let full = toc + sections.join('');
  chapters.forEach((chapter, index) => {
    const target = full.indexOf(`<h1 id="mobi-ch${index + 1}"`);
    if (target < 0) throw new Error(`MOBI chapter ${index + 1} heading missing`);
    const filepos = String(target).padStart(MOBI_TOC_WIDTH, '0');
    full = full.replace(tokens[index], filepos);
  });
  return full;
}

function makeSampleMobi() {
  return buildMobi6({
    title: 'Lume MOBI Sample',
    author: 'MOBI Author',
    coverPng: COVER_PNG,
    text: buildMobi6TocText([
      {
        label: 'Chapter 1: MOBI Start',
        body: '  <p>LUME_MOBI_CH1_MARKER: this MOBI file has two chapters, a cover and a TOC.</p>\n  <p>Selectable MOBI sentence for highlights.</p>',
      },
      {
        label: 'Chapter 2: MOBI End',
        body: '  <p>LUME_MOBI_CH2_MARKER: Searchable MOBI phrase lives in this chapter.</p>\n  <p>The end of the MOBI sample.</p>',
      },
    ]),
  });
}

const SCRIPT_PAYLOAD = `window.top.__LUME_SCRIPT_RAN__ = true;
    try { window.parent.__LUME_SCRIPT_RAN__ = true; } catch (error) {}
    document.title = 'PWNED';
    document.addEventListener('DOMContentLoaded', function () {
      var target = document.getElementById('script-target');
      if (target) target.textContent = 'SCRIPT EXECUTED';
    });`;

function makeScriptMobi() {
  const text = buildMobi6TocText([
    {
      label: 'MOBI Script Test',
      body: `  <p>LUME_SCRIPT_STATIC: if scripts were allowed, the paragraph below would be replaced.</p>
  <p id="script-target">JavaScript did not execute.</p>
  <script>${SCRIPT_PAYLOAD.replace(/</g, '<').replace(/&/g, '&amp;')}</script>`,
    },
    {
      label: 'Second Page',
      body: '  <p>LUME_SCRIPT_SECOND: no script runs here either.</p>',
    },
  ]);
  return buildMobi6({
    title: 'Script Test MOBI',
    author: 'Lume Fixtures',
    text,
  });
}

function buildDrmMobi({ version, title }) {
  const header = buildMobiRecord0({
    title,
    version,
    headerLength: version >= 8 ? 264 : 232,
    textLength: 0,
    numTextRecords: 0,
    encryption: 2,
  });
  return buildPdb([header], title);
}

function vli(value) {
  const bytes = [];
  let rest = value;
  do {
    bytes.unshift(rest & 0x7f);
    rest >>>= 7;
  } while (rest > 0);
  bytes[bytes.length - 1] |= 0x80;
  return bytes;
}

function buildIndxHeaderRecord({ tagTable, numControlBytes, numRecords, numCncx = 0 }) {
  const length = 64;
  const tagxLength = 12 + tagTable.length * 4;
  const buf = Buffer.alloc(length + tagxLength);
  buf.write('INDX', 0, 'ascii');
  buf.writeUInt32BE(length, 4);
  buf.writeUInt32BE(1, 8);
  buf.writeUInt32BE(numRecords, 24);
  buf.writeUInt32BE(65001, 28);
  buf.writeUInt32BE(numCncx, 52);
  buf.write('TAGX', length, 'ascii');
  buf.writeUInt32BE(tagxLength, length + 4);
  buf.writeUInt32BE(numControlBytes, length + 8);
  tagTable.forEach(([tag, numValues, mask, end], index) => {
    const offset = length + 12 + index * 4;
    buf.writeUInt8(tag, offset);
    buf.writeUInt8(numValues, offset + 1);
    buf.writeUInt8(mask, offset + 2);
    buf.writeUInt8(end, offset + 3);
  });
  return buf;
}

function buildIndxDataRecord(entries) {
  const headerSize = 56;
  const idxt = headerSize;
  const entryStart = idxt + 4 + entries.length * 2;
  const encoded = entries.map((entry) => {
    const name = Buffer.from(entry.name, 'utf8');
    return Buffer.concat([
      Buffer.from([name.length]),
      name,
      Buffer.from(entry.controlBytes),
      ...entry.values.map((value) => Buffer.from(vli(value))),
    ]);
  });
  const offsets = [];
  let cursor = entryStart;
  for (const entry of encoded) {
    offsets.push(cursor);
    cursor += entry.length;
  }
  const buf = Buffer.alloc(cursor);
  buf.write('INDX', 0, 'ascii');
  buf.writeUInt32BE(idxt, 20);
  buf.writeUInt32BE(entries.length, 24);
  buf.write('IDXT', idxt, 'ascii');
  offsets.forEach((offset, index) => buf.writeUInt16BE(offset, idxt + 4 + index * 2));
  encoded.forEach((entry, index) => entry.copy(buf, offsets[index]));
  return buf;
}

function buildCncxRecord(labels) {
  const parts = [];
  const positions = [];
  let cursor = 0;
  for (const label of labels) {
    const bytes = Buffer.from(label, 'utf8');
    positions.push(cursor);
    const entry = Buffer.concat([Buffer.from(vli(bytes.length)), bytes]);
    parts.push(entry);
    cursor += entry.length;
  }
  return { record: Buffer.concat(parts), positions };
}

function buildAzw3({ title, author = '', content, tocOffsets, tocLabels = null, coverPng = null }) {
  const labels = tocLabels ?? tocOffsets.map((_, index) => `Chapter ${index + 1}`);
  const contentBuf = Buffer.from(content, 'utf8');
  const skelHeader = buildIndxHeaderRecord({
    tagTable: [
      [1, 1, 0x01, 0],
      [0, 0, 0, 1],
      [6, 2, 0x01, 0],
      [0, 0, 0, 1],
    ],
    numControlBytes: 2,
    numRecords: 1,
  });
  const skelData = buildIndxDataRecord([
    { name: 'SKEL', controlBytes: [0x01, 0x01], values: [1, 0, 0] },
  ]);
  const fragHeader = buildIndxHeaderRecord({
    tagTable: [
      [2, 1, 0x01, 0],
      [0, 0, 0, 1],
      [4, 1, 0x01, 0],
      [0, 0, 0, 1],
      [6, 2, 0x01, 0],
      [0, 0, 0, 1],
    ],
    numControlBytes: 3,
    numRecords: 1,
  });
  const fragData = buildIndxDataRecord([
    {
      name: '0',
      controlBytes: [0x01, 0x01, 0x01],
      values: [0, 0, 0, contentBuf.length],
    },
  ]);
  const { record: cncxRecord, positions } = buildCncxRecord(labels);
  const ncxHeader = buildIndxHeaderRecord({
    tagTable: [
      [3, 1, 0x01, 0],
      [0, 0, 0, 1],
      [4, 1, 0x01, 0],
      [0, 0, 0, 1],
      [6, 2, 0x01, 0],
      [0, 0, 0, 1],
    ],
    numControlBytes: 3,
    numRecords: 1,
    numCncx: 1,
  });
  const ncxData = buildIndxDataRecord(
    tocOffsets.map((offset, index) => ({
      name: labels[index],
      controlBytes: [0x01, 0x01, 0x01],
      values: [positions[index], 0, 0, offset],
    })),
  );
  const exthRecords = [
    { type: 503, data: title },
    { type: 524, data: 'en' },
  ];
  if (author) exthRecords.push({ type: 100, data: author });
  if (coverPng) {
    const zero = Buffer.alloc(4);
    exthRecords.push({ type: 201, data: zero }, { type: 202, data: zero });
  }
  const resources = coverPng ? [coverPng] : [];
  const resourceStart = 9;
  const header = buildMobiRecord0({
    title,
    author,
    version: 8,
    headerLength: 264,
    textLength: contentBuf.length,
    numTextRecords: 1,
    resourceStart,
    indx: 6,
    exthRecords,
    kf8: { fdst: 0xffffffff, numFdst: 0, frag: 4, skel: 2, guide: 0xffffffff },
  });
  const records = [
    header,
    contentBuf,
    skelHeader,
    skelData,
    fragHeader,
    fragData,
    ncxHeader,
    ncxData,
    cncxRecord,
    ...resources,
  ];
  return buildPdb(records, title);
}

function makeSampleAzw3() {
  const content = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Lume AZW3 Sample</title></head><body>
<h1 id="azw3-ch1">Chapter 1: AZW3 Start</h1>
<p>LUME_AZW3_CH1_MARKER: this KF8 AZW3 file has two chapters in its TOC.</p>
<p>Selectable AZW3 sentence for highlights.</p>
<h2 id="azw3-ch2">Chapter 2: AZW3 End</h2>
<p>LUME_AZW3_CH2_MARKER: Searchable AZW3 phrase lives in this chapter.</p>
<p>The end of the AZW3 sample.</p>
</body></html>`;
  return buildAzw3({
    title: 'Lume AZW3 Sample',
    author: 'AZW3 Author',
    coverPng: COVER_PNG,
    content,
    tocOffsets: [content.indexOf('<h1 id="azw3-ch1"'), content.indexOf('<h2 id="azw3-ch2"')],
    tocLabels: ['Chapter 1: AZW3 Start', 'Chapter 2: AZW3 End'],
  });
}

function makeScriptAzw3() {
  const content = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>KF8 Script Test</title></head><body>
<h1 id="azw3-script">KF8 Script Test</h1>
<p>LUME_SCRIPT_STATIC: if scripts were allowed, the paragraph below would be replaced.</p>
<p id="script-target">JavaScript did not execute.</p>
<script>${SCRIPT_PAYLOAD}</script>
</body></html>`;
  return buildAzw3({
    title: 'Script Test AZW3',
    author: 'Lume Fixtures',
    content,
    tocOffsets: [content.indexOf('<h1 id="azw3-script"')],
    tocLabels: ['KF8 Script Test'],
  });
}

function makeFb2({ title, author, id, body, coverPng = null, bodyTitle = true }) {
  const [firstName, lastName] = author.split(' ');
  const coverBlock = coverPng
    ? `    <coverpage><image l:href="#cover.png"/></coverpage>\n`
    : '';
  const binaryBlock = coverPng
    ? `<binary id="cover.png" content-type="image/png">${coverPng.toString('base64')}</binary>\n`
    : '';
  return Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description>
    <title-info>
      <genre>prose</genre>
      <author><first-name>${firstName}</first-name><last-name>${lastName ?? ''}</last-name></author>
      <book-title>${title}</book-title>
      <lang>en</lang>
${coverBlock}    </title-info>
    <document-info><id>${id}</id><version>1.0</version><date value="2026-01-01">2026-01-01</date></document-info>
  </description>
  <body>
${bodyTitle ? `    <title><p>${title}</p></title>\n` : ''}${body}  </body>
${binaryBlock}</FictionBook>
`, 'utf8');
}

function makeSampleFb2() {
  return makeFb2({
    title: 'Lume FB2 Sample',
    author: 'FB2 Author',
    id: 'urn:uuid:9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
    coverPng: COVER_PNG,
    body: `    <section><title><p>Chapter 1: FB2 Start</p></title><p>LUME_FB2_CH1_MARKER: this FB2 file has two chapters, a cover and a TOC.</p><p>Selectable FB2 sentence for highlights.</p></section>
    <section><title><p>Chapter 2: FB2 End</p></title><p>LUME_FB2_CH2_MARKER: Searchable FB2 phrase lives in this chapter.</p><p>The end of the FB2 sample.</p></section>
`,
  });
}

function makeScriptFb2() {
  return makeFb2({
    title: 'Script Test FB2',
    author: 'Lume Fixtures',
    id: 'urn:uuid:6c5d4e3f-2a1b-4c0d-9e8f-7a6b5c4d3e2f',
    bodyTitle: false,
    body: `    <section><title><p>FB2 Script Test</p></title><p>LUME_SCRIPT_STATIC: if scripts were allowed, the paragraph below would be replaced.</p><p id="script-target" onclick="window.top.__LUME_SCRIPT_RAN__ = 'onclick'">JavaScript did not execute.</p><script>${SCRIPT_PAYLOAD.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</script></section>
`,
  });
}

function makeSampleCbz() {
  return createZip([
    { name: '01-page.png', data: createPng(300, 450), store: true },
    { name: '02-page.png', data: createPng(340, 450), store: true },
    { name: '03-page.png', data: createPng(380, 450), store: true },
  ]);
}

function makeScriptCbz() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" onload="window.top.__LUME_SCRIPT_RAN__ = 'svg-onload'">
<script>window.top.__LUME_SCRIPT_RAN__ = true; parent.__LUME_SCRIPT_RAN__ = true;</script>
<rect width="300" height="450" fill="#1e293b"/>
<text x="20" y="60" fill="#f8fafc">LUME_CBZ_SCRIPT_PAGE</text>
</svg>
`;
  return createZip([
    { name: '01-page.svg', data: svg },
    { name: 'evil.html', data: '<script>window.top.__LUME_SCRIPT_RAN__ = true;</script>' },
  ]);
}

function makeSampleTxt() {
  const lines = [
    'Lume TXT Sample',
    '',
    'LUME_TXT_MARKER: plain text stays plain.',
    'Literal markup: <script>window.top.__LUME_SCRIPT_RAN__ = true</script>',
    '# Not a heading',
    '**not bold** and [not a link](https://example.invalid)',
    'Searchable TXT phrase lives in this line.',
    'Selectable TXT sentence for highlights.',
  ];
  for (let index = 1; index <= 40; index += 1) {
    lines.push(`Line ${String(index).padStart(2, '0')}: plain text line about lanterns, gardens and quiet mornings.`);
  }
  lines.push('LUME_TXT_END_MARKER: the final plain text line.');
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

function makeScriptTxt() {
  return Buffer.from(
    [
      'Script Test TXT',
      'LUME_SCRIPT_STATIC: if scripts were allowed, the line below would change.',
      '<script>window.top.__LUME_SCRIPT_RAN__ = true; parent.__LUME_SCRIPT_RAN__ = true; document.title = "PWNED";</script>',
      '<img src=x onerror="window.top.__LUME_SCRIPT_RAN__ = \'onerror\'">',
      '# Not a heading',
      'JavaScript did not execute.',
      '',
    ].join('\n'),
    'utf8',
  );
}

// ---------- write fixtures ----------

mkdirSync(fixturesDir, { recursive: true });
mkdirSync(path.join(fixturesDir, 'images'), { recursive: true });

const outputs = [
  ['fixtures/sample-code.epub', makeSampleCodeEpub()],
  ['fixtures/script-test.epub', makeScriptTestEpub()],
  ['fixtures/large.epub', makeLargeEpub()],
  [
    'fixtures/corrupt.epub',
    Buffer.from(
      'This is not an EPUB file. It is the corrupt fixture used by Lume error-handling tests.\n',
      'utf8',
    ),
  ],
  ['fixtures/sample-technical.md', Buffer.from(sampleTechnicalMarkdown, 'utf8')],
  ['fixtures/images/sample-diagram.png', createPng(320, 160)],
  ['fixtures/sample.mobi', makeSampleMobi()],
  ['fixtures/sample.azw3', makeSampleAzw3()],
  ['fixtures/sample.fb2', makeSampleFb2()],
  ['fixtures/sample.cbz', makeSampleCbz()],
  ['fixtures/sample.txt', makeSampleTxt()],
  ['fixtures/script-test.mobi', makeScriptMobi()],
  ['fixtures/script-test.azw3', makeScriptAzw3()],
  ['fixtures/script-test.fb2', makeScriptFb2()],
  ['fixtures/script-test.cbz', makeScriptCbz()],
  ['fixtures/script-test.txt', makeScriptTxt()],
  ['fixtures/drm.mobi', buildDrmMobi({ version: 6, title: 'DRM MOBI' })],
  ['fixtures/drm.azw3', buildDrmMobi({ version: 8, title: 'DRM AZW3' })],
  ['fixtures/corrupt.mobi', Buffer.from('This is not a MOBI file. It is the corrupt fixture used by Lume error-handling tests.\n', 'utf8')],
  ['fixtures/corrupt.azw3', Buffer.from('This is not an AZW3 file. It is the corrupt fixture used by Lume error-handling tests.\n', 'utf8')],
  ['fixtures/corrupt.fb2', Buffer.from('This is not FB2 XML. \n', 'utf8')],
  ['fixtures/corrupt.cbz', Buffer.from('This is not a CBZ zip archive. It is the corrupt fixture used by Lume error-handling tests.\n', 'utf8')],
  ['fixtures/corrupt.txt', Buffer.from([0x54, 0x58, 0x54, 0x00, 0x42, 0x49, 0x4e, 0x41, 0x52, 0x59])],
];

for (const [relativePath, data] of outputs) {
  const target = path.join(root, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, data);
  console.log(`${relativePath}: ${data.length} bytes`);
}
