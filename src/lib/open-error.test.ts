import { describe, expect, it } from 'vitest';
import { describeOpenError, formatOpenErrorDetail } from './open-error';

describe('open error formatting', () => {
  it('explains an unsupported file type as an invalid EPUB', () => {
    expect(describeOpenError(new Error('File type not supported'))).toBe(
      'This file is not a valid EPUB.',
    );
  });

  it('explains corrupt zip archives, empty files and missing packages clearly', () => {
    expect(
      describeOpenError(new Error('End of central directory record signature not found')),
    ).toMatch(/corrupt or unreadable/i);
    expect(describeOpenError(new Error('File not found'))).toMatch(/empty or could not be found/i);
    expect(describeOpenError(new Error('Failed to load container file'))).toMatch(
      /not a valid EPUB/i,
    );
    expect(describeOpenError(new Error('Cannot open file "C:\\x.epub": not found'))).toMatch(
      /could not be read/i,
    );
  });

  it('never returns an empty message and includes the file name', () => {
    expect(describeOpenError(new Error('   '))).toBe('The file could not be read.');
    expect(describeOpenError('')).toBe('The file could not be read.');
    expect(describeOpenError('weird failure')).toBe('weird failure');
    expect(formatOpenErrorDetail('corrupt.epub', new Error('File type not supported'))).toBe(
      '"corrupt.epub": This file is not a valid EPUB.',
    );
  });
});
