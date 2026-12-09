import { describe, expect, it } from 'vitest';
import { HighlightCache } from './highlight-cache';

describe('HighlightCache', () => {
  it('returns undefined for a block that was never cached', () => {
    const cache = new HighlightCache();
    expect(cache.get(0, 0, 'python', 'print(1)')).toBeUndefined();
    expect(cache.sectionCount).toBe(0);
    expect(cache.blockCount).toBe(0);
  });

  it('caches highlighted HTML per section and block index', () => {
    const cache = new HighlightCache();
    cache.set(1, 0, 'python', 'print(1)', '<pre class="shiki">one</pre>');
    cache.set(1, 1, 'rust', 'fn main() {}', '<pre class="shiki">two</pre>');
    cache.set(2, 0, 'javascript', 'let a = 1;', '<pre class="shiki">three</pre>');

    expect(cache.get(1, 0, 'python', 'print(1)')).toBe('<pre class="shiki">one</pre>');
    expect(cache.get(1, 1, 'rust', 'fn main() {}')).toBe('<pre class="shiki">two</pre>');
    expect(cache.get(2, 0, 'javascript', 'let a = 1;')).toBe('<pre class="shiki">three</pre>');
    expect(cache.sectionCount).toBe(2);
    expect(cache.blockCount).toBe(3);
  });

  it('distinguishes a cached plain fallback (null) from a cache miss', () => {
    const cache = new HighlightCache();
    cache.set(0, 0, 'unknownlang', 'mystery()', null);
    expect(cache.get(0, 0, 'unknownlang', 'mystery()')).toBeNull();
    expect(cache.get(0, 1, 'unknownlang', 'mystery()')).toBeUndefined();
  });

  it('invalidates an entry when the language or code text changes', () => {
    const cache = new HighlightCache();
    cache.set(0, 0, 'python', 'print(1)', '<pre>old</pre>');
    expect(cache.get(0, 0, 'rust', 'print(1)')).toBeUndefined();
    expect(cache.get(0, 0, 'python', 'print(2)')).toBeUndefined();
    expect(cache.get(0, 0, 'python', 'print(1)')).toBe('<pre>old</pre>');
  });

  it('clears one section or all sections', () => {
    const cache = new HighlightCache();
    cache.set(0, 0, 'python', 'a', '<pre>a</pre>');
    cache.set(1, 0, 'python', 'b', '<pre>b</pre>');
    cache.clearSection(0);
    expect(cache.get(0, 0, 'python', 'a')).toBeUndefined();
    expect(cache.get(1, 0, 'python', 'b')).toBe('<pre>b</pre>');
    cache.clear();
    expect(cache.sectionCount).toBe(0);
    expect(cache.get(1, 0, 'python', 'b')).toBeUndefined();
  });
});
