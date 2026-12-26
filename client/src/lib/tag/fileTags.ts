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
  key: string;
  categoryIds: number[];
  path: string[];
  valued: FileTagView[];
  plain: FileTagView[];
}

function fallbackPath(info: TagSummary | undefined, tagsByName: Map<string, TagSummary>) {
  const parentName = info?.parentName ?? null;
  if (!parentName) return { ids: [], names: [] };
  const parent = tagsByName.get(parentName);
  if (parent && !parent.isCategory) return { ids: [], names: [] };
  return { ids: parent ? [parent.tagId] : [], names: [parentName] };
}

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

export function tagValuesOf(values: readonly FileValue[]): { valueId: number; tagId: number }[] {
  return values.flatMap((v) =>
    v.kind === 'tag' ? [{ valueId: v.valueId, tagId: v.refTagId }] : [],
  );
}

export function otherValuesOf(values: readonly FileValue[]): FileValue[] {
  return values.filter((v) => v.kind !== 'tag');
}
