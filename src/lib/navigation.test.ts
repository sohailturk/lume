import { describe, expect, it } from 'vitest';
import {
  bookFormatFromPath,
  fileNameFromPath,
  isEditableElement,
  resolveArrowAction,
} from './navigation';

function fakeElement(tagName: string, extra: Record<string, unknown> = {}) {
  return { tagName, isContentEditable: false, ...extra } as unknown as Element;
}

describe('arrow-key navigation rules', () => {
  it('maps Left/Right arrows to previous/next when the viewport has focus', () => {
    expect(resolveArrowAction('ArrowLeft', { editable: false })).toBe('prev');
    expect(resolveArrowAction('ArrowRight', { editable: false })).toBe('next');
  });

  it('ignores other keys and modified arrows', () => {
    expect(resolveArrowAction('ArrowUp', { editable: false })).toBeNull();
    expect(resolveArrowAction('a', { editable: false })).toBeNull();
    expect(resolveArrowAction('Enter', { editable: false })).toBeNull();
    expect(resolveArrowAction('ArrowRight', { editable: false, ctrlKey: true })).toBeNull();
    expect(resolveArrowAction('ArrowLeft', { editable: false, altKey: true })).toBeNull();
    expect(resolveArrowAction('ArrowLeft', { editable: false, metaKey: true })).toBeNull();
  });

  it('does nothing when focus is in an input, textarea, select or contenteditable', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
      const element = fakeElement(tag);
      expect(isEditableElement(element), tag).toBe(true);
      expect(
        resolveArrowAction('ArrowRight', { editable: isEditableElement(element) }),
        tag,
      ).toBeNull();
      expect(
        resolveArrowAction('ArrowLeft', { editable: isEditableElement(element) }),
        tag,
      ).toBeNull();
    }
    const editable = fakeElement('DIV', { isContentEditable: true });
    expect(isEditableElement(editable)).toBe(true);
    expect(resolveArrowAction('ArrowRight', { editable: isEditableElement(editable) })).toBeNull();

    expect(isEditableElement(fakeElement('BUTTON'))).toBe(false);
    expect(isEditableElement(fakeElement('SECTION'))).toBe(false);
    expect(isEditableElement(null)).toBe(false);
    expect(isEditableElement(undefined)).toBe(false);
  });
});

describe('fileNameFromPath', () => {
  it('extracts the last path segment for Windows and POSIX paths', () => {
    expect(fileNameFromPath('C:\\books\\sample-code.epub')).toBe('sample-code.epub');
    expect(fileNameFromPath('/home/reader/sample-code.epub')).toBe('sample-code.epub');
    expect(fileNameFromPath('sample-code.epub')).toBe('sample-code.epub');
  });
});

describe('bookFormatFromPath', () => {
  it('maps every supported extension case-insensitively to its format', () => {
    expect(bookFormatFromPath('C:\\books\\sample-technical.md')).toBe('md');
    expect(bookFormatFromPath('C:\\books\\NOTES.MD')).toBe('md');
    expect(bookFormatFromPath('C:\\books\\sample-code.epub')).toBe('epub');
    expect(bookFormatFromPath('C:\\books\\BOOK.MOBI')).toBe('mobi');
    expect(bookFormatFromPath('C:\\books\\book.azw3')).toBe('azw3');
    expect(bookFormatFromPath('C:\\books\\novel.fb2')).toBe('fb2');
    expect(bookFormatFromPath('C:\\books\\comic.cbz')).toBe('cbz');
    expect(bookFormatFromPath('C:\\books\\notes.TXT')).toBe('txt');
  });

  it('keeps the EPUB default for unknown extensions', () => {
    expect(bookFormatFromPath('C:\\books\\unknown.pdf')).toBe('epub');
    expect(bookFormatFromPath('C:\\books\\no-extension')).toBe('epub');
  });
});
