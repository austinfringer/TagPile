import Path from 'node:path';
import { describe, expect, it } from 'vitest';
import { baseName, childRange, parseApiPath, toApiPath, toStoredPath } from './folder_paths.ts';

describe('parseApiPath', () => {
  it('accepts the root', () => {
    expect(parseApiPath('')).toBe('');
    expect(parseApiPath('/')).toBe('');
    expect(parseApiPath('  ')).toBe('');
  });

  it('removes repeated, leading and trailing separators', () => {
    expect(parseApiPath('a//b/')).toBe('a/b');
    expect(parseApiPath('/a/b')).toBe('a/b');
    expect(parseApiPath(' a/b ')).toBe('a/b');
  });

  it('reads a backslash as a separator', () => {
    expect(parseApiPath('\\a\\b')).toBe('a/b');
    expect(parseApiPath('a\\b/c')).toBe('a/b/c');
  });

  it('keeps spaces and dots inside a segment', () => {
    expect(parseApiPath('my photos/.hidden/v1.2')).toBe('my photos/.hidden/v1.2');
  });

  it('rejects dot segments, drive letters, NUL and non-strings', () => {
    expect(parseApiPath('../x')).toBeNull();
    expect(parseApiPath('a/../b')).toBeNull();
    expect(parseApiPath('a/./b')).toBeNull();
    expect(parseApiPath('C:\\x')).toBeNull();
    expect(parseApiPath('c:')).toBeNull();
    expect(parseApiPath('a\0b')).toBeNull();
    expect(parseApiPath(undefined)).toBeNull();
    expect(parseApiPath(['a'])).toBeNull();
  });
});

describe('stored path conversion', () => {
  it('converts between the API form and the stored form', () => {
    expect(toStoredPath('a/b', '\\')).toBe('a\\b');
    expect(toStoredPath('', '\\')).toBe('');
    expect(toApiPath('a\\b', '\\')).toBe('a/b');
    expect(toStoredPath('a/b')).toBe(['a', 'b'].join(Path.sep));
    expect(toApiPath(['a', 'b'].join(Path.sep))).toBe('a/b');
  });

  it('gives the last segment', () => {
    expect(baseName('a/b/c.png', '/')).toBe('c.png');
    expect(baseName('a\\b', '\\')).toBe('b');
    expect(baseName('', '/')).toBe('');
  });
});

describe('childRange', () => {
  it('has no upper bound for the root', () => {
    expect(childRange('', '/')).toEqual({ lo: '', hi: null, offset: 1 });
  });

  it('holds the paths below the directory only', () => {
    const { lo, hi, offset } = childRange('a/b', '/');
    expect({ lo, hi, offset }).toEqual({ lo: 'a/b/', hi: 'a/b0', offset: 5 });
    const inside = (p: string) => p >= lo && p < hi!;
    expect(inside('a/b/x')).toBe(true);
    expect(inside('a/b/c/d')).toBe(true);
    expect(inside('a/b')).toBe(false);
    expect(inside('a/bc/x')).toBe(false);
    expect(inside('a/b.txt')).toBe(false);
  });

  it('uses the character after a backslash for the upper bound', () => {
    expect(childRange('a', '\\')).toEqual({ lo: 'a\\', hi: 'a]', offset: 3 });
  });

  it('counts the offset in characters', () => {
    expect(childRange('😀', '/').offset).toBe(3);
  });
});
