import { describe, expect, it } from 'vitest';
import {
  createMarkdownImageResolver,
  dirnameOfFilePath,
  resolveLocalImagePath,
} from './markdown-images';

describe('Markdown local images', () => {
  it('extracts the directory from Windows and POSIX paths', () => {
    expect(dirnameOfFilePath('D:\\code\\lume\\fixtures\\sample-technical.md')).toBe(
      'D:\\code\\lume\\fixtures',
    );
    expect(dirnameOfFilePath('/home/reader/notes/sample.md')).toBe('/home/reader/notes');
    expect(dirnameOfFilePath('sample.md')).toBe('');
  });

  it('resolves relative image paths against the book directory', () => {
    expect(
      resolveLocalImagePath(
        'D:\\code\\lume\\fixtures\\sample-technical.md',
        './images/sample-diagram.png',
      ),
    ).toBe('D:\\code\\lume\\fixtures\\images\\sample-diagram.png');
    expect(
      resolveLocalImagePath('D:\\books\\chapter\\note.md', '../images/diagram.png'),
    ).toBe('D:\\books\\images\\diagram.png');
    expect(resolveLocalImagePath('/home/reader/note.md', 'images/pic.png')).toBe(
      '/home/reader/images/pic.png',
    );
  });

  it('keeps absolute paths and leaves remote/data/asset URLs untouched', () => {
    expect(
      resolveLocalImagePath('D:\\books\\note.md', 'D:\\assets\\diagram.png'),
    ).toBe('D:\\assets\\diagram.png');
    expect(resolveLocalImagePath('D:\\books\\note.md', '/tmp/diagram.png')).toBe(
      '/tmp/diagram.png',
    );
    for (const src of [
      'https://example.com/a.png',
      'http://example.com/a.png',
      'data:image/png;base64,AAAA',
      'asset://localhost/a.png',
      '//cdn.example.com/a.png',
    ]) {
      expect(resolveLocalImagePath('D:\\books\\note.md', src), src).toBeNull();
    }
  });

  it('converts local images through convertFileSrc and passes remote URLs through', () => {
    const convert = (path: string) => `asset://converted/${path.replace(/\\/g, '/')}`;
    const resolve = createMarkdownImageResolver(
      'D:\\code\\lume\\fixtures\\sample-technical.md',
      convert,
    );
    expect(resolve('./images/sample-diagram.png')).toBe(
      'asset://converted/D:/code/lume/fixtures/images/sample-diagram.png',
    );
    expect(resolve('https://example.com/a.png')).toBe('https://example.com/a.png');
  });
});
