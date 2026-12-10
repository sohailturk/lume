import readerThemeCss from './reader-theme.css?raw';
import inter400 from '../assets/fonts/inter-400.woff2?url';
import inter600 from '../assets/fonts/inter-600.woff2?url';
import jetbrainsMono400 from '../assets/fonts/jetbrains-mono-400.woff2?url';
import jetbrainsMono700 from '../assets/fonts/jetbrains-mono-700.woff2?url';
import sourceSerif400 from '../assets/fonts/source-serif-4-400.woff2?url';
import sourceSerif600 from '../assets/fonts/source-serif-4-600.woff2?url';
import type { ReaderPreferences } from '../types';

export type ReaderTheme = ReaderPreferences['theme'];
export type TypographyPreferences = Pick<
  ReaderPreferences,
  'fontFamily' | 'fontSize' | 'lineHeight'
>;

export const READER_THEMES: ReaderTheme[] = ['light', 'sepia', 'dark', 'oled'];

/** Element id of the stylesheet element injected into each EPUB chapter document. */
export const READER_STYLE_ID = 'lume-reader-style';

/** Marker attribute on the root element inside the Markdown Shadow DOM. */
export const MARKDOWN_ROOT_ATTR = 'data-lume-markdown-root';

export const MARKDOWN_STYLE_ID = 'lume-markdown-style';

const EPUB_READER_SELECTOR = "html[data-lume-reader='true']";
const MARKDOWN_READER_SELECTOR = `[${MARKDOWN_ROOT_ATTR}='true']`;

const SHADOW_HOST_RULES = ':host { display: block; position: absolute; inset: 0; }';

export const READER_FONT_FAMILIES: Record<ReaderPreferences['fontFamily'], string> = {
  serif: '"Source Serif 4", Georgia, "Times New Roman", serif',
  sans: '"Inter", "Segoe UI", Arial, sans-serif',
};

export const CODE_FONT_FAMILY =
  '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace';

interface FontFaceSource {
  family: string;
  weight: number;
  url: string;
}

/** Local .woff2 bundles. No external CDN is used. */
export const FONT_FACE_SOURCES: FontFaceSource[] = [
  { family: 'Source Serif 4', weight: 400, url: sourceSerif400 },
  { family: 'Source Serif 4', weight: 600, url: sourceSerif600 },
  { family: 'JetBrains Mono', weight: 400, url: jetbrainsMono400 },
  { family: 'JetBrains Mono', weight: 700, url: jetbrainsMono700 },
  { family: 'Inter', weight: 400, url: inter400 },
  { family: 'Inter', weight: 600, url: inter600 },
];

/**
 * Builds @font-face rules for the reader stylesheet. `resolveUrl` makes local
 * asset URLs absolute so they also resolve inside blob: chapter iframes.
 */
export function buildFontFaceCss(resolveUrl: (url: string) => string): string {
  return FONT_FACE_SOURCES.map(
    ({ family, weight, url }) =>
      `@font-face {\n` +
      `  font-family: "${family}";\n` +
      `  font-style: normal;\n` +
      `  font-weight: ${weight};\n` +
      `  font-display: swap;\n` +
      `  src: url("${resolveUrl(url)}") format("woff2");\n` +
      `}`,
  ).join('\n');
}

export function buildReaderCss(resolveUrl: (url: string) => string): string {
  return `${buildFontFaceCss(resolveUrl)}\n${readerThemeCss}`;
}

/**
 * Adapts the shared reader stylesheet for a Shadow DOM root: the EPUB `html`
 * prefix becomes the Markdown root marker attribute. Tailwind never applies
 * inside the shadow root.
 */
export function adaptReaderCssForShadow(css: string): string {
  return css.split(EPUB_READER_SELECTOR).join(MARKDOWN_READER_SELECTOR);
}

/** Shadow-root stylesheet: local fonts + adapted reader theme + markdown rules. */
export function buildShadowReaderCss(resolveUrl: (url: string) => string): string {
  return `${buildFontFaceCss(resolveUrl)}\n${SHADOW_HOST_RULES}\n${adaptReaderCssForShadow(readerThemeCss)}`;
}

export function fontFamilyCssValue(fontFamily: ReaderPreferences['fontFamily']): string {
  return READER_FONT_FAMILIES[fontFamily];
}

/** Applies theme + typography CSS variables to a reader element root. */
export function applyTypographyToElement(
  element: HTMLElement,
  prefs: TypographyPreferences,
): void {
  element.style.setProperty('--reader-font-family', fontFamilyCssValue(prefs.fontFamily));
  element.style.setProperty('--reader-font-size', `${prefs.fontSize}px`);
  element.style.setProperty('--reader-line-height', String(prefs.lineHeight));
}

/** Applies theme + typography CSS variables to a reader document root. */
export function applyTypography(doc: Document, prefs: TypographyPreferences): void {
  const root = doc.documentElement;
  if (!root) return;
  applyTypographyToElement(root, prefs);
}

export function applyTheme(doc: Document, theme: ReaderTheme): void {
  const root = doc.documentElement;
  if (root) root.dataset.theme = theme;
}

/**
 * Injects the reader stylesheet (fonts + theme tokens + code block rules) into
 * a chapter document and applies the current theme/typography variables.
 * Theme-only switches do not call this; they only change `data-theme`.
 */
export function applyReaderStyle(
  doc: Document,
  prefs: Pick<ReaderPreferences, 'theme' | 'fontFamily' | 'fontSize' | 'lineHeight'>,
  resolveUrl: (url: string) => string,
): void {
  const root = doc.documentElement;
  if (!root) return;
  root.dataset.lumeReader = 'true';
  root.dataset.theme = prefs.theme;
  applyTypography(doc, prefs);

  let style = doc.getElementById(READER_STYLE_ID);
  if (!style) {
    style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
    style.id = READER_STYLE_ID;
    (doc.head ?? root).append(style);
  }
  const css = buildReaderCss(resolveUrl);
  if (style.textContent !== css) style.textContent = css;
}
