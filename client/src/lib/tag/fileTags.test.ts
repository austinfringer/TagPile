import { describe, expect, it } from 'vitest';
import type { FileInstance, TagGraph, TagGraphNode, TagSummary } from '../api';
import { buildIndex } from '../tagGraph/model';
import { groupFileTags, UNCATEGORIZED } from './fileTags';

const node = (tagId: number, name: string, isCategory = false): TagGraphNode => ({
  tagId,
  name,
  color: null,
  isCategory,
  fileCount: 0,
  parentName: null,
  aliases: [],
});

const parent = (subjectTagId: number, tagId: number) => ({
  subjectTagId,
  tagId,
  parent: true,
  primary: true,
  component: false,
  valueCount: 0,
});

// People(1, category) > Actors(2, category) > Leads(3, plain) > alice(4)
// Places(5, category) > paris(6); sunset(7) has no parent.
const GRAPH: TagGraph = {
  tags: [
    node(1, 'People', true),
    node(2, 'Actors', true),
    node(3, 'Leads'),
    node(4, 'alice'),
    node(5, 'Places', true),
    node(6, 'paris'),
    node(7, 'sunset'),
  ],
  edges: [parent(2, 1), parent(3, 2), parent(4, 3), parent(6, 5)],
};
const index = buildIndex(GRAPH);

const inst = (tagId: number, values: FileInstance['values'] = []): FileInstance => ({
  tagId,
  name: null,
  values,
});

describe('groupFileTags', () => {
  it('puts a tag under its nearest category through plain parents', () => {
    const groups = groupFileTags([inst(4), inst(3)], index, new Map());
    expect(groups).toHaveLength(1);
    expect(groups[0]!.path).toEqual(['People', 'Actors']);
    expect(groups[0]!.plain.map((t) => t.name)).toEqual(['alice', 'Leads']);
  });

  it('sorts the groups by path and puts the uncategorized group last', () => {
    const groups = groupFileTags([inst(7), inst(6), inst(4)], index, new Map());
    expect(groups.map((g) => g.path.join('/'))).toEqual(['People/Actors', 'Places', UNCATEGORIZED]);
  });

  it('shows a category on the file as a heading, not a chip', () => {
    const groups = groupFileTags([inst(5)], index, new Map());
    expect(groups).toEqual([
      { key: '5', categoryIds: [5], path: ['Places'], valued: [], plain: [] },
    ]);
  });

  it('puts tags with values in the valued list', () => {
    const groups = groupFileTags(
      [inst(6, [{ valueId: 1, kind: 'number', number: 3 }])],
      index,
      new Map(),
    );
    expect(groups[0]!.valued.map((t) => t.tagId)).toEqual([6]);
    expect(groups[0]!.plain).toEqual([]);
  });

  it('uses the direct parent from the tag store before the graph loads', () => {
    const info = new Map<number, TagSummary>([
      [
        5,
        { tagId: 5, name: 'Places', color: null, isCategory: true, fileCount: 0, parentName: null },
      ],
      [
        6,
        {
          tagId: 6,
          name: 'paris',
          color: null,
          isCategory: false,
          fileCount: 0,
          parentName: 'Places',
        },
      ],
    ]);
    const groups = groupFileTags([inst(6)], null, info);
    expect(groups[0]!.path).toEqual(['Places']);
    expect(groups[0]!.plain.map((t) => t.name)).toEqual(['paris']);
  });
});
