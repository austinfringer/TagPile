/** Pure logic of the file tag readout (`FileTagList.svelte`): it groups the tags on a file
 *  under their categories. A tag belongs to its nearest category ancestor along its primary
 *  parents, also when plain tags are between them (category transitivity). */

import type { ExemplarPolarity, FileInstance, FileValue, TagSummary } from '../api';
import { categoryPathOf } from '../tagGraph/browse';
import type { TagGraphIndex } from '../tagGraph/model';

export const UNCATEGORIZED = 'Uncategorized';

export interface FileTagView {
  tagId: number;
  name: string;
  color: string | null;
  values: FileValue[];
  exemplar: ExemplarPolarity | null;
}

export interface FileTagGroup {
  /** A stable key: the category ids from the top down, or `''` for no category. */
  key: string;
  /** The category ids from the top down; empty for the uncategorized group. */
  categoryIds: number[];
  /** The category names from the top down; `[UNCATEGORIZED]` for no category. */
  path: string[];
  /** Tags with values. They show as full rows. */
  valued: FileTagView[];
  /** Tags without values. They show as chips. */
  plain: FileTagView[];
}

/** The category path of a tag when the tag graph does not have the tag yet: the direct
 *  parent, when it is a category or is not known. */
function fallbackPath(info: TagSummary | undefined, tagsByName: Map<string, TagSummary>) {
  const parentName = info?.parentName ?? null;
  if (!parentName) return { ids: [], names: [] };
  const parent = tagsByName.get(parentName);
  if (parent && !parent.isCategory) return { ids: [], names: [] };
  return { ids: parent ? [parent.tagId] : [], names: [parentName] };
}

/** Groups the instances of a file by category. A category tag on the file gives its group
 *  (it can be empty) and no chip. The groups are in name order of their path; the
 *  uncategorized group is last. In a group, the tags keep the order of `instances`. */
export function groupFileTags(
  instances: readonly FileInstance[],
  index: TagGraphIndex | null,
  tagInfo: ReadonlyMap<number, TagSummary>,
): FileTagGroup[] {
  const tagsByName = new Map<string, TagSummary>();
  for (const t of tagInfo.values()) tagsByName.set(t.name, t);
  const nameOf = (id: number) => index?.nodes.get(id)?.name ?? tagInfo.get(id)?.name ?? `#${id}`;

  const groups = new Map<string, FileTagGroup>();
  const groupFor = (ids: number[], names: string[]): FileTagGroup => {
    const key = ids.length > 0 ? ids.join('/') : names.length > 0 ? `name:${names.join('/')}` : '';
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        categoryIds: ids,
        path: names.length > 0 ? names : [UNCATEGORIZED],
        valued: [],
        plain: [],
      };
      groups.set(key, group);
    }
    return group;
  };

  for (const inst of instances) {
    const node = index?.nodes.get(inst.tagId);
    const info = tagInfo.get(inst.tagId);
    const name = inst.name ?? node?.name ?? info?.name ?? `#${inst.tagId}`;
    let ids: number[];
    let names: string[];
    if (node && index) {
      ids = categoryPathOf(index, inst.tagId);
      names = ids.map(nameOf);
    } else {
      if (info?.isCategory) {
        groupFor([inst.tagId], [name]);
        continue;
      }
      ({ ids, names } = fallbackPath(info, tagsByName));
    }
    if (node?.isCategory) {
      groupFor(ids, names);
      continue;
    }
    const view: FileTagView = {
      tagId: inst.tagId,
      name,
      color: node?.color ?? info?.color ?? null,
      values: inst.values,
      exemplar: inst.exemplar ?? null,
    };
    const group = groupFor(ids, names);
    (inst.values.length > 0 ? group.valued : group.plain).push(view);
  }

  const label = (g: FileTagGroup) => g.path.join('/').toLocaleLowerCase();
  return [...groups.values()].sort((a, b) => {
    if ((a.key === '') !== (b.key === '')) return a.key === '' ? 1 : -1;
    return label(a).localeCompare(label(b));
  });
}

/** The tag values of a file value list, as chips. */
export function tagValuesOf(values: readonly FileValue[]): { valueId: number; tagId: number }[] {
  return values.flatMap((v) =>
    v.kind === 'tag' ? [{ valueId: v.valueId, tagId: v.refTagId }] : [],
  );
}

/** The values that are not tags, as text. */
export function otherValuesOf(values: readonly FileValue[]): FileValue[] {
  return values.filter((v) => v.kind !== 'tag');
}
