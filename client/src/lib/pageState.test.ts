import { afterEach, describe, expect, it } from 'vitest';
import { loadPageState, savePageState } from './pageState';

describe('pageState', () => {
  afterEach(() => localStorage.clear());

  it('gives an empty query and no view when nothing is stored', () => {
    expect(loadPageState('browse')).toEqual({ query: '' });
  });

  it('keeps the fields that a save does not change', () => {
    savePageState('browse', { query: 'cat' });
    savePageState('browse', { path: 'a/b' });
    expect(loadPageState('browse')).toEqual({ query: 'cat', path: 'a/b' });
    savePageState('browse', { path: null });
    expect(loadPageState('browse')).toEqual({ query: 'cat', path: null });
  });

  it('keeps the grid page and the folder page', () => {
    savePageState('tag', { page: 3, folderPage: { path: 'a', page: 2 } });
    expect(loadPageState('tag')).toEqual({
      query: '',
      page: 3,
      folderPage: { path: 'a', page: 2 },
    });
    localStorage.setItem('tagpile.page.tag', JSON.stringify({ page: -1, folderPage: { path: 1 } }));
    expect(loadPageState('tag')).toEqual({ query: '' });
  });

  it('keeps each page separate', () => {
    savePageState('browse', { query: 'cat' });
    savePageState('tag', { query: 'dog' });
    expect(loadPageState('browse').query).toBe('cat');
    expect(loadPageState('tag').query).toBe('dog');
  });

  it('ignores bad data', () => {
    localStorage.setItem('tagpile.page.tag', '{not json');
    expect(loadPageState('tag')).toEqual({ query: '' });
    localStorage.setItem('tagpile.page.tag', JSON.stringify({ query: 5, path: 7 }));
    expect(loadPageState('tag')).toEqual({ query: '' });
  });
});
