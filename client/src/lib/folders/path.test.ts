import { describe, expect, it } from 'vitest';
import {
  applyCompletion,
  crumbs,
  joinPath,
  normalizeTypedPath,
  parentPath,
  pickPreviews,
  splitForCompletion,
} from './path';

describe('folder paths', () => {
  it('builds crumbs', () => {
    expect(crumbs('', 'Library')).toEqual([{ label: 'Library', path: '' }]);
    expect(crumbs('a/b', 'Library')).toEqual([
      { label: 'Library', path: '' },
      { label: 'a', path: 'a' },
      { label: 'b', path: 'a/b' },
    ]);
  });

  it('joins and finds parents', () => {
    expect(joinPath('', 'a')).toBe('a');
    expect(joinPath('a', 'b')).toBe('a/b');
    expect(parentPath('a/b')).toBe('a');
    expect(parentPath('a')).toBe('');
    expect(parentPath('')).toBe('');
  });

  it('normalizes typed paths like the server', () => {
    expect(normalizeTypedPath('  /a//b\\c/ ')).toBe('a/b/c');
    expect(normalizeTypedPath('/')).toBe('');
    expect(normalizeTypedPath('a/../b')).toBeNull();
    expect(normalizeTypedPath('./a')).toBeNull();
    expect(normalizeTypedPath('C:/a')).toBeNull();
    expect(normalizeTypedPath('a\0b')).toBeNull();
  });

  it('splits for completion', () => {
    expect(splitForCompletion('')).toEqual({ parent: '', prefix: '' });
    expect(splitForCompletion('ab')).toEqual({ parent: '', prefix: 'ab' });
    expect(splitForCompletion('a/b/c')).toEqual({ parent: 'a/b', prefix: 'c' });
    expect(splitForCompletion('/a/b/')).toEqual({ parent: 'a/b', prefix: '' });
  });

  it('applies a completion', () => {
    expect(applyCompletion('ab', 'abc')).toBe('abc/');
    expect(applyCompletion('a/b/c', 'cat')).toBe('a/b/cat/');
    expect(applyCompletion('/a/', 'x')).toBe('a/x/');
  });

  it('picks previews', () => {
    expect(pickPreviews([1, 2, 3, 4, 5, 6], false)).toEqual([1, 2, 3, 4]);
    expect(pickPreviews([1, 2, 3], true)).toEqual([1, 2, 3]);
    expect(pickPreviews([1, 2, 3, 4], true)).toEqual([1, 2, 3, 4]);
    const picked = pickPreviews([1, 2, 3, 4, 5, 6, 7], true, () => 0.99);
    expect(picked).toHaveLength(4);
    expect(new Set(picked).size).toBe(4);
    expect(pickPreviews([1, 2, 3, 4, 5], true, () => 0)).toEqual([1, 2, 3, 4]);
  });
});
