import { describe, expect, it } from 'vitest';
import type { TagGraph } from '../../api';
import { expandLlmTags } from './tags';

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
  ],
  edges: [parent(2, 1), parent(3, 2), parent(4, 1), parent(5, 1), parent(6, 5)],
};
const names = (entries: { tagId: number; recursive: boolean }[]) =>
  expandLlmTags(graph, entries).map((t) => t.name);

describe('expandLlmTags', () => {
  it('expands a recursive entry and strips the categories', () => {
    expect(names([{ tagId: 1, recursive: true }])).toEqual(['cat', 'Dog', 'owl', 'tabby']);
    expect(names([{ tagId: 2, recursive: true }])).toEqual(['cat', 'tabby']);
  });
  it('keeps a category entry without recursive', () => {
    expect(names([{ tagId: 1, recursive: false }])).toEqual(['animals']);
  });
  it('gives each tag one time, entries without recursive first', () => {
    expect(
      names([
        { tagId: 2, recursive: true },
        { tagId: 3, recursive: false },
      ]),
    ).toEqual(['tabby', 'cat']);
  });
});
