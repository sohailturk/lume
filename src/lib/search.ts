export interface SearchExcerpt {
  pre: string;
  match: string;
  post: string;
}

export interface TextSearchMatch {
  start: number;
  end: number;
  excerpt: SearchExcerpt;
}

export interface InBookSearchResult {
  id: string;
  label: string;
  pre: string;
  match: string;
  post: string;
  /** EPUB target */
  cfi?: string;
  sectionIndex?: number;
  /** Markdown target (character offsets in the rendered article text) */
  start?: number;
  end?: number;
}

export interface FindTextOptions {
  limit?: number;
  context?: number;
}

const DEFAULT_CONTEXT = 50;
const MAX_MATCHES = 100;

function normalizeContext(value: string): string {
  return value.replace(/\s+/g, ' ');
}

/** Builds pre/match/post context around a match in `text`. */
export function makeSearchExcerpt(
  text: string,
  start: number,
  end: number,
  context = DEFAULT_CONTEXT,
): SearchExcerpt {
  const match = text.slice(start, end);
  const rawBefore = text.slice(Math.max(0, start - context * 2), start);
  const rawAfter = text.slice(end, end + context * 2);
  const before = normalizeContext(rawBefore).trimStart();
  const after = normalizeContext(rawAfter).trimEnd();
  const pre =
    (start > context * 2 ? '\u2026' : '') +
    before.slice(Math.max(0, before.length - context));
  const post =
    after.slice(0, context) +
    (end + context * 2 < text.length ? '\u2026' : '');
  return { pre, match, post };
}

/**
 * Case-insensitive text search returning non-overlapping matches with
 * snippets. Empty queries return no matches; results are capped by `limit`.
 */
export function findTextMatches(
  text: string,
  query: string,
  options: FindTextOptions = {},
): TextSearchMatch[] {
  const needle = query.trim();
  if (!needle || !text) return [];
  const limit = Math.max(1, Math.min(options.limit ?? MAX_MATCHES, 1000));
  const context = options.context ?? DEFAULT_CONTEXT;
  const haystack = text.toLocaleLowerCase();
  const lowered = needle.toLocaleLowerCase();
  const matches: TextSearchMatch[] = [];
  let from = 0;
  while (matches.length < limit) {
    const index = haystack.indexOf(lowered, from);
    if (index < 0) break;
    const end = index + needle.length;
    matches.push({
      start: index,
      end,
      excerpt: makeSearchExcerpt(text, index, end, context),
    });
    from = Math.max(index + 1, end);
  }
  return matches;
}
