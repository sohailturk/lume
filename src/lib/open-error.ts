const FORMAT_LABELS: Record<string, string> = {
  epub: 'EPUB',
  md: 'Markdown',
  mobi: 'MOBI',
  azw3: 'AZW3',
  fb2: 'FB2',
  cbz: 'CBZ',
  txt: 'TXT',
};

function formatLabelForFile(fileName: string | undefined): string | null {
  if (!fileName) return null;
  const match = fileName.match(/\.([A-Za-z0-9]+)$/);
  if (!match) return null;
  return FORMAT_LABELS[match[1].toLowerCase()] ?? null;
}

/**
 * Converts errors thrown while opening a book into a short, user-facing
 * message for the error toast. Never returns an empty string.
 */
export function describeOpenError(error: unknown, fileName?: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error ?? '');

  const message = raw.trim();
  if (!message) return 'The file could not be read.';

  if (/drm-protected/i.test(message)) {
    return 'This book is DRM-protected and cannot be opened. Lume does not remove DRM.';
  }
  if (/file type not supported/i.test(message)) {
    const label = formatLabelForFile(fileName);
    return label
      ? `This file is not a valid ${label}.`
      : 'This file is not a supported book format.';
  }
  if (/file not found/i.test(message)) {
    return 'The file is empty or could not be found.';
  }
  if (/directory books are not supported/i.test(message)) {
    return 'Folders cannot be opened; choose a book file.';
  }
  if (/missing mobi header|malformed mobi/i.test(message)) {
    return 'This file is not a valid MOBI or AZW3 book.';
  }
  if (/unknown compression type|invalid huff record/i.test(message)) {
    return 'This MOBI or AZW3 file uses an unsupported or corrupt compression format.';
  }
  if (/malformed fb2|xml parsing error/i.test(message)) {
    return 'This book contains malformed XML and cannot be read.';
  }
  if (/no supported image files in archive/i.test(message)) {
    return 'This CBZ archive contains no supported image pages.';
  }
  if (/invalid txt file/i.test(message)) {
    return 'This file is not a valid plain-text file.';
  }
  if (/failed to load container file|no package document defined/i.test(message)) {
    return 'This file is not a valid EPUB (missing package).';
  }
  if (/record index out of bounds/i.test(message)) {
    return `The file appears to be corrupt or unreadable (${message}).`;
  }
  if (/end of central directory|zip|invalid|corrupt/i.test(message)) {
    return `The file appears to be corrupt or unreadable (${message}).`;
  }
  if (/cannot open file|cannot read file/i.test(message)) {
    return `The file could not be read (${message}).`;
  }
  return message;
}

export function formatOpenErrorDetail(fileName: string, error: unknown): string {
  return `"${fileName}": ${describeOpenError(error, fileName)}`;
}
