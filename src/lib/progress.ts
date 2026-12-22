import type { ReadingProgress } from '../types';

export const PROGRESS_DEBOUNCE_MS = 500;
export const QUOTE_CONTEXT_CHARS = 32;
export const QUOTE_SNIPPET_CHARS = 80;

export interface TextQuoteParts {
  exact: string;
  prefix: string;
  suffix: string;
}

/** Builds a text quote: a snippet plus ~32 chars of context on each side. */
export function buildTextQuote(
  text: string,
  start: number,
  snippetLength = QUOTE_SNIPPET_CHARS,
): TextQuoteParts {
  const safeStart = Math.min(Math.max(0, start), text.length);
  const exact = text.slice(safeStart, safeStart + snippetLength).trim();
  const prefix = text.slice(Math.max(0, safeStart - QUOTE_CONTEXT_CHARS), safeStart);
  const suffix = text.slice(
    safeStart + exact.length,
    safeStart + exact.length + QUOTE_CONTEXT_CHARS,
  );
  return { exact, prefix, suffix };
}

export function parseTextQuote(quote: string | null | undefined): TextQuoteParts | null {
  if (!quote) return null;
  try {
    const parsed: unknown = JSON.parse(quote);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.exact !== 'string' || record.exact.length === 0) return null;
    return {
      exact: record.exact,
      prefix: typeof record.prefix === 'string' ? record.prefix : '',
      suffix: typeof record.suffix === 'string' ? record.suffix : '',
    };
  } catch {
    return null;
  }
}

/**
 * Character offsets for a sequence of section blocks in the concatenated
 * section text (blocks are joined by a newline).
 */
export function cumulativeBlockOffsets(texts: string[]): { starts: number[]; lengths: number[] } {
  const starts: number[] = [];
  const lengths: number[] = [];
  let cursor = 0;
  for (const text of texts) {
    starts.push(cursor);
    lengths.push(text.length);
    cursor += text.length + 1;
  }
  return { starts, lengths };
}

/** Index of the block that contains `offset` (clamped to the available blocks). */
export function blockIndexForOffset(starts: number[], lengths: number[], offset: number): number {
  if (starts.length === 0) return 0;
  let result = 0;
  for (let index = 0; index < starts.length; index += 1) {
    if (starts[index] <= offset) result = index;
    else break;
  }
  return Math.min(result, lengths.length - 1);
}

/** Maps a character position in the concatenated block text to a block index. */
export function blockIndexForTextPosition(
  starts: number[],
  lengths: number[],
  position: number,
): number {
  if (starts.length === 0) return 0;
  let result = 0;
  for (let index = 0; index < starts.length; index += 1) {
    const end = starts[index] + lengths[index];
    if (position < starts[index]) break;
    if (position <= end) {
      result = index;
      break;
    }
    result = index;
  }
  return Math.min(result, lengths.length - 1);
}

export interface DebouncedProgressSaver<T> {
  schedule(value: T): void;
  flush(): Promise<void>;
  cancel(): void;
}

/** Coalesces rapid progress updates into one save after `delayMs`. */
export function createDebouncedProgressSaver<T>(
  save: (value: T) => Promise<void>,
  delayMs: number = PROGRESS_DEBOUNCE_MS,
  onError?: (error: unknown) => void,
): DebouncedProgressSaver<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { value: T } | null = null;

  const run = async (): Promise<void> => {
    const next = pending;
    pending = null;
    if (!next && !timer) {
      // nothing scheduled
    }
    if (next === null || next === undefined) return;
    try {
      await save(next.value);
    } catch (error) {
      console.warn('Failed to save reading progress', error);
      onError?.(error);
    }
  };

  return {
    schedule(value) {
      pending = { value };
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, delayMs);
    },
    async flush() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      await run();
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
    },
  };
}

export function makeProgress(input: {
  bookId: string;
  cfi?: string | null;
  anchor?: string | null;
  offset?: number | null;
  quote?: string | null;
  scrollPercent: number;
  now?: string;
}): ReadingProgress {
  return {
    bookId: input.bookId,
    cfi: input.cfi ?? null,
    anchor: input.anchor ?? null,
    offset: input.offset ?? null,
    quote: input.quote ?? null,
    scrollPercent: Number.isFinite(input.scrollPercent)
      ? Math.min(1, Math.max(0, input.scrollPercent))
      : 0,
    updatedAt: input.now ?? new Date().toISOString(),
  };
}
