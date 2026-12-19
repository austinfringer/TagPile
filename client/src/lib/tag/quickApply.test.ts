import { describe, expect, it } from 'vitest';
import {
  buildOps,
  entryTagNames,
  parseQuickApply,
  quickContext,
  quoteName,
  valueInsert,
} from './quickApply';

describe('parseQuickApply', () => {
  it('reads tags, numbers, text, and tag values', () => {
    expect(
      parseQuickApply('cat rating:5 note:abc note:"two words" page:"4" cat:#orange "light blue":2'),
    ).toEqual({
      entries: [
        { name: 'cat', value: null },
        { name: 'rating', value: { kind: 'number', number: 5 } },
        { name: 'note', value: { kind: 'text', text: 'abc' } },
        { name: 'note', value: { kind: 'text', text: 'two words' } },
        { name: 'page', value: { kind: 'text', text: '4' } },
        { name: 'cat', value: { kind: 'tag', name: 'orange' } },
        { name: 'light blue', value: { kind: 'number', number: 2 } },
      ],
    });
  });

  it('keeps a colon in an unquoted value and reads a bare colon as no value', () => {
    expect(parseQuickApply('time:12:30 cat:')).toEqual({
      entries: [
        { name: 'time', value: { kind: 'text', text: '12:30' } },
        { name: 'cat', value: null },
      ],
    });
  });

  it('reports bad terms', () => {
    expect(parseQuickApply('note:"abc')).toEqual({ error: 'A quote is not closed.' });
    expect(parseQuickApply(':abc')).toEqual({ error: 'A term has no tag name.' });
    expect(parseQuickApply('cat:#')).toHaveProperty('error');
    expect(parseQuickApply('"a"b')).toHaveProperty('error');
    expect(parseQuickApply('   ')).toEqual({ entries: [] });
  });
});

describe('quickContext', () => {
  it('completes a tag name until the colon', () => {
    expect(quickContext('cat do')).toEqual({ mode: 'tag', from: 4, partial: 'do' });
    expect(quickContext('"light bl')).toEqual({ mode: 'tag', from: 0, partial: 'light bl' });
    expect(quickContext('cat ')).toBeNull();
  });

  it('completes a value after the colon, with the # in the replaced part', () => {
    expect(quickContext('note:ab')).toEqual({
      mode: 'value',
      from: 5,
      partial: 'ab',
      tagName: 'note',
      quoted: false,
      ref: false,
    });
    expect(quickContext('cat:#or')).toMatchObject({ from: 4, partial: 'or', ref: true });
    expect(quickContext('note:"a b')).toMatchObject({ partial: 'a b', quoted: true });
  });
});

describe('inserts', () => {
  it('quotes when the box would read the text another way', () => {
    expect(quoteName('cat')).toBe('cat');
    expect(quoteName('light blue')).toBe('"light blue"');
    expect(valueInsert({ kind: 'number', number: 4 })).toBe('4');
    expect(valueInsert({ kind: 'text', text: '4' })).toBe('"4"');
    expect(valueInsert({ kind: 'text', text: 'abc' })).toBe('abc');
    expect(valueInsert({ kind: 'text', text: '#x' })).toBe('"#x"');
    expect(valueInsert({ kind: 'tag', name: 'light blue' })).toBe('#"light blue"');
  });
});

describe('buildOps', () => {
  it('merges values of one tag and skips repeats', () => {
    const parsed = parseQuickApply('cat note:abc note:efg note:abc Cat dog:#cat dog');
    if (!('entries' in parsed)) throw new Error(parsed.error);
    expect(entryTagNames(parsed.entries)).toEqual(['cat', 'note', 'dog']);
    const ids = new Map([
      ['cat', 1],
      ['note', 2],
      ['dog', 3],
    ]);
    expect(buildOps(parsed.entries, ids)).toEqual([
      { op: 'tag', tagId: 1 },
      { op: 'addValue', tagId: 2, value: { kind: 'text', text: 'abc' } },
      { op: 'addValue', tagId: 2, value: { kind: 'text', text: 'efg' } },
      { op: 'addValue', tagId: 3, value: { kind: 'tag', refTagId: 1 } },
    ]);
  });

  it('throws for a name with no id', () => {
    expect(() => buildOps([{ name: 'x', value: null }], new Map())).toThrow('No tag “x”.');
  });
});
