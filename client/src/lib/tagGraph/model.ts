import type { TagGraph, TagGraphEdge, TagGraphNode } from '../api';

export interface TagGraphIndex {
  nodes: Map<number, TagGraphNode>;
  order: Map<number, number>;
  parents: Map<number, number[]>;
  children: Map<number, number[]>;
  components: Map<number, number[]>;
  componentOf: Map<number, number[]>;
  related: Map<number, number[]>;
  relatedFrom: Map<number, number[]>;
  others: Map<number, TagGraphEdge[]>;
  edges: Map<string, TagGraphEdge>;
  roots: number[];
}

export const edgeKey = (subjectTagId: number, tagId: number) => `${subjectTagId}:${tagId}`;

function push<V>(map: Map<number, V[]>, key: number, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function buildIndex(graph: TagGraph | null): TagGraphIndex {
  const nodes = new Map<number, TagGraphNode>();
  const order = new Map<number, number>();
  for (const [i, tag] of (graph?.tags ?? []).entries()) {
    nodes.set(tag.tagId, tag);
    order.set(tag.tagId, i);
  }
  const parents = new Map<number, number[]>();
  const children = new Map<number, number[]>();
  const components = new Map<number, number[]>();
  const componentOf = new Map<number, number[]>();
  const related = new Map<number, number[]>();
  const relatedFrom = new Map<number, number[]>();
  const others = new Map<number, TagGraphEdge[]>();
  const edges = new Map<string, TagGraphEdge>();
  for (const edge of graph?.edges ?? []) {
    const { subjectTagId, tagId } = edge;
    if (!nodes.has(subjectTagId) || !nodes.has(tagId)) continue;
    edges.set(edgeKey(subjectTagId, tagId), edge);
    if (edge.parent) {
      push(parents, subjectTagId, tagId);
      push(children, tagId, subjectTagId);
    }
    if (edge.component) {
      push(components, subjectTagId, tagId);
      push(componentOf, tagId, subjectTagId);
    }
    if (!edge.parent && !edge.component) {
      push(related, subjectTagId, tagId);
      push(relatedFrom, tagId, subjectTagId);
    }
    if (edge.valueCount > 0 || (!edge.parent && !edge.component)) push(others, subjectTagId, edge);
  }
  const byOrder = (a: number, b: number) => (order.get(a) ?? 0) - (order.get(b) ?? 0);
  for (const map of [children, components, componentOf, related, relatedFrom]) {
    for (const list of map.values()) list.sort(byOrder);
  }
  for (const [subject, list] of parents) {
    const primary = (id: number) => (edges.get(edgeKey(subject, id))?.primary ? 0 : 1);
    list.sort((a, b) => primary(a) - primary(b) || byOrder(a, b));
  }
  const roots = [...nodes.keys()].filter((id) => !parents.has(id));
  return {
    nodes,
    order,
    parents,
    children,
    components,
    componentOf,
    related,
    relatedFrom,
    others,
    edges,
    roots,
  };
}

function reach(
  step: Map<number, number[]>,
  id: number,
  maxDepth = Number.POSITIVE_INFINITY,
): Set<number> {
  const seen = new Set<number>();
  let frontier = [id];
  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const next: number[] = [];
    for (const current of frontier) {
      for (const other of step.get(current) ?? []) {
        if (other === id || seen.has(other)) continue;
        seen.add(other);
        next.push(other);
      }
    }
    frontier = next;
  }
  return seen;
}

export const ancestorsOf = (index: TagGraphIndex, id: number) => reach(index.parents, id);

export const descendantsOf = (index: TagGraphIndex, id: number, maxDepth?: number) =>
  reach(index.children, id, maxDepth);

export function wouldCycle(index: TagGraphIndex, childId: number, parentId: number): boolean {
  return childId === parentId || descendantsOf(index, childId).has(parentId);
}

const sorted = (index: TagGraphIndex, ids: Iterable<number>) =>
  [...ids].sort((a, b) => (index.order.get(a) ?? 0) - (index.order.get(b) ?? 0));

export function neighborhood(
  index: TagGraphIndex,
  focusId: number,
  depth: number,
  withComponents: boolean,
  withRelated = true,
): number[] {
  const ids = new Set<number>([focusId]);
  for (const id of ancestorsOf(index, focusId)) ids.add(id);
  for (const id of descendantsOf(index, focusId, depth)) ids.add(id);
  if (withComponents) {
    for (const id of index.components.get(focusId) ?? []) ids.add(id);
    for (const id of index.componentOf.get(focusId) ?? []) ids.add(id);
  }
  if (withRelated) {
    for (const id of index.related.get(focusId) ?? []) ids.add(id);
    for (const id of index.relatedFrom.get(focusId) ?? []) ids.add(id);
  }
  return sorted(index, ids);
}

export function overview(
  index: TagGraphIndex,
  cap: number,
  withComponents: boolean,
  withRelated = true,
): { ids: number[]; hidden: number } {
  const ids = new Set<number>();
  let frontier = index.roots.filter((id) => index.children.has(id));
  while (frontier.length > 0 && ids.size < cap) {
    const next: number[] = [];
    for (const id of frontier) {
      if (ids.size >= cap) break;
      if (ids.has(id)) continue;
      ids.add(id);
      next.push(...(index.children.get(id) ?? []));
    }
    frontier = next;
  }
  if (withComponents) {
    for (const [owner, parts] of index.components) {
      for (const id of [owner, ...parts]) {
        if (ids.size >= cap) break;
        ids.add(id);
      }
    }
  }
  if (withRelated) {
    for (const [from, targets] of index.related) {
      for (const id of [from, ...targets]) {
        if (ids.size >= cap) break;
        ids.add(id);
      }
    }
  }
  return { ids: sorted(index, ids), hidden: index.nodes.size - ids.size };
}

export interface ViewEdge {
  from: number;
  to: number;
  kind: 'parent' | 'component' | 'related';
  primary: boolean;
  mutual?: boolean;
}

export function viewEdges(
  index: TagGraphIndex,
  ids: readonly number[],
  withComponents: boolean,
  withRelated = true,
): { edges: ViewEdge[]; rank: { from: number; to: number }[] } {
  const inView = new Set(ids);
  const edges: ViewEdge[] = [];
  const inHierarchy = new Set<number>();
  for (const id of ids) {
    for (const parent of index.parents.get(id) ?? []) {
      if (!inView.has(parent)) continue;
      const primary = index.edges.get(edgeKey(id, parent))?.primary ?? false;
      edges.push({ from: parent, to: id, kind: 'parent', primary });
      inHierarchy.add(id).add(parent);
    }
  }
  const rank = edges.map(({ from, to }) => ({ from, to }));
  if (withComponents) {
    for (const id of ids) {
      for (const part of index.components.get(id) ?? []) {
        if (!inView.has(part)) continue;
        edges.push({ from: id, to: part, kind: 'component', primary: false });
        if (!inHierarchy.has(id) || !inHierarchy.has(part)) rank.push({ from: id, to: part });
      }
    }
  }
  if (withRelated) {
    for (const id of ids) {
      for (const target of index.related.get(id) ?? []) {
        if (!inView.has(target)) continue;
        const mutual = (index.related.get(target) ?? []).includes(id);
        if (mutual && (index.order.get(target) ?? 0) < (index.order.get(id) ?? 0)) continue;
        edges.push({ from: id, to: target, kind: 'related', primary: false, mutual });
        if (!inHierarchy.has(id) || !inHierarchy.has(target)) rank.push({ from: id, to: target });
      }
    }
  }
  return { edges, rank };
}

export function searchTags(
  index: TagGraphIndex,
  query: string,
  within: ReadonlySet<number> | null = null,
): { matches: Set<number>; visible: Set<number> } | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const matches = new Set<number>();
  for (const tag of index.nodes.values()) {
    if (within !== null && !within.has(tag.tagId)) continue;
    if (
      tag.name.toLowerCase().includes(q) ||
      tag.aliases.some((alias) => alias.toLowerCase().includes(q))
    ) {
      matches.add(tag.tagId);
    }
  }
  const visible = new Set(matches);
  for (const id of matches) {
    for (const ancestor of ancestorsOf(index, id)) {
      if (within === null || within.has(ancestor)) visible.add(ancestor);
    }
  }
  return { matches, visible };
}

export interface TreeRow {
  key: string;
  tagId: number;
  depth: number;
  childCount: number;
  expanded: boolean;
}

const MAX_TREE_DEPTH = 64;

export type Expansion = ReadonlySet<string> | ((key: string, tagId: number) => boolean);

export function treeRows(
  index: TagGraphIndex,
  expanded: Expansion,
  visible: ReadonlySet<number> | null = null,
  { roots = index.roots, rootKey = '' }: { roots?: readonly number[]; rootKey?: string } = {},
): TreeRow[] {
  const rows: TreeRow[] = [];
  const isOpen = typeof expanded === 'function' ? expanded : (key: string) => expanded.has(key);
  const allowed = (ids: readonly number[]) =>
    visible === null ? ids : ids.filter((id) => visible.has(id));
  const visit = (tagId: number, parentKey: string, depth: number) => {
    const key = `${parentKey}/${tagId}`;
    const children = allowed(index.children.get(tagId) ?? []);
    const open = depth < MAX_TREE_DEPTH && (visible !== null || isOpen(key, tagId));
    rows.push({ key, tagId, depth, childCount: children.length, expanded: open });
    if (open) for (const child of children) visit(child, key, depth + 1);
  };
  for (const root of allowed(roots)) visit(root, rootKey, 0);
  return rows;
}

export function pathKeys(index: TagGraphIndex, tagId: number): string[] {
  const chain: number[] = [];
  const seen = new Set<number>([tagId]);
  let current = index.parents.get(tagId)?.[0];
  while (current !== undefined && !seen.has(current)) {
    chain.unshift(current);
    seen.add(current);
    current = index.parents.get(current)?.[0];
  }
  const keys: string[] = [];
  let key = '';
  for (const id of chain) {
    key = `${key}/${id}`;
    keys.push(key);
  }
  return keys;
}
