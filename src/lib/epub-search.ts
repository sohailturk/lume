import type {
  FoliateBook,
  View as FoliateView,
} from '../vendor/foliate-js/view.js';
import {
  findTextMatches,
  type InBookSearchResult,
  type SearchExcerpt,
} from './search';

export interface DocumentSearchMatch {
  start: number;
  end: number;
  excerpt: SearchExcerpt;
  range: Range | null;
}

interface TextNodeEntry {
  node: Text;
  start: number;
  end: number;
}

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

function isSkippedTextNode(node: Text): boolean {
  let parent = node.parentElement;
  while (parent) {
    if (SKIPPED_TAGS.has(parent.tagName)) return true;
    parent = parent.parentElement;
  }
  return false;
}

/** Text nodes under `root` in document order with cumulative offsets. */
export function collectDocumentTextNodes(
  doc: Document,
  root: Node,
): TextNodeEntry[] {
  const walker = doc.createTreeWalker(root, 4); // NodeFilter.SHOW_TEXT
  const entries: TextNodeEntry[] = [];
  let cursor = 0;
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    if (!isSkippedTextNode(node)) {
      const length = node.nodeValue?.length ?? 0;
      if (length > 0) {
        entries.push({ node, start: cursor, end: cursor + length });
        cursor += length;
      }
    }
    current = walker.nextNode();
  }
  return entries;
}

function buildRange(
  doc: Document,
  entries: TextNodeEntry[],
  start: number,
  end: number,
): Range | null {
  if (end <= start || entries.length === 0) return null;
  const startEntry = entries.find(
    (entry) => start >= entry.start && start < entry.end,
  );
  const endEntry = entries.find(
    (entry) => end > entry.start && end <= entry.end,
  );
  if (!startEntry || !endEntry) return null;
  try {
    const range = doc.createRange();
    range.setStart(startEntry.node, start - startEntry.start);
    range.setEnd(endEntry.node, end - endEntry.start);
    return range;
  } catch {
    return null;
  }
}

/**
 * Case-insensitive search over a parsed EPUB section document (or the loaded
 * Markdown article). Returns matches with excerpts and DOM ranges.
 */
export function searchDocument(
  doc: Document,
  query: string,
  limit = 100,
): DocumentSearchMatch[] {
  const root = doc.body ?? doc.documentElement;
  if (!root) return [];
  const entries = collectDocumentTextNodes(doc, root);
  if (entries.length === 0) return [];
  const text = entries.map((entry) => entry.node.nodeValue ?? '').join('');
  return findTextMatches(text, query, { limit }).map((match) => ({
    start: match.start,
    end: match.end,
    excerpt: match.excerpt,
    range: buildRange(doc, entries, match.start, match.end),
  }));
}

/** Maps each spine section index to its first resolved TOC label. */
export function tocLabelsBySection(book: FoliateBook): Map<number, string> {
  const labels = new Map<number, string>();
  if (typeof book.resolveHref !== 'function') return labels;
  const visit = (items: typeof book.toc) => {
    for (const item of items ?? []) {
      if (!labels.size || item.href) {
        try {
          const resolved = item.href ? book.resolveHref?.(item.href) : null;
          if (
            resolved &&
            typeof resolved.index === 'number' &&
            resolved.index >= 0 &&
            !labels.has(resolved.index)
          ) {
            labels.set(
              resolved.index,
              item.label?.trim() || `Section ${resolved.index + 1}`,
            );
          }
        } catch {
          // Ignore unresolvable TOC hrefs.
        }
      }
      if (item.subitems) visit(item.subitems);
    }
  };
  visit(book.toc);
  return labels;
}

export interface EpubSearchProgress {
  results: InBookSearchResult[];
  scanned: number;
  total: number;
  done: boolean;
}

export interface EpubSearchOptions {
  view: FoliateView;
  book: FoliateBook;
  query: string;
  signal?: AbortSignal;
  limit?: number;
  onProgress?: (progress: EpubSearchProgress) => void;
}

function yieldToEventLoop(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, 0);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

/**
 * Incrementally searches the EPUB's sections using foliate-js section
 * documents. The currently displayed section is scanned first so visible
 * matches appear immediately; the remaining sections follow in spine order.
 * The scan is cancellable via `signal`, streams progress after each section,
 * and caps total results at `limit`.
 */
export async function searchEpubBook({
  view,
  book,
  query,
  signal,
  limit = 200,
  onProgress,
}: EpubSearchOptions): Promise<InBookSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const sections = book.sections ?? [];
  if (sections.length === 0) return [];
  const labels = tocLabelsBySection(book);
  const contents = view.renderer?.getContents?.() ?? [];
  const current = contents[0] ?? null;

  const order: number[] = [];
  const seen = new Set<number>();
  if (
    current &&
    Number.isInteger(current.index) &&
    current.index >= 0 &&
    current.index < sections.length
  ) {
    order.push(current.index);
    seen.add(current.index);
  }
  for (let index = 0; index < sections.length; index += 1) {
    if (!seen.has(index)) order.push(index);
  }

  const results: InBookSearchResult[] = [];
  let scanned = 0;
  let reachedLimit = false;

  for (const index of order) {
    if (signal?.aborted) break;
    const section = sections[index];
    let doc: Document | null = null;
    try {
      if (current && index === current.index && current.doc) {
        doc = current.doc;
      } else if (typeof section.createDocument === 'function') {
        doc = await section.createDocument();
      }
    } catch (error) {
      console.warn(`Could not search EPUB section ${index}`, error);
      doc = null;
    }
    if (signal?.aborted) break;
    scanned += 1;

    if (doc) {
      const remaining = limit - results.length;
      if (remaining <= 0) {
        reachedLimit = true;
        break;
      }
      const matches = searchDocument(doc, trimmed, remaining);
      for (const match of matches) {
        if (!match.range) continue;
        let cfi = '';
        try {
          cfi = view.getCFI(index, match.range);
        } catch (error) {
          console.warn(`Could not build CFI for search match in section ${index}`, error);
        }
        if (!cfi || !cfi.startsWith('epubcfi(')) continue;
        results.push({
          id: `epub-${index}-${match.start}-${match.end}`,
          label: labels.get(index) ?? `Section ${index + 1}`,
          pre: match.excerpt.pre,
          match: match.excerpt.match,
          post: match.excerpt.post,
          cfi,
          sectionIndex: index,
        });
        if (results.length >= limit) {
          reachedLimit = true;
          break;
        }
      }
    }

    if (signal?.aborted) break;
    onProgress?.({
      results: [...results],
      scanned,
      total: order.length,
      done: false,
    });
    if (reachedLimit) break;
    await yieldToEventLoop(signal);
  }

  if (!signal?.aborted) {
    onProgress?.({
      results: [...results],
      scanned,
      total: order.length,
      done: true,
    });
  }
  return results;
}
