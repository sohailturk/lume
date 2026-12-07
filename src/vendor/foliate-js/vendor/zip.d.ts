// Minimal declarations for the zip.js bundle vendored by foliate-js.
export interface ZipEntry {
  filename: string;
  uncompressedSize: number;
  compressedSize: number;
  encrypted?: boolean;
  getData<T>(writer: T): Promise<unknown>;
}

export class ZipReader {
  constructor(reader: unknown, options?: Record<string, unknown>);
  getEntries(): Promise<ZipEntry[]>;
  close(): Promise<void>;
}

export class BlobReader {
  constructor(blob: Blob);
}

export class TextWriter {
  constructor(encoding?: string);
}

export class BlobWriter {
  constructor(contentType?: string);
}

export function configure(options: {
  useWebWorkers?: boolean;
  [key: string]: unknown;
}): void;
