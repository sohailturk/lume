import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blockIndexForOffset,
  blockIndexForTextPosition,
  buildTextQuote,
  createDebouncedProgressSaver,
  cumulativeBlockOffsets,
  makeProgress,
  parseTextQuote,
  PROGRESS_DEBOUNCE_MS,
  QUOTE_CONTEXT_CHARS,
} from './progress';
import type { ReadingProgress } from '../types';

describe('text quotes', () => {
  it('builds a snippet with ~32 chars of context on both sides', () => {
    const text = `${'a'.repeat(50)}TARGET SNIPPET${'b'.repeat(50)}`;
    const quote = buildTextQuote(text, 50, 14);
    expect(quote.exact).toBe('TARGET SNIPPET');
    expect(quote.prefix).toBe('a'.repeat(QUOTE_CONTEXT_CHARS));
    expect(quote.suffix).toBe('b'.repeat(QUOTE_CONTEXT_CHARS));
  });

  it('round-trips through JSON and rejects invalid quotes', () => {
    const quote = buildTextQuote('hello world this is a marker for quote fallback', 6, 11);
    expect(parseTextQuote(JSON.stringify(quote))).toEqual(quote);
    expect(parseTextQuote('not json')).toBeNull();
    expect(parseTextQuote('{"exact":""}')).toBeNull();
    expect(parseTextQuote(null)).toBeNull();
  });
});

describe('section offsets', () => {
  it('computes cumulative block offsets and finds the block for an offset', () => {
    const texts = ['Heading', 'First paragraph', 'Second paragraph'];
    const { starts, lengths } = cumulativeBlockOffsets(texts);
    expect(starts).toEqual([0, 8, 24]);
    expect(lengths).toEqual([7, 15, 16]);
    expect(blockIndexForOffset(starts, lengths, 0)).toBe(0);
    expect(blockIndexForOffset(starts, lengths, 8)).toBe(1);
    expect(blockIndexForOffset(starts, lengths, 20)).toBe(1);
    expect(blockIndexForOffset(starts, lengths, 24)).toBe(2);
    expect(blockIndexForOffset(starts, lengths, 9999)).toBe(2);
  });

  it('maps a character position in the concatenated text to a block', () => {
    const texts = ['Heading', 'First paragraph', 'Second paragraph'];
    const { starts, lengths } = cumulativeBlockOffsets(texts);
    expect(blockIndexForTextPosition(starts, lengths, 2)).toBe(0);
    expect(blockIndexForTextPosition(starts, lengths, 12)).toBe(1);
    expect(blockIndexForTextPosition(starts, lengths, 30)).toBe(2);
  });
});

describe('debounced progress saver', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces rapid updates into one save after ~500 ms', async () => {
    const save = vi.fn(async () => undefined);
    const saver = createDebouncedProgressSaver<ReadingProgress>(save);
    expect(PROGRESS_DEBOUNCE_MS).toBe(500);
    const first = makeProgress({ bookId: 'b', cfi: 'cfi(1)', scrollPercent: 0.1, now: 't1' });
    const second = makeProgress({ bookId: 'b', cfi: 'cfi(2)', scrollPercent: 0.5, now: 't2' });

    saver.schedule(first);
    vi.advanceTimersByTime(300);
    saver.schedule(second);
    vi.advanceTimersByTime(499);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(second);
    await Promise.resolve();
  });

  it('flush saves the pending value immediately and cancel drops it', async () => {
    const save = vi.fn(async () => undefined);
    const saver = createDebouncedProgressSaver<ReadingProgress>(save, 500);
    const value = makeProgress({ bookId: 'b', anchor: 'heading', offset: 12, scrollPercent: 0.2 });
    saver.schedule(value);
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(value);

    save.mockClear();
    saver.schedule(value);
    saver.cancel();
    vi.advanceTimersByTime(1000);
    expect(save).not.toHaveBeenCalled();
  });

  it('logs and does not throw when the save fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const onError = vi.fn();
    const saver = createDebouncedProgressSaver<ReadingProgress>(
      async () => {
        throw new Error('db down');
      },
      500,
      onError,
    );
    saver.schedule(makeProgress({ bookId: 'b', scrollPercent: 0.3 }));
    await expect(saver.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'db down' }));
    warn.mockRestore();
  });
});

describe('makeProgress', () => {
  it('clamps scroll percent and fills optional fields', () => {
    const progress = makeProgress({
      bookId: 'book-1',
      anchor: 'heading',
      offset: 10,
      quote: '{"exact":"x"}',
      scrollPercent: 1.5,
      now: '2026-01-01T00:00:00.000Z',
    });
    expect(progress).toEqual({
      bookId: 'book-1',
      cfi: null,
      anchor: 'heading',
      offset: 10,
      quote: '{"exact":"x"}',
      scrollPercent: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(makeProgress({ bookId: 'b', scrollPercent: -2 }).scrollPercent).toBe(0);
  });
});
