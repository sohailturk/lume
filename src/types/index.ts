export type BookFormat = 'epub' | 'md' | 'mobi' | 'azw3' | 'fb2' | 'cbz' | 'txt';

export interface Book {
  id: string;                 // UUID v4
  title: string;
  author: string;
  filePath: string;
  format: BookFormat;
  coverPath: string | null;
  addedAt: string;            // ISO 8601
  lastOpenedAt: string | null;
}

export interface ReadingProgress {
  bookId: string;
  cfi: string | null;         // EPUB
  anchor: string | null;      // Markdown: heading anchor
  offset: number | null;      // Markdown: offset within section
  quote: string | null;       // Markdown: text-quote fallback
  scrollPercent: number;      // For progress bar only
  updatedAt: string;
}

export interface Preference {
  key: string;
  value: string;              // JSON-encoded
}

export interface Annotation {
  id: string;
  bookId: string;
  anchor: string;             // CFI (EPUB) or text-quote (MD)
  selectedText: string;
  note: string;
  color: string;              // 'yellow' | 'green' | 'blue' | 'pink'
  createdAt: string;
}

export interface ReaderPreferences {
  theme: 'light' | 'sepia' | 'dark' | 'oled';
  fontFamily: 'serif' | 'sans';
  fontSize: number;           // px
  lineHeight: number;
  maxWidth: number;           // px
  readingMode: 'paginated' | 'scroll';
}
