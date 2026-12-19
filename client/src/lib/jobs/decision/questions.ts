import type { TagGraph } from '../../api';

/** The default question text. `{tag}` becomes the tag name. Keep it in step with
 *  DEFAULT_QUESTION_TEXT in `server/src/JobModules/decision.ts`. */
export const DEFAULT_QUESTION_TEXT = 'Should the tag "{tag}" be applied to this image?';

export const DEFAULT_DECISION_INSTRUCTIONS =
  'Judge one image of a tagged media library. The file metadata after this text lists the tags ' +
  'that the file has now, with their values and wiki.';

/** Limits of the server parser. */
export const MAX_QUESTIONS = 200;
export const MIN_IMAGE_SIDE = 280;
export const MAX_IMAGE_SIDE = 1568;

export interface QuestionEntry {
  tagId: number;
  recursive: boolean;
}

export interface ExpandedQuestions {
  /** The tags of the questions, in request order. */
  tags: { tagId: number; name: string }[];
  /** The entries that the server rejects: a category without recursive. */
  categoryErrors: string[];
}

/**
 * Gives a function that lists the descendants of a tag (through parent edges, without the tag),
 * sorted by name without case, then by id. It is the order of the server `tag_ancestors` query.
 */
export function descendantsOf(graph: TagGraph): (root: number) => number[] {
  const byId = new Map(graph.tags.map((tag) => [tag.tagId, tag]));
  const children = new Map<number, number[]>();
  for (const edge of graph.edges) {
    if (!edge.parent) continue;
    const list = children.get(edge.tagId) ?? [];
    list.push(edge.subjectTagId);
    children.set(edge.tagId, list);
  }
  const byName = (a: number, b: number) => {
    const left = byId.get(a)?.name.toLowerCase() ?? '';
    const right = byId.get(b)?.name.toLowerCase() ?? '';
    return left < right ? -1 : left > right ? 1 : a - b;
  };
  return (root) => {
    const found = new Set<number>();
    const stack = [...(children.get(root) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (found.has(id) || id === root) continue;
      found.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    return [...found].sort(byName);
  };
}

/**
 * The tags that the job asks about, as the server resolves them (`resolveQuestions`): an entry
 * without `recursive` first, then each recursive entry with the tag and its descendants. A
 * category gives no question. Each tag gives one question.
 */
export function expandQuestions(graph: TagGraph, entries: QuestionEntry[]): ExpandedQuestions {
  const byId = new Map(graph.tags.map((tag) => [tag.tagId, tag]));
  const descendants = descendantsOf(graph);

  const ordered = [
    ...entries.filter((entry) => !entry.recursive),
    ...entries.filter((entry) => entry.recursive),
  ];
  const tags: ExpandedQuestions['tags'] = [];
  const categoryErrors: string[] = [];
  const added = new Set<number>();
  for (const entry of ordered) {
    const own = byId.get(entry.tagId);
    if (!own) continue;
    if (!entry.recursive && own.isCategory) {
      categoryErrors.push(
        `"${own.name}" is a category. Turn on recursive to ask about the tags under it.`,
      );
      continue;
    }
    const ids = entry.recursive ? [entry.tagId, ...descendants(entry.tagId)] : [entry.tagId];
    for (const id of ids) {
      const tag = byId.get(id);
      if (!tag || tag.isCategory || added.has(id)) continue;
      added.add(id);
      tags.push({ tagId: id, name: tag.name });
    }
  }
  return { tags, categoryErrors };
}
