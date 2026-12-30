import { describe, expect, it } from 'vitest';
import { plainTextLines } from './plain-text';

describe('plainTextLines', () => {
  it('normalizes line endings and preserves blank lines', () => {
    expect(plainTextLines('one\r\ntwo\rthree')).toEqual(['one', 'two', 'three']);
    expect(plainTextLines('one\n\ntwo\n')).toEqual(['one', '', 'two']);
    expect(plainTextLines('')).toEqual(['']);
    expect(plainTextLines('   \n')).toEqual(['   ']);
  });

  it('keeps HTML and Markdown syntax as literal text', () => {
    const source = '<script>window.__LUME_SCRIPT_RAN__ = true</script>\n# Not a heading\n**not bold**';
    const lines = plainTextLines(source);
    expect(lines[0]).toBe('<script>window.__LUME_SCRIPT_RAN__ = true</script>');
    expect(lines[1]).toBe('# Not a heading');
    expect(lines[2]).toBe('**not bold**');
  });
});
