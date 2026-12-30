/**
 * Normalizes plain-text book content into display lines. Lines are rendered
 * as text nodes (never HTML), so markup in a TXT file stays literal.
 */
export function plainTextLines(source: string): string[] {
  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}
