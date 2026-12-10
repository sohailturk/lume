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

export interface MarkdownLocation {
  index: number;
  fraction: number;
  tocLabel: string | null;
}

export interface MarkdownSurfaceHandle {
  scrollToHeading(id: string): boolean;
  nextPage(): void;
  prevPage(): void;
}

interface ReaderSurfaceProps {
  html: string;
  onLocation?: (location: MarkdownLocation) => void;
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
  function ReaderSurface({ html, onLocation }, ref) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const rootRef = useRef<ShadowRoot | null>(null);
    const scrollerRef = useRef<HTMLDivElement | null>(null);
    const articleRef = useRef<HTMLElement | null>(null);
    const onLocationRef = useRef(onLocation);
    const rafRef = useRef<number | null>(null);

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

      if (modeRef.current === 'paginated') {
        const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        fraction = maxLeft > 0 ? Math.min(1, Math.max(0, scroller.scrollLeft / maxLeft)) : 0;
        const threshold = scrollerRect.left + Math.min(160, scrollerRect.width * 0.3);
        for (const heading of headings) {
          if (heading.getBoundingClientRect().left <= threshold) active = heading;
          else break;
        }
      } else {
        const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        fraction = maxTop > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / maxTop)) : 0;
        const threshold = scrollerRect.top + 120;
        for (const heading of headings) {
          if (heading.getBoundingClientRect().top <= threshold) active = heading;
          else break;
        }
      }

      const index = active ? headings.indexOf(active) : 0;
      const tocLabel = active?.textContent?.trim() ?? null;
      onLocationRef.current?.({ index: Math.max(0, index), fraction, tocLabel });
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

    const scrollToHeading = useCallback(
      (id: string): boolean => {
        const scroller = scrollerRef.current;
        const article = articleRef.current;
        if (!scroller || !article) return false;
        const target = Array.from(article.querySelectorAll<HTMLElement>('[id]')).find(
          (element) => element.id === id,
        );
        if (!target) return false;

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
          const top =
            scroller.scrollTop + (targetRect.top - scrollerRect.top) - 24;
          const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = Math.max(0, Math.min(maxTop, top));
        }
        updateLocation();
        return true;
      },
      [pageStride, updateLocation],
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
      () => ({ scrollToHeading, nextPage, prevPage }),
      [scrollToHeading, nextPage, prevPage],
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
      article.className = 'lume-markdown';
      article.dataset.testid = 'markdown-content';
      article.setAttribute(MARKDOWN_ROOT_ATTR, 'true');
      article.innerHTML = html;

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
      updateLocation();

      return () => {
        if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        root.removeEventListener('click', onClick);
        scroller.removeEventListener('scroll', onScroll);
        article.removeEventListener('load', onMediaLoad, true);
        resizeObserver?.disconnect();
        root.replaceChildren();
        rootRef.current = null;
        scrollerRef.current = null;
        articleRef.current = null;
      };
    }, [html, scheduleLocationUpdate, scrollToHeading, updateLayout, updateLocation]);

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
    }, [theme, fontFamily, fontSize, lineHeight, maxWidth, readingMode, html, updateLayout, updateLocation]);

    return <div ref={hostRef} data-testid="markdown-surface" />;
  },
);
