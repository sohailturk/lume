import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..', '..');
const vendorDir = path.join(root, 'src', 'vendor', 'foliate-js');

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8');
}

describe('foliate-js spike artifacts', () => {
  it('pins the vendored source to a specific commit and keeps the license', () => {
    const pin = read('src/vendor/foliate-js/PIN.txt');
    expect(pin).toMatch(/\b[0-9a-f]{40}\b/);
    expect(pin).toContain('78914aef4466eb960965702401634c2cb348e9b1');
    expect(pin).toContain('https://github.com/johnfactotum/foliate-js');

    const license = read('src/vendor/foliate-js/LICENSE');
    expect(license).toMatch(/MIT License/);

    for (const file of [
      'epub.js',
      'epubcfi.js',
      'paginator.js',
      'fixed-layout.js',
      'progress.js',
      'overlayer.js',
      'text-walker.js',
      'search.js',
      'tts.js',
      'mobi.js',
      'fb2.js',
      'comic-book.js',
      'view.js',
      'vendor/zip.js',
      'vendor/fflate.js',
    ]) {
      expect(existsSync(path.join(vendorDir, file)), file).toBe(true);
    }
  });

  it('vendored modules resolve standalone without npm runtime dependencies', () => {
    const packageJson = JSON.parse(read('package.json')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = { ...packageJson.dependencies, ...packageJson.devDependencies };
    for (const dep of Object.keys(allDeps)) {
      expect(dep).not.toMatch(/foliate|zip\.js|fflate/);
    }

    // Every relative import in vendored modules must resolve to a vendored file
    // (no omitted npm package and no non-vendored format adapter).
    const jsFiles = [
      'epub.js',
      'epubcfi.js',
      'paginator.js',
      'fixed-layout.js',
      'progress.js',
      'overlayer.js',
      'text-walker.js',
      'search.js',
      'tts.js',
      'mobi.js',
      'fb2.js',
      'comic-book.js',
      'view.js',
      'vendor/zip.js',
      'vendor/fflate.js',
    ];
    const importPattern = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;
    for (const file of jsFiles) {
      const source = readFileSync(path.join(vendorDir, file), 'utf8');
      for (const match of source.matchAll(importPattern)) {
        const specifier = match[1];
        expect(specifier.startsWith('.'), `${file}: bare import ${specifier}`).toBe(true);
        const resolved = path.resolve(path.dirname(path.join(vendorDir, file)), specifier);
        expect(existsSync(resolved), `${file}: missing ${specifier}`).toBe(true);
      }
    }
    expect(read('src/vendor/foliate-js/view.js')).toContain('LUME PATCH');
    expect(read('src/vendor/foliate-js/mobi.js')).toContain('DRM-protected books are not supported');
    expect(read('src/vendor/foliate-js/view.js')).toContain('makeComicBook');
    expect(read('src/vendor/foliate-js/view.js')).toContain('isMOBI');
    expect(read('src/vendor/foliate-js/view.js')).toContain('makeFB2');
  });

  it('documents every required spike finding in docs/foliate-js-notes.md', () => {
    const notes = read('docs/foliate-js-notes.md');
    const required = [
      '78914aef4466eb960965702401634c2cb348e9b1',
      '## 1. Vendoring and dependencies',
      '## 2. Constructing a book from a File/Blob',
      '## 3. Constructing a view',
      '## 4. Events fired on section load and relocate',
      '## 5. Accessing the iframe document after a section loads',
      '## 6. Overlayer API',
      '## 7. Search module',
      '## 8. Metadata and cover extraction API',
      '## 9. CSP check',
      '## 10. DRM note',
      'makeBook',
      '<foliate-view>',
      '`load`',
      '`relocate`',
      '{ doc, index }',
      'view.renderer.getContents()',
      'blob:',
      'srcdoc',
      'Overlayer',
      'searchMatcher',
      'getCover()',
      'book.metadata',
      'DRM-free EPUBs only',
      '## 11. Additional formats (Stage 7): MOBI, AZW3, FB2, CBZ, TXT',
      'mobi.js',
      'fb2.js',
      'comic-book.js',
      'vendor/fflate.js',
      'DRM-protected books are not supported',
      'PalmDOC encryption',
      'CBZ',
      'TXT',
    ];
    for (const needle of required) {
      expect(notes.includes(needle), `notes missing: ${needle}`).toBe(true);
    }
  });

  it('configures a working CSP for blob iframes while blocking book scripts', () => {
    const conf = JSON.parse(read('src-tauri/tauri.conf.json')) as {
      app: {
        security: {
          csp: Record<string, string> | null;
          devCsp?: Record<string, string> | null;
        };
      };
    };
    const csp = conf.app.security.csp;
    expect(csp).not.toBeNull();
    expect(csp?.['frame-src']).toContain('blob:');
    expect(csp?.['default-src']).toContain('blob:');
    expect(csp?.['img-src']).toContain('blob:');
    expect(csp?.['style-src']).toContain("'unsafe-inline'");

    const scriptSrc = csp?.['script-src'] ?? '';
    expect(scriptSrc).toBe("'self'");
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain('unsafe-eval');
    expect(scriptSrc).not.toContain('blob:');
    expect(scriptSrc).not.toContain('data:');
    expect(scriptSrc).not.toContain('*');

    expect(csp?.['connect-src']).toContain('ipc:');
    expect(csp?.['connect-src']).toContain('http://ipc.localhost');

    const devCsp = conf.app.security.devCsp;
    expect(devCsp?.['connect-src']).toContain('ws://localhost:1420');
  });
});
