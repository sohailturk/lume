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
];

for (const [relativePath, data] of outputs) {
  const target = path.join(root, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, data);
  console.log(`${relativePath}: ${data.length} bytes`);
}
