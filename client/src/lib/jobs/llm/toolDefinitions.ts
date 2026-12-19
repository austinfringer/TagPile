import type { LlmToolDefinition } from '../../api';

/** The edited descriptions to save: each one that is not empty and not the default. */
export function customDescriptions(
  drafts: Record<string, string>,
  defaults: LlmToolDefinition[],
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, text] of Object.entries(drafts)) {
    const trimmed = text.trim();
    const fallback = defaults.find((tool) => tool.function.name === name)?.function.description;
    if (trimmed !== '' && trimmed !== fallback?.trim()) result[name] = trimmed;
  }
  return result;
}

/** The definitions that the job sends: the checked tools in the order of `names`, each with
 *  its edited description, or the default when the description is empty. */
export function previewTools(
  defaults: LlmToolDefinition[],
  names: string[],
  drafts: Record<string, string>,
): LlmToolDefinition[] {
  return names.flatMap((name) => {
    const tool = defaults.find((entry) => entry.function.name === name);
    if (!tool) return [];
    const draft = drafts[name]?.trim() ?? '';
    return [
      {
        ...tool,
        function: {
          ...tool.function,
          description: draft !== '' ? draft : tool.function.description,
        },
      },
    ];
  });
}
