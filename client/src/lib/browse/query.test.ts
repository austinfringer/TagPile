import { describe, expect, it } from 'vitest';
import {
  quoteTagName,
  setSort,
  setType,
  sortOf,
  sortOptions,
  splitTerms,
  termMarks,
  toggleTag,
  typeOf,
} from './query';

describe('quoteTagName', () => {
  it('keeps a plain word', () => {
    expect(quoteTagName('Landscape')).toBe('Landscape');
    expect(quoteTagName('sci-fi')).toBe('sci-fi');
  });

  it('quotes names the parser would read differently', () => {
    expect(quoteTagName('black cat')).toBe('"black cat"');
    expect(quoteTagName('a/b')).toBe('"a/b"');
    expect(quoteTagName('Not')).toBe('"Not"');
    expect(quoteTagName('size')).toBe('"size"');
    expect(quoteTagName('what?')).toBe('"what?"');
    expect(quoteTagName('say "hi"')).toBe('"say \\"hi\\""');
  });
});

describe('splitTerms', () => {
  it('keeps quoted strings and groups in one term', () => {
    expect(splitTerms('  cat "black cat" (a or  b) not dog:"x y" sort:-size ')).toEqual([
      'cat',
      '"black cat"',
      '(a or  b)',
      'not',
      'dog:"x y"',
      'sort:-size',
    ]);
  });

  it('reads an escaped quote and an open quote', () => {
    expect(splitTerms('"a \\" b" c')).toEqual(['"a \\" b"', 'c']);
    expect(splitTerms('cat "open quo')).toEqual(['cat', '"open quo']);
  });
});

describe('termMarks', () => {
  it('marks plain and negated top-level terms', () => {
    const marks = termMarks('cat not "black cat" (dog) and bird');
    expect(marks.get('cat')).toBe('included');
    expect(marks.get('"black cat"')).toBe('excluded');
    expect(marks.get('bird')).toBe('included');
    expect(marks.has('dog')).toBe(false);
    expect(marks.has('not')).toBe(false);
  });
});

describe('toggleTag', () => {
  it('adds a tag to an empty query and to a query with terms', () => {
    expect(toggleTag('', 'cat')).toBe('cat');
    expect(toggleTag('cat', 'black cat')).toBe('cat "black cat"');
  });

  it('removes a tag that is in the query', () => {
    expect(toggleTag('cat dog', 'cat')).toBe('dog');
    expect(toggleTag('cat not dog bird', 'dog', true)).toBe('cat bird');
  });

  it('adds an exclusion and changes between the two marks', () => {
    expect(toggleTag('cat', 'dog', true)).toBe('cat not dog');
    expect(toggleTag('cat not dog', 'dog')).toBe('cat dog');
    expect(toggleTag('cat dog', 'dog', true)).toBe('cat not dog');
  });

  it('removes the connective that a removed term leaves behind', () => {
    expect(toggleTag('cat or dog', 'cat')).toBe('dog');
    expect(toggleTag('cat or dog', 'dog')).toBe('cat');
    expect(toggleTag('cat and not dog bird', 'dog', true)).toBe('cat bird');
  });

  it('puts an "or" query in parentheses so the new tag applies to all of it', () => {
    expect(toggleTag('cat or dog', 'bird')).toBe('(cat or dog) bird');
    // A query that ends with a keyword is still being typed: the tag completes it.
    expect(toggleTag('cat or', 'bird')).toBe('cat or bird');
  });

  it('keeps commands at the end and out of the parentheses', () => {
    expect(toggleTag('cat sort:-size', 'dog')).toBe('cat dog sort:-size');
    expect(toggleTag('cat or dog sort:size', 'bird')).toBe('(cat or dog) bird sort:size');
  });

  it('does not match a tag that is part of a longer term', () => {
    expect(toggleTag('cat:orange', 'cat')).toBe('cat:orange cat');
  });
});

describe('sort', () => {
  it('reads the sort command', () => {
    expect(sortOf('cat sort:-modified_at')).toBe('-modified_at');
    expect(sortOf('cat')).toBe('');
  });

  it('replaces or removes the sort command', () => {
    expect(setSort('cat', '-size')).toBe('cat sort:-size');
    expect(setSort('sort:size cat', '-created_at')).toBe('cat sort:-created_at');
    expect(setSort('cat sort:size', '')).toBe('cat');
  });

  it('gives the same sort commands in both modes, with folder labels in the folder view', () => {
    const grid = sortOptions('grid');
    const folders = sortOptions('folders');
    expect(folders.map((o) => o.value)).toEqual(grid.map((o) => o.value));
    expect(folders[0]).toEqual({ value: '', label: 'Name' });
    expect(folders.find((o) => o.value === '-size')?.label).toContain('folder size');
  });
});

describe('type filter', () => {
  it('reads the top-level type filter', () => {
    expect(typeOf('cat type:video')).toBe('video');
    expect(typeOf('cat not type:video')).toBe('');
    expect(typeOf('cat (type:video or dog)')).toBe('');
  });

  it('adds, replaces, and removes the filter', () => {
    expect(setType('', 'image')).toBe('type:image');
    expect(setType('cat or dog', 'image')).toBe('(cat or dog) type:image');
    expect(setType('cat type:image sort:size', 'video')).toBe('cat type:video sort:size');
    expect(setType('type:image and cat', '')).toBe('cat');
  });
});
