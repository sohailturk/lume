import { describe, expect, it } from 'vitest';
import { findTextMatches, makeSearchExcerpt } from './search';

describe('in-book text search helpers', () => {
  it('finds case-insensitive, non-overlapping matches with snippets', () => {
    const text =
      'Intro text with LUME_CH2_MARKER inside, then again lume_ch2_marker later.';
    const matches = findTextMatches(text, 'lume_ch2_marker');
    expect(matches).toHaveLength(2);
    expect(matches[0].start).toBe(text.indexOf('LUME_CH2_MARKER'));
    expect(matches[0].end).toBe(matches[0].start + 'LUME_CH2_MARKER'.length);
    expect(matches[0].excerpt.match).toBe('LUME_CH2_MARKER');
    expect(matches[0].excerpt.pre).toContain('Intro text with');
    expect(matches[0].excerpt.post).toContain('inside');
    expect(matches[1].excerpt.match).toBe('lume_ch2_marker');
  });

  it('includes ellipses when context is truncated', () => {
    const text = `${'a'.repeat(200)} NEEDLE ${'b'.repeat(200)}`;
    const [match] = findTextMatches(text, 'needle');
    expect(match.excerpt.pre.endsWith('…')).toBe(false);
    expect(match.excerpt.pre.startsWith('…')).toBe(true);
    expect(match.excerpt.post.endsWith('…')).toBe(true);
    expect(match.excerpt.pre.length).toBeLessThanOrEqual(51);
    expect(match.excerpt.post.length).toBeLessThanOrEqual(51);
  });

  it('collapses whitespace inside snippets but returns exact match text', () => {
    const excerpt = makeSearchExcerpt('one   two\n\tthree match four', 17, 22);
    expect(excerpt.match).toBe('match');
    expect(excerpt.pre).toContain('one two three');
  });

  it('returns no matches for empty queries or text and respects the limit', () => {
    expect(findTextMatches('some text', '')).toEqual([]);
    expect(findTextMatches('some text', '   ')).toEqual([]);
    expect(findTextMatches('', 'x')).toEqual([]);
    const many = findTextMatches('x '.repeat(20), 'x', { limit: 5 });
    expect(many).toHaveLength(5);
  });

  it('trims the query and escapes nothing (literal substring matching)', () => {
    expect(findTextMatches('a (b) [c] d', '  (b) [c] ')).toHaveLength(1);
    expect(findTextMatches('aaaa', 'aa')).toHaveLength(2);
  });
});
