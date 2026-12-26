import type { ClientSelection, TagCounts, TagCountScope } from '../api';
import { descendantsOf, searchTags, type TagGraphIndex } from './model';

export type CategoryPath = readonly number[] | null;

const isCategory = (index: TagGraphIndex, id: number) => index.nodes.get(id)?.isCategory ?? false;

const byOrder = (index: TagGraphIndex) => (a: number, b: number) =>
  (index.order.get(a) ?? 0) - (index.order.get(b) ?? 0);

export function categoryChildren(index: TagGraphIndex, parentId: number | null): number[] {
  const found = new Set<number>();
  const seen = new Set<number>();
  let frontier = parentId === null ? [...index.roots] : [...(index.children.get(parentId) ?? [])];
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const id of frontier) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (isCategory(index, id)) found.add(id);
      else next.push(...(index.children.get(id) ?? []));
    }
    frontier = next;
  }
  return [...found].sort(byOrder(index));
}

function namedAs(index: TagGraphIndex, id: number, text: string): boolean {
  const tag = index.nodes.get(id);
  const t = text.toLowerCase();
  return (
    tag !== undefined &&
    (tag.name.toLowerCase() === t || tag.aliases.some((a) => a.toLowerCase() === t))
  );
}

function startsWith(index: TagGraphIndex, id: number, prefix: string): boolean {
  const tag = index.nodes.get(id);
  const p = prefix.toLowerCase();
  return (
    tag !== undefined &&
    (tag.name.toLowerCase().startsWith(p) || tag.aliases.some((a) => a.toLowerCase().startsWith(p)))
  );
}

export interface ParsedCategoryText {
  path: CategoryPath;
  partial: string;
  valid: boolean;
}

export function parseCategoryText(index: TagGraphIndex, text: string): ParsedCategoryText {
  const slash = text.lastIndexOf('/');
  if (slash < 0) return { path: null, partial: text, valid: true };
  const segments = text
    .slice(0, slash)
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');
  const ids: number[] = [];
  for (const segment of segments) {
    const parent = ids.length > 0 ? ids[ids.length - 1]! : null;
    const match = categoryChildren(index, parent).find((id) => namedAs(index, id, segment));
    if (match === undefined) return { path: ids, partial: text.slice(slash + 1), valid: false };
    ids.push(match);
  }
  return { path: ids, partial: text.slice(slash + 1), valid: true };
}

export function categorySuggestions(index: TagGraphIndex, text: string): number[] {
  const { path, partial, valid } = parseCategoryText(index, text);
  if (!valid) return [];
  const parent = path && path.length > 0 ? path[path.length - 1]! : null;
  const prefix = partial.trim();
  return categoryChildren(index, parent).filter((id) => startsWith(index, id, prefix));
}

export function categoryText(index: TagGraphIndex, path: CategoryPath): string {
  if (path === null) return '';
  if (path.length === 0) return '/';
  return `${path.map((id) => index.nodes.get(id)?.name ?? `#${id}`).join('/')}/`;
}

export function pickCategory(index: TagGraphIndex, text: string, id: number): string {
  const slash = text.lastIndexOf('/');
  const head = slash < 0 ? '' : text.slice(0, slash + 1);
  return `${head}${index.nodes.get(id)?.name ?? `#${id}`}/`;
}

export function categoryPathOf(index: TagGraphIndex, id: number): number[] {
  const chain: number[] = [];
  const seen = new Set<number>();
  let current: number | undefined = id;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    if (isCategory(index, current)) chain.unshift(current);
    current = index.parents.get(current)?.[0];
  }
  return chain;
}

export type BrowseView =
  | {
      kind: 'ranked';
      ids: number[];
    }
  | {
      kind: 'tree';
      roots: number[];
      rootKey: string;
      visible: Set<number> | null;
      matches: Set<number> | null;
    };

export function rankTags(index: TagGraphIndex, counts: TagCounts | null, limit: number): number[] {
  const score = (id: number) => counts?.[id] ?? 0;
  const ids = [...index.nodes.keys()].filter(
    (id) => !isCategory(index, id) && (counts === null || score(id) > 0),
  );
  const total = (id: number) => index.nodes.get(id)?.fileCount ?? 0;
  ids.sort((a, b) => score(b) - score(a) || total(b) - total(a) || byOrder(index)(a, b));
  return ids.slice(0, limit);
}

function pathRowKey(path: readonly number[]): string {
  return path.map((id) => `/${id}`).join('');
}

export function browseView(
  index: TagGraphIndex,
  path: CategoryPath,
  query: string,
  counts: TagCounts | null,
  rankLimit: number,
): BrowseView {
  const searching = query.trim() !== '';
  if (path === null && !searching) {
    return { kind: 'ranked', ids: rankTags(index, counts, rankLimit) };
  }
  const category = path && path.length > 0 ? path[path.length - 1]! : null;
  const within = category === null ? null : descendantsOf(index, category);
  const search = searchTags(index, query, within);
  return {
    kind: 'tree',
    roots: category === null ? index.roots : (index.children.get(category) ?? []),
    rootKey: category === null || !path ? '' : pathRowKey(path),
    visible: search?.visible ?? null,
    matches: search?.matches ?? null,
  };
}

export function revealPlan(
  index: TagGraphIndex,
  id: number,
  path: CategoryPath,
): { path: readonly number[]; keys: string[] } {
  const chain: number[] = [];
  const seen = new Set<number>([id]);
  let current = index.parents.get(id)?.[0];
  while (current !== undefined && !seen.has(current)) {
    chain.unshift(current);
    seen.add(current);
    current = index.parents.get(current)?.[0];
  }
  const category = path && path.length > 0 ? path[path.length - 1]! : null;
  const at = category === null ? -1 : chain.indexOf(category);
  const usePath = category !== null && at >= 0 ? path! : [];
  const below = category !== null && at >= 0 ? chain.slice(at + 1) : chain;
  const keys: string[] = [];
  let key = usePath.length > 0 ? pathRowKey(usePath) : '';
  for (const ancestor of below) {
    key = `${key}/${ancestor}`;
    keys.push(key);
  }
  return { path: usePath, keys };
}

export function viewCountScope(view: {
  query: string;
  folderPath: string | null;
  fileIds: readonly number[];
  directories: readonly string[];
}): { scope: TagCountScope; label: string } {
  const query = view.query.trim();
  if (view.fileIds.length > 0 || view.directories.length > 0) {
    const selection: ClientSelection = {};
    if (view.fileIds.length > 0) selection.fileIds = [...view.fileIds];
    if (view.directories.length > 0) {
      selection.directories = [...view.directories];
      if (query !== '' && view.folderPath !== null) selection.query = query;
    }
    return { scope: { selection }, label: 'in the selection' };
  }
  if (view.folderPath !== null) {
    const selection: ClientSelection = { directories: [view.folderPath] };
    if (query !== '') selection.query = query;
    return { scope: { selection }, label: 'in this folder' };
  }
  return {
    scope: { query },
    label: query === '' ? 'in the library' : 'in the search results',
  };
}
