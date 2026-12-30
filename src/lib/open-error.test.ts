import { describe, expect, it } from 'vitest';
import { describeOpenError, formatOpenErrorDetail } from './open-error';

describe('open error formatting', () => {
  it('explains an unsupported file type clearly, using the format when known', () => {
    expect(describeOpenError(new Error('File type not supported'))).toBe(
      'This file is not a supported book format.',
    );
    expect(
      describeOpenError(new Error('File type not supported'), 'corrupt.epub'),
    ).toBe('This file is not a valid EPUB.');
    expect(
      describeOpenError(new Error('File type not supported'), 'broken.mobi'),
    ).toBe('This file is not a valid MOBI.');
    expect(
      describeOpenError(new Error('File type not supported'), 'broken.azw3'),
    ).toBe('This file is not a valid AZW3.');
    expect(
      describeOpenError(new Error('File type not supported'), 'broken.fb2'),
    ).toBe('This file is not a valid FB2.');
    expect(
      describeOpenError(new Error('File type not supported'), 'broken.cbz'),
    ).toBe('This file is not a valid CBZ.');
  });

  it('explains DRM-protected books without suggesting DRM removal', () => {
    const message = describeOpenError(
      new Error('DRM-protected books are not supported'),
      'protected.mobi',
    );
    expect(message).toMatch(/DRM-protected/i);
    expect(message).toMatch(/does not remove DRM/i);
  });

  it('maps MOBI, FB2, CBZ and TXT failures to helpful messages', () => {
    expect(describeOpenError(new Error('Missing MOBI header'), 'bad.mobi')).toMatch(
      /not a valid MOBI or AZW3/i,
    );
    expect(describeOpenError(new Error('Unknown compression type 99'), 'bad.mobi')).toMatch(
      /unsupported or corrupt compression/i,
    );
    expect(describeOpenError(new Error('Invalid HUFF record'), 'bad.azw3')).toMatch(
      /unsupported or corrupt compression/i,
    );
    expect(describeOpenError(new Error('Malformed FB2 XML'), 'bad.fb2')).toMatch(
      /malformed XML/i,
    );
    expect(
      describeOpenError(new Error('No supported image files in archive'), 'bad.cbz'),
    ).toMatch(/no supported image pages/i);
    expect(describeOpenError(new Error('Invalid TXT file'), 'bad.txt')).toMatch(
      /not a valid plain-text file/i,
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
    expect(
      formatOpenErrorDetail('corrupt.epub', new Error('File type not supported')),
    ).toBe('"corrupt.epub": This file is not a valid EPUB.');
  });
});
