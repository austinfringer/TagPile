import { describe, expect, it } from 'vitest';
import type { TagGraph } from '../../api';
import { expandQuestions } from './questions';

const tag = (tagId: number, name: string, isCategory = false) => ({
  tagId,
  name,
  color: null,
  isCategory,
  fileCount: 0,
  parentName: null,
  aliases: [],
});
const parent = (child: number, of: number) => ({
  subjectTagId: child,
  tagId: of,
  parent: true,
  primary: true,
  component: false,
  valueCount: 0,
});

//animals (category) > cat > tabby; animals > Dog; animals > birds (category) > owl.
const graph: TagGraph = {
  tags: [
    tag(1, 'animals', true),
    tag(2, 'cat'),
    tag(3, 'tabby'),
    tag(4, 'Dog'),
    tag(5, 'birds', true),
    tag(6, 'owl'),
    tag(7, 'outdoor'),
  ],
  edges: [parent(2, 1), parent(3, 2), parent(4, 1), parent(5, 1), parent(6, 5)],
};

const names = (entries: { tagId: number; recursive: boolean }[]) =>
  expandQuestions(graph, entries).tags.map((t) => t.name);

describe('expandQuestions', () => {
  it('expands recursively by name and strips the categories', () => {
    expect(names([{ tagId: 1, recursive: true }])).toEqual(['cat', 'Dog', 'owl', 'tabby']);
  });

  it('puts the entries without recursive first and asks about each tag one time', () => {
    expect(
      names([
        { tagId: 2, recursive: true },
        { tagId: 3, recursive: false },
        { tagId: 7, recursive: false },
      ]),
    ).toEqual(['tabby', 'outdoor', 'cat']);
  });

  it('reports a category without recursive', () => {
    const result = expandQuestions(graph, [{ tagId: 1, recursive: false }]);
    expect(result.tags).toEqual([]);
    expect(result.categoryErrors[0]).toContain('"animals" is a category');
  });
});
