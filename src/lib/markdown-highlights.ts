import type { Annotation } from '../types';
import { locateQuote, parseMarkdownAnchor } from './annotations';

export const ANNOTATION_MARK_SELECTOR = 'mark.lume-annotation-mark';

export interface TextNodeEntry {
  node: Text;
  start: number;
  end: number;
}

/** All text nodes under `root` in document order with cumulative offsets. */
export function collectTextNodes(root: Node): TextNodeEntry[] {
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, 4); // NodeFilter.SHOW_TEXT
  const entries: TextNodeEntry[] = [];
  let cursor = 0;
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    const length = node.nodeValue?.length ?? 0;
    entries.push({ node, start: cursor, end: cursor + length });
    cursor += length;
    current = walker.nextNode();
  }
  return entries;
}

/**
 * Character offset of a DOM boundary point within the article's concatenated
 * text, measured with a Range so element boundaries are handled consistently.
 */
export function textOffsetAtPoint(
  article: HTMLElement,
  container: Node,
  offset: number,
): number {
  if (!article.contains(container)) return 0;
  const doc = article.ownerDocument;
  const range = doc.createRange();
  range.selectNodeContents(article);
  try {
    range.setEnd(container, offset);
  } catch {
    return 0;
  }
  return range.toString().length;
}

export function unwrapAnnotationMarks(article: HTMLElement): void {
  const marks = Array.from(article.querySelectorAll<HTMLElement>(ANNOTATION_MARK_SELECTOR));
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  }
  article.normalize();
}

function wrapTextRange(
  article: HTMLElement,
  start: number,
  end: number,
  annotation: Annotation,
): boolean {
  const entries = collectTextNodes(article);
  let wrapped = false;
  for (const entry of entries) {
    if (entry.end <= start || entry.start >= end) continue;
    const localStart = Math.max(0, start - entry.start);
    const localEnd = Math.min(entry.end, end) - entry.start;
    if (localEnd <= localStart) continue;
    let node = entry.node;
    if (!node.isConnected) continue;
    if (localEnd < node.length) node.splitText(localEnd);
    if (localStart > 0) node = node.splitText(localStart);
    const parent = node.parentNode;
    if (!parent) continue;
    const mark = article.ownerDocument.createElement('mark');
    mark.className = 'lume-annotation-mark';
    mark.dataset.annotationId = annotation.id;
    mark.dataset.annotationColor = annotation.color || 'yellow';
    parent.insertBefore(mark, node);
    mark.appendChild(node);
    wrapped = true;
  }
  return wrapped;
}

/**
 * Renders Markdown highlights as DOM `<mark>` range marks inside the Shadow
 * DOM article. Returns which annotations were resolved. Unresolvable anchors
 * are skipped without touching the document.
 */
export function applyMarkdownAnnotations(
  article: HTMLElement,
  annotations: Annotation[],
): Record<string, boolean> {
  unwrapAnnotationMarks(article);
  const text = article.textContent ?? '';
  const resolved: Record<string, boolean> = {};
  for (const annotation of annotations) {
    const quote = parseMarkdownAnchor(annotation.anchor);
    const found = locateQuote(text, quote);
    if (!found) {
      resolved[annotation.id] = false;
      continue;
    }
    resolved[annotation.id] = wrapTextRange(article, found.start, found.end, annotation);
  }
  return resolved;
}

export function findAnnotationMarks(article: HTMLElement, id: string): HTMLElement[] {
  return Array.from(
    article.querySelectorAll<HTMLElement>(
      `${ANNOTATION_MARK_SELECTOR}[data-annotation-id="${CSS.escape(id)}"]`,
    ),
  );
}
