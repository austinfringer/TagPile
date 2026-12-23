import { describe, expect, it } from 'vitest';
import type { TagGraph, TagGraphNode } from '../api';
import {
  browseView,
  categoryChildren,
  categoryPathOf,
  categorySuggestions,
  categoryText,
  parseCategoryText,
  pickCategory,
  rankTags,
  revealPlan,
  viewCountScope,
} from './browse';
import { buildIndex } from './model';

const node = (
  tagId: number,
  name: string,
  { isCategory = false, fileCount = 0, aliases = [] as string[] } = {},
): TagGraphNode => ({
  tagId,
  name,
  color: null,
  isCategory,
  fileCount,
  parentName: null,
  aliases,
});

const parent = (subjectTagId: number, tagId: number) => ({
  subjectTagId,
  tagId,
  parent: true,
  primary: false,
  component: false,
  valueCount: 0,
});

// People(1, category) > Actors(2, category) > alice(3)
// People(1) > group(4, plain) > Musicians(5, category) > bob(6)
// Places(7, category) > paris(8); loose(9) has no parent.
const GRAPH: TagGraph = {
  tags: [
    node(2, 'Actors', { isCategory: true }),
    node(3, 'alice', { fileCount: 5 }),
    node(6, 'bob', { fileCount: 9 }),
    node(4, 'group', { fileCount: 1 }),
    node(9, 'loose', { fileCount: 2 }),
    node(5, 'Musicians', { isCategory: true, aliases: ['bands'] }),
    node(8, 'paris', { fileCount: 3 }),
    node(1, 'People', { isCategory: true }),
    node(7, 'Places', { isCategory: true }),
  ],
  edges: [parent(2, 1), parent(3, 2), parent(4, 1), parent(5, 4), parent(6, 5), parent(8, 7)],
};

const index = buildIndex(GRAPH);

describe('category paths', () => {
  it('finds the categories directly in a category, through plain tags', () => {
    expect(categoryChildren(index, null)).toEqual([1, 7]);
    expect(categoryChildren(index, 1)).toEqual([2, 5]);
    expect(categoryChildren(index, 2)).toEqual([]);
  });

  it('reads typed paths, case ignored, by name or alias', () => {
    expect(parseCategoryText(index, '')).toEqual({ path: null, partial: '', valid: true });
    expect(parseCategoryText(index, 'peo')).toEqual({ path: null, partial: 'peo', valid: true });
    expect(parseCategoryText(index, '/')).toEqual({ path: [], partial: '', valid: true });
    expect(parseCategoryText(index, 'people/BANDS/')).toEqual({
      path: [1, 5],
      partial: '',
      valid: true,
    });
    expect(parseCategoryText(index, '/People/Ac')).toEqual({
      path: [1],
      partial: 'Ac',
      valid: true,
    });
    expect(parseCategoryText(index, 'People/nope/x')).toEqual({
      path: [1],
      partial: 'x',
      valid: false,
    });
  });

  it('suggests the categories of the parent that start with the partial segment', () => {
    expect(categorySuggestions(index, '')).toEqual([1, 7]);
    expect(categorySuggestions(index, 'pl')).toEqual([7]);
    expect(categorySuggestions(index, 'People/')).toEqual([2, 5]);
    expect(categorySuggestions(index, 'People/ba')).toEqual([5]);
    expect(categorySuggestions(index, 'nope/')).toEqual([]);
  });

  it('writes the text of a path and of a pick', () => {
    expect(categoryText(index, null)).toBe('');
    expect(categoryText(index, [])).toBe('/');
    expect(categoryText(index, [1, 5])).toBe('People/Musicians/');
    expect(pickCategory(index, 'People/mu', 5)).toBe('People/Musicians/');
    expect(pickCategory(index, 'pe', 1)).toBe('People/');
  });

  it('finds the category path of a tag', () => {
    expect(categoryPathOf(index, 6)).toEqual([1, 5]);
    expect(categoryPathOf(index, 5)).toEqual([1, 5]);
    expect(categoryPathOf(index, 9)).toEqual([]);
  });
});

describe('rankTags', () => {
  it('ranks all tags by total count, without categories', () => {
    expect(rankTags(index, null, 3)).toEqual([6, 3, 8]);
  });

  it('ranks by the view count and keeps only the tags in the view', () => {
    expect(rankTags(index, { 8: 4, 3: 1, 1: 99 }, 10)).toEqual([8, 3]);
  });
});

describe('browseView', () => {
  it('shows the common tags with no category and no search', () => {
    expect(browseView(index, null, ' ', null, 2)).toEqual({ kind: 'ranked', ids: [6, 3] });
  });

  it('shows the full tree for the root', () => {
    const view = browseView(index, [], '', null, 10);
    expect(view).toMatchObject({ kind: 'tree', roots: index.roots, visible: null });
  });

  it('limits the tree and the search to the category', () => {
    const view = browseView(index, [1], 'b', null, 10);
    if (view.kind !== 'tree') throw new Error('expected a tree');
    expect(view.roots).toEqual([2, 4]);
    expect(view.rootKey).toBe('/1');
    // "bob" matches; "Musicians" matches by its alias "bands"; "People" is out of scope.
    expect([...view.matches!].sort()).toEqual([5, 6]);
    expect([...view.visible!].sort()).toEqual([4, 5, 6]);
  });

  it('searches the whole library with no category', () => {
    const view = browseView(index, null, 'paris', null, 10);
    if (view.kind !== 'tree') throw new Error('expected a tree');
    expect([...view.visible!].sort()).toEqual([7, 8]);
  });
});

describe('revealPlan', () => {
  it('opens the parents from the library root when no category is chosen', () => {
    expect(revealPlan(index, 6, null)).toEqual({ path: [], keys: ['/1', '/1/4', '/1/4/5'] });
  });

  it('keeps a category that contains the tag and opens the rows below it', () => {
    expect(revealPlan(index, 6, [1, 5])).toEqual({ path: [1, 5], keys: [] });
    expect(revealPlan(index, 6, [1])).toEqual({ path: [1], keys: ['/1/4', '/1/4/5'] });
  });

  it('goes to the root when the tag is not in the category', () => {
    expect(revealPlan(index, 8, [1])).toEqual({ path: [], keys: ['/7'] });
  });
});

describe('viewCountScope', () => {
  const base = { query: 'cat', folderPath: null, fileIds: [], directories: [] };

  it('counts the selection first, with the query for its folders only', () => {
    expect(viewCountScope({ ...base, fileIds: [3] })).toEqual({
      scope: { selection: { fileIds: [3] } },
      label: 'in the selection',
    });
    expect(viewCountScope({ ...base, folderPath: '', directories: ['a'] }).scope).toEqual({
      selection: { directories: ['a'], query: 'cat' },
    });
    expect(viewCountScope({ ...base, directories: ['a'] }).scope).toEqual({
      selection: { directories: ['a'] },
    });
  });

  it('counts the folder on show, else the search results', () => {
    expect(viewCountScope({ ...base, folderPath: '' })).toEqual({
      scope: { selection: { directories: [''], query: 'cat' } },
      label: 'in this folder',
    });
    expect(viewCountScope(base)).toEqual({
      scope: { query: 'cat' },
      label: 'in the search results',
    });
    expect(viewCountScope({ ...base, query: ' ' }).label).toBe('in the library');
  });
});
