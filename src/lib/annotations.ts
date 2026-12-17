import type { Annotation } from '../types';
import {
  parseTextQuote,
  QUOTE_CONTEXT_CHARS,
  type TextQuoteParts,
} from './progress';

export const ANNOTATION_COLORS = ['yellow', 'green', 'blue', 'pink'] as const;
export type AnnotationColor = (typeof ANNOTATION_COLORS)[number];
export const DEFAULT_ANNOTATION_COLOR: AnnotationColor = 'yellow';

export const ANNOTATION_COLOR_HEX: Record<AnnotationColor, string> = {
  yellow: '#facc15',
  green: '#4ade80',
  blue: '#60a5fa',
  pink: '#f472b6',
};

export function isAnnotationColor(value: unknown): value is AnnotationColor {
  return typeof value === 'string' && (ANNOTATION_COLORS as readonly string[]).includes(value);
}

export function annotationColorHex(color: string): string {
  return isAnnotationColor(color) ? ANNOTATION_COLOR_HEX[color] : ANNOTATION_COLOR_HEX.yellow;
}

export interface SelectionDraft {
  text: string;
  anchor: string;
  /** Bounding rect in top-level viewport coordinates for toolbar placement. */
  rect: { left: number; top: number; right: number; bottom: number };
}

export interface SelectionRange {
  start: number;
  end: number;
}

/** Clamps a character range to the text and trims surrounding whitespace. */
export function trimTextRange(text: string, start: number, end: number): SelectionRange {
  let from = Math.min(Math.max(0, Math.floor(start)), text.length);
  let to = Math.min(Math.max(0, Math.floor(end)), text.length);
  if (from > to) [from, to] = [to, from];
  while (from < to && /\s/.test(text[from])) from += 1;
  while (to > from && /\s/.test(text[to - 1])) to -= 1;
  return { start: from, end: to };
}

/**
 * Builds a text-quote anchor for a Markdown highlight: the selected text plus
 * surrounding context (~32 chars on each side).
 */
export function buildSelectionQuote(
  text: string,
  start: number,
  end: number,
  contextChars = QUOTE_CONTEXT_CHARS,
): TextQuoteParts {
  const { start: from, end: to } = trimTextRange(text, start, end);
  const exact = text.slice(from, to);
  const prefix = text.slice(Math.max(0, from - contextChars), from);
  const suffix = text.slice(to, Math.min(text.length, to + contextChars));
  return { exact, prefix, suffix };
}

export function serializeMarkdownAnchor(quote: TextQuoteParts): string {
  return JSON.stringify({ exact: quote.exact, prefix: quote.prefix, suffix: quote.suffix });
}

export function parseMarkdownAnchor(anchor: string | null | undefined): TextQuoteParts | null {
  return parseTextQuote(anchor);
}

/**
 * Locates a text quote in rendered text. Both the prefix and suffix context
 * must match so an edited document does not highlight the wrong occurrence.
 */
export function locateQuote(
  text: string,
  quote: TextQuoteParts | null | undefined,
): SelectionRange | null {
  if (!quote || quote.exact.length === 0) return null;
  const exactLength = quote.exact.length;
  let searchFrom = 0;
  while (searchFrom <= text.length - exactLength) {
    const found = text.indexOf(quote.exact, searchFrom);
    if (found < 0) return null;
    const prefixOk =
      !quote.prefix ||
      text.slice(Math.max(0, found - quote.prefix.length), found) === quote.prefix;
    const end = found + exactLength;
    const suffixOk =
      !quote.suffix || text.slice(end, end + quote.suffix.length) === quote.suffix;
    if (prefixOk && suffixOk) return { start: found, end };
    searchFrom = found + 1;
  }
  return null;
}

/** Numeric components of a CFI, ignoring bracket assertions, for sorting. */
export function cfiSortKey(cfi: string): number[] {
  const stripped = cfi.replace(/\[[^\]]*\]/g, '');
  return Array.from(stripped.matchAll(/\d+/g), (match) => Number(match[0]));
}

/** Document-order comparison for EPUB CFIs (best-effort numeric step order). */
export function compareCfi(a: string, b: string): number {
  const left = cfiSortKey(a);
  const right = cfiSortKey(b);
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return left.length - right.length;
}

export function formatAnnotationTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function findAnnotation(annotations: Annotation[], id: string): Annotation | null {
  return annotations.find((annotation) => annotation.id === id) ?? null;
}
