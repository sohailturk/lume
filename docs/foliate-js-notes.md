# foliate-js spike notes

Source of truth: the vendored source in `src/vendor/foliate-js/`, copied from
`https://github.com/johnfactotum/foliate-js` at commit
`78914aef4466eb960965702401634c2cb348e9b1` (2026-05-01, "Use original hrefs for
external links and add isExternal in fb2.js (#129)"). See `PIN.txt` in that
folder for the exact file list and the local patches.

## 1. Vendoring and dependencies

**The vendored modules run standalone without installing any foliate-js npm
package or runtime npm dependency.**

- Upstream `package.json` has only `devDependencies` (`@zip.js/zip.js`,
  `fflate`, `pdfjs-dist`, rollup/eslint tooling). There is no build step for the
  library modules; they are native ES modules shipped as-is.
- Runtime helpers that would otherwise be npm dependencies are already bundled
  in upstream's `vendor/` folder:
  - `vendor/zip.js` — required by `makeZipLoader()` in `view.js` to read the
    EPUB, CBZ and FB2-zip containers (`configure`, `ZipReader`, `BlobReader`,
    `TextWriter`, `BlobWriter`). We vendor it.
  - `vendor/fflate.js` — required by the MOBI/KF8 loader (`unzlibSync`) for
    HUFF/CDIC and font decompression. We vendor it as-is from the pinned commit.
  - `vendor/pdfjs/` — only used for PDF; not vendored.
- Stage 1 vendored the EPUB modules. Stage 7 adds the pinned-commit adapters
  `mobi.js` (MOBI/AZW3/KF8), `fb2.js` (FB2), `comic-book.js` (CBZ) and
  `vendor/fflate.js`, and restores the corresponding `makeBook()` branches in
  `view.js`. The complete vendored set is `view.js`, `epub.js`, `epubcfi.js`,
  `paginator.js`, `fixed-layout.js`, `progress.js`, `overlayer.js`,
  `text-walker.js`, `search.js`, `tts.js`, `mobi.js`, `fb2.js`,
  `comic-book.js`, `vendor/zip.js`, `vendor/fflate.js`, and `LICENSE` (MIT).
- **Local patches:**
  - `view.js`: `makeBook()` matches upstream for EPUB, CBZ, FB2/FBZ and
    MOBI/AZW3/KF8, but omits the PDF branch (no `pdf.js`/`pdfjs` vendored) and
    the unpacked-directory loader (directories throw
    `UnsupportedTypeError('Directory books are not supported')`).
  - `mobi.js`: `#setup()` rejects files whose PalmDOC encryption field is
    non-zero with `Error('DRM-protected books are not supported')` and never
    attempts decryption.
  - `fb2.js`: `makeFB2()` rejects XML parser errors and roots that are not
    `<FictionBook>` with `Error('Malformed FB2 XML')`, so corrupt FB2 files
    surface a clear error toast.
  - `comic-book.js`: page image blobs are tagged with a MIME type from the
    file extension so WebView2 can render SVG pages (untyped blobs are only
    sniffable for raster formats).
  - Everything imported at runtime by the vendored code is present; no
    relative import points at a missing file or npm package.
- The library needs browser/WebView APIs: `DOMParser`, `Blob`,
  `URL.createObjectURL`, `CustomEvent`, `EventTarget`, `customElements`,
  `ResizeObserver`, `CSS.escape`, `crypto.subtle` (only for font
  deobfuscation). It must be imported in the renderer (browser) context, not in
  Node/vitest node-environment unit tests.
- Lume's TypeScript declarations for the vendored entry points live in
  `src/vendor/foliate-js/view.d.ts`.

## 2. Constructing a book from a File/Blob

Entry point: `makeBook()` from `src/vendor/foliate-js/view.js`.

```js
import { makeBook } from './vendor/foliate-js/view.js';

const book = await makeBook(fileOrBlob); // File | Blob | string URL
```

- `makeBook(file)` checks the first 4 bytes for the zip signature
  (`PK\x03\x04`), builds a loader with `vendor/zip.js`
  (`configure({ useWebWorkers: false })`, `ZipReader`, `BlobReader`), then:
  - CBZ (`application/vnd.comicbook+zip` or `.cbz`) → `makeComicBook(loader, file)`;
  - FB2 zip (`.fb2.zip`/`.fbz`) → `makeFB2(blob)` from the `.fb2` entry;
  - otherwise → `new EPUB(loader).init()`.
  Non-zip files are checked for the `BOOKMOBI` magic at bytes 60–68 → `new MOBI({ unzlib }).open(file)`
  (MOBI6 or KF8/AZW3 based on the header/EXTH boundary), then for FB2 → `makeFB2(file)`.
- In Lume the bytes come from the Rust command `read_book_file` (invoked as
  `ArrayBuffer`) wrapped as a `File` with the format's MIME type
  (`application/epub+zip`, `application/x-mobipocket-ebook`,
  `application/x-fictionbook+xml`, `application/vnd.comicbook+zip`, `text/plain`).
  TXT files bypass foliate-js entirely and render in the safe Shadow DOM plain-text surface.
- Error behaviour (source: `view.js` / `epub.js`):
  - empty file → `NotFoundError('File not found')`;
  - non-zip / not an EPUB → `UnsupportedTypeError('File type not supported')`;
  - broken/missing container, OPF, XML parse errors → `Error` thrown from
    `EPUB.init()` (`Failed to load container file`,
    `No package document defined in container`, ...);
  - truncated/corrupt zip → error thrown by `ZipReader.getEntries()`.
  All of these are ordinary promise rejections; `makeBook` never throws
  asynchronously outside the returned promise.
- Lower-level alternative (not needed by Lume):
  `new EPUB({ loadText, loadBlob, getSize, sha1 }).init()` where the loader
  interface is `.loadText(name)`, `.loadBlob(name)`, `.getSize(name)`.

After `init()` the book object exposes (see `epub.js` and upstream README):

- `sections`: array of `{ id, load(), unload(), createDocument(), size, cfi,
  linear, pageSpread, resolveHref }`. `load()` resolves to a `blob:` URL.
- `toc` / `pageList` / `landmarks`: arrays of `{ label, href, subitems? }`
  (TOC item ids are assigned in-place by `progress.js`).
- `metadata`, `rendition`, `dir` (`'ltr'`/`'rtl'`), `resolveHref(href)`,
  `resolveCFI(cfi)`, `splitTOCHref(href)`, `getTOCFragment(doc, id)`,
  `isExternal(uri)`, `getCover()`, `destroy()`.

## 3. Constructing a view (`<foliate-view>`)

Importing `view.js` registers the custom element `foliate-view`
(`customElements.define('foliate-view', View)`). `View` attaches a **closed**
shadow root that contains a `foliate-paginator` (reflowable) or
`foliate-fxl` (fixed layout) renderer.

```js
const view = document.createElement('foliate-view');
hostElement.append(view);

const book = await makeBook(file);
await view.open(book);      // creates renderer, reads TOC progress, calls renderer.open(book)
// optional: configure renderer attributes before first render, e.g.
view.renderer.setAttribute('flow', 'scrolled'); // 'paginated' (default) | 'scrolled'
await view.init({});        // loads first section (default: next()); or pass { lastLocation, showTextStart }
// ... user reads ...
view.close();               // destroys renderer and removes it from the shadow root
```

- `view.open(target)` accepts a book object (as above), or a `File`,
  `ArrayBuffer`, URL string, or directory entry; those are passed through
  `makeBook`.
- For fixed-layout books (`book.rendition.layout === 'pre-paginated'`) `open()`
  uses `foliate-fxl`; reflowable EPUBs use `foliate-paginator`.
- `view.init({ lastLocation, showTextStart })`: the options object is required
  (calling `view.init()` with no argument throws while destructuring); with an
  empty object it calls `next()` to load the first linear section and emit
  `load`/`relocate`.
  `lastLocation` may be a CFI string, href, fraction object, or section index
  (resolved via `view.resolveNavigation`).
- Navigation API used by Lume: `view.prev()`, `view.next()`, `view.goLeft()`,
  `view.goRight()` (these two respect `book.dir`), `view.goTo(target)` with a
  section index, href, CFI, or `{ fraction }`, `view.goToFraction(frac)`,
  `view.resolveNavigation(target)`, `view.getCFI(index, range)`.
  Note: `foliate-paginator` ignores `next()`/`prev()`/`goTo()` while a page-turn
  transition is still finishing (`#locked`); Lume serializes navigation calls
  through a promise queue in `Reader.tsx` so rapid key presses and clicks are
  applied in order.
- The view element is a normal DOM element; append it to a focusable reader
  viewport. `view.renderer` is a public property pointing at the active
  `foliate-paginator` / `foliate-fxl` element.
- **Important for paginator options:** the layout attributes are read from the
  renderer element, not from `foliate-view` (`view.renderer.setAttribute(...)`):
  `flow` (`paginated` | `scrolled`), `animated`, `margin` (px), `gap` (%),
  `max-inline-size` (px), `max-block-size` (px), `max-column-count`.
  Switching `flow` re-renders the current section without reloading the book.

## 4. Events fired on section load and relocate

The renderer (`foliate-paginator` / `foliate-fxl`) dispatches events; `View`
listens and re-emits them on the `<foliate-view>` element (source:
`view.js` `open()` / `#onLoad` / `#onRelocate`):

- **`load`** — a section document has been loaded and rendered.
  `event.detail` = `{ doc, index }` where `doc` is the section's `Document`
  (the iframe document) and `index` is the section index in `book.sections`.
  `View.#onLoad` sets `lang`/`dir` if missing, installs link handling, then
  re-emits `load` with the same `{ doc, index }`.
- **`relocate`** — reading location changed (page turn, scroll, anchor jump,
  resize/snap, selection). `event.detail` is `view.lastLocation`:
  - `fraction`: number 0–1, position within the whole book (from
    `SectionProgress.getProgress`);
  - `section`: `{ current, total }` section indices;
  - `location`: `{ current, next, total }` location units (1500 bytes/unit);
  - `time`: `{ section, total }` remaining minutes (1600 bytes/min);
  - `tocItem`: nearest TOC item object (`{ label, href, subitems?, id? }`) or
    `null` (from `TOCProgress.getProgress`);
  - `pageItem`: same for `pageList` (or `null`);
  - `cfi`: CFI string for the current location (`view.getCFI(index, range)`);
  - `range`: DOM `Range` in the current iframe document for the visible area
    (can be undefined on initial states).
  At the renderer level the raw detail is
  `{ reason, range, index, fraction?, size? }` (`reason` is one of `'page'`,
  `'scroll'`, `'snap'`, `'anchor'`, `'navigation'`, `'selection'`); `View`
  replaces it with the richer object above.
- **`create-overlay`** — emitted by `View` after a renderer's
  `create-overlayer` event creates an `Overlayer` for a loaded section.
  `event.detail` = `{ index }`.
- **`link`** — a link inside the book was clicked; detail `{ a, href }`.
  `View` calls `goTo(href)` unless the event is `preventDefault()`ed.
- **`external-link`** — external link clicked; detail `{ a, href_ }`;
  `View` calls `window.open(href_, '_blank')` unless prevented. Lume should
  call `preventDefault()` and handle this deliberately (no external browsing
  in Stage 1).
- **`draw-annotation`** — detail `{ draw, annotation, doc, range }`; emitted by
  `View.addAnnotation()` when an annotation is displayed.
- **`show-annotation`** — detail `{ value, index, range }` when an annotation
  is clicked/highlighted.
- Renderer-level event `create-overlayer` (detail
  `{ doc, index, attach(overlayer) }`) is consumed internally by `View`; app
  code should listen to `create-overlay` on the view or use
  `view.addAnnotation`.

## 5. Accessing the iframe document after a section loads

The iframe is created in `paginator.js` (`new View()`), which builds
`<div><iframe sandbox="allow-same-origin allow-scripts" scrolling="no"></iframe></div>`.
It is loaded with **`iframe.src = src`**, where `src` is the `blob:` URL
returned by `section.load()` (EPUB resources are turned into `Blob` objects
and `URL.createObjectURL` blob URLs by `Loader.createURL` in `epub.js`).
**No `srcdoc` iframes and no `data:` iframes are used for EPUB content.**

Because the iframe is same-origin (`blob:` created by the app origin), the
document is accessible directly. Three equivalent ways:

1. **Recommended hook:** in the `load` event handler,
   `view.addEventListener('load', (e) => { const { doc, index } = e.detail; ... })`.
   `doc` is `iframe.contentDocument`; inject `<style>`/`<link>` into
   `doc.head`, query `<pre><code>`, attach per-document key listeners, etc.
   This is the hook for Stage 2's reader stylesheet and Shiki injection.
2. `view.renderer.getContents()` → `[{ index, doc, overlayer }]` for the
   currently displayed section (`doc` is `iframe.contentDocument`).
3. `view.renderer` internals: `Paginator` exposes `getContents()`; its inner
   `View` class also has a `.document` getter (`iframe.contentDocument`), but
   it is private inside the shadow root. `view.renderer.getContents()` is the
   public path.

When a new section loads, `paginator.#display()` creates a fresh iframe/View
and `onLoad` runs before the `load` event; previous section documents are
discarded. `view.close()` destroys the renderer and removes the iframe.

## 6. Overlayer API (`overlayer.js`)

**Yes, `overlayer.js` exists** and is vendored. It exports `Overlayer`:

- `new Overlayer()` creates an SVG overlay (`overlayer.element`) sized 100% ×
  100%, positioned absolutely with `pointer-events: none`.
- `.add(key, range, draw, options)` — `range` may be a `Range` or a function
  `(rootNode) => Range`; `draw(rects, options)` returns an SVG element (static
  helpers below). Rectangles come from `range.getClientRects()` in iframe
  coordinates. Adding an existing key replaces it.
- `.remove(key)`, `.redraw()`, `.hitTest({ x, y })` → `[key, range]` or `[]`
  (used for click-on-annotation).
- Static draw helpers: `Overlayer.underline`, `strikethrough`, `squiggly`,
  `highlight`, `outline`, `copyImage`.
- Integration in `view.js`:
  - `view.addAnnotation(annotation, remove?)` where `annotation` is
    `{ value: cfi, ... }`; resolves the CFI, finds/creates the section's
    overlayer, and either removes it or emits `draw-annotation` so the caller
    can call `draw(Overlayer.highlight, { color })` inside the event handler.
    Returns `{ index, label }`.
  - `view.deleteAnnotation(annotation)` = `addAnnotation(annotation, true)`.
  - `view.showAnnotation(annotation)` navigates to the CFI and emits
    `show-annotation`.
  - Overlayer is created automatically per loaded section (renderer emits
    `create-overlayer`, view attaches it and emits `create-overlay`). A
    `click` listener on the iframe document calls `overlayer.hitTest(e)` and
    emits `show-annotation` for non-search keys.
  - Values starting with `foliate-search:` are reserved for search highlights.
- Note: annotations are drawn relative to iframe coordinates, so
  `redraw`/`add` must happen while the section is displayed; re-add on
  `relocate`/`load` after re-renders. Stage 5 will persist anchors as CFIs.

## 7. Search module (`search.js`)

**Yes, a search module exists** and is vendored; Stage 6 can use it directly.

- `search.js` exports `search(strs, query, options)` (a generator over string
  chunks) and `searchMatcher(textWalker, opts)` which returns a generator
  `(doc, query) => { range, excerpt }` for a `Document`.
- Options: `matchCase`, `matchDiacritics`, `matchWholeWords`, `acceptNode`,
  `defaultLocale`; it uses `Intl.Segmenter`/`Intl.Collator` when needed and
  falls back to simple substring search. Excerpts include ~50 chars of
  context before/after.
- `View` exposes an async generator
  `view.search({ query, index?, locale/locales?, matchCase?, matchDiacritics?,
  matchWholeWords?, draw?, drawOptions? })`:
  - when `index` is omitted it iterates every section via
    `section.createDocument()` (parsed without rendering), yielding
    `{ progress }` per section and then
    `{ index, subitems: [{ cfi, excerpt }] }` for sections with matches;
  - when `index` is given it yields `{ cfi, excerpt }` items for that section;
  - it highlights matches with `Overlayer.outline` by default (or `opts.draw`)
    via annotations keyed `foliate-search:<cfi>`;
  - it yields the literal string `'done'` at the end.
- `view.clearSearch()` removes all search highlights.
- `export`/filename: `src/vendor/foliate-js/search.js` (and the
  `view.search()` wrapper in `view.js`).
- Caveat: `view.search()` is an async generator and loads every section
  document at once; for Stage 6's < 300 ms target on `large.epub`, consider
  iterating with `index` per section (cancellable, capped) or using
  `searchMatcher` directly.

## 8. Metadata and cover extraction API (for Stage 4)

From `epub.js` `getMetadata(opf)` (mapped to a webpub-manifest-like object)
and `Resources`:

- `book.metadata`: object with (after `tidy()`, empty values removed and
  single-element arrays unwrapped):
  - `title`: string **or** language map `{ en: "Title", ja: "..." }`
    (main title preferred; title-type `main`); `subtitle`;
  - `author`: contributor value derived from `dc:creator` (string or object
    `{ name, sortAs?, role?, ... }` or array of those; `name` itself can be a
    string or language map); additional `contributor`, `publisher`,
    `subject`, etc. in the same shape;
  - `identifier`, `language` (array of strings or string), `description`,
    `published`, `modified`, `rights`, `belongs-to` collection/series,
    `altIdentifier`, `source`;
  - Note: `tidy()` collapses a lone `{ name: "X" }` to `"X"`, so consumers
    should accept both strings and objects/arrays (see helper suggestion
    below).
- `book.rendition`: rendition properties such as `layout`
  (`'pre-paginated'` for fixed layout), `spread`, etc.
- `book.dir`: page progression direction.
- `book.toc`: array of `{ label, href, subitems? }` (from EPUB 3 nav or
  EPUB 2 NCX).
- **Cover:** `await book.getCover()` → `Promise<Blob | null>`. `Resources.cover`
  is resolved from the EPUB 3 manifest item with property `cover-image`, then
  EPUB 2 `<meta name="cover" content="...">`, then a guide reference of type
  `cover`; `getCover()` returns `new Blob([await loadBlob(cover.href)], { type: cover.mediaType })`
  or `null` when no cover is declared. To get a file extension/path for
  Stage 4, inspect `book.sections`/`cover` only through the Blob type
  (`blob.type` e.g. `image/jpeg`), or use `book.resources` (private-ish on
  `EPUB` — `resources` is a normal property in this commit, with
  `manifest`/`cover`).
- Suggested robust text extractor for Stage 4:
  ```ts
  const metaText = (v: unknown): string => {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map(metaText).filter(Boolean).join(', ');
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if ('name' in o) return metaText(o.name);
      const vals = Object.values(o);
      return vals.length ? metaText(vals[0]) : '';
    }
    return '';
  };
  ```
- Fixed layout / DRM: see below.

## 9. CSP check — working `tauri.conf.json` values

foliate-js renders each EPUB section into a same-origin `blob:` iframe
(`iframe.src = blob:...`, sandbox `allow-same-origin allow-scripts`; no
`srcdoc`). `loader.createURL` also creates blob URLs for CSS, images, fonts,
and media referenced by the chapter. All EPUB documents inherit the app's CSP,
so the policy must:

1. allow `blob:` iframes (`frame-src blob: data:`);
2. allow blob/data images, fonts, media, and styles (`img-src`, `font-src`,
   `media-src`, `style-src`), and inline styles because foliate-js injects
   `<style>` elements into the section head and EPUBs use inline styles;
3. **block scripts in book content:** `script-src 'self'` only. Never add
   `'unsafe-inline'`, `blob:`, or `data:` to `script-src`. Tauri's build-time
   hashing only whitelists the app's own entry script, so EPUB `<script>` tags
   (inline or blob URLs) are blocked by WebView2.
4. allow Tauri IPC from the frontend (`connect-src ... ipc: http://ipc.localhost`);
5. not break Vite dev HMR (`devCsp` additionally allows the localhost dev
   server/websocket).

Working config now in `src-tauri/tauri.conf.json`:

```json
"security": {
  "csp": {
    "default-src": "'self' blob:",
    "script-src": "'self'",
    "style-src": "'self' blob: 'unsafe-inline'",
    "img-src": "'self' blob: data:",
    "font-src": "'self' blob: data:",
    "media-src": "'self' blob: data:",
    "connect-src": "'self' ipc: http://ipc.localhost blob: data:",
    "frame-src": "blob: data:",
    "object-src": "blob: data:",
    "form-action": "'none'"
  },
  "devCsp": {
    "default-src": "'self' blob:",
    "script-src": "'self' 'unsafe-inline'",
    "style-src": "'self' blob: 'unsafe-inline'",
    "img-src": "'self' blob: data:",
    "font-src": "'self' blob: data:",
    "media-src": "'self' blob: data:",
    "connect-src": "'self' ipc: http://ipc.localhost blob: data: ws://localhost:1420 http://localhost:1420",
    "frame-src": "blob: data:",
    "object-src": "blob: data:",
    "form-action": "'none'"
  }
}
```

`devCsp` is only used by `pnpm tauri dev` (`tauri::is_dev()` is true only
without the `custom-protocol` feature). Vite's `@vitejs/plugin-react` injects
an inline React Refresh preamble module into `index.html` during dev, so
`devCsp` has to allow `'unsafe-inline'` scripts for the dev server; HMR also
needs the `ws://localhost:1420` origin in `connect-src`. Release builds and
`pnpm tauri build --debug` (used by the E2E suite) embed assets with
`custom-protocol`, use `csp`, and keep `script-src 'self'` with no inline
allowance — which is what the `script-test.epub` E2E test asserts.

Notes:
- Tauri injects this policy as a `Content-Security-Policy` header on the app's
  HTML responses (production and dev). With `csp` configured, Tauri's
  compile-time asset pass also adds nonces/hashes only where its tokens or
  inline scripts exist; this app's `index.html` has only the external Vite
  module script, so `script-src` stays `'self'`.
- Upstream's reference `reader.html` uses the same shape
  (`default-src 'self' blob:; script-src 'self'; style-src 'self' blob:
  'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data: *;
  frame-src blob: data:; object-src blob: data:; form-action 'none';`). Lume
  replaces `connect-src *` with the IPC endpoints, and does not need
  `data:`/`blob:` in `script-src` (and must not add them).
- WebView2/Chromium inherits the parent document's CSP into `blob:` iframes;
  the `fixtures/script-test.epub` E2E test verifies that an inline
  `<script>` that tries to set `window.top.__LUME_SCRIPT_RAN__` and
  `document.title` does not execute.
- The `fixtures` and E2E `script-test` cover the "JavaScript does not execute"
  criterion; CSP values are additionally asserted by
  `src/lib/foliate-spike.test.ts`.

## 10. DRM note

**Scope is DRM-free EPUBs only.** This was confirmed against the source:

- `epub.js` has an `Encryption` class, but it implements only *font
  deobfuscation* (IDPF and Adobe font-obfuscation algorithms keyed from the
  OPF identifier); it is applied to font resources in
  `Loader.loadBlob`. It is not a DRM/encryption decryption layer for content.
- The zip loader (`vendor/zip.js` via `makeZipLoader`) can read standard zip
  entries; there is no Adobe ADEPT, Readium LCP, Amazon DRM, or password
  prompt/Decryption integration in foliate-js's EPUB path. Encrypted/DRM'd
  EPUBs will fail to render or throw ordinary errors, which Lume shows as an
  error toast.
- Lume does not attempt to remove DRM and will not support DRM-protected
  EPUBs; only DRM-free EPUB 2/3 files (reflowable and fixed-layout are both
  recognized by the vendored code) are in scope.

## 11. Additional formats (Stage 7): MOBI, AZW3, FB2, CBZ, TXT

- **MOBI / AZW3 (KF8):** `mobi.js` reads the PDB/PalmDOC/MOBI headers, EXTH
  metadata (`title`, `creator`, `publisher`, `language`, `date`, `description`,
  `subject`, `rights`, `contributor`) and EXTH `coverOffset`/`thumbnailOffset`
  as a `Blob` cover. `isMOBI` checks `BOOKMOBI` at bytes 60–68; AZW3/KF8 files
  use the same magic and select `KF8` via the MOBI version/EXTH boundary. Both
  expose `sections` (`load`/`createDocument`/`size`), `toc`, `metadata`,
  `getCover()`, CFI resolution via `resolveHref`/`splitTOCHref`/`getTOCFragment`
  and `destroy()`. PalmDOC encryption values 1/2 (Amazon/Mobipocket DRM) are
  detected before decompression and throw
  `Error('DRM-protected books are not supported')`; Lume never attempts DRM
  removal or decryption. Missing headers throw `Missing MOBI header`, unknown
  compression throws `Unknown compression type`, and truncated files throw
  ordinary reader/index errors; `src/lib/open-error.ts` maps these to clear
  user-facing toasts.
- **FB2:** `fb2.js` parses XML in the renderer (`DOMParser`), converts only a
  fixed allowlist of FB2 tags into sanitized XHTML (scripts/event handlers and
  unknown tags are not copied), resolves base64 `<binary>` images to `data:`
  URLs, and exposes the same section/CFI metadata/cover/TOC API. A local patch
  rejects parser errors and non-`<FictionBook>` roots with `Malformed FB2 XML`.
  Metadata
  includes title, authors (`[{ name, sortAs }]`), language, publisher,
  published, identifier, subject and description. There is no DRM concept.
- **CBZ:** `comic-book.js` reads image entries from the zip, sorts them with a
  numeric collator, and renders each image in a generated HTML page as a
  fixed-layout (`rendition.layout = 'pre-paginated'`) document. It has no
  text `createDocument`, so text search and text highlights are unavailable and
  hidden by Lume; the TOC lists the image pages, reading position uses the
  fixed-layout view/CFI, and the first image is the cover.
- **TXT:** not a foliate-js format. Lume renders it in the Shadow DOM surface
  as escaped plain text (never HTML/Markdown), preserving line breaks, with
  the shared themes/typography/search/annotations. It has no TOC headings.
- **Script isolation:** all foliate-js formats render in same-origin `blob:`
  iframes governed by the app CSP (`script-src 'self'`), so inline scripts,
  `on*` handlers and external `<script src>` are blocked. FB2 additionally
  drops unknown tags during conversion, CBZ pages contain only an `<img>`, and
  TXT is inserted as escaped text nodes / textContent.
- **DRM scope:** Lume supports DRM-free EPUB, MOBI/AZW3, FB2, CBZ and TXT
  only. For EPUB the `scope is DRM-free EPUBs only` note above still applies:
  only font obfuscation is handled; Amazon/Mobipocket DRM in MOBI/AZW3 is
  explicitly rejected with a clear error and never bypassed.
