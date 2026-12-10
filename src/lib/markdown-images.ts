import { convertFileSrc } from '@tauri-apps/api/core';

/** Returns the directory portion of a Windows or POSIX file path. */
export function dirnameOfFilePath(filePath: string): string {
  const index = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (index < 0) return '';
  if (index === 0) return filePath.slice(0, 1);
  return filePath.slice(0, index);
}

function normalizePathSegments(path: string): string {
  let prefix = '';
  let rest = path;

  if (/^[a-zA-Z]:\//.test(path)) {
    prefix = path.slice(0, 3);
    rest = path.slice(3);
  } else if (path.startsWith('//')) {
    const parts = path.slice(2).split('/');
    prefix = `//${parts[0] ?? ''}/${parts[1] ?? ''}`;
    rest = parts.slice(2).join('/');
  } else if (path.startsWith('/')) {
    prefix = '/';
    rest = path.slice(1);
  }

  const segments: string[] = [];
  for (const segment of rest.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (segments.length > 0) segments.pop();
      continue;
    }
    segments.push(segment);
  }
  const joined = segments.join('/');
  return prefix ? `${prefix}${joined}` : joined;
}

/**
 * Resolves an image `src` from a Markdown file to a local filesystem path.
 * Absolute paths are kept; relative paths resolve against the book's directory.
 * Remote/data/asset URLs return null so the caller leaves them untouched.
 */
export function resolveLocalImagePath(bookFilePath: string, imageSrc: string): string | null {
  const src = imageSrc.trim();
  if (!src) return null;
  if (/^(?:data:|blob:|https?:|asset:|tauri:)/i.test(src)) return null;
  if (src.startsWith('//')) return null;

  // Windows drive absolute path or POSIX absolute path.
  if (/^[a-zA-Z]:[\\/]/.test(src) || src.startsWith('/') || src.startsWith('\\')) {
    return src;
  }

  const baseDir = dirnameOfFilePath(bookFilePath).replace(/\\/g, '/');
  const combined = `${baseDir.endsWith('/') ? baseDir : `${baseDir}/`}${src.replace(/\\/g, '/')}`;
  const normalized = normalizePathSegments(combined);
  if (!normalized) return null;
  const windowsStyle = /^[a-zA-Z]:\//.test(normalized) || normalized.startsWith('//');
  return windowsStyle ? normalized.replace(/\//g, '\\') : normalized;
}

/** Builds the Markdown image resolver used by the app (asset protocol URLs). */
export function createMarkdownImageResolver(
  bookFilePath: string,
  convert: (path: string) => string = convertFileSrc,
): (src: string) => string {
  return (src) => {
    const localPath = resolveLocalImagePath(bookFilePath, src);
    return localPath ? convert(localPath) : src;
  };
}
