import type { Annotation } from '../types';

export interface ExportEntry {
  selectedText: string;
  note: string;
  color?: string;
  createdAt?: string;
}

export interface ExportGroup {
  heading: string;
  entries: ExportEntry[];
}

export interface ExportDocument {
  title: string;
  author: string;
  groups: ExportGroup[];
}

export interface LocatedAnnotation {
  annotation: Annotation;
  heading: string;
  groupKey: string;
  /** Numeric document-order key, e.g. `[spineIndex, ...cfiSteps]` or `[textOffset]`. */
  order: number[];
}

function compareOrder(left: number[], right: number[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Orders annotations by document position and groups them by chapter/heading,
 * keeping groups in the order they first appear in the document.
 */
export function buildExportGroups(items: LocatedAnnotation[]): ExportGroup[] {
  const sorted = [...items].sort((left, right) => compareOrder(left.order, right.order));
  const groups: ExportGroup[] = [];
  const groupsByKey = new Map<string, ExportGroup>();
  for (const item of sorted) {
    let group = groupsByKey.get(item.groupKey);
    if (!group) {
      group = { heading: item.heading, entries: [] };
      groupsByKey.set(item.groupKey, group);
      groups.push(group);
    }
    group.entries.push({
      selectedText: item.annotation.selectedText,
      note: item.annotation.note,
      color: item.annotation.color,
      createdAt: item.annotation.createdAt,
    });
  }
  return groups;
}

function quoteLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines.map((line) => (line.length > 0 ? `> ${line}` : '>'));
}

/**
 * Formats the export document:
 *
 *   # Highlights — {Book Title}
 *   _by {Author}_
 *
 *   ## {Chapter / Heading}
 *   > {selected text}
 *
 *   {note}
 *
 *   ---
 *
 * Empty note paragraphs are skipped (the highlight quote is kept). The byline
 * is omitted when the book has no author (Markdown books).
 */
export function formatAnnotationsMarkdown(document: ExportDocument): string {
  const title = singleLine(document.title) || 'Untitled';
  const author = singleLine(document.author);
  const lines: string[] = [`# Highlights — ${title}`];
  if (author) {
    lines.push(`_by ${author}_`);
  }

  for (const group of document.groups) {
    if (group.entries.length === 0) continue;
    const heading = singleLine(group.heading) || 'Highlights';
    lines.push('', `## ${heading}`);
    for (const entry of group.entries) {
      const quote = quoteLines(entry.selectedText.trim());
      if (quote.length === 0) continue;
      lines.push(...quote);
      const note = entry.note.trim();
      if (note) {
        lines.push('', note);
      }
      lines.push('', '---');
    }
  }

  return `${lines.join('\n')}\n`;
}

/** A safe default `.md` file name derived from the book title. */
export function suggestExportFileName(title: string): string {
  const base = singleLine(title)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\.+$/g, '')
    .trim();
  return `Highlights - ${base || 'Book'}.md`;
}
