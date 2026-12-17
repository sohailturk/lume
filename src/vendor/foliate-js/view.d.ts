// Type declarations for the vendored foliate-js ES modules used by Lume.
// See docs/foliate-js-notes.md for the verified API surface.

export interface TocItem {
  label: string;
  href: string;
  subitems?: TocItem[];
  id?: number;
}

export interface BookSection {
  id: string;
  cfi?: string;
  linear?: string;
  size?: number;
  load(): Promise<string>;
  unload?(): void;
  createDocument?(): Promise<Document>;
  resolveHref?(href: string): string;
}

export interface FoliateBook {
  sections: BookSection[];
  dir?: 'ltr' | 'rtl' | string;
  toc?: TocItem[];
  pageList?: TocItem[];
  landmarks?: { label: string; href: string; type?: string[] }[];
  metadata?: Record<string, unknown>;
  rendition?: { layout?: string } & Record<string, unknown>;
  resolveHref?(href: string): { index: number; anchor: (doc: Document) => Node | Range | null } | null;
  resolveCFI?(cfi: string): { index: number; anchor: (doc: Document) => Node | Range | null };
  splitTOCHref?(href: string): (string | undefined)[];
  getTOCFragment?(doc: Document, id: string): Node | null;
  isExternal?(href: string): boolean;
  getCover?(): Promise<Blob | null>;
  destroy?(): void;
}

export interface SectionProgressInfo {
  fraction: number;
  section: { current: number; total: number };
  location: { current: number; next: number; total: number };
  time: { section: number; total: number };
}

export interface RelocateDetail extends SectionProgressInfo {
  tocItem: TocItem | null;
  pageItem: TocItem | null;
  cfi: string;
  range?: Range;
}

export interface LoadDetail {
  doc: Document;
  index: number;
}

export interface RendererContents {
  index: number;
  doc: Document;
  overlayer?: unknown;
}

export interface FoliateAnnotation {
  value: string;
  color?: string;
  id?: string;
  [key: string]: unknown;
}

export interface DrawAnnotationDetail {
  draw: (func: (rects: DOMRectList, options?: Record<string, unknown>) => SVGElement, options?: Record<string, unknown>) => void;
  annotation: FoliateAnnotation;
  doc: Document;
  range: Range;
}

export interface ShowAnnotationDetail {
  value: string;
  index: number;
  range: Range;
}

export interface FoliateRenderer extends HTMLElement {
  getContents(): RendererContents[];
  setStyles(styles: string | [string, string]): void;
  render?(): void;
  goTo(target: { index: number; anchor?: unknown; select?: boolean }): Promise<void>;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  scrollToAnchor(anchor: unknown, select?: boolean): Promise<void>;
  focusView(): void;
}

export class View extends HTMLElement {
  book: FoliateBook;
  renderer: FoliateRenderer;
  lastLocation: RelocateDetail | null;
  language?: unknown;
  history?: unknown;
  isFixedLayout?: boolean;
  open(book: FoliateBook | File | Blob | ArrayBuffer | string): Promise<void>;
  close(): void;
  init(options?: { lastLocation?: string | number | { fraction: number }; showTextStart?: boolean }): Promise<void>;
  goTo(target: string | number | { fraction: number }): Promise<{ index: number; anchor?: unknown } | undefined>;
  goToTextStart(): Promise<unknown>;
  goToFraction(fraction: number): Promise<void>;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  getCFI(index: number, range?: Range): string;
  resolveNavigation(target: unknown): { index: number; anchor?: unknown } | undefined;
  getSectionFractions(): number[];
  clearSearch(): void;
  addAnnotation(
    annotation: FoliateAnnotation,
    remove?: boolean,
  ): Promise<{ index: number; label: string } | undefined>;
  deleteAnnotation(
    annotation: FoliateAnnotation,
  ): Promise<{ index: number; label: string } | undefined>;
  showAnnotation(annotation: FoliateAnnotation): Promise<void>;
  deselect(): void;
  addEventListener(
    type: 'load',
    listener: (event: CustomEvent<LoadDetail>) => void,
  ): void;
  addEventListener(
    type: 'relocate',
    listener: (event: CustomEvent<RelocateDetail>) => void,
  ): void;
  addEventListener(
    type: 'link' | 'external-link' | 'create-overlay',
    listener: (event: CustomEvent<Record<string, unknown>>) => void,
  ): void;
  addEventListener(
    type: 'draw-annotation',
    listener: (event: CustomEvent<DrawAnnotationDetail>) => void,
  ): void;
  addEventListener(
    type: 'show-annotation',
    listener: (event: CustomEvent<ShowAnnotationDetail>) => void,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
}

export class ResponseError extends Error {}
export class NotFoundError extends Error {}
export class UnsupportedTypeError extends Error {}

export const makeBook: (file: File | Blob | string) => Promise<FoliateBook>;

declare global {
  interface HTMLElementTagNameMap {
    'foliate-view': View;
  }
}
