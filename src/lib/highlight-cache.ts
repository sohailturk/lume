interface CacheEntry {
  lang: string;
  code: string;
  html: string | null;
}

/**
 * In-memory highlight cache keyed by section index and code block index.
 * Revisiting a chapter re-applies cached HTML instead of running Shiki again.
 * A cached `null` means "known block, no highlighting available" (plain fallback),
 * which is different from `undefined` (not cached yet).
 */
export class HighlightCache {
  #sections = new Map<number, Map<number, CacheEntry>>();

  get(
    sectionIndex: number,
    blockIndex: number,
    lang: string,
    code: string,
  ): string | null | undefined {
    const entry = this.#sections.get(sectionIndex)?.get(blockIndex);
    if (!entry || entry.lang !== lang || entry.code !== code) return undefined;
    return entry.html;
  }

  set(
    sectionIndex: number,
    blockIndex: number,
    lang: string,
    code: string,
    html: string | null,
  ): void {
    let blocks = this.#sections.get(sectionIndex);
    if (!blocks) {
      blocks = new Map();
      this.#sections.set(sectionIndex, blocks);
    }
    blocks.set(blockIndex, { lang, code, html });
  }

  clearSection(sectionIndex: number): void {
    this.#sections.delete(sectionIndex);
  }

  clear(): void {
    this.#sections.clear();
  }

  get sectionCount(): number {
    return this.#sections.size;
  }

  get blockCount(): number {
    let total = 0;
    for (const blocks of this.#sections.values()) total += blocks.size;
    return total;
  }
}
