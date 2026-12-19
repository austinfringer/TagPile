import type { TagGraph } from '../../api';
import { descendantsOf } from '../decision/questions';

/** The most tags of a run after the recursive entries expand (the server limit). */
export const MAX_RESOLVED_TAGS = 200;

export interface LlmTagEntry {
  tagId: number;
  recursive: boolean;
}

/**
 * The tags that the job gives the model, as the server resolves them (`resolveRunTags`): the
 * entries without `recursive` first, with their tag (a category too), then each recursive
 * entry with the tag and its descendants, but no category tag. Each tag shows one time.
 */
export function expandLlmTags(
  graph: TagGraph,
  entries: LlmTagEntry[],
): { tagId: number; name: string }[] {
  const byId = new Map(graph.tags.map((tag) => [tag.tagId, tag]));
  const descendants = descendantsOf(graph);
  const ordered = [
    ...entries.filter((entry) => !entry.recursive),
    ...entries.filter((entry) => entry.recursive),
  ];
  const tags: { tagId: number; name: string }[] = [];
  const added = new Set<number>();
  for (const entry of ordered) {
    const ids = entry.recursive ? [entry.tagId, ...descendants(entry.tagId)] : [entry.tagId];
    for (const id of ids) {
      const tag = byId.get(id);
      if (!tag || added.has(id) || (entry.recursive && tag.isCategory)) continue;
      added.add(id);
      tags.push({ tagId: id, name: tag.name });
    }
  }
  return tags;
}
