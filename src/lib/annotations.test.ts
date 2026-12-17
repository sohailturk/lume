import { describe, expect, it } from 'vitest';
import {
  ANNOTATION_COLORS,
  annotationColorHex,
  buildSelectionQuote,
  cfiSortKey,
  compareCfi,
  isAnnotationColor,
  locateQuote,
  parseMarkdownAnchor,
  serializeMarkdownAnchor,
  trimTextRange,
} from './annotations';

describe('annotation anchors and colors', () => {
  it('offers the four supported highlight colors', () => {
    expect(ANNOTATION_COLORS).toEqual(['yellow', 'green', 'blue', 'pink']);
    for (const color of ANNOTATION_COLORS) {
      expect(isAnnotationColor(color)).toBe(true);
      expect(annotationColorHex(color)).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(isAnnotationColor('purple')).toBe(false);
    expect(annotationColorHex('unknown')).toBe(annotationColorHex('yellow'));
  });

  it('builds a text-quote anchor with selected text and ~32 chars of context', () => {
    const text =
      '0123456789012345678901234567890123456789 SELECTED WORDS 0123456789012345678901234567890123456789';
    const start = text.indexOf('SELECTED');
    const end = start + 'SELECTED WORDS'.length;
    const quote = buildSelectionQuote(text, start, end);
    expect(quote.exact).toBe('SELECTED WORDS');
    expect(quote.prefix).toHaveLength(32);
    expect(quote.suffix).toHaveLength(32);
    expect(quote.prefix).toBe(text.slice(start - 32, start));
    expect(quote.suffix).toBe(text.slice(end, end + 32));
    const serialized = serializeMarkdownAnchor(quote);
    expect(parseMarkdownAnchor(serialized)).toEqual(quote);
  });

  it('trims whitespace around selections and clamps out-of-range offsets', () => {
    expect(trimTextRange('  hello  ', 0, 9)).toEqual({ start: 2, end: 7 });
    expect(trimTextRange('abc', -5, 99)).toEqual({ start: 0, end: 3 });
    const quote = buildSelectionQuote('  hello  ', 0, 9);
    expect(quote.exact).toBe('hello');
    expect(parseMarkdownAnchor('not json')).toBeNull();
    expect(parseMarkdownAnchor('{"exact":""}')).toBeNull();
  });

  it('resolves quotes using the surrounding context and rejects stale anchors', () => {
    const text = 'First mention of apples. Later mention of apples in a different sentence.';
    const later = text.indexOf('apples in');
    const quote = buildSelectionQuote(text, later, later + 'apples'.length);
    expect(locateQuote(text, quote)).toEqual({ start: later, end: later + 'apples'.length });

    // Repeating the exact text in a different context must not match.
    const edited = 'Intro changed. Later mention of apples in a different sentence.';
    expect(locateQuote(edited, quote)).toBeNull();

    // Changing the selected text makes the anchor unresolvable.
    const changed = 'First mention of apples. Later mention of pears in a different sentence.';
    expect(locateQuote(changed, parseMarkdownAnchor(JSON.stringify(quote)))).toBeNull();
  });

  it('handles a quote at the start or end of the document', () => {
    const text = 'Alpha beta gamma';
    const startQuote = buildSelectionQuote(text, 0, 5);
    expect(startQuote.prefix).toBe('');
    expect(startQuote.suffix).toBe(' beta gamma');
    expect(locateQuote(text, startQuote)).toEqual({ start: 0, end: 5 });
    const endQuote = buildSelectionQuote(text, 11, 16);
    expect(endQuote.suffix).toBe('');
    expect(locateQuote(text, endQuote)).toEqual({ start: 11, end: 16 });
  });
});

describe('CFI ordering for EPUB export', () => {
  it('extracts numeric steps while ignoring assertions', () => {
    expect(cfiSortKey('epubcfi(/6/10[ch2]!/4/2/1:0)')).toEqual([6, 10, 4, 2, 1, 0]);
  });

  it('orders CFIs by document position numerically, not lexically', () => {
    const a = 'epubcfi(/6/2!/4/2/1:0)';
    const b = 'epubcfi(/6/2!/4/10/1:0)';
    const c = 'epubcfi(/6/4!/4/2/1:0)';
    expect(compareCfi(a, b)).toBeLessThan(0);
    expect(compareCfi(b, c)).toBeLessThan(0);
    expect(compareCfi(a, a)).toBe(0);
    expect([c, b, a].sort(compareCfi)).toEqual([a, b, c]);
  });
});
