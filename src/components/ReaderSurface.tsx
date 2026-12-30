import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  buildFontFaceCss,
  buildShadowReaderCss,
  fontFamilyCssValue,
  MARKDOWN_ROOT_ATTR,
  MARKDOWN_STYLE_ID,
} from '../styles/reader-theme';
import { usePreferencesStore } from '../stores/preferences';
import type { Annotation, ReadingProgress } from '../types';
import {
  blockIndexForOffset,
  blockIndexForTextPosition,
  buildTextQuote,
  cumulativeBlockOffsets,
  parseTextQuote,
} from '../lib/progress';
import {
  buildSelectionQuote,
  serializeMarkdownAnchor,
  type SelectionDraft,
} from '../lib/annotations';
import {
  applyMarkdownAnnotations,
  collectTextNodes,
  findAnnotationMarks,
  locateMarkdownAnnotations,
  textOffsetAtPoint,
  type MarkdownAnnotationLocation,
} from '../lib/markdown-highlights';
import { findTextMatches, type TextSearchMatch } from '../lib/search';
import { plainTextLines } from '../lib/plain-text';

export interface MarkdownLocation {
  index: number;
  fraction: number;
  tocLabel: string | null;
  anchor: string | null;
  offset: number;
  quote: string | null;
}

export interface MarkdownSurfaceHandle {
  scrollToHeading(id: string): boolean;
  scrollToAnnotation(id: string): boolean;
  getAnnotationLocations(): Record<string, MarkdownAnnotationLocation>;
  searchText(query: string): TextSearchMatch[];
  scrollToTextMatch(start: number, end: number): boolean;
  nextPage(): void;
  prevPage(): void;
}

interface ReaderSurfaceProps {
  html: string;
  /**
   * When provided, renders this as literal plain text (never HTML/Markdown):
   * every line becomes a paragraph whose content is assigned with textContent.
   */
  plainText?: string | null;
  onLocation?: (location: MarkdownLocation) => void;
  initialProgress?: ReadingProgress | null;
  annotations?: Annotation[];
  onSelection?: (draft: SelectionDraft | null) => void;
  onAnnotationsResolved?: (resolved: Record<string, boolean>) => void;
}

/**
 * Resolves the current selection to a Range inside the surface's Shadow DOM.
 * Browsers differ in how Selection exposes shadow-tree endpoints, so try
 * ShadowRoot.getSelection(), the document selection, and composed ranges.
 */
function getShadowSelectionRange(root: ShadowRoot, article: HTMLElement): Range | null {
  const inArticle = (range: Range) =>
    article.contains(range.startContainer) && article.contains(range.endContainer);
  const trySelection = (selection: Selection | null): Selection | null => {
    if (!selection || selection.rangeCount === 0) return null;
    try {
      const range = selection.getRangeAt(0);
      return inArticle(range) ? selection : null;
    } catch {
      return null;
    }
  };
  const shadowGetSelection = (root as ShadowRoot & { getSelection?: () => Selection | null })
    .getSelection;
  if (typeof shadowGetSelection === 'function') {
    try {
      const selection = trySelection(shadowGetSelection.call(root));
      if (selection) return selection.getRangeAt(0);
    } catch {
      // Fall through to document selection.
    }
  }
  const windowSelection = typeof window !== 'undefined' ? window.getSelection() : null;
  const direct = trySelection(windowSelection);
  if (direct) return direct.getRangeAt(0);
  const composed = (
    windowSelection as
      | (Selection & { getComposedRanges?: (options: { shadowRoots: ShadowRoot[] }) => StaticRange[] })
      | null
  )?.getComposedRanges;
  if (windowSelection && typeof composed === 'function') {
    try {
      const ranges = composed.call(windowSelection, { shadowRoots: [root] });
      const staticRange = ranges[0];
      if (staticRange) {
        const range = article.ownerDocument.createRange();
        range.setStart(staticRange.startContainer, staticRange.startOffset);
        range.setEnd(staticRange.endContainer, staticRange.endOffset);
        if (inArticle(range)) return range;
      }
    } catch {
      // Selection API variant unsupported.
    }
  }
  return null;
}

const BLOCK_SELECTOR = 'h1,h2,h3,h4,h5,h6,p,pre,li,blockquote,figure,table';
const HEADING_SELECTOR = 'h1, h2, h3';

/** Top-level text blocks of the article in document order. */
function collectBlocks(article: HTMLElement): HTMLElement[] {
  const all = Array.from(article.querySelectorAll<HTMLElement>(BLOCK_SELECTOR));
  return all.filter((element) => {
    let parent = element.parentElement;
    while (parent && parent !== article) {
      if (parent.matches(BLOCK_SELECTOR)) return false;
      parent = parent.parentElement;
    }
    return true;
  });
}

/** Blocks from a heading up to (not including) the next heading. */
function sectionBlocksFor(blocks: HTMLElement[], headingIndex: number): HTMLElement[] {
  const section: HTMLElement[] = [];
  for (let index = headingIndex; index < blocks.length; index += 1) {
    if (index > headingIndex && blocks[index].matches(HEADING_SELECTOR)) break;
    section.push(blocks[index]);
  }
  return section;
}

const resolveAssetUrl = (url: string): string => new URL(url, window.location.href).href;

function ensureDocumentFontFaces(): void {
  if (typeof document === 'undefined') return;
  const id = 'lume-reader-font-faces';
  let style = document.getElementById(id) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = id;
    document.head.appendChild(style);
  }
  const css = buildFontFaceCss(resolveAssetUrl);
  if (style.textContent !== css) style.textContent = css;
}

function decodeFragment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Renders Markdown inside a Shadow DOM so app chrome styles (Tailwind) can
 * never reach reader content. The shadow root imports the shared reader theme
 * stylesheet and local fonts. Shiki HTML is injected once; theme switches only
 * flip attributes/CSS variables.
 */
export const ReaderSurface = forwardRef<MarkdownSurfaceHandle, ReaderSurfaceProps>(
  function ReaderSurface(
    {
      html,
      plainText = null,
      onLocation,
      initialProgress,
      annotations,
      onSelection,
      onAnnotationsResolved,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const rootRef = useRef<ShadowRoot | null>(null);
    const scrollerRef = useRef<HTMLDivElement | null>(null);
    const articleRef = useRef<HTMLElement | null>(null);
    const onLocationRef = useRef(onLocation);
    const onSelectionRef = useRef(onSelection);
    const onAnnotationsResolvedRef = useRef(onAnnotationsResolved);
    const annotationsRef = useRef<Annotation[]>(annotations ?? []);
    const rafRef = useRef<number | null>(null);

    annotationsRef.current = annotations ?? [];
    onSelectionRef.current = onSelection;
    onAnnotationsResolvedRef.current = onAnnotationsResolved;

    const applyAnnotations = useCallback(() => {
      const article = articleRef.current;
      if (!article) return;
      const resolved = applyMarkdownAnnotations(article, annotationsRef.current);
      onAnnotationsResolvedRef.current?.(resolved);
    }, []);

    const captureSelection = useCallback(() => {
      const root = rootRef.current;
      const article = articleRef.current;
      if (!root || !article) return;
      const range = getShadowSelectionRange(root, article);
      if (!range || range.collapsed) {
        onSelectionRef.current?.(null);
        return;
      }
      const text = article.textContent ?? '';
      const start = textOffsetAtPoint(article, range.startContainer, range.startOffset);
      const end = textOffsetAtPoint(article, range.endContainer, range.endOffset);
      const quote = buildSelectionQuote(text, start, end);
      if (!quote.exact) {
        onSelectionRef.current?.(null);
        return;
      }
      const rect =
        range.getBoundingClientRect().width > 0
          ? range.getBoundingClientRect()
          : (range.getClientRects()[0] ?? range.getBoundingClientRect());
      onSelectionRef.current?.({
        text: quote.exact,
        anchor: serializeMarkdownAnchor(quote),
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      });
    }, []);

    const theme = usePreferencesStore((state) => state.theme);
    const fontFamily = usePreferencesStore((state) => state.fontFamily);
    const fontSize = usePreferencesStore((state) => state.fontSize);
    const lineHeight = usePreferencesStore((state) => state.lineHeight);
    const maxWidth = usePreferencesStore((state) => state.maxWidth);
    const readingMode = usePreferencesStore((state) => state.readingMode);

    const modeRef = useRef(readingMode);
    const maxWidthRef = useRef(maxWidth);
    onLocationRef.current = onLocation;
    modeRef.current = readingMode;
    maxWidthRef.current = maxWidth;

    const pageStride = useCallback((): number => {
      const scroller = scrollerRef.current;
      const article = articleRef.current;
      if (!scroller || !article) return 1;
      const width =
        Number.parseFloat(article.style.width) ||
        Math.min(maxWidthRef.current, Math.max(200, scroller.clientWidth - 96));
      const gap = Number.parseFloat(article.style.columnGap) || 64;
      return Math.max(1, width + gap);
    }, []);

    const updateLayout = useCallback(() => {
      const scroller = scrollerRef.current;
      const article = articleRef.current;
      if (!scroller || !article) return;

      const mode = modeRef.current;
      const previousMode = scroller.dataset.mode;
      const oldWidth = Number.parseFloat(article.style.width) || 0;
      const oldGap = Number.parseFloat(article.style.columnGap) || 64;
      const oldStride = oldWidth + oldGap;
      const previousPage =
        previousMode === 'paginated' && oldWidth > 0
          ? Math.round(scroller.scrollLeft / oldStride)
          : 0;
      const previousScrollTop = previousMode === 'scroll' ? scroller.scrollTop : 0;

      scroller.dataset.mode = mode;
      scroller.style.padding = '';
      article.style.width = '';
      article.style.maxWidth = '';
      article.style.margin = '';
      article.style.height = '';
      article.style.columnWidth = '';
      article.style.columnGap = '';

      if (mode !== 'paginated') {
        scroller.scrollLeft = 0;
        scroller.scrollTop = previousMode === 'scroll' ? previousScrollTop : 0;
        return;
      }

      const viewportWidth = Math.max(1, scroller.clientWidth);
      const viewportHeight = Math.max(1, scroller.clientHeight);
      const edgePadding = viewportWidth >= 640 ? 48 : 20;
      const available = Math.max(200, viewportWidth - edgePadding * 2);
      const width = Math.min(maxWidthRef.current, available);
      const sidePadding = Math.max(edgePadding, Math.round((viewportWidth - width) / 2));
      const verticalPadding = 32;

      scroller.style.padding = `${verticalPadding}px ${sidePadding}px`;
      article.style.width = `${width}px`;
      article.style.maxWidth = 'none';
      article.style.margin = '0';
      article.style.height = `${Math.max(160, viewportHeight - verticalPadding * 2)}px`;
      article.style.columnWidth = `${width}px`;
      article.style.columnGap = '64px';

      // Keep the same page when the drawer/resize changes the column metrics.
      if (previousMode === 'paginated' && oldWidth > 0) {
        const stride = width + 64;
        const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        scroller.scrollLeft = Math.min(maxLeft, previousPage * stride);
      } else {
        scroller.scrollLeft = 0;
      }
      scroller.scrollTop = 0;
    }, []);

    const updateLocation = useCallback(() => {
      const scroller = scrollerRef.current;
      const article = articleRef.current;
      if (!scroller || !article) return;

      const headings = Array.from(article.querySelectorAll<HTMLElement>('h1, h2, h3'));
      const scrollerRect = scroller.getBoundingClientRect();
      let active: HTMLElement | null = headings[0] ?? null;
      let fraction = 0;

      const threshold =
        modeRef.current === 'paginated'
          ? scrollerRect.left + Math.min(160, scrollerRect.width * 0.3)
          : scrollerRect.top + 120;

      if (modeRef.current === 'paginated') {
        const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        fraction = maxLeft > 0 ? Math.min(1, Math.max(0, scroller.scrollLeft / maxLeft)) : 0;
        for (const heading of headings) {
          if (heading.getBoundingClientRect().left <= threshold) active = heading;
          else break;
        }
      } else {
        const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        fraction = maxTop > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / maxTop)) : 0;
        for (const heading of headings) {
          if (heading.getBoundingClientRect().top <= threshold) active = heading;
          else break;
        }
      }

      const index = active ? headings.indexOf(active) : 0;
      const tocLabel = active?.textContent?.trim() ?? null;

      // Markdown position: heading anchor, character offset of the first visible
      // block in that section, and a text quote around it.
      const blocks = collectBlocks(article);
      const activeBlock = active ? blocks.indexOf(active) : -1;
      const sectionBlocks = activeBlock >= 0 ? sectionBlocksFor(blocks, activeBlock) : blocks;
      const texts = sectionBlocks.map((block) => block.textContent ?? '');
      const { starts } = cumulativeBlockOffsets(texts);
      let visible = 0;
      for (let position = 0; position < sectionBlocks.length; position += 1) {
        const rect = sectionBlocks[position].getBoundingClientRect();
        const reached =
          modeRef.current === 'paginated' ? rect.right > threshold : rect.bottom > threshold;
        if (reached) {
          visible = position;
          break;
        }
        visible = position;
      }
      const offset = starts[visible] ?? 0;
      const sectionText = texts.join('\n');
      const quote = JSON.stringify(buildTextQuote(sectionText, offset));
      const anchor = active?.id ? active.id : null;

      onLocationRef.current?.({
        index: Math.max(0, index),
        fraction,
        tocLabel,
        anchor,
        offset,
        quote,
      });
    }, []);

    const scheduleLocationUpdate = useCallback(() => {
      if (typeof requestAnimationFrame !== 'function') {
        updateLocation();
        return;
      }
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        updateLocation();
      });
    }, [updateLocation]);

    const scrollToElement = useCallback(
      (target: HTMLElement): boolean => {
        const scroller = scrollerRef.current;
        const article = articleRef.current;
        if (!scroller || !article) return false;
        const scrollerRect = scroller.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        if (modeRef.current === 'paginated') {
          const stride = pageStride();
          const sidePadding = Number.parseFloat(scroller.style.paddingLeft) || 24;
          const contentOffset =
            scroller.scrollLeft + (targetRect.left - scrollerRect.left) - sidePadding;
          const page = Math.max(0, Math.floor(contentOffset / stride));
          const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
          scroller.scrollLeft = Math.min(maxLeft, page * stride);
        } else {
          const top = scroller.scrollTop + (targetRect.top - scrollerRect.top) - 24;
          const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = Math.max(0, Math.min(maxTop, top));
        }
        updateLocation();
        return true;
      },
      [pageStride, updateLocation],
    );

    const scrollTextRange = useCallback(
      (range: Range): boolean => {
        const scroller = scrollerRef.current;
        const article = articleRef.current;
        if (!scroller || !article) return false;
        let rect = range.getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) {
          rect = range.getClientRects()[0] ?? rect;
        }
        if (!rect || (rect.width === 0 && rect.height === 0)) {
          const node = range.startContainer;
          const element =
            node.nodeType === 1
              ? (node as Element)
              : node.parentElement;
          const block = element?.closest?.(BLOCK_SELECTOR) as HTMLElement | null;
          if (block) return scrollToElement(block);
          return false;
        }
        const scrollerRect = scroller.getBoundingClientRect();
        if (modeRef.current === 'paginated') {
          const stride = pageStride();
          const sidePadding = Number.parseFloat(scroller.style.paddingLeft) || 24;
          const contentOffset =
            scroller.scrollLeft + (rect.left - scrollerRect.left) - sidePadding;
          const page = Math.max(0, Math.floor(contentOffset / stride));
          const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
          scroller.scrollLeft = Math.min(maxLeft, page * stride);
        } else {
          const top = scroller.scrollTop + (rect.top - scrollerRect.top) - 24;
          const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = Math.max(0, Math.min(maxTop, top));
        }
        updateLocation();
        return true;
      },
      [pageStride, scrollToElement, updateLocation],
    );

    const searchText = useCallback((query: string): TextSearchMatch[] => {
      const article = articleRef.current;
      if (!article) return [];
      return findTextMatches(article.textContent ?? '', query, { limit: 100 });
    }, []);

    const scrollToTextMatch = useCallback(
      (start: number, end: number): boolean => {
        const article = articleRef.current;
        if (!article || end <= start) return false;
        const entries = collectTextNodes(article);
        const startEntry = entries.find(
          (entry) => start >= entry.start && start < entry.end,
        );
        const endEntry =
          entries.find((entry) => end > entry.start && end <= entry.end) ??
          entries[entries.length - 1];
        if (!startEntry || !endEntry) return false;
        const range = article.ownerDocument.createRange();
        range.setStart(startEntry.node, start - startEntry.start);
        range.setEnd(endEntry.node, end - endEntry.start);
        return scrollTextRange(range);
      },
      [scrollTextRange],
    );

    const scrollToHeading = useCallback(
      (id: string): boolean => {
        const article = articleRef.current;
        if (!article) return false;
        const target = Array.from(article.querySelectorAll<HTMLElement>('[id]')).find(
          (element) => element.id === id,
        );
        if (!target) return false;
        return scrollToElement(target);
      },
      [scrollToElement],
    );

    const scrollToAnnotation = useCallback(
      (id: string): boolean => {
        const article = articleRef.current;
        if (!article) return false;
        const marks = findAnnotationMarks(article, id);
        if (marks.length === 0) return false;
        for (const active of Array.from(
          article.querySelectorAll<HTMLElement>('[data-annotation-active="true"]'),
        )) {
          active.removeAttribute('data-annotation-active');
        }
        for (const mark of marks) mark.dataset.annotationActive = 'true';
        return scrollToElement(marks[0]);
      },
      [scrollToElement],
    );

    const getAnnotationLocations = useCallback((): Record<
      string,
      MarkdownAnnotationLocation
    > => {
      const article = articleRef.current;
      if (!article) return {};
      return locateMarkdownAnnotations(article, annotationsRef.current);
    }, []);

    const scrollToFraction = useCallback(
      (fraction: number) => {
        const scroller = scrollerRef.current;
        if (!scroller) return;
        const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
        if (modeRef.current === 'paginated') {
          const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
          scroller.scrollLeft = clamped * maxLeft;
        } else {
          const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = clamped * maxTop;
        }
        updateLocation();
      },
      [updateLocation],
    );

    // Restore order: heading anchor + offset, then text quote, then scroll percent.
    const restorePosition = useCallback(
      (saved: ReadingProgress): boolean => {
        const article = articleRef.current;
        if (!article) return false;
        const blocks = collectBlocks(article);
        if (blocks.length === 0) return false;

        if (saved.anchor) {
          const target = Array.from(article.querySelectorAll<HTMLElement>('[id]')).find(
            (element) => element.id === saved.anchor,
          );
          if (target) {
            const headingIndex = blocks.indexOf(target);
            if (headingIndex < 0) return scrollToElement(target);
            const section = sectionBlocksFor(blocks, headingIndex);
            const texts = section.map((block) => block.textContent ?? '');
            const { starts, lengths } = cumulativeBlockOffsets(texts);
            const blockIndex = blockIndexForOffset(starts, lengths, saved.offset ?? 0);
            return scrollToElement(section[blockIndex] ?? target);
          }
        }

        const quote = parseTextQuote(saved.quote);
        if (quote) {
          const texts = blocks.map((block) => block.textContent ?? '');
          const { starts, lengths } = cumulativeBlockOffsets(texts);
          const fullText = texts.join('\n');
          let searchFrom = 0;
          let position = -1;
          for (;;) {
            const found = fullText.indexOf(quote.exact, searchFrom);
            if (found < 0) break;
            const prefixOk = !quote.prefix || fullText.slice(Math.max(0, found - quote.prefix.length), found) === quote.prefix;
            if (prefixOk) {
              position = found;
              break;
            }
            searchFrom = found + 1;
          }
          if (position >= 0) {
            const blockIndex = blockIndexForTextPosition(starts, lengths, position);
            const block = blocks[blockIndex];
            if (block) return scrollToElement(block);
          }
        }

        scrollToFraction(saved.scrollPercent ?? 0);
        return false;
      },
      [scrollToElement, scrollToFraction],
    );

    const nextPage = useCallback(() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      if (modeRef.current === 'paginated') {
        const stride = pageStride();
        const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        if (scroller.scrollLeft >= maxLeft - 1) return;
        const current = Math.round(scroller.scrollLeft / stride);
        scroller.scrollLeft = Math.min(maxLeft, (current + 1) * stride);
      } else {
        const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const step = Math.max(120, Math.round(scroller.clientHeight * 0.85));
        scroller.scrollTop = Math.min(maxTop, scroller.scrollTop + step);
      }
      scheduleLocationUpdate();
    }, [pageStride, scheduleLocationUpdate]);

    const prevPage = useCallback(() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      if (modeRef.current === 'paginated') {
        const stride = pageStride();
        const current = Math.ceil(scroller.scrollLeft / stride);
        scroller.scrollLeft = Math.max(0, (Math.max(1, current) - 1) * stride);
      } else {
        const step = Math.max(120, Math.round(scroller.clientHeight * 0.85));
        scroller.scrollTop = Math.max(0, scroller.scrollTop - step);
      }
      scheduleLocationUpdate();
    }, [pageStride, scheduleLocationUpdate]);

    useImperativeHandle(
      ref,
      () => ({
        scrollToHeading,
        scrollToAnnotation,
        getAnnotationLocations,
        searchText,
        scrollToTextMatch,
        nextPage,
        prevPage,
      }),
      [
        scrollToHeading,
        scrollToAnnotation,
        getAnnotationLocations,
        searchText,
        scrollToTextMatch,
        nextPage,
        prevPage,
      ],
    );

    // Build the shadow tree once per rendered Markdown document.
    useLayoutEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
      root.replaceChildren();

      const style = document.createElement('style');
      style.id = MARKDOWN_STYLE_ID;
      style.textContent = buildShadowReaderCss(resolveAssetUrl);
      root.append(style);

      const scroller = document.createElement('div');
      scroller.className = 'lume-md-scroller';
      scroller.dataset.testid = 'markdown-scroller';
      scroller.dataset.mode = modeRef.current;

      const article = document.createElement('article');
      article.dataset.testid = 'markdown-content';
      article.setAttribute(MARKDOWN_ROOT_ATTR, 'true');
      if (plainText != null) {
        // Plain text is safe by construction: only text nodes are created.
        article.className = 'lume-markdown lume-plain-text';
        article.dataset.renderMode = 'plain';
        for (const line of plainTextLines(plainText)) {
          const paragraph = document.createElement('p');
          paragraph.className = 'lume-plain-line';
          if (line.length === 0) {
            paragraph.classList.add('lume-plain-blank');
            paragraph.append(document.createElement('br'));
          } else {
            paragraph.textContent = line;
          }
          article.append(paragraph);
        }
      } else {
        article.className = 'lume-markdown';
        article.dataset.renderMode = 'html';
        article.innerHTML = html;
      }

      scroller.append(article);
      root.append(scroller);

      rootRef.current = root;
      scrollerRef.current = scroller;
      articleRef.current = article;

      ensureDocumentFontFaces();

      const onClick = (event: Event) => {
        const target = event.target as Element | null;
        const anchor = target && typeof target.closest === 'function'
          ? target.closest('a[href]')
          : null;
        if (!anchor) return;
        event.preventDefault();
        const href = anchor.getAttribute('href') ?? '';
        if (href.startsWith('#')) {
          scrollToHeading(decodeFragment(href.slice(1)));
        }
      };
      root.addEventListener('click', onClick);

      const onScroll = () => scheduleLocationUpdate();
      scroller.addEventListener('scroll', onScroll, { passive: true });

      const onSelectionChange = () => captureSelection();
      document.addEventListener('selectionchange', onSelectionChange);
      root.addEventListener('mouseup', onSelectionChange);
      root.addEventListener('keyup', onSelectionChange);

      const onMediaLoad = () => {
        updateLayout();
        scheduleLocationUpdate();
      };
      article.addEventListener('load', onMediaLoad, true);

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          updateLayout();
          scheduleLocationUpdate();
        });
        resizeObserver.observe(scroller);
      }

      updateLayout();
      if (initialProgress) restorePosition(initialProgress);
      updateLocation();

      return () => {
        if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        root.removeEventListener('click', onClick);
        scroller.removeEventListener('scroll', onScroll);
        document.removeEventListener('selectionchange', onSelectionChange);
        root.removeEventListener('mouseup', onSelectionChange);
        root.removeEventListener('keyup', onSelectionChange);
        article.removeEventListener('load', onMediaLoad, true);
        resizeObserver?.disconnect();
        root.replaceChildren();
        rootRef.current = null;
        scrollerRef.current = null;
        articleRef.current = null;
      };
    }, [
      html,
      plainText,
      initialProgress,
      captureSelection,
      restorePosition,
      scheduleLocationUpdate,
      scrollToHeading,
      updateLayout,
      updateLocation,
    ]);

    // Re-apply highlights whenever annotations change or a new document is built.
    useLayoutEffect(() => {
      applyAnnotations();
    }, [annotations, html, plainText, applyAnnotations]);

    // Preferences apply live without rebuilding content or re-running Shiki.
    useLayoutEffect(() => {
      const article = articleRef.current;
      if (!article) return;
      article.dataset.theme = theme;
      article.style.setProperty('--reader-font-family', fontFamilyCssValue(fontFamily));
      article.style.setProperty('--reader-font-size', `${fontSize}px`);
      article.style.setProperty('--reader-line-height', String(lineHeight));
      article.style.setProperty('--reader-max-width', `${maxWidth}px`);
      updateLayout();
      updateLocation();
    }, [theme, fontFamily, fontSize, lineHeight, maxWidth, readingMode, html, plainText, updateLayout, updateLocation]);

    return <div ref={hostRef} data-testid="markdown-surface" />;
  },
);
