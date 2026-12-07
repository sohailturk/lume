/**
 * Converts errors thrown while opening a book into a short, user-facing
 * message for the error toast. Never returns an empty string.
 */
export function describeOpenError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error ?? '');

  const message = raw.trim();
  if (!message) return 'The file could not be read.';

  if (/file type not supported/i.test(message)) {
    return 'This file is not a valid EPUB.';
  }
  if (/file not found/i.test(message)) {
    return 'The file is empty or could not be found.';
  }
  if (/directory books are not supported/i.test(message)) {
    return 'Folders cannot be opened; choose an .epub file.';
  }
  if (/failed to load container file|no package document defined/i.test(message)) {
    return 'This file is not a valid EPUB (missing package).';
  }
  if (/xml parsing error/i.test(message)) {
    return 'This EPUB contains malformed XML and cannot be read.';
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
  return `"${fileName}": ${describeOpenError(error)}`;
}
